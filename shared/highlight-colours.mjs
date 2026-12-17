// Highlight colours: eight presets one click away, or any #rrggbb from the picker.
// Keys 1-4 keep their old slots: yellow takes amber's, then blue, pink (was rose), green.
// Stored marks keep the value they were made with; the four first colours still read, mapped to their nearest preset.
// shared/reading-core.cjs runs in an isolated context and repeats `storedHighlightColour`; a test keeps the two equal.

export const highlightPresets = Object.freeze([
  { id: "yellow", hex: "#ffe14d" },
  { id: "blue", hex: "#5aa9f5" },
  { id: "pink", hex: "#f77fbe" },
  { id: "green", hex: "#5fd068" },
  { id: "orange", hex: "#ffa23e" },
  { id: "purple", hex: "#b48cf2" },
  { id: "red", hex: "#f2645a" },
  { id: "gray", hex: "#a3a8ae" },
].map(preset => Object.freeze(preset)));

export const legacyHighlightColours = Object.freeze({ amber: "orange", rose: "pink" });
export const defaultHighlightColour = "yellow";
export const maxCustomHighlights = 8;

const presetHex = new Map(highlightPresets.map(preset => [preset.id, preset.hex]));
const hexPattern = /^#[0-9a-f]{6}$/i;

/** A preset id, `#rrggbb`, or null. Accepts `#rgb` and a missing `#` from typed input. */
export function parseHexColour(value) {
  if (typeof value !== "string") return null;
  let text = value.trim().toLowerCase();
  if (!text.startsWith("#")) text = `#${text}`;
  if (/^#[0-9a-f]{3}$/.test(text)) text = `#${[...text.slice(1)].map(digit => digit + digit).join("")}`;
  return hexPattern.test(text) ? text : null;
}

/** The value a mark stores: a preset id, an old colour name, or lowercase `#rrggbb`; null when it is none of these. */
export function storedHighlightColour(value) {
  if (typeof value !== "string") return null;
  if (presetHex.has(value) || Object.hasOwn(legacyHighlightColours, value)) return value;
  return hexPattern.test(value) ? value.toLowerCase() : null;
}

/** The preset id or `#rrggbb` a stored value paints with; unknown values paint as the default. */
export function highlightColour(value) {
  const stored = storedHighlightColour(value);
  if (!stored) return defaultHighlightColour;
  return legacyHighlightColours[stored] ?? stored;
}

export function highlightHex(value) {
  const colour = highlightColour(value);
  return presetHex.get(colour) ?? colour;
}

/** A name safe for CSS idents and custom highlight registries: the preset id, or `c` + six hex digits. */
export function highlightKey(value) {
  const colour = highlightColour(value);
  return presetHex.has(colour) ? colour : `c${colour.slice(1)}`;
}

/** Most recent first, unique, capped. */
export function rememberHighlight(list, value) {
  const hex = parseHexColour(value);
  const kept = (Array.isArray(list) ? list : []).map(parseHexColour).filter(Boolean);
  if (!hex) return [...new Set(kept)].slice(0, maxCustomHighlights);
  return [...new Set([hex, ...kept])].slice(0, maxCustomHighlights);
}
