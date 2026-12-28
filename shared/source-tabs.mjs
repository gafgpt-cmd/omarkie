// Parse optional frontmatter `sources` / `fuentes` declarations into 1-click source tabs.
import { properties } from "./frontmatter.mjs";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const WIKILINK_RE = /^\[\[([^\]]+)\]\]$/;
const MARKDOWN_RE = /\.(?:md|markdown|mdown)$/i;
const PDF_RE = /\.pdf$/i;
const OFFICE_RE = /\.(?:pptx?|docx?|odp|odt)$/i;
const VIDEO_RE = /\.(?:mp4|webm|mkv|mov|m4v|mp3|wav|m4a|ogg)$/i;

function classifyKind(target) {
  const bare = target.split(/[?#]/, 1)[0];
  if (MARKDOWN_RE.test(bare)) return "markdown";
  if (PDF_RE.test(bare)) return "pdf";
  if (OFFICE_RE.test(bare)) return "office";
  if (VIDEO_RE.test(bare)) return "video";
  return "file";
}

function defaultLabel(target) {
  const bare = target.split(/[?#]/, 1)[0];
  const base = bare.split("/").filter(Boolean).at(-1) ?? bare;
  return base.replace(/\.[^.]+$/, "") || base;
}

function normalizeBase(raw) {
  if (typeof raw !== "string") return "";
  const value = raw.trim().replace(/\/+$/, "");
  if (!value || value.includes("\0") || value.includes("\\") || value.includes(":") || value.startsWith("/") || SCHEME_RE.test(value)) {
    return "";
  }
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return "";
  return parts.join("/");
}

function normalizeTarget(raw, base = "") {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  let alias = "";
  const wiki = WIKILINK_RE.exec(value);
  if (wiki) {
    const [dest, label] = wiki[1].split("|", 2);
    value = (dest ?? "").trim();
    alias = (label ?? "").trim();
  }
  if (!value || value.includes("\0") || value.includes("\\") || SCHEME_RE.test(value) || value.startsWith("//") || value.startsWith("/")) {
    return null;
  }
  const bare = value.split(/[?#]/, 1)[0];
  if (!bare || bare.includes(":")) return null;
  if (base && !value.startsWith("./") && !value.startsWith("../")) {
    value = `${base}/${value}`;
  }
  return { target: value, alias };
}

export function extractSourceTabs(markdown) {
  if (typeof markdown !== "string" || !markdown.trimStart().startsWith("---")) return [];
  let values;
  try {
    values = properties(markdown);
  } catch {
    return [];
  }
  const rawSources = values?.sources ?? values?.fuentes;
  if (!rawSources) return [];
  const base = normalizeBase(values?.base);

  const entries = [];
  if (Array.isArray(rawSources)) {
    for (const item of rawSources) {
      if (typeof item === "string") {
        entries.push({ label: "", raw: item });
      } else if (item && typeof item === "object" && !Array.isArray(item)) {
        const raw = item.path ?? item.target ?? item.file ?? item.url;
        const label = typeof item.label === "string" ? item.label : typeof item.title === "string" ? item.title : typeof item.name === "string" ? item.name : "";
        entries.push({ label, raw });
      }
    }
  } else if (typeof rawSources === "object") {
    for (const [key, value] of Object.entries(rawSources)) {
      if (typeof value === "string") {
        entries.push({ label: key, raw: value });
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        const raw = value.path ?? value.target ?? value.file ?? value.url;
        const label = typeof value.label === "string" && value.label.trim() ? value.label : key;
        entries.push({ label, raw });
      }
    }
  }

  const seen = new Set();
  const result = [];
  for (const entry of entries) {
    const normalized = normalizeTarget(entry.raw, base);
    if (!normalized) continue;
    if (seen.has(normalized.target)) continue;
    seen.add(normalized.target);
    const label = entry.label.trim() || normalized.alias || defaultLabel(normalized.target);
    result.push({
      key: `${result.length}:${normalized.target}`,
      label,
      target: normalized.target,
      kind: classifyKind(normalized.target),
    });
  }
  return result;
}

// Resolve a relative target path against the current note's vault-relative path (returns null if it escapes the vault).
export function resolveVaultRelative(currentNoteRelative, target) {
  if (typeof target !== "string") return null;
  const bare = target.split(/[?#]/, 1)[0].trim();
  if (!bare || bare.startsWith("/") || bare.includes("\\") || bare.includes("\0") || SCHEME_RE.test(bare)) return null;
  const baseParts = typeof currentNoteRelative === "string" && currentNoteRelative
    ? currentNoteRelative.replaceAll("\\", "/").split("/").slice(0, -1).filter(Boolean)
    : [];
  const stack = [...baseParts];
  for (const segment of bare.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!stack.length) return null;
      stack.pop();
    } else {
      stack.push(segment);
    }
  }
  return stack.length ? stack.join("/") : null;
}
