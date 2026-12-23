// D3: Local deterministic question generation (cloze, short, MCQ) + mimic exam from past exam text.
// Zero network, zero fabricated distractors (MCQ distractors come strictly from sibling table rows in the note).

const clean = text => String(text ?? "").trim().replace(/\s+/g, " ");
const stripMd = text => clean(String(text ?? "").replace(/==([^=]+)==/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1"));
const tokensOf = text => clean(text).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 4);
const wordsOf = text => new Set(tokensOf(text));
const FENCE_OPEN_RE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;
export const DOSE_RE = /\b\d+(?:[.,]\d+)?(?:\/\d+(?:[.,]\d+)?)?(?:\s*(?:-|–|to|a|y)\s*\d+(?:[.,]\d+)?)?\s*(?:(?:mg\/kg|mcg\/kg|mL\/kg|mg|mcg|µg|mL|mmol\/L|mmol|mEq\/L|mEq|mmHg|cmH2O|min|h|kg|g|UI|L\/min)(?:\/(?:\d+(?:[.,]\d+)?\s*)?[\p{L}µ²]+)*(?![\p{L}\p{N}])|%(?!\w))/iu;

function splitTableCells(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map(cell => stripMd(cell));
}

function isSeparatorRow(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

export function parseBlocks(markdown) {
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

// Round-robin over lists, so the first few questions cover many columns and paragraphs, not one.
const interleave = lists => {
  const out = [];
  for (let at = 0; lists.some(list => at < list.length); at++) for (const list of lists) if (at < list.length) out.push(list[at]);
  return out;
};

// Sentence ends: a stop, then a space and a capital, digit or opening mark. Decimals ("2.000") have no space.
export const sentencesOf = text => String(text).split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}¿¡(*=])/u).filter(Boolean);
// Never-do and negation words: blanking one asks for the polarity, the classic trap. Spanish "no" only before an infinitive
// ("no suspender"), so a findings list ("no dolor, no fiebre") is no trap.
const TRAP_RE = /(?<![\p{L}\p{N}])(?:never|nunca|avoid|evitar|contraindicad[oa]s?|contraindicated|do not|don't|not|no(?=\s+\p{L}+(?:ar|er|ir)(?:la|lo|las|los|se)?(?![\p{L}\p{N}])))(?![\p{L}\p{N}])/iu;

// A value's shape: the unit after its first number ("pg/mL", "mg"), or "text" when it holds no number.
const shapeOf = value => /\d/.test(value) ? (/\d(?:[.,]\d+)?\s*([\p{L}µ%][\p{L}µ%/]*)/u.exec(value)?.[1]?.toLowerCase() ?? "number") : "text";

function makeMcqQuestions(tables) {
  const columns = [];
  for (const table of tables) {
    for (let col = 1; col < table.headers.length; col++) {
      const out = [];
      columns.push(out);
      const colName = table.headers[col];
      if (!colName) continue;
      const values = table.rows.map(row => row.cells[col]).filter(Boolean);
      const uniqueValues = [...new Set(values)];
      if (uniqueValues.length < 3) continue;
      for (const row of table.rows) {
        const entity = row.cells[0], answer = row.cells[col];
        if (!entity || !answer) continue;
        // Distractors of the same shape only: a dose never competes with a time or a lab value.
        const distractors = uniqueValues.filter(v => v !== answer && shapeOf(v) === shapeOf(answer)).slice(0, 3);
        if (distractors.length < 2) continue;
        // Deterministic stable ordering so tests and exports never flicker.
        const choices = [answer, ...distractors].sort((a, b) => a.localeCompare(b));
        const answerIndex = choices.indexOf(answer);
        const letters = ["A", "B", "C", "D"];
        const optionsLine = choices.map((choice, i) => `${letters[i]}) ${choice}`).join("\n");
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
  return interleave(columns.map((list, at) => list.slice(at % Math.max(1, list.length)).concat(list.slice(0, at % Math.max(1, list.length)))));
}

function maskSpan(source, index, length, placeholder) {
  let sentinel = "\uE000";
  while (source.includes(sentinel)) sentinel += "\uE000";
  return stripMd(`${source.slice(0, index)}${sentinel}${source.slice(index + length)}`).replace(sentinel, () => placeholder);
}

// One cloze per sentence, the front is that sentence only.
// Priority 1: ==highlighted== span; 2: **bold** span (not a "Label:" lead-in); 3: clinical dose/number; 4: a negation word.
function makeClozeQuestions(blocks, placeholder) {
  const perBlock = [];
  for (const block of blocks) {
    const out = [];
    perBlock.push(out);
    for (const sentence of sentencesOf(block.text)) {
      const plain = stripMd(sentence);
      if (plain.length < 18) continue;
      let target = null, masked = null;
      const hl = /==([^=]{2,80})==/.exec(sentence);
      if (hl && stripMd(hl[1])) {
        target = stripMd(hl[1]);
        masked = maskSpan(sentence, hl.index, hl[0].length, placeholder);
      }
      if (!target) {
        const bold = /\*\*([^*]{2,60})\*\*/.exec(sentence);
        const candidate = bold && stripMd(bold[1]);
        if (candidate && !candidate.endsWith(":") && sentence[bold.index + bold[0].length] !== ":") {
          target = candidate;
          masked = maskSpan(sentence, bold.index, bold[0].length, placeholder);
        }
      }
      for (const re of [DOSE_RE, TRAP_RE]) {
        const found = !target && re.exec(plain);
        // "Avoid X" is a rule; "... to avoid fatigue" is only a reason.
        if (found && !(re === TRAP_RE && found.index > 0 && /^(?:avoid|evitar)$/i.test(found[0]))) {
          target = clean(found[0]);
          masked = clean(`${plain.slice(0, found.index)}${placeholder}${plain.slice(found.index + found[0].length)}`);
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
  }
  return interleave(perBlock);
}

function makeShortQuestions(blocks) {
  const out = [];
  for (const block of blocks) {
    const plain = stripMd(block.text);
    if (plain.length < 20) continue;
    // Pattern: "Term: definition" (excluding Q:/A: already handled by inline-cards).
    // A label is a few words ("Chronic HFrEF:"), not an instruction; the answer is the label's first sentence only.
    const def = /^([A-ZÁÉÍÓÚÑ][^:]{2,50}):\s+(.{10,})$/.exec(plain);
    if (def && !/^(?:Q|A)$/i.test(def[1].trim()) && def[1].trim().split(/\s+/).length <= 5) {
      const term = clean(def[1]), explanation = clean(sentencesOf(def[2])[0]);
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

// Lines no recall question may quote: tables, rules, HTML, display math, a lone image or link, and inline cards, which are questions already.
const NOT_PROSE_RE = /^(?:\||\$\$|<|(?:[-*_]\s*){3,}$|!?\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])?$|!\[\[|\[\^|[QAPR]:\s)|\s:{2,3}\s/i;
const LIST_RE = /^\s*(?:[-*+]|\d+[.)]|>)\s/;
const plainText = text => stripMd(text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"));

// Plain writing with nothing marked: one question per section that has none yet. The answer is the section's own opening, never a guess.
function makeRecallQuestions(blocks, tables, covered, placeholder, ask) {
  const sections = new Map();
  const sectionOf = headings => {
    const key = headings.join("\u0000");
    if (!sections.has(key)) sections.set(key, { headings, passages: [] });
    return sections.get(key).passages;
  };
  for (const block of blocks) {
    if (NOT_PROSE_RE.test(block.raw.trim())) continue;
    const text = plainText(block.text.replace(/^\d+[.)]\s+/, "").replace(/^\[[ xX]\]\s+/, ""));
    if (!text) continue;
    const passages = sectionOf(block.headings), last = passages.at(-1);
    if (last && last.end + 1 === block.line && !LIST_RE.test(block.raw)) { last.text += ` ${text}`; last.end = block.line; }
    else passages.push({ text, block, end: block.line });
  }
  const out = [];
  const push = (kind, front, back, block, headings) =>
    out.push({ kind, front, back, anchor: { block: block.raw.trim(), headings, line: block.line, quote: back.slice(0, 240) } });
  // A table too small for multiple choice still asks for its cells.
  for (const table of tables) {
    if (covered.has(table.headings.join("\u0000"))) continue;
    for (const row of table.rows) for (let col = 1; col < table.headers.length; col++)
      if (table.headers[col] && row.cells[col]) push("short", `${row.cells[0]} — ${table.headers[col]}?`, row.cells[col], row, table.headings);
  }
  for (const [key, { headings, passages }] of sections) {
    if (covered.has(key) || !passages.length) continue;
    if (headings.length) {
      let back = "";
      for (const passage of passages) for (const [at, sentence] of sentencesOf(passage.text).entries()) {
        const next = back ? `${back}${at ? " " : "\n"}${sentence}` : sentence;
        if (back && next.length > 300) break;
        back = next;
      }
      if (back.length >= 12) push("short", ask(headings.at(-1)), back, passages[0].block, headings);
      continue;
    }
    for (const { text, block } of passages) {
      const sentence = sentencesOf(text)[0];
      const words = sentence.split(" ");
      // Chinese has no spaces: split by character.
      const parts = words.length > 1 ? words : [...sentence], joiner = words.length > 1 ? " " : "";
      if (parts.length < (joiner ? 6 : 12)) continue;
      const half = Math.ceil(parts.length / 2);
      push("cloze", `${parts.slice(0, half).join(joiner)}${joiner}${placeholder}`, parts.slice(half).join(joiner), block, headings);
    }
  }
  return out;
}

const recallAfter = (made, { blocks, tables }, placeholder, ask) => ask
  ? makeRecallQuestions(blocks, tables, new Set(made.map(question => question.anchor.headings.join("\u0000"))), placeholder, ask) : [];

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
  const recall = recallAfter([...pools.mcq, ...pools.cloze, ...pools.short], { blocks, tables }, placeholder, options.ask);
  return [...result, ...recall].slice(0, limit);
}

export function parsePastExam(text) {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  const numbered = normalized.split(/\n(?=\s*(?:\d+[.)]|Q\d+[.:])\s+)/i).map(s => s.trim()).filter(Boolean);
  const items = numbered.length >= 2 ? numbered : normalized.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
  const count = Math.max(1, Math.min(25, items.length || 1));
  const mcqCount = items.filter(item => /^\s*[A-D][.)]\s+/m.test(item)).length;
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
  const marked = rank([...makeShortQuestions(blocks), ...makeClozeQuestions(blocks, placeholder)]);
  const nonMcqPool = [...marked, ...rank(recallAfter([...mcqPool, ...marked], { blocks, tables }, placeholder, options.ask))];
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
