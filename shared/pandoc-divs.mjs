// Pure parsing and tone classification for Pandoc/Quarto fenced divs (`::: class ... :::`)
// and bracketed spans (`[text]{.class}`).

const CLASS_TOKEN_RE = /^[A-Za-z][A-Za-z0-9_-]{0,48}$/;
const OPEN_FENCE_RE = /^(:{3,})[ \t]*(?:\{([^{}\n]+)\}|([A-Za-z][A-Za-z0-9_-]{0,48}))[ \t]*$/;
const CLOSE_FENCE_RE = /^(:{3,})[ \t]*$/;

const TONE_MAP = {
  note: "info",
  info: "info",
  leyenda: "info",
  hoy: "info",
  summary: "info",
  abstract: "info",
  tip: "tip",
  hint: "tip",
  mio: "tip",
  success: "tip",
  warning: "warning",
  caution: "warning",
  ojo: "warning",
  important: "warning",
  exa: "warning",
  danger: "danger",
  error: "danger",
  caso: "example",
  example: "example",
  quote: "neutral",
  "callout-note": "info",
  "callout-tip": "tip",
  "callout-warning": "warning",
  "callout-caution": "warning",
  "callout-important": "danger",
};

export function parsePandocClasses(rawAttr) {
  if (typeof rawAttr !== "string") return [];
  const classes = [];
  for (const token of rawAttr.trim().split(/\s+/)) {
    if (!token.startsWith(".")) continue;
    const name = token.slice(1);
    if (CLASS_TOKEN_RE.test(name) && !classes.includes(name)) classes.push(name);
  }
  return classes;
}

export function parsePandocDivOpen(line) {
  if (typeof line !== "string") return null;
  const match = OPEN_FENCE_RE.exec(line);
  if (!match) return null;
  const colons = match[1].length;
  const classes = match[2] ? parsePandocClasses(match[2]) : [match[3]];
  if (!classes.length) return null;
  return { colons, classes };
}

export function parsePandocDivClose(line, minColons = 3) {
  if (typeof line !== "string") return false;
  const match = CLOSE_FENCE_RE.exec(line);
  return Boolean(match && match[1].length >= minColons);
}

export function pandocDivTone(classes) {
  if (!Array.isArray(classes)) return "neutral";
  for (const name of classes) {
    const key = String(name).toLowerCase();
    if (Object.hasOwn(TONE_MAP, key)) return TONE_MAP[key];
    if (key.startsWith("tag-")) {
      const suffix = key.slice(4);
      if (Object.hasOwn(TONE_MAP, suffix)) return TONE_MAP[suffix];
    }
  }
  return "neutral";
}
