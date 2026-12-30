import { createMarkdown, setSyntaxOptions } from "./markdown.mjs";
import { imageAttributes } from "./document-syntax.mjs";
import { parserContext, rangeCursor } from "./parser-context.mjs";
import { frontmatter, properties, makeReady } from "./frontmatter.mjs";
import { headingSlug as slug } from "./wiki-syntax.mjs";
import { blockFragment, blockIds, pickBlock } from "./block-ids.mjs";
export { headingSlug as slug } from "./wiki-syntax.mjs";
const md = createMarkdown();
const key = value => value.normalize("NFC").toLowerCase();
export function normalizePath(value) {
  if (/[\0]|^[a-z][a-z\d+.-]*:|^[/\\]{2}/i.test(value)) return null;
  const parts = [];
  for (const part of value.replaceAll("\\", "/").split("/")) {
    if (part === "..") { if (!parts.length) return null; parts.pop(); }
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
export function referenceParts(value, wiki = false) {
  const [target, ...fragment] = value.split("#");
  if (wiki) return { target, fragment: fragment.join("#") };
  try { return { target: decodeURIComponent(target), fragment: decodeURIComponent(fragment.join("#")) }; }
  catch { return null; }
}
export function references(source, options = {}) {
  setSyntaxOptions(md, options);
  const { text, environment, excluded, htmlTags, linkUses, sourceOffset, lineNumber, blockCursor, viewOffset, tableCursor } = parserContext(md, source);
  try { const fm = frontmatter(text); if (fm.start > fm.bom.length) excluded.push([0, text.length - fm.body.length]); } catch { excluded.push([0, text.indexOf("\n\n") < 0 ? text.length : text.indexOf("\n\n")]); }
  let blocked = blockCursor();
  const result = [];
  const add = ({ target, image, wiki = false, alias, destinationRange, referenceStyle = false, title, from, to, html = false, width = "", height = "" }) => {
    const size = image && wiki ? /^\s*(\d+)(?:\s*x\s*(\d+))?\s*$/i.exec(alias || "") : null;
    if (size) { width = size[1]; height = size[2] || ""; }
    const attributes = image && !html ? imageAttributes(text.slice(to)) : null;
    width = attributes?.width ?? width; height = attributes?.height ?? height;
    if (attributes) to += attributes.source.length;
    result.push({ target, image, wiki, alias, destinationRange, referenceStyle, title, dimensionAlias: !!size, attributes, width, height, from, to, line: lineNumber(from), source: text.slice(from, to) });
  };
  const matches = [...text.matchAll(/(!?)\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/g), ...htmlTags.filter(tag => /^<(?:a|img|video|audio|source)\b/i.test(tag.source)).map(tag => Object.assign([tag.source], { index: tag.from, attributes: tag.attributes }))].sort((a, b) => a.index - b.index);
  for (const match of matches) {
    const wiki = match[2] !== undefined, html = !wiki, anchor = html && /^<a\b/i.test(match[0]);
    if (blocked(match.index, html)) continue;
    const attribute = match.attributes?.get(anchor ? "href" : "src"), destinationRange = attribute?.range;
    const target = html ? destinationRange && attribute.value : match[2].trim();
    if (!target) continue;
    const image = html ? !anchor : !!match[1], alias = html ? match.attributes.get("alt")?.value : match[3]?.trim() || undefined;
    const dimension = name => { const value = match.attributes?.get(name)?.value || ""; return /^\d+(?:\.\d+)?(?:px|%)?$/.test(value) ? value.replace(/px$/, "") : ""; };
    add({ target, image, wiki, alias, destinationRange, from: match.index, to: match.index + match[0].length, html, width: dimension("width"), height: dimension("height") });
  }
  blocked = blockCursor();
  for (const use of [...linkUses].sort((a, b) => a.from - b.from)) {
    if (!blocked(use.from) && use.url) add({ ...use, target: use.url });
  }
  const visible = result.sort((a, b) => a.from - b.from);
  const tags = [], referenced = rangeCursor(visible.map(ref => [ref.from, ref.to]));
  blocked = blockCursor();
  for (const match of text.matchAll(/(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)) {
    const at = match.index + match[1].length;
    if (!blocked(at) && !referenced(at)) tags.push({ tag: match[2], line: lineNumber(at) });
  }
  blocked = blockCursor();
  const headings = (environment.headings || []).filter(heading => !blocked(viewOffset(heading.line - 1))).map(({ text, id, line }) => ({ title: text, id, line }));
  const table = tableCursor();
  const mapped = visible.map(ref => {
    const from = sourceOffset(ref.from), to = sourceOffset(ref.to);
    const destinationRange = ref.destinationRange?.map(at => sourceOffset(ref.from + at) - from);
    return { ...ref, from, to, destinationRange, source: source.slice(from, to), table: table(ref.from) };
  });
  return { references: mapped, tags, headings };
}
export function referenceIndex(snapshot, options = {}) {
  const notes = snapshot.notes.map(note => {
    let metadata = {}; try { metadata = properties(note.content); } catch { /* Malformed frontmatter is treated as no metadata. */ }
    const parsed = references(note.content, options);
    const tags = new Set([...parsed.tags.map(item => item.tag), ...(Array.isArray(metadata.tags) ? metadata.tags.filter(tag => typeof tag === "string") : [])]);
    return { ...note, ...parsed, tags: [...tags], aliases: [metadata.aliases, metadata.alias].flat().filter(alias => typeof alias === "string") };
  });
  const files = [...notes, ...snapshot.assets], byPath = new Map(), byName = new Map();
  for (const file of files) {
    const relative = file.relative.replaceAll("\\", "/");
    const pathKey = key(relative);
    if (!byPath.has(pathKey)) byPath.set(pathKey, []);
    byPath.get(pathKey).push(file);
    for (const name of new Set([relative.split("/").at(-1), relative.split("/").at(-1).replace(/\.(md|markdown|mdown)$/i, ""), ...(file.aliases || [])])) {
      const nameKey = key(name);
      if (!byName.has(nameKey)) byName.set(nameKey, []);
      byName.get(nameKey).push(file);
    }
  }
  const blocks = new Map();
  function resolveBlock(file, fragment) {
    if (!blocks.has(file)) blocks.set(file, blockIds(file.content ?? ""));
    const block = pickBlock(blocks.get(file), fragment);
    return { state: block.matches === 1 ? "resolved" : block.matches ? "ambiguous-block" : "missing-block", candidates: [file], fragment: fragment.trim(), line: block.line };
  }
  function resolve(from, raw, wiki = true) {
    if (/^(?:https?:|mailto:|data:)/i.test(raw)) return { state: "external", candidates: [] };
    const parts = referenceParts(raw, wiki);
    if (!parts) return { state: "invalid", candidates: [] };
    if (!parts.target) {
      if (blockFragment(parts.fragment)) return resolveBlock(from, parts.fragment);
      const heading = parts.fragment ? from.headings?.find(heading => heading.id === parts.fragment || key(heading.title) === key(parts.fragment) || heading.id === slug(parts.fragment)) : undefined;
      return { state: parts.fragment && !heading ? "missing-heading" : "resolved", candidates: [from], fragment: heading?.id || parts.fragment, line: heading?.line };
    }
    const find = path => byPath.get(key(path)) || (wiki || !/\.[^/]+$/.test(path) ? [".md", ".markdown", ".mdown"].flatMap(ext => byPath.get(key(path + ext)) || []) : []);
    if (/^[a-z][a-z\d+.-]*:|^[/\\]{2}/i.test(parts.target)) {
      if (!wiki || /[\0]|^[a-z][a-z\d+.-]*:[/\\]|^[/\\]{2}/i.test(parts.target)) return { state: "escape", candidates: [] };
      const known = [...new Set([...find(parts.target), ...(!parts.target.includes("/") && !parts.target.includes("\\") ? byName.get(key(parts.target)) || [] : [])])];
      if (!known.length) return { state: "escape", candidates: [] };
      const state = known.length > 1 ? "ambiguous" : "resolved";
      if (known.length === 1 && blockFragment(parts.fragment)) return resolveBlock(known[0], parts.fragment);
      const heading = known.length === 1 && parts.fragment ? known[0].headings?.find(heading => heading.id === parts.fragment || key(heading.title) === key(parts.fragment) || heading.id === slug(parts.fragment)) : undefined;
      return { state: state === "resolved" && parts.fragment && !heading ? "missing-heading" : state, candidates: known, fragment: heading?.id || parts.fragment, line: heading?.line };
    }
    const parent = from.relative.replaceAll("\\", "/").split("/").slice(0, -1).join("/");
    const rooted = parts.target.startsWith("/"), local = normalizePath((rooted ? "" : parent ? parent + "/" : "") + parts.target), root = normalizePath(parts.target);
    if (local === null || root === null && rooted) return { state: "escape", candidates: [] };
    let candidates = find(local);
    if (!candidates.length && wiki && root !== null) candidates = find(root);
    if (!candidates.length && wiki && !parts.target.includes("/") && !parts.target.includes("\\")) candidates = byName.get(key(parts.target)) || [];
    candidates = [...new Set(candidates)];
    const state = candidates.length > 1 ? "ambiguous" : candidates.length ? "resolved" : "missing";
    if (candidates.length === 1 && blockFragment(parts.fragment)) return resolveBlock(candidates[0], parts.fragment);
    const heading = candidates.length === 1 && parts.fragment ? candidates[0].headings?.find(heading => heading.id === parts.fragment || key(heading.title) === key(parts.fragment) || heading.id === slug(parts.fragment)) : undefined;
    return { state: state === "resolved" && parts.fragment && !heading ? "missing-heading" : state, candidates, fragment: heading?.id || parts.fragment, line: heading?.line };
  }
  const edges = notes.flatMap(note => note.references.map(ref => ({ source: note, ref, ...resolve(note, ref.target, ref.wiki) })));
  const referencedPaths = new Set();
  for (const edge of edges) for (const file of edge.candidates) referencedPaths.add(file.relative);
  return { notes, assets: snapshot.assets, truncated: snapshot.truncated, resolve, edges, referencedPaths,
    backlinks: target => edges.filter(edge => !edge.ref.image && edge.candidates.length === 1 && edge.candidates[0].relative === target.relative),
    tags: query => notes.filter(note => note.tags.some(tag => key(tag) === key(query))),
    broken: edges.filter(edge => !["resolved", "external"].includes(edge.state)),
    unused: snapshot.assets.filter(asset => !referencedPaths.has(asset.relative)),
  };
}
// `index` lets a caller that already ran referenceIndex on this snapshot and options skip indexing it twice.
export function bundlePlan(snapshot, date = new Date().toISOString().slice(0, 10), options = {}, index = referenceIndex(snapshot, options)) {
  if (snapshot.truncated) throw new Error("清点不完整，已拒绝导出。");
  const portable = relative => "notes/" + relative.replaceAll("\\", "/").replace(/\.(md|markdown|mdown)$/i, ".md").replace(/(^|\/)(index|log)\.md$/i, "$1_$2.md");
  const destinations = index.notes.map(note => portable(note.relative));
  if (new Set(destinations.map(key)).size !== destinations.length) throw new Error("压缩包目标路径重复。");
  const encodePart = value => encodeURIComponent(value).replace(/[!'()*]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  const encode = value => value.split("/").map(encodePart).join("/");
  const notes = index.notes.map(note => {
    let content = note.content;
    const edits = [];
    for (const ref of note.references) {
      const resolved = index.resolve(note, ref.target, ref.wiki);
      if (resolved.state === "external") continue;
      if (resolved.state !== "resolved") throw new Error(`${note.relative}:${ref.line}: ${resolved.state}: ${ref.target}`);
      const target = resolved.candidates[0], destination = target.content !== undefined ? portable(target.relative) : "assets/" + target.relative.replaceAll("\\", "/");
      const depth = portable(note.relative).split("/").length - 1, fragment = resolved.fragment ? "#" + encodePart(resolved.fragment) : "", url = referenceParts(ref.target, ref.wiki)?.target === "" ? fragment : encode("../".repeat(depth) + destination) + fragment;
      if (ref.destinationRange) {
        const [from, to] = ref.destinationRange;
        edits.push({ from: ref.from + from, to: ref.from + to, replacement: ref.referenceStyle ? `(${url}${ref.title ? ` "${ref.title.replace(/["\\]/g, "\\$&").replace(/&/g, "&amp;").replace(/\|/g, value => ref.table ? "\\|" : value)}"` : ""})` : md.utils.escapeHtml(url) });
        continue;
      }
      let label = ref.dimensionAlias ? target.relative.split("/").at(-1) : ref.alias || ref.target;
      // A note embed leaves the bundle as a link to that note: no portable reader inlines a section.
      const picture = ref.image && target.content === undefined;
      label = !picture ? label.replace(/[!-/:-@[-`{-~]/g, "\\$&") : label.replace(/[[\]\\]/g, "\\$&");
      if (ref.table && picture) label = label.replaceAll("|", "\\|");
      const dimensions = ref.attributes ? ref.attributes.source.slice(0, -1) + (ref.width && !ref.attributes.width ? ` width=${ref.width}` : "") + (ref.height && !ref.attributes.height ? ` height=${ref.height}` : "") + "}" : ref.image && (ref.width || ref.height) ? `{${[ref.width && `width=${ref.width}`, ref.height && `height=${ref.height}`].filter(Boolean).join(" ")}}` : "";
      const media = ref.image ? /\.(?:mp3|wav|m4a|ogg)$/i.test(target.relative) ? "audio" : /\.(?:mp4|webm)$/i.test(target.relative) ? "video" : "" : "";
      const replacement = media ? `<${media} controls preload="metadata" src="${md.utils.escapeHtml(url)}"${ref.width ? ` width="${md.utils.escapeHtml(ref.width)}"` : ""}></${media}>` : `${picture ? "!" : ""}[${label}](${url})${picture ? dimensions : ""}`;
      edits.push({ from: ref.from, to: ref.to, replacement });
    }
    for (const edit of edits.sort((a, b) => b.from - a.from)) content = content.slice(0, edit.from) + edit.replacement + content.slice(edit.to);
    content = makeReady(content, note.relative);
    return { token: note.token, relative: portable(note.relative), content };
  });
  const assets = index.assets.filter(asset => index.referencedPaths.has(asset.relative)).map(asset => ({ source: asset.relative, relative: "assets/" + asset.relative.replaceAll("\\", "/") }));
  return { notes, assets, index: `---\nokf_version: "0.2"\n---\n\n# Knowledge bundle\n\n${notes.map(note => `* [${note.relative.replace(/[[\]\\]/g, "\\$&")}](${encode(note.relative)})`).join("\n")}\n`, log: `# Directory Update Log\n\n## ${date}\n* **Creation**: Copied ${notes.length} concepts and ${assets.length} referenced assets.\n` };
}
