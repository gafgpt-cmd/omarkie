// Study it up, local tier: no agent, no network. The note's own words become draft marks beside their source:
// review prompts (cloze, short, MCQ), highlights on key terms and doses, a takeaway card per section,
// an outline of the headings and a sticky for each term the note uses but never defines.
import { firstSentence } from "./fold-text.mjs";
import { defaultHighlightColour } from "./highlight-colours.mjs";
import { DOSE_RE, generateQuestions, parseBlocks, sentencesOf } from "./question-gen.mjs";

const defaults = { questions: 8, highlights: 8, takeaways: 6, gaps: 5, traps: 6 };
// A prohibition: "Never …", "Do not …", "Avoid …", "Evitar …" or "No" + an infinitive leading the sentence or a clause after ":" / ";",
// or "contraindicated" anywhere. "Not routinely" is advice, not a never.
const neverRe = /(?:^|[:;]\s*)(?:(?:never|nunca|do not|don't|avoid|evitar)(?![\p{L}\p{N}])|no \p{L}+(?:ar|er|ir)(?:la|lo|las|los|se)?(?![\p{L}\p{N}]))|(?<![\p{L}\p{N}])(?:contraindicad[oa]s?|contraindicated)(?![\p{L}\p{N}])/iu;
const softRe = /(?<![\p{L}\p{N}])(?:routinely|rutinariamente|de forma rutinaria)(?![\p{L}\p{N}])/iu;
const doseRe = new RegExp(DOSE_RE.source, "giu");
const acronymRe = /(?<![\p{L}\p{N}])[a-z]?[A-Z][A-Z0-9]{1,5}(?![\p{L}\p{N}])/gu;
export const plain = text => String(text).replace(/==([^=]+)==/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
const anchorOf = block => ({ version: 2, landmarks: [{ kind: "block", block: block.raw.trim(), headings: [...block.headings], line: block.line }] });
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fill = (template, values) => template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? "");

// A term counts as defined when the note says what it is: "Term: …", "Term (…)", "Long words (TERM)", "Term is / es / = …".
function defined(term, texts) {
  const at = escape(term);
  const rules = [new RegExp(`(?:^|[\\s*])${at}\\s*[:=(—–-]`, "iu"), new RegExp(`\\(\\s*${at}\\s*\\)`, "u"),
    new RegExp(`(?:^|\\s)${at}\\s+(?:is|are|means|refers to|es|son|significa|se define)\\b`, "iu")];
  return texts.some(text => rules.some(rule => rule.test(text)));
}

// Bold words, except a "**Label:**" lead-in: the text after the colon defines it, so it is neither a key term nor a gap.
const boldTerms = (text, max) => [...text.matchAll(new RegExp(`\\*\\*([^*]{2,${max}})\\*\\*`, "g"))]
  .filter(match => !/:\s*$/.test(match[1]) && text[match.index + match[0].length] !== ":").map(match => plain(match[1]));

export function localStudyUp(markdown, options = {}) {
  const limits = { ...defaults, ...options.limits };
  const labels = { gap: "Not defined in this note: {{term}}. What is it?", outline: "Outline", traps: "Never do", placeholder: "[…]", ...options.labels };
  const note = typeof options.note === "string" ? options.note.replace(/\.(?:md|markdown|mdown)$/i, "") : "";
  const { blocks } = parseBlocks(markdown);
  // Tables and display math are not sentences.
  const prose = blocks.filter(block => !/^\s*\||^\s*\$\$|\\[a-zA-Z]+\s*[{[]/.test(block.raw) && plain(block.text).length >= 12);
  const pieces = [];

  // Questions: the offline generator, as review prompts pinned to the line they ask about.
  // Each fact is asked once: no answer twice, and no answer that holds or sits inside an earlier one from the same paragraph.
  const answers = [];
  const overlaps = (a, b) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(b)}(?![\\p{L}\\p{N}])`, "iu").test(a);
  for (const question of generateQuestions(markdown, { limit: Math.min(50, limits.questions * 3), placeholder: labels.placeholder })) {
    const said = { text: question.back.toLowerCase(), line: question.anchor.line };
    if (answers.length >= limits.questions || answers.some(old => old.text === said.text
      || (old.line === said.line && (overlaps(old.text, said.text) || overlaps(said.text, old.text))))) continue;
    answers.push(said);
    const block = blocks.find(item => item.line === question.anchor.line) ?? { raw: question.anchor.block, headings: question.anchor.headings, line: question.anchor.line };
    // The generator's front already lists any choices.
    pieces.push({ type: `question-${question.kind}`, fields: { kind: "card", card: "prompt", title: "", question: question.front, answer: question.back, anchor: anchorOf(block), x: 0, y: 0, w: 300, folded: true } });
  }

  // Highlights: bold terms and doses, each once, on the words themselves.
  const seen = new Set();
  outer: for (const block of prose) {
    const text = plain(block.text);
    const found = boldTerms(block.text, 80).concat([...text.matchAll(doseRe)].map(match => match[0].trim()));
    for (const quote of found) {
      if (pieces.filter(piece => piece.type === "highlight").length >= limits.highlights) break outer;
      const key = quote.toLowerCase();
      if (!quote || seen.has(key) || !text.includes(quote)) continue;
      seen.add(key);
      pieces.push({ type: "highlight", fields: { kind: "highlight", quote, color: new RegExp(doseRe.source, "iu").test(quote) ? "rose" : defaultHighlightColour, anchor: anchorOf(block) } });
    }
  }

  // Fold, Takeaway stop: the first sentence of each section, as a card that links back to the section.
  const sections = new Map();
  for (const block of prose) {
    const key = block.headings.join("\u0000");
    // A sentence that ends on a colon only introduces a formula or list, and one under 4 words ("Consciente y orientada.") is a finding;
    // the takeaway is the next one that says something.
    const head = firstSentence(plain(block.text)).head;
    if (block.headings.length && !sections.has(key) && !/:$/.test(head) && head.split(/\s+/).length >= 4) sections.set(key, block);
  }
  for (const block of [...sections.values()].slice(0, limits.takeaways)) {
    const sentence = firstSentence(plain(block.text)).head;
    if (sentence.length < 12) continue;
    const heading = block.headings.at(-1)?.replace(/[[\]|#^]+/g, " ").replace(/\s+/g, " ").trim();
    pieces.push({ type: "takeaway", fields: { kind: "card", card: "fold", title: "", question: sentence.slice(0, 2000), answer: plain(block.text).slice(0, 2000),
      stop: "takeaway", ...(note && heading ? { link: `[[${note}#${heading}]]` } : {}), anchor: anchorOf(block), x: 0, y: 0, w: 300, folded: true } });
  }

  // Proposed stickies share one column beside the text, stacked in 120px rows per paragraph so none covers another.
  const stack = new Map();
  const nextRow = (line, rows) => {
    const row = stack.get(line) ?? 0;
    stack.set(line, row + rows);
    return 120 * row;
  };

  // Never-do list: every rule the note states as a prohibition, word for word, gathered on one sticky by the first.
  const rules = [];
  for (const block of prose) for (const sentence of sentencesOf(plain(block.text))) {
    if (rules.length < limits.traps && sentence.length <= 320 && neverRe.test(sentence) && !softRe.test(sentence) && !rules.some(rule => rule.text === sentence)) rules.push({ text: sentence, block });
  }
  if (rules.length >= 2) {
    pieces.push({ type: "traps", fields: { kind: "sticky", text: `${labels.traps}\n${rules.map(rule => `- ${rule.text}`).join("\n")}`.slice(0, 4000), color: "rose", anchor: anchorOf(rules[0].block), x: 560, y: nextRow(rules[0].block.line, 2), w: 260, h: 200, folded: false } });
  }

  // Heading tree: one sticky at the top with the note's outline.
  const tree = [];
  for (const block of blocks) {
    const path = block.headings.join("\u0000");
    if (block.headings.length && !tree.some(item => item.path === path)) tree.push({ path, depth: block.headings.length, text: block.headings.at(-1) });
  }
  if (tree.length >= 2 && prose[0]) {
    const lines = tree.slice(0, 30).map(item => `${"  ".repeat(Math.max(0, item.depth - 1))}- ${item.text}`);
    pieces.push({ type: "outline", fields: { kind: "sticky", text: `${labels.outline}\n${lines.join("\n")}`.slice(0, 4000), color: "blue", anchor: anchorOf(prose[0]), x: 560, y: nextRow(prose[0].line, 2), w: 220, h: 168, folded: false } });
  }

  // Gaps: bold terms and acronyms the note uses but never defines, pinned at first use.
  const texts = blocks.map(block => plain(block.raw)), asked = new Set();
  for (const block of prose) {
    const terms = boldTerms(block.text, 40).concat([...plain(block.text).matchAll(acronymRe)].map(match => match[0]).filter(term => !/^[IVXL]+$/.test(term)));
    for (const term of terms) {
      if (asked.size >= limits.gaps) break;
      const key = term.toLowerCase();
      if (asked.has(key) || defined(term, texts)) continue;
      asked.add(key);
      pieces.push({ type: "gap", fields: { kind: "sticky", text: fill(labels.gap, { term }), color: "rose", gap: term.slice(0, 120), anchor: anchorOf(block), x: 560, y: nextRow(block.line, 1), w: 200, h: 110, folded: false } });
    }
  }
  return pieces;
}

// Agent tier: the agent replies with plain pieces quoting the note ("near"); each one lands on the one paragraph that holds
// the quote, or is skipped. A piece that draws on more places quotes those too ("from"). Facts stay anchored to the note's own words.
const agentKinds = new Set(["sticky", "highlight", "cover", "link", "sticker", "card"]);
const agentNeeds = { sticky: ["text"], card: ["question", "answer"], link: ["url"] };
const short = (value, max) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
const sectionOf = headings => headings.join("\u0000");
// NFKC reads a subscript or superscript digit as the digit, and 1,4 and 1.4 are one number.
const numbersIn = text => (String(text).normalize("NFKC").match(/\d+(?:[.,]\d+)*/g) ?? []).map(value => value.replaceAll(",", "."));
// A list marker ("2. ") counts the lines of the reply; it is no claim about the note.
const claimedNumbers = text => numbersIn(String(text).replace(/^\s*\d{1,2}[.)]\s+/gm, ""));
export function agentStudyPieces(markdown, raw, limit = 40) {
  const { blocks, tables } = parseBlocks(markdown);
  const known = new Set(numbersIn(markdown));
  const places = [...blocks, ...tables.flatMap(table => table.rows.map(row => ({ raw: row.raw, text: row.raw, headings: table.headings })))];
  const holding = (list, quote) => list.filter(place => place.raw.includes(quote) || plain(place.text).includes(quote));
  const pieces = [], skipped = [];
  for (const item of Array.isArray(raw) ? raw.slice(0, limit) : []) {
    const kind = item?.kind, near = short(item?.near, 400);
    const holders = near ? holding(blocks, near) : [];
    const from = Array.isArray(item?.from) ? item.from.map(quote => short(quote, 400)) : [];
    const sources = from.map(quote => quote ? holding(places, quote) : []);
    if (!agentKinds.has(kind) || holders.length !== 1 || sources.some(found => !found.length)) { skipped.push(kind); continue; }
    const anchor = anchorOf(holders[0]);
    const fields = kind === "sticky" ? { kind, text: short(item.text, 2000), color: short(item.color, 20) ?? "yellow", gap: short(item.gap, 120), anchor, folded: false }
      : kind === "card" ? { kind, card: "prompt", title: "", question: short(item.question, 2000), answer: short(item.answer, 2000), anchor, x: 0, y: 0, w: 300, folded: true }
        : kind === "sticker" ? { kind, sticker: short(item.sticker, 40) ?? "star", anchor }
          : { kind, quote: near, anchor, ...(item.color ? { color: short(item.color, 20) } : {}), ...(kind === "link" ? { url: short(item.url, 2000), title: short(item.title, 200) } : {}) };
    if ((agentNeeds[kind] ?? []).some(key => fields[key] === undefined)
      || [fields.text, fields.question, fields.answer, fields.gap].some(text => text && claimedNumbers(text).some(value => !known.has(value)))) { skipped.push(kind); continue; }
    for (const key of Object.keys(fields)) if (fields[key] === undefined) delete fields[key];
    // A quote found in two sections does not say which one the piece covers.
    const sections = [holders, ...sources].map(found => [...new Set(found.map(place => sectionOf(place.headings)))]).filter(found => found.length === 1).flat();
    pieces.push({ type: kind === "link" && /youtu\.?be|vimeo/i.test(String(item.url)) ? "video" : fields.gap ? "gap" : kind, fields, sections: [...new Set(sections)] });
  }
  return { pieces, skipped };
}

// Which local drafts of a run the agent's landed pieces stand in for, section by section. Its cards and side notes replace
// the local questions, takeaways and gaps there. Highlights go only when it marked the page itself, and the never-do list
// only when it wrote its own, so no kind of draft leaves the page without a counterpart.
export function replacedDrafts(markdown, drafts, landed) {
  const covered = types => landed.filter(piece => types.includes(piece.type)).flatMap(piece => piece.sections);
  const taught = new Set(covered(["card", "sticky"])), marks = covered(["highlight"]), marked = new Set(marks.length ? [...marks, ...taught] : []);
  const never = landed.some(piece => piece.type === "sticky" && piece.fields.color === "rose");
  const whole = parseBlocks(markdown).blocks.every(block => !block.headings.length || taught.has(sectionOf(block.headings)));
  return drafts.filter(({ type, fields }) => {
    if (type === "traps") return never;
    if (type === "outline") return whole;
    return (type === "highlight" ? marked : taught).has(sectionOf(fields.anchor.landmarks[0].headings));
  });
}

// Prepared board: the note as a key card, one card per section with its first sentence, an arrow to each.
// Stable ids, so a second run adds only what is new. Spots are relative; the caller puts them under the board's cards.
const boardId = text => `su-${[...text].reduce((hash, char) => (hash * 31 + char.codePointAt(0)) >>> 0, 7).toString(36)}`;
export function studyBoard(markdown, note, limit = 9) {
  const { blocks } = parseBlocks(markdown);
  const sections = new Map();
  for (const block of blocks) {
    const key = block.headings.join("\u0000");
    if (block.headings.length && !sections.has(key) && plain(block.text).length >= 12 && !/^\s*\|/.test(block.raw)) sections.set(key, block);
  }
  if (!note || sections.size < 2) return { cards: [], edges: [] };
  const root = boardId(note);
  const cards = [{ id: root, file: note, x: 0, y: 0, width: 300, height: 80 }];
  const edges = [];
  [...sections.entries()].slice(0, limit).forEach(([key, block], at) => {
    const sentence = firstSentence(plain(block.text)).head.slice(0, 280);
    const id = boardId(`${note}\u0000${key}`);
    cards.push({ id, text: `### ${block.headings.at(-1)}\n\n${sentence}`, x: (at % 3) * 300, y: 140 + Math.floor(at / 3) * 200, width: 260, height: 160, color: "4" });
    edges.push({ from: root, to: id });
  });
  return { cards, edges };
}

// Online finder queries: the note's title and its section headings only, never a sentence of the note.
// Each keeps the first words of its section, where the found video or picture lands as a link mark.
export function studyQueries(markdown, note, limit = 3) {
  const { blocks } = parseBlocks(markdown);
  const title = blocks.find(block => block.headings.length)?.headings[0] ?? String(note ?? "").replace(/\.(?:md|markdown|mdown)$/i, "").split("/").at(-1);
  const queries = [], seen = new Set();
  for (const block of blocks) {
    if (/^\s*\|/.test(block.raw) || plain(block.text).length < 12) continue;
    const heading = block.headings.length > 1 ? block.headings.at(-1) : "";
    const query = plain(`${title ?? ""} ${heading}`).replace(/[^\p{L}\p{N} '-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!query || seen.has(query.toLowerCase())) continue;
    seen.add(query.toLowerCase());
    const quote = plain(block.text).split(" ").slice(0, 5).join(" ");
    queries.push({ query, quote, anchor: anchorOf(block) });
    if (queries.length >= limit) break;
  }
  return queries;
}
