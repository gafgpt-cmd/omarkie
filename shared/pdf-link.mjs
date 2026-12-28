// Pure parsing and zoom math for relative PDF and Office links (e.g. `slides/deck.pdf#page=8`, `deck.pptx#slide=4`).

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const PDF_RE = /\.pdf$/i;
const OFFICE_RE = /\.(?:pptx?|docx?|odp|odt)$/i;

export function parsePdfLink(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("\0") || SCHEME_RE.test(trimmed) || trimmed.startsWith("//")) return null;
  const hashAt = trimmed.indexOf("#");
  const withoutHash = hashAt >= 0 ? trimmed.slice(0, hashAt) : trimmed;
  const fragment = hashAt >= 0 ? trimmed.slice(hashAt + 1) : "";
  const queryAt = withoutHash.indexOf("?");
  const rawPath = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  if (!rawPath) return null;

  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (!decoded || decoded.startsWith("/") || decoded.includes("\\") || decoded.includes(":") || decoded.includes("\0")) {
    return null;
  }
  const kind = PDF_RE.test(decoded) ? "pdf" : OFFICE_RE.test(decoded) ? "office" : null;
  if (!kind) return null;

  let page = 1;
  if (fragment) {
    let decodedFrag = fragment;
    try {
      decodedFrag = decodeURIComponent(fragment);
    } catch {
      /* keep raw fragment */
    }
    const pageMatch = /(?:^|&)(?:page|slide|p)=(\d+)(?:&|$)/i.exec(decodedFrag) ?? /^(\d+)$/.exec(decodedFrag);
    if (pageMatch) {
      const parsed = Number.parseInt(pageMatch[1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) page = parsed;
    }
  }

  return { path: decoded, page, kind };
}

export const PDF_ZOOM_MIN = 0.5;
export const PDF_ZOOM_MAX = 4.0;
export const PDF_ZOOM_DEFAULT = 1.0;

export function clampPdfZoom(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return PDF_ZOOM_DEFAULT;
  return Math.round(Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value)) * 100) / 100;
}

export function stepPdfZoom(current, direction) {
  const base = clampPdfZoom(current);
  if (direction === "reset") return PDF_ZOOM_DEFAULT;
  if (direction === "in") return clampPdfZoom(base * 1.2);
  if (direction === "out") return clampPdfZoom(base / 1.2);
  return base;
}
