// Resolve inline source page/slide citations (e.g. `[D8]`, `[N12-14]`) declared in YAML frontmatter `sources` / `fuentes`.
import { properties } from "./frontmatter.mjs";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const CODE_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/;
const CITATION_RE = /^\[([A-Za-z][A-Za-z0-9]{0,5})(\d{1,4}(?:[-–]\d{1,4})?)\]/;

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
  if (!value || value.includes("\0") || value.includes("\\") || SCHEME_RE.test(value) || value.startsWith("//") || value.startsWith("/")) {
    return null;
  }
  const bare = value.split(/[?#]/, 1)[0];
  if (!bare || bare.includes(":")) return null;
  if (base && !value.startsWith("./") && !value.startsWith("../")) {
    value = `${base}/${value}`;
  }
  return value.split("#", 1)[0];
}

export function extractSourceMap(markdown) {
  if (typeof markdown !== "string" || !markdown.trimStart().startsWith("---")) return {};
  let values;
  try {
    values = properties(markdown);
  } catch {
    return {};
  }
  const rawSources = values?.sources ?? values?.fuentes;
  if (!rawSources || typeof rawSources !== "object" || Array.isArray(rawSources)) return {};
  const base = normalizeBase(values?.base);
  const map = {};
  for (const [key, value] of Object.entries(rawSources)) {
    if (!CODE_KEY_RE.test(key)) continue;
    const raw = typeof value === "string" ? value : (value && typeof value === "object" ? (value.path ?? value.target ?? value.file) : null);
    const target = normalizeTarget(raw, base);
    if (target) map[key] = target;
  }
  return map;
}

export function parseCitationTag(input) {
  if (typeof input !== "string") return null;
  const match = CITATION_RE.exec(input);
  if (!match) return null;
  const after = input[match[0].length];
  // Never steal standard Markdown links `[D8](url)`, reference links `[D8][ref]`, or Pandoc spans `[D8]{.cls}`.
  if (after === "(" || after === "[" || after === "{") return null;
  const startPage = Number.parseInt(match[2].split(/[-–]/, 1)[0], 10);
  if (!Number.isFinite(startPage) || startPage < 1) return null;
  return {
    raw: match[0],
    code: match[1],
    pageSpec: match[2],
    page: startPage,
    label: `${match[1]}${match[2]}`,
  };
}

export function resolveSourceCitation(tag, sourceMap) {
  if (!tag || !sourceMap || typeof sourceMap !== "object") return null;
  if (!Object.hasOwn(sourceMap, tag.code)) return null;
  const file = sourceMap[tag.code];
  if (typeof file !== "string" || !file) return null;
  return {
    code: tag.code,
    page: tag.page,
    label: tag.label,
    target: `${file}#page=${tag.page}`,
  };
}
