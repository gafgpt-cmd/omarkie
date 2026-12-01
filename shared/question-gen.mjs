// D3: Local deterministic question generation (cloze, short, MCQ) + mimic exam from past exam text.
// Zero network, zero fabricated distractors (MCQ distractors come strictly from sibling table rows in the note).

const clean = text => String(text ?? "").trim().replace(/\s+/g, " ");
const stripMd = text => clean(String(text ?? "").replace(/==([^=]+)==/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1"));
const tokensOf = text => clean(text).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 4);
const wordsOf = text => new Set(tokensOf(text));
const FENCE_OPEN_RE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;
const DOSE_RE = /\b\d+(?:[.,]\d+)?\s*(?:mg\/kg|mcg\/kg|mL\/kg|mg|mcg|µg|mL|mmol\/L|mmol|mEq\/L|mEq|mmHg|cmH2O|min|h|kg|g|UI|%|L\/min)\b/i;

function splitTableCells(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map(cell => stripMd(cell));
}

function isSeparatorRow(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function parseBlocks(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  const tables = [];
  const headings = [];
  let index = 0;

  if (lines[0]?.trim() === "---") {
    for (let c = 1; c < lines.length; c++) {
      if (lines[c].trim() === "---" || lines[c].trim() === "...") { index = c + 1; break; }
    }
  }

  let fence = null;
  while (index < lines.length) {
    const raw = lines[index];
    const trimmed = raw.trim();
    if (fence) {
      if (trimmed.length >= fence.len && trimmed === fence.char.repeat(trimmed.length)) fence = null;
      index++;
      continue;
    }
    const fenceMatch = FENCE_OPEN_RE.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? fenceMatch[2];
      fence = { char: marker[0], len: marker.length };
      index++;
      continue;
    }
    if (!trimmed) { index++; continue; }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (heading) {
      const depth = heading[1].length;
      const text = stripMd(heading[2]);
      while (headings.length && headings.at(-1).depth >= depth) headings.pop();
      if (text) headings.push({ depth, text });
      index++;
      continue;
    }

    // Markdown table: header + separator + >=2 data rows -> real MCQ material.
    if (trimmed.includes("|") && index + 2 < lines.length && isSeparatorRow(lines[index + 1])) {
      const startLine = index + 1;
      const headers = splitTableCells(raw);
      const rows = [];
      let cursor = index + 2;
      while (cursor < lines.length && lines[cursor].trim().includes("|")) {
        const cells = splitTableCells(lines[cursor]);
        if (cells.length >= 2 && cells[0]) rows.push({ cells, line: cursor + 1, raw: lines[cursor] });
        cursor++;
      }
      if (headers.length >= 2 && rows.length >= 2) {
        tables.push({ headers, rows, headings: headings.map(h => h.text), line: startLine });
      }
      index = cursor;
      continue;
    }

    blocks.push({ raw, text: trimmed.replace(/^>\s*(?:\[![\w-]+\]\s*)?/, "").replace(/^[-*+]\s+/, ""), line: index + 1, headings: headings.map(h => h.text) });
    index++;
  }
  return { blocks, tables };
}

function makeMcqQuestions(tables) {
  const out = [];
  for (const table of tables) {
    const entityCol = table.headers[0] || "Item";
    for (let col = 1; col < table.headers.length; col++) {
      const colName = table.headers[col];
      if (!colName) continue;
      const values = table.rows.map(row => row.cells[col]).filter(Boolean);
      const uniqueValues = [...new Set(values)];
      if (uniqueValues.length < 3) continue;
      for (const row of table.rows) {
        const entity = row.cells[0], answer = row.cells[col];
        if (!entity || !answer) continue;
        const distractors = uniqueValues.filter(v => v !== answer).slice(0, 3);
        if (distractors.length < 2) continue;
        // Deterministic stable ordering so tests and exports never flicker.
        const choices = [answer, ...distractors].sort((a, b) => a.localeCompare(b));
        const answerIndex = choices.indexOf(answer);
        const letters = ["A", "B", "C", "D"];
        const optionsLine = choices.map((choice, i) => `${letters[i]}) ${choice}`).join("  ");
        out.push({
          kind: "mcq",
          front: `${entity} — ${colName}?\n${optionsLine}`,
          back: `${letters[answerIndex]}) ${answer}`,
          choices,
          answerIndex,
          anchor: { block: row.raw.trim(), headings: table.headings, line: row.line, quote: `${entity}: ${answer}`.slice(0, 240) },
        });
      }
    }
  }
  return out;
}

function maskSpan(source, index, length, placeholder) {
  let sentinel = "\uE000";
  while (source.includes(sentinel)) sentinel += "\uE000";
  return stripMd(`${source.slice(0, index)}${sentinel}${source.slice(index + length)}`).replace(sentinel, () => placeholder);
}

function makeClozeQuestions(blocks, placeholder) {
  const out = [];
  for (const block of blocks) {
    const plain = stripMd(block.text);
    if (plain.length < 18) continue;
    // Priority 1: ==highlighted== span; Priority 2: **bold** span; Priority 3: clinical dose/number.
    let target = null, masked = null;
    const hl = /==([^=]{2,80})==/.exec(block.text);
    if (hl) {
      const candidate = stripMd(hl[1]);
      if (candidate) {
        target = candidate;
        masked = maskSpan(block.text, hl.index, hl[0].length, placeholder);
      }
    }
    if (!target) {
      const bold = /\*\*([^*]{2,60})\*\*/.exec(block.text);
      if (bold) {
        const candidate = stripMd(bold[1]);
        if (candidate && !candidate.endsWith(":")) {
          target = candidate;
          masked = maskSpan(block.text, bold.index, bold[0].length, placeholder);
        }
      }
    }
    if (!target) {
      const dose = DOSE_RE.exec(plain);
      if (dose) {
        target = clean(dose[0]);
        masked = clean(`${plain.slice(0, dose.index)}${placeholder}${plain.slice(dose.index + dose[0].length)}`);
      }
    }
    if (!target || !masked) continue;
    if (masked === plain || masked.replaceAll(placeholder, "").trim().length < 10) continue;
    out.push({
      kind: "cloze",
      front: masked,
      back: target,
      anchor: { block: block.raw.trim(), headings: block.headings, line: block.line, quote: target.slice(0, 240) },
    });
  }
  return out;
}

function makeShortQuestions(blocks) {
  const out = [];
  for (const block of blocks) {
    const plain = stripMd(block.text);
    if (plain.length < 20) continue;
    // Pattern: "Term: definition" or "Term — definition" (excluding Q:/A: already handled by inline-cards).
    const def = /^([A-ZÁÉÍÓÚÑ][^:]{2,50}):\s+(.{10,})$/.exec(plain);
    if (def && !/^(?:Q|A|P|R)$/i.test(def[1].trim())) {
      const term = clean(def[1]), explanation = clean(def[2]);
      out.push({
        kind: "short",
        front: `${term}?`,
        back: explanation,
        anchor: { block: block.raw.trim(), headings: block.headings, line: block.line, quote: explanation.slice(0, 240) },
      });
    }
  }
  return out;
}

export function generateQuestions(markdown, options = {}) {
  const limit = Math.max(1, Math.min(50, options.limit ?? 10));
  const placeholder = options.placeholder ?? "[…]";
  const prefer = options.prefer ?? ["mcq", "cloze", "short"];
  const { blocks, tables } = parseBlocks(markdown);
  const pools = {
    mcq: makeMcqQuestions(tables),
    cloze: makeClozeQuestions(blocks, placeholder),
    short: makeShortQuestions(blocks),
  };

  // Round-robin across preferred question kinds, deduplicating by anchor line + back.
  const result = [];
  const seen = new Set();
  const cursors = { mcq: 0, cloze: 0, short: 0 };
  while (result.length < limit) {
    let added = false;
    for (const kind of prefer) {
      const pool = pools[kind] ?? [];
      while (cursors[kind] < pool.length) {
        const candidate = pool[cursors[kind]++];
        const key = `${candidate.anchor.line}:${candidate.back.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(candidate);
        added = true;
        break;
      }
      if (result.length >= limit) break;
    }
    if (!added) break;
  }
  return result;
}

export function parsePastExam(text) {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  const numbered = normalized.split(/\n(?=\s*(?:\d+[.)]|Q\d+[.:])\s+)/i).map(s => s.trim()).filter(Boolean);
  const items = numbered.length >= 2 ? numbered : normalized.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
  const count = Math.max(1, Math.min(25, items.length || 1));
  const mcqCount = items.filter(item => /(?:^|\s)[A-D][.)]\s+/m.test(item)).length;
  const mcqRatio = items.length ? Number((mcqCount / items.length).toFixed(2)) : 0;
  const shortRatio = Number((1 - mcqRatio).toFixed(2));
  const freq = new Map();
  for (const w of tokensOf(normalized)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const keywords = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20).map(([w]) => w);
  return { count, mcqRatio, shortRatio, keywords };
}

export function mimicExam(noteMarkdown, pastExamText, options = {}) {
  const profile = parsePastExam(pastExamText);
  const limit = Math.max(1, Math.min(25, options.limit ?? profile.count));
  const placeholder = options.placeholder ?? "[…]";
  const { blocks, tables } = parseBlocks(noteMarkdown);
  const keySet = new Set(profile.keywords);
  const score = question => {
    let overlap = 0;
    for (const w of wordsOf(`${question.front} ${question.back} ${question.anchor.headings.join(" ")}`)) {
      if (keySet.has(w)) overlap += 1;
    }
    return overlap;
  };
  const rank = list => [...list].sort((a, b) => score(b) - score(a) || a.anchor.line - b.anchor.line || a.front.localeCompare(b.front));
  const take = (pool, count, seen) => {
    const out = [];
    for (const q of pool) {
      if (out.length >= count) break;
      const key = `${q.anchor.line}:${q.back.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(q);
    }
    return out;
  };

  const mcqPool = rank(makeMcqQuestions(tables));
  const nonMcqPool = rank([...makeShortQuestions(blocks), ...makeClozeQuestions(blocks, placeholder)]);
  const mcqTarget = Math.round(limit * profile.mcqRatio);
  const nonMcqTarget = limit - mcqTarget;

  const seen = new Set();
  const pickedMcq = take(mcqPool, mcqTarget, seen);
  const pickedNonMcq = take(nonMcqPool, nonMcqTarget, seen);

  const questions = [];
  let mi = 0, ni = 0;
  const paired = pickedMcq.length + pickedNonMcq.length;
  for (let k = 1; k <= paired; k++) {
    if (mi < pickedMcq.length && (ni >= pickedNonMcq.length || mi < Math.round(k * profile.mcqRatio))) {
      questions.push(pickedMcq[mi++]);
    } else {
      questions.push(pickedNonMcq[ni++]);
    }
  }
  const shortfall = limit - questions.length;
  if (shortfall > 0) {
    const fallback = profile.mcqRatio >= 0.5 ? [...mcqPool, ...nonMcqPool] : [...nonMcqPool, ...mcqPool];
    questions.push(...take(fallback, shortfall, seen));
  }
  return { profile, questions };
}
