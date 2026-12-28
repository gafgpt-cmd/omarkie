import { htmlFragment } from "./htmlFragment.ts";
import { alertTitle } from "./markdownExtensions.ts";
import {
  editableHtml,
  diagramLanguage,
  renderMarkdown,
  inlineTokens,
  decodeMarkdownText,
  highlightCode,
} from "./markdown.ts";
import type { DocumentNode } from "./model.ts";
import { t } from "../i18n.ts";
import { properties } from "../../shared/frontmatter.mjs";
export interface Leaf {
  id: string;
  nodeId: string;
  raw: string;
  positions: number[];
  kind?: string;
  fenceLine?: number;
}
export function codeBody(node: DocumentNode, startLine: number) {
  const lines = node.source.split("\n"),
    offsets = [0];
  for (let i = 0; i < lines.length; i++)
    offsets.push(offsets[i] + lines[i].length + 1);
  const opening = /^(.*?)(`{3,}|~{3,})/.exec(lines[startLine] || "");
  const prefix = (opening?.[1] || "").replace(
      /(?:[-+*]|\d+[.)])\s+$/,
      (marker) => " ".repeat(marker.length),
    ),
    marker = opening?.[2] || "```";
  let endLine = lines.length,
    closed = false;
  for (let i = startLine + 1; i < lines.length; i++) {
    const content = lines[i].startsWith(prefix)
      ? lines[i].slice(prefix.length)
      : lines[i];
    if (new RegExp(`^${marker[0]}{${marker.length},}\\s*$`).test(content)) {
      endLine = i;
      closed = true;
      break;
    }
  }
  const from = Math.min(node.source.length, offsets[startLine + 1]),
    to = Math.min(node.source.length, offsets[endLine]);
  let raw = "";
  const positions: number[] = [];
  for (let i = startLine + 1; i < endLine; i++) {
    const skip = lines[i].startsWith(prefix) ? prefix.length : lines[i] === prefix.trimEnd() ? lines[i].length : 0,
      line = lines[i].slice(skip);
    for (let c = 0; c < line.length; c++) {
      raw += line[c];
      positions.push(node.from + offsets[i] + skip + c);
    }
    if (offsets[i] + lines[i].length < to) {
      raw += "\n";
      positions.push(node.from + offsets[i] + lines[i].length);
    }
  }
  positions.push(node.from + to);
  return { from, to, prefix, raw, positions, closed };
}
export function encodeCodeBody(raw: string, prefix: string) {
  const blank = prefix.trimEnd();
  return raw ? raw.split("\n").map((line, i, all) => i === all.length - 1 && !line ? "" : (line ? prefix : blank) + line).join("\n") : "";
}
export function codePosition(
  from: number,
  raw: string,
  prefix: string,
  position: number,
) {
  return (
    from +
    (position === 0 && raw
      ? prefix.length
      : encodeCodeBody(raw.slice(0, position), prefix).length) +
    (raw[position - 1] === "\n" && position < raw.length ? (raw[position] === "\n" ? prefix.trimEnd().length : prefix.length) : 0)
  );
}
// Frontmatter reads as a row of property chips; the YAML shows only while the caret is in it. Unreadable YAML stays raw.
function propertyChips(source: string) {
  const shown = (value: unknown): string => Array.isArray(value) ? value.map(shown).join(", ") : value instanceof Date ? value.toISOString().slice(0, 10)
    : value !== null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
  let chips: string[];
  // Cyclic YAML aliases make shown() overflow; that frontmatter stays raw too.
  try { chips = Object.entries(properties(source)).map(([key, value]) => `<span class="md-property"><b>${escapeHtml(key)}</b> ${escapeHtml(shown(value))}</span>`); } catch { return ""; }
  return chips.length ? `<div class="md-properties md-ui" contenteditable="false" role="group" aria-label="${escapeHtml(t("属性"))}">${chips.join("")}</div>` : "";
}
export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function fenceRange(node: DocumentNode) {
  if (/^\$\$/.test(node.source)) {
    const start = /^\$\$[ \t]*\n?/.exec(node.source)![0].length;
    return {
      start,
      end: Math.max(start, node.source.lastIndexOf("$$")),
      closingOnNewLine: node.source.slice(0, start).endsWith("\n"),
    };
  }
  const open = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/.exec(node.source);
  if (!open)
    return { start: 0, end: node.source.length, closingOnNewLine: false };
  const closing = new RegExp(
    `(?:^|\\n) {0,3}${open[1][0]}{${open[1].length},}[ \\t]*$`,
  ).exec(node.source);
  return {
    start: open[0].length,
    closingOnNewLine: !!closing && closing.index >= open[0].length - 1,
    end:
      closing && closing.index >= open[0].length - 1
        ? closing.index + (closing[0].startsWith("\n") ? 1 : 0)
        : node.source.length,
  };
}
const meta = (text: string) =>
  `<span class="md-meta">${escapeHtml(text)}</span>`;
export function renderNode(
  node: DocumentNode,
  documentId: string,
  leaves: Map<string, Leaf>,
  environment: Record<string, unknown> = {},
): HTMLElement {
  let html: string;
  const alert = /(?:^|\n)[ \t]*(?:>[ \t]*)+\[!([\w-]+)\]/.exec(node.source);
  if (alert) environment = { ...environment, alertType: alert[1].toUpperCase() };
  let pointer = 0,
    index = 0;
  const leaf = (raw: string, map?: [number, number] | null, kind?: string) => {
    let start = pointer;
    if (map)
      start = node.source
        .split("\n")
        .slice(0, map[0])
        .reduce((n, line) => n + line.length + 1, 0);
    const positions: number[] = [];
    let search = start;
    for (const [lineIndex, line] of raw.split("\n").entries()) {
      const lineStart = lineIndex
        ? node.source.lastIndexOf("\n", search - 1) + 1
        : start;
      let kept = -1;
      if (map && kind !== "fence") {
        const actual = node.source.slice(lineStart).split("\n")[0];
        const task = /^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\]/.exec(actual);
        const prefix =
          task ||
          /^\s*(?:>\s*)*(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+)?/.exec(actual);
        const container = /^\s*(?:>\s*)*/.exec(actual)![0].length;
        search = lineStart + (lineIndex && node.source.startsWith(line, lineStart + container) ? container : prefix?.[0].length || 0);
        // A line can keep the indent or marker that the prefix skipped; it still sits inside its own source line.
        const first = node.source.indexOf(line, search), own = actual.lastIndexOf(line);
        if ((first < 0 || first + line.length > lineStart + actual.length) && own >= 0) kept = lineStart + own;
      }
      // A continuation line keeps its indent in the token text, so it starts before the prefix skip.
      let found = kept >= 0 ? kept : node.source.indexOf(line, search);
      if (found < 0 && lineIndex) {
        const back = node.source.lastIndexOf(line, search);
        if (back >= lineStart) found = back;
      }
      // markdown-it turns a list continuation's tab into spaces the source does not have; those slots stay on the tab.
      const body = line.trimStart(), pad = line.length - body.length;
      const text = lineIndex && found < 0 && body ? node.source.indexOf(body, lineStart) : -1;
      let at = text >= 0 ? text - pad : found >= 0 ? found : search;
      if (!line.trim() && map && kind !== "fence")
        at =
          lineStart +
          node.source.slice(lineStart).split("\n")[0].length -
          line.length;
      if (lineIndex)
        positions.push(
          node.from + Math.max(0, node.source.lastIndexOf("\n", Math.max(lineStart, text >= 0 ? text : at) - 1)),
        );
      for (let c = 0; c < line.length; c++) positions.push(node.from + Math.max(lineStart, at + c));
      search = at + line.length + 1;
    }
    positions.push(node.from + Math.max(start, search - 1));
    pointer = search - 1;
    const id = `${node.id}-leaf-${index++}`;
    leaves.set(id, { id, nodeId: node.id, raw, positions, kind });
    return id;
  };
  const fenceLeaf = (startLine?: number) => {
    const range = fenceRange(node),
      body = startLine !== undefined ? codeBody(node, startLine) : undefined,
      raw = body ? body.raw : node.source.slice(range.start, range.end),
      id = `${node.id}-leaf-${index++}`;
    leaves.set(id, {
      id,
      nodeId: node.id,
      raw,
      positions:
        body?.positions ||
        Array.from(
          { length: raw.length + 1 },
          (_, i) => node.from + range.start + i,
        ),
      kind: "fence",
      fenceLine: startLine,
    });
    return { id, raw };
  };
  if (node.kind === "empty") {
    const id = leaf(node.source);
    html = `<p><span data-leaf="${id}">${node.source ? `<span class="md-space">${escapeHtml(node.source)}</span>` : "<br />"}</span></p>`;
  } else if ((node.kind === "fence" || /^\$\$\s*$/.test(node.source)) && !node.source.includes("\n")) {
    const id = leaf(node.source); html = `<p><span data-leaf="${id}" class="md-fence-opening">${escapeHtml(node.source)}</span></p>`;
  } else if (node.kind === "blockquote_open" && /^\s*(?:>\s*)+$/.test(node.source)) {
    const id = leaf("", [0, 1]); html = `<blockquote><p><span data-leaf="${id}"><br /></span></p></blockquote>`;
  } else if (node.kind === "html_block" && /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(node.source)) {
    // Drawn like a comment inside a paragraph, so the words stay on the page and the caret can reach them.
    const id = leaf(node.source);
    html = `<p><span data-leaf="${id}"><span class="md-inline" data-mark="comment" data-inline-from="0" data-inline-to="${node.source.length}"><span class="md-object-source">${escapeHtml(node.source)}</span><span class="md-view" contenteditable="false"><span class="md-comment-view">${escapeHtml(node.source.trim().slice(4, -3).trim()) || t("注释")}</span></span></span></span></p>`;
  } else if (["html_preview", "html_block", "pandoc_div"].includes(node.kind)) {
    const { id, raw } = fenceLeaf();
    const label = node.kind === "pandoc_div" ? "div" : "html";
    html = `<div class="md-fence md-html" contenteditable="false" data-fence="${id}"><div class="fence-preview">${renderMarkdown(node.source, documentId, { standalone: true })}</div><pre class="fence-body"><code>${escapeHtml(raw)}</code></pre><span class="fence-language">${label}</span></div>`;
  } else if (node.kind === "frontmatter") {
    const id = leaf(node.source, null, "code");
    html = `<div class="md-frontmatter-block">${propertyChips(node.source)}<pre class="md-frontmatter"><code data-leaf="${id}">${escapeHtml(node.source)}</code></pre></div>`;
  } else if (node.kind === "footnote_definition") {
    const definition = /^( {0,3}\[\^([^\]]+)\]:[ \t]*)([\s\S]*)$/.exec(node.source)!;
    pointer = definition[1].length;
    const id = leaf(definition[3]), number = (environment.footnoteNumbers as Record<string, number>)?.[definition[2]] || definition[2];
    html = `<aside class="md-footnote-definition" id="fn-${encodeURIComponent(definition[2])}"><span class="footnote-label md-ui" contenteditable="false">${escapeHtml(String(number))}.</span><span data-leaf="${id}">${tokenInlineHtml(definition[3], documentId, environment) || "<br />"}</span></aside>`;
  } else if (node.kind === "toc") {
    const id = leaf(node.source);
    html = `<div class="md-toc"><span data-leaf="${id}" class="md-toc-source">${escapeHtml(node.source)}</span><div contenteditable="false" class="md-ui">${renderMarkdown(node.source, documentId, { ...environment, fragment: true })}</div></div>`;
  } else if (/^\$\$/.test(node.source)) {
    const { id, raw } = fenceLeaf();
    html = `<div class="md-fence md-math" contenteditable="false" data-fence="${id}"><div class="fence-preview">${renderMarkdown(node.source, documentId)}</div><pre class="fence-body"><code>${escapeHtml(raw)}</code></pre></div>`;
  } else {
    html = editableHtml(
      node.source,
      documentId,
      (token) => {
        const span = token.meta?.sourceCell as [number, number] | undefined;
        const cell = span ? { start: span[0], end: span[1], raw: node.source.slice(...span) } : null,
          raw = cell ? cell.raw : token.content;
        if (cell) pointer = cell.start;
        const id = leaf(raw, cell ? null : token.map);
        // markdown-it trims a block's final spaces; the leaf keeps them so a space typed at the end has a caret slot.
        let space = "";
        if (!cell && raw) {
          const item = leaves.get(id)!, end = item.positions.at(-1)! - node.from;
          space = /^[ \t]+(?=\n|$)/.exec(node.source.slice(end))?.[0] || "";
          item.raw += space;
          for (let i = 1; i <= space.length; i++) item.positions.push(node.from + end + i);
        }
        if (cell) {
          const item = leaves.get(id)!;
          item.positions = Array.from(
            { length: raw.length + 1 },
            (_, i) => node.from + cell.start + i,
          );
          pointer = cell.end;
        }
        const sourceLine = token.map
          ? node.source.split("\n")[token.map[0]]
          : "";
        const task = /^\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[([ xX])\]\s/.exec(
          sourceLine || "",
        );
        // Relative to the block: cached markup stays valid when the block moves.
        const taskFrom = node.source.split("\n").slice(0, token.map?.[0] || 0).reduce((n, line) => n + line.length + 1, 0) + sourceLine.indexOf("[") + 1;
        const checkbox = task
          ? `<input class="task-checkbox" data-task="${taskFrom}" type="checkbox" contenteditable="false" ${task[1].toLowerCase() === "x" ? "checked" : ""} />`
          : "";
        return `${checkbox}<span class="md-line" data-leaf="${id}">${tokenInlineHtml(raw, documentId, environment, !!cell) || "<br />"}${space && `<span class="md-space">${space}</span>`}</span>`;
      },
      (token) => {
        const openingLine = node.source.split("\n")[token.map?.[0] || 0];
        if (token.map?.[1] === (token.map?.[0] || 0) + 1 && !node.source.includes("\n")) { const raw = openingLine.replace(/^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+)?/, ""), id = leaf(raw, token.map); return `<p><span data-leaf="${id}" class="md-fence-opening">${escapeHtml(raw)}</span></p>`; }
        const { id, raw } = fenceLeaf(token.map?.[0] || 0);
        if (diagramLanguage(token))
          return `<div class="md-fence" contenteditable="false" data-fence="${id}"><div class="fence-preview">${renderMarkdown(node.source, documentId)}</div><pre class="fence-body"><code>${escapeHtml(token.content)}</code></pre><span class="fence-language">${escapeHtml(token.info.trim())}</span></div>`;
        return `<div class="md-fence" contenteditable="false" data-fence="${id}"><pre class="fence-body"><code data-highlight-language="${escapeHtml(token.info.trim().split(/\s/)[0])}" data-leaf="${id}">${highlightCode(raw, token.info.trim().split(/\s/)[0])}</code></pre><span class="fence-language">${escapeHtml(token.info)}</span></div>`;
      },
      { ...environment, lineOffset: node.line - 1 },
    );
  }
  const element =
    (htmlFragment(html, document.createElement("div")).firstElementChild as HTMLElement) || document.createElement("p");
  element.dataset.cid = node.id;
  element.dataset.kind = node.kind;
  element.dataset.line = String(node.line);
  // Task-list syntax belongs to the model; the native checkbox is an interactive view.
  element
    .querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    .forEach((box) => {
      box.disabled = false;
      box.contentEditable = "false";
    });
  return element;
}
export function tableRowCells(line: string) {
  const cells: { raw: string; start: number; end: number }[] = [];
  let start = /^\s*\|/.test(line) ? line.indexOf("|") + 1 : 0;
  for (let i = start; i <= line.length; i++) {
    // markdown-it's rule: a pipe directly after a backslash is cell text, whatever precedes the backslash.
    if (i === line.length || (line[i] === "|" && line[i - 1] !== "\\")) {
      if (i === line.length && !line.slice(start).trim() && /\|\s*$/.test(line))
        break;
      const original = line.slice(start, i),
        raw = original.trim(),
        // Empty cells have no text boundary. Keep one leading padding space
        // so the first edit lands inside the cell rather than against its pipe.
        from = start + (raw ? original.length - original.trimStart().length : Math.min(1, original.length));
      cells.push({ raw, start: from, end: from + raw.length });
      start = i + 1;
    }
  }
  return cells;
}
// Markdown-it owns recognition; DOM text retains the original spelling and delimiters.
function tokenInlineHtml(
  raw: string,
  documentId: string,
  environment: Record<string, unknown>,
  table = false,
) {
  type Frame = {
    from: number;
    before: string;
    tag: string;
    mark: string;
    html: string;
    href?: string;
    style?: string;
  };
  const stack: Frame[] = [{ from: 0, before: "", tag: "", mark: "", html: "" }];
  let cursor = 0;
  const append = (html: string) => {
    stack.at(-1)!.html += html;
  };
  const object = (source: string, view: string, mark: string, from: number) =>
    `<span class="md-inline" data-mark="${mark}" data-inline-from="${from}" data-inline-to="${from + source.length}"><span class="md-object-source">${escapeHtml(source)}</span><span class="md-view" contenteditable="false">${view}</span></span>`;
  const spelling = (decoded: string, from: number) => {
    if (!table) return decoded;
    let to = from;
    for (let index = 0; index < decoded.length; index++, to++) if (raw[to] === "\\" && raw[to + 1] === "|") to++;
    return raw.slice(from, to);
  };
  const text = (value: string) => {
    if (!/[&\\]|[^\P{Cc}\x7f-\x9f]/u.test(value) && raw.startsWith(value, cursor)) {
      cursor += value.length;
      return escapeHtml(value);
    }
    let decoded = "",
      html = "",
      attempts = 0;
    while (
      decoded.length < value.length &&
      cursor < raw.length &&
      attempts++ < raw.length + 1
    ) {
      const rest = raw.slice(cursor), pipe = table ? /^(\\+)\|/.exec(rest) : null;
      if (pipe) {
        const visible = decodeMarkdownText(pipe[1].slice(1) + "|");
        if (!value.startsWith(decoded + visible)) break;
        html += meta("\\".repeat(pipe[1].length - visible.length + 1)) + escapeHtml(visible);
        cursor += pipe[0].length; decoded += visible; continue;
      }
      const entity = /^&(?:#x[\da-f]+|#\d+|[a-z][\da-z]+);/i.exec(rest),
        // Superscript and subscript also escape spaces (Pandoc and markdown-it-sub/sup); elsewhere the backslash is text.
        spaced = rest.startsWith("\\ ") && /^su[bp]$/.test(stack.at(-1)!.mark),
        escaped = spaced ? ["\\ "] : /^\\[!-/:-@[-`{-~]/.exec(rest);
      const unit =
        entity?.[0] ||
        escaped?.[0] ||
        String.fromCodePoint(raw.codePointAt(cursor)!);
      // markdown-it turns NUL into U+FFFD in token text; the source keeps the NUL.
      const visible = unit === "\u0000" ? "\uFFFD" : spaced ? " " : decodeMarkdownText(unit);
      if (!value.startsWith(decoded + visible)) break;
      html +=
        entity && visible !== unit
          ? object(unit, escapeHtml(visible), "entity", cursor)
          : escaped
            ? meta("\\") + escapeHtml(unit.slice(1))
            // Stray control bytes (PDF extraction junk) show as their Control Pictures glyph; the source byte is kept.
            : /^(?![\t\n\f\r])[^\P{Cc}\x7f-\x9f]$/u.test(unit)
              ? object(unit, String.fromCharCode(0x2400 + unit.charCodeAt(0)), "entity", cursor)
              : escapeHtml(unit);
      cursor += unit.length;
      decoded += visible;
    }
    if (decoded !== value) {
      const missing = value.slice(decoded.length),
        found = raw.indexOf(missing, cursor);
      if (found >= 0) {
        html += escapeHtml(raw.slice(cursor, found + missing.length));
        cursor = found + missing.length;
      } else html += escapeHtml(missing);
    }
    return html;
  };
  const suffix = (at: number) => {
    if (raw[at] === ">") return ">";
    if (raw[at] !== "]") return "";
    let end = at + 1;
    if (raw[end] === "(") {
      let depth = 1;
      end++;
      while (end < raw.length && depth) {
        if (raw[end] === "\\") {
          end += 2;
          continue;
        }
        if (raw[end] === "(") depth++;
        if (raw[end] === ")") depth--;
        end++;
      }
    } else if (raw[end] === "[") {
      end = raw.indexOf("]", end + 1) + 1 || end;
    }
    return raw.slice(at, end);
  };
  for (const token of inlineTokens(table ? raw.replaceAll("\\|", "|") : raw, environment)) {
    if (cursor === 0 && token.type === "text" && environment.alertType) {
      const marker = /^\[!([\w-]+)\]([+-]?)/.exec(token.content);
      if (marker) { append(object(marker[0], alertTitle(marker[1], !!raw.slice(marker[0].length).split("\n")[0].trim()), "alert", 0)); cursor += marker[0].length; token.content = token.content.slice(marker[0].length); if (!token.content) continue; }
    }
    if (token.type === "html_break") {
      cursor += token.markup.length;
      append(`<span class="md-meta md-cell-break">${escapeHtml(token.markup)}</span><br>${cursor === raw.length ? '<br class="md-ui" data-break-placeholder>' : ''}`);
      continue;
    }
    if (token.type === "html_embed") { const source = spelling(token.content, cursor); append(object(source, renderMarkdown(token.content, documentId, { ...environment, fragment: true, standalone: raw.trim() === source }).replace(/^<p>|<\/p>\n?$/g, ""), "image", cursor)); cursor += source.length; continue; }
    if (token.type === "wiki_embed") { const decoded = token.markup + (token.meta?.attributes || ""), source = spelling(decoded, cursor); append(object(source, renderMarkdown(decoded, documentId, { ...environment, standalone: raw.trim() === source }).replace(/^<p>|<\/p>\n?$/g, ""), "image", cursor)); cursor += source.length; continue; }
    if (token.type === "wiki_link" || token.type === "vault_tag" || token.type === "source_citation") {
      const view = renderMarkdown(token.markup, documentId, { ...environment, fragment: true }).replace(/^<p>|<\/p>\n?$/g, "");
      const source = spelling(token.markup, cursor); append(object(source, view, "reference", cursor)); cursor += source.length; continue;
    }
    if (token.type === "comment") {
      const source = spelling(token.markup, cursor); append(object(source, `<span class="md-comment-view">${escapeHtml(token.content.trim()) || t("注释")}</span>`, "comment", cursor)); cursor += source.length; continue;
    }
    if (token.type === "pandoc_span") {
      const view = renderMarkdown(token.markup, documentId, { ...environment, fragment: true }).replace(/^<p>|<\/p>\n?$/g, "");
      const source = spelling(token.markup, cursor); append(object(source, view, "pandoc-span", cursor)); cursor += source.length; continue;
    }
    if (["sup", "sub", "emoji", "footnote_ref"].includes(token.type)) {
      const from = cursor;
      const source = token.type === "emoji" ? `:${token.markup}:` : token.type === "footnote_ref" ? token.markup : raw.slice(cursor, raw.indexOf(token.type === "sup" ? "^" : "~", cursor + 1) + 1);
      if (source && raw.startsWith(source, cursor)) {
        // An emoji renders as its glyph: skip the per-token render + sanitize round trip.
        const view = token.type === "emoji" ? escapeHtml(token.content) : renderMarkdown(source, documentId, { ...environment, fragment: true }).replace(/^<p>|<\/p>\n?$/g, "");
        append(object(source, view, token.type, from)); cursor += source.length; continue;
      }
    }
    if (token.type === "text" || token.type === "text_special") {
      append(text(token.content));
      continue;
    }
    if (token.type === "softbreak" || token.type === "hardbreak") {
      const end = raw.indexOf("\n", cursor);
      const before = end < 0 ? "" : raw.slice(cursor, end);
      // CommonMark: a lone newline inside a paragraph is a soft break and reads as a space; an alert title keeps its own line.
      const soft = token.type === "softbreak" && !(environment.alertType && /^\[![\w-]+\][+-]?[ \t]*$/.test(raw.slice(0, cursor)));
      append(meta(before) + (soft ? '<span class="md-newline md-softbreak">\n</span>' : '<span class="md-newline">\n</span><br />'));
      cursor = end < 0 ? cursor : end + 1;
      continue;
    }
    if (token.type === "code_inline") {
      const from = cursor,
        marker = token.markup;
      cursor += marker.length;
      const end = raw.indexOf(marker, cursor);
      if (end < 0) {
        append(escapeHtml(raw.slice(from)));
        cursor = raw.length;
        continue;
      }
      const body = raw.slice(cursor, end);
      append(
        `<span class="md-inline" data-mark="code" data-inline-from="${from}" data-inline-to="${end + marker.length}">${meta(marker)}<code>${table ? body.split("\\|").map(escapeHtml).join(meta("\\") + "|") : escapeHtml(body)}</code>${meta(marker)}</span>`,
      );
      cursor = end + marker.length;
      continue;
    }
    if (token.type === "image") {
      const from = cursor,
        start = raw.indexOf("]", from + 2),
        after = suffix(start);
      const attributes = typeof token.meta?.attributes === "string" ? token.meta.attributes : "";
      let end =
        start < 0 ? from + token.content.length : start + after.length;
      if (attributes && raw.startsWith(attributes, end)) end += attributes.length;
      const source = raw.slice(from, end);
      append(
        object(
          source,
          renderMarkdown(table ? source.replaceAll("\\|", "|") : source, documentId, { ...environment, standalone: raw.trim() === source }).replace(
            /^<p>|<\/p>\n?$/g,
            "",
          ),
          "image",
          from,
        ),
      );
      cursor = end;
      continue;
    }
    if (token.type.startsWith("math_inline")) {
      const from = cursor,
        marker = raw.startsWith("$$", from) ? "$$" : "$",
        end = raw.indexOf(marker, from + marker.length);
      if (end >= 0) {
        const source = raw.slice(from, end + marker.length);
        append(
          object(
            source,
            `<span class="mathjax-node" data-tex="${escapeHtml(token.content)}" data-display="${marker === "$$"}">${escapeHtml(token.content)}</span>`,
            "math",
            from,
          ),
        );
        cursor = end + marker.length;
      }
      continue;
    }
    if (token.nesting === 1) {
      const before =
        token.type === "link_open"
          ? raw[cursor] === "["
            ? "["
            : raw[cursor] === "<"
              ? "<"
              : ""
          : token.markup;
      const frame: Frame = {
        from: cursor,
        before,
        tag: token.tag,
        mark: token.tag,
        html: "",
        href:
          token.type === "link_open"
            ? String(token.attrGet("href") || "")
            : undefined,
        style: token.attrGet("style") ? String(token.attrGet("style")) : undefined,
      };
      stack.push(frame);
      cursor += before.length;
      continue;
    }
    if (token.nesting === -1 && stack.length > 1) {
      const frame = stack.pop()!,
        after =
          token.type === "link_close"
            ? frame.before
              ? suffix(cursor)
              : ""
            : token.markup;
      cursor += after.length;
      const href =
        frame.href !== undefined ? ` href="${escapeHtml(frame.href)}"` : "";
      const style = frame.style ? ` style="${escapeHtml(frame.style)}"` : "";
      append(
        `<span class="md-inline" data-mark="${frame.mark === "a" ? "link" : frame.mark}" data-inline-from="${frame.from}" data-inline-to="${cursor}">${meta(frame.before)}<${frame.tag}${href}${style}>${frame.html}</${frame.tag}>${meta(after)}</span>`,
      );
      continue;
    }
    append(text(token.content));
  }
  if (cursor < raw.length) append(escapeHtml(raw.slice(cursor)));
  while (stack.length > 1) {
    const frame = stack.pop()!;
    append(escapeHtml(frame.before) + frame.html);
  }
  return stack[0].html;
}
