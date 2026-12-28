// Pure parser and lossless checkbox toggler for vault study playlists (PLAYLIST.md).
const TASK_RE = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.*)$/;
const HEADING_RE = /^#{1,6}\s+(.*)$/;
const MD_LINK_RE = /\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;
const WIKI_LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
const ID_COMMENT_RE = /\u003c!--\s*id:([^\s]+)\s*--\u003e/;
const HTML_COMMENT_RE = /\u003c!--[\s\S]*?--\u003e/g;

function normalizeVaultNote(raw) {
  let clean = raw.trim().replace(/^<|>$/g, "").split("#")[0].split("?")[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  try { clean = decodeURIComponent(clean); } catch { /* keep literal if malformed */ }
  clean = clean.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!clean || clean.startsWith("/") || clean.split("/").includes("..")) return null;
  return /\.md$/i.test(clean) ? clean : null;
}

function cleanTitle(rest) {
  let text = rest.replace(HTML_COMMENT_RE, "").trim();
  const sep = text.indexOf(" · [");
  if (sep > 0) text = text.slice(0, sep);
  text = text.replace(MD_LINK_RE, (_, label) => label).replace(WIKI_LINK_RE, (_, target, alias) => alias || target);
  return text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/`([^`]+)`/g, "$1").trim();
}

export function parseStudyPlaylist(markdown) {
  const items = [];
  let section = "";
  const lines = String(markdown ?? "").split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const heading = HEADING_RE.exec(raw);
    if (heading) {
      section = heading[1].trim();
      continue;
    }
    const task = TASK_RE.exec(raw);
    if (!task) continue;
    const done = task[2].toLowerCase() === "x";
    const rest = task[4];
    const links = [];
    for (const match of rest.matchAll(MD_LINK_RE)) {
      const target = match[2].replace(/\s+"[^"]*"$/, "");
      links.push({ label: match[1].trim(), target });
    }
    for (const match of rest.matchAll(WIKI_LINK_RE)) {
      const rawTarget = match[1].trim();
      const target = /\.md$/i.test(rawTarget) ? rawTarget : `${rawTarget}.md`;
      links.push({ label: (match[2] || rawTarget).trim(), target });
    }
    const note = links.map(link => normalizeVaultNote(link.target)).find(Boolean) ?? null;
    const idMatch = ID_COMMENT_RE.exec(rest);
    const title = cleanTitle(rest) || (note ?? `Line ${index + 1}`);
    items.push({
      id: idMatch ? idMatch[1] : `line:${index + 1}`,
      line: index + 1,
      done,
      title,
      section,
      note,
    });
  }
  return items;
}

export function togglePlaylistLine(markdown, lineNumber, done) {
  if (!Number.isInteger(lineNumber) || lineNumber < 1) return { changed: false, markdown };
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx >= lines.length) return { changed: false, markdown };
  const match = TASK_RE.exec(lines[idx]);
  if (!match) return { changed: false, markdown };
  const mark = done ? "x" : " ";
  if (match[2].toLowerCase() === mark) return { changed: false, markdown };
  lines[idx] = `${match[1]}${mark}${match[3]}${match[4]}`;
  return { changed: true, markdown: lines.join(eol) };
}
