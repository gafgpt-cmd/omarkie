// D2: Inline card syntax (Q:/A:, ::, :::) parsed directly from plain Markdown.
// Pure, deterministic, skips frontmatter, fenced code blocks and display math.

const clean = text => String(text ?? "").trim().replace(/\s+/g, " ");
const FENCE_OPEN_RE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;

function stripInlineCode(line) {
  return line.replace(/`[^`]*`/g, match => " ".repeat(match.length));
}

function splitSeparator(line) {
  const masked = stripInlineCode(line);
  // Bidirectional ::: takes precedence over single-direction ::; require surrounding space or start/end boundary so URLs/C++ stay literal.
  const rev = /(?:^|\s):::(?:\s|$)/.exec(masked);
  if (rev) {
    const at = rev.index + rev[0].indexOf(":::");
    const left = clean(line.slice(0, at)), right = clean(line.slice(at + 3));
    if (left && right) return { kind: "reverse", left, right };
  }
  const single = /(?:^|\s)::(?:\s|$)/.exec(masked);
  if (single) {
    const at = single.index + single[0].indexOf("::");
    const left = clean(line.slice(0, at)), right = clean(line.slice(at + 2));
    if (left && right) return { kind: "single", left, right };
  }
  return null;
}

export function parseInlineCards(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const cards = [];
  const headings = [];
  let index = 0;

  // Skip YAML frontmatter if present at line 0.
  if (lines[0]?.trim() === "---") {
    for (let cursor = 1; cursor < lines.length; cursor++) {
      if (lines[cursor].trim() === "---" || lines[cursor].trim() === "...") {
        index = cursor + 1;
        break;
      }
    }
  }

  let fence = null;
  let inMath = false;

  const pushCard = (front, back, kind, lineNumber, block) => {
    const f = clean(front), b = clean(back);
    if (!f || !b) return;
    cards.push({
      front: f,
      back: b,
      kind,
      anchor: { block: block.trim(), headings: headings.map(h => h.text), line: lineNumber, quote: b.slice(0, 240) },
    });
  };

  while (index < lines.length) {
    const raw = lines[index];
    const trimmed = raw.trim();

    // Fenced code blocks.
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

    // Display math blocks.
    if (trimmed.startsWith("$$")) {
      if (trimmed === "$$" || !trimmed.slice(2).includes("$$")) inMath = !inMath;
      index++;
      continue;
    }
    if (inMath) { index++; continue; }

    // Headings track section context.
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (heading) {
      const depth = heading[1].length;
      const text = clean(heading[2]);
      while (headings.length && headings.at(-1).depth >= depth) headings.pop();
      if (text) headings.push({ depth, text });
      index++;
      continue;
    }

    // Multi-line Q: / A: block (case-insensitive Q:/A: or P:/R:).
    const qStart = /^(?:Q|P)\s*:\s*(.+)$/i.exec(trimmed);
    if (qStart) {
      const startLine = index + 1;
      const qParts = [qStart[1].trim()];
      const rawBlock = [raw];
      let cursor = index + 1;
      let answerStart = -1;
      while (cursor < lines.length) {
        const nextTrim = lines[cursor].trim();
        if (!nextTrim || /^#{1,6}\s+/.test(nextTrim) || FENCE_OPEN_RE.test(nextTrim)) break;
        const aMatch = /^(?:A|R)\s*:\s*(.*)$/i.exec(nextTrim);
        if (aMatch) {
          answerStart = cursor;
          rawBlock.push(lines[cursor]);
          const aParts = aMatch[1].trim() ? [aMatch[1].trim()] : [];
          cursor++;
          while (cursor < lines.length) {
            const cont = lines[cursor].trim();
            if (!cont || /^(?:Q|P)\s*:/i.test(cont) || /^#{1,6}\s+/.test(cont) || FENCE_OPEN_RE.test(cont)) break;
            aParts.push(cont);
            rawBlock.push(lines[cursor]);
            cursor++;
          }
          pushCard(qParts.join(" "), aParts.join(" "), "qa", startLine, rawBlock.join("\n"));
          break;
        }
        if (/^(?:Q|P)\s*:/i.test(nextTrim)) break;
        qParts.push(nextTrim);
        rawBlock.push(lines[cursor]);
        cursor++;
      }
      index = answerStart >= 0 ? cursor : index + 1;
      continue;
    }

    // Single-line :: or ::: card (skip Markdown table rows).
    if (trimmed && !trimmed.startsWith("|")) {
      const split = splitSeparator(trimmed.replace(/^[-*+]\s+/, ""));
      if (split) {
        pushCard(split.left, split.right, split.kind === "reverse" ? "single" : "single", index + 1, raw);
        if (split.kind === "reverse") pushCard(split.right, split.left, "reverse", index + 1, raw);
      }
    }
    index++;
  }

  return cards;
}
