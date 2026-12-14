// Flatten: every Glass mark with a Markdown rule becomes one hunk in one reviewed diff.
// Pure functions; electron/glass-service.mjs reads the journal, copies assets and writes the note.
import { insertBlock } from "./glass-merge.mjs";

// Kinds a hunk can come from. Anything else stays on Glass and is listed with its reason.
export const flattenKinds = ["sticky", "image", "ink", "card", "comment", "voice", "timestamp", "arrow", "highlight"];

export function lineDiff(before, after, eol = "\n") {
  const oldLines = before.split(eol), newLines = after.split(eol);
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1;
  let end = 0;
  while (end < oldLines.length - start && end < newLines.length - start &&
    oldLines[oldLines.length - 1 - end] === newLines[newLines.length - 1 - end]) end += 1;
  const removed = oldLines.slice(start, oldLines.length - end);
  const added = newLines.slice(start, newLines.length - end);
  const rows = [
    ...oldLines.slice(Math.max(0, start - 2), start).map(line => ({ kind: "context", text: line })),
    ...removed.map(line => ({ kind: "remove", text: line })),
    ...added.map(line => ({ kind: "add", text: line })),
    ...oldLines.slice(oldLines.length - end, oldLines.length - end + 2).map(line => ({ kind: "context", text: line })),
  ];
  return { rows, added, removed, startLine: start + 1 };
}

const position = hunk => hunk.type === "replace" ? hunk.from : hunk.at;

// Bottom-up so earlier offsets stay true. Same spot: inserts first (they sit after the element),
// and same-spot inserts in reverse so the list order is the reading order.
export function applyFlatten(text, hunks, eol = "\n") {
  const order = hunks.map((hunk, index) => ({ hunk, index })).sort((left, right) =>
    position(right.hunk) - position(left.hunk)
    || (left.hunk.type === "insert" ? 0 : 1) - (right.hunk.type === "insert" ? 0 : 1)
    || right.index - left.index);
  let next = text;
  for (const { hunk } of order) {
    if (hunk.type === "replace") {
      if (next.slice(hunk.from, hunk.to) !== hunk.before) throw new Error("The note changed under the flatten preview.");
      next = `${next.slice(0, hunk.from)}${hunk.text}${next.slice(hunk.to)}`;
    } else next = insertBlock(next, hunk.at, hunk.lines, eol);
  }
  return next;
}

export function hunkDiff(text, hunk, eol = "\n") {
  return lineDiff(text, applyFlatten(text, [hunk], eol), eol).rows;
}

export function clock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, rest = total % 60;
  const pad = value => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${pad(minutes)}:${pad(rest)}`;
}

const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim();
const linkText = value => oneLine(value).replace(/([\\[\]])/g, "\\$1");
const destination = value => `<${String(value).replaceAll("<", "%3C").replaceAll(">", "%3E")}>`;

// A timestamp is a `[mm:ss]` link into its recording; a local file links by its name only.
export function timestampLines({ t, label, src }) {
  const stamp = `[${clock(t)}]`;
  const web = typeof src === "string" && /^https?:\/\//i.test(src);
  const head = web ? `[${stamp.replace(/([[\]])/g, "\\$1")}](${destination(`${src.split("#")[0]}#t=${Math.max(0, Math.floor(Number(t) || 0))}`)})` : `\\${stamp.slice(0, -1)}\\]`;
  const text = oneLine(label);
  return [text ? `${head} ${linkText(text)}` : head];
}

// A voice note: the audio embed, then its transcript as a quote.
export function voiceLines({ link, name, transcript, linkStyle }) {
  const embed = linkStyle === "wikilink" ? `![[${link}]]` : `[${linkText(name || "Voice note")}](${destination(link)})`;
  const text = String(transcript ?? "").replace(/\r\n?/g, "\n").split("\n").map(line => line.trim()).filter(Boolean);
  return text.length ? [embed, "", ...text.map(line => `> ${line}`)] : [embed];
}

const headingSlug = value => String(value ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/\s+/g, "-");

// An arrow between two page blocks: a "See" line after its start, linking the target's heading.
export function seeLines({ to, label, linkStyle }) {
  const quote = oneLine(to.text).slice(0, 80) || "below";
  const heading = to.headings?.at(-1);
  const target = heading ? (linkStyle === "wikilink" ? `[[#${heading.replace(/[[\]|#]/g, " ").trim()}|${quote.replace(/[[\]|]/g, " ")}]]` : `[${linkText(quote)}](#${headingSlug(heading)})`) : `“${linkText(quote)}”`;
  const note = oneLine(label);
  return [`See ${target}${note ? `: ${linkText(note)}` : ""}`];
}

// `==text==` around the highlighted words, if they sit verbatim in the element source.
export function highlightHunk(text, element, quote) {
  const words = String(quote ?? "").trim();
  if (!words) return { reason: "The highlight has no words." };
  if (/[\r\n]|==/.test(words)) return { reason: "The highlight spans lines or holds ==; it stays on Glass." };
  const source = text.slice(element.from, element.to);
  // Code spans, link targets and autolinks are blanked so the words only match visible prose.
  const prose = source.replace(/(`+)[^`]*?\1|\]\([^)]*\)|<[^>\s]+>/g, match => " ".repeat(match.length));
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hits = [...prose.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "gu"))];
  if (!hits.length) return { reason: "The highlight crosses Markdown formatting; it stays on Glass." };
  if (hits.length > 1) return { reason: "The highlighted words appear more than once in the paragraph; it stays on Glass." };
  const from = element.from + hits[0].index;
  return { type: "replace", from, to: from + words.length, before: words, text: `==${words}==` };
}

// Two replaces on the same characters cannot both land: the later one stays on Glass.
export function overlapping(hunks) {
  const taken = [], clash = new Set();
  for (const hunk of hunks) {
    if (hunk.type !== "replace") continue;
    if (taken.some(other => hunk.from < other.to && other.from < hunk.to)) clash.add(hunk.id);
    else taken.push(hunk);
  }
  return clash;
}

const labels = { comment: "Comment → callout", voice: "Voice note → audio embed + transcript", timestamp: "Timestamp → [mm:ss] link",
  arrow: "Arrow → See link", highlight: "Highlight → ==text==" };
export const flattenLabel = (kind, fields, fallback) => labels[kind] ?? fallback(kind, fields);
