// Marks on the glass: the built-in sticker sheet and arrow ends.
// Shared by the renderer, the storage service and omarkie-axi so one vocabulary decides what exists.
import { validAnchor } from "./glass-core.mjs";

// Drawn in-repo as SVG paths (no third-party sticker pack, no network); emoji use the system font.
export const stickerIds = [
  "star", "check", "cross", "warning", "question", "heart",
  "number-1", "number-2", "number-3", "number-4", "number-5", "number-6", "number-7", "number-8", "number-9",
  "smile", "cool", "think", "fire", "bulb", "thumbs-up",
];
export const stickerLayer = "notes";
// A custom sticker travels in the journal as a data URL; small enough to stay one journal line.
export const customStickerBytes = 300_000;
const imageType = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

export const arrowStyles = ["straight", "curved", "u", "c"];
export const arrowColors = ["ink", "red", "blue", "green"];
export const arrowHeads = ["solid", "open", "none"];

export function validStickerImage(value) {
  return typeof value === "string" && value.length <= customStickerBytes && imageType.test(value);
}

// An arrow end is a page element (by id, with its landmarks) or another magnet.
// `at` pins the end inside its box (0..1 of width and height); `word` pins it to one word of the element,
// `at` then being the spot inside that word. Ends without either keep the old edge-to-edge route.
export function validArrowEnd(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.some(key => !["kind", "element", "anchor", "magnet", "at", "word"].includes(key))) return false;
  if (value.at !== undefined && !validArrowSpot(value.at)) return false;
  if (value.kind === "element")
    return typeof value.element === "string" && value.element.length > 0 && value.element.length <= 96 && validAnchor(value.anchor)
      && (value.word === undefined || validArrowWord(value.word));
  if (value.kind === "magnet")
    return value.word === undefined && typeof value.magnet === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value.magnet);
  return false;
}

function validArrowSpot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 2 && [value.x, value.y].every(part => typeof part === "number" && Number.isFinite(part) && part >= 0 && part <= 1);
}

function validArrowWord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.some(key => !["exact", "prefix", "index"].includes(key))) return false;
  return typeof value.exact === "string" && value.exact.length > 0 && value.exact.length <= 80
    && typeof value.prefix === "string" && value.prefix.length <= 40
    && Number.isInteger(value.index) && value.index >= 0 && value.index <= 10_000_000;
}

// Two ends are the same when they pin the same box at the same word or spot.
export function arrowEndKey(end) {
  const base = end.kind === "element" ? `element:${end.element}` : `magnet:${end.magnet}`;
  if (end.word) return `${base}:word:${end.word.index}`;
  if (end.at) return `${base}:at:${end.at.x.toFixed(3)},${end.at.y.toFixed(3)}`;
  return base;
}

// A bend point sits at `t` along the from-to line and `n` across it, both as parts of that line's length,
// so it follows its ends through reflow. Depth is how far a U dips or a C stands off, in px; the sign picks the side.
export const arrowBendLimit = 8;
export const arrowDepthLimit = 400;

export function validArrowBends(value) {
  return Array.isArray(value) && value.length <= arrowBendLimit && value.every(bend =>
    bend && typeof bend === "object" && !Array.isArray(bend) && Object.keys(bend).length === 2
    && [bend.t, bend.n].every(part => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 4));
}

export function validArrowDepth(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= arrowDepthLimit;
}
