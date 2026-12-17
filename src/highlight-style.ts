import { highlightHex, highlightKey } from "../shared/highlight-colours.mjs";

// One fill for every highlight surface. --highlight-strength is lighter in dark themes so the ink stays readable;
// yellow is the brightest preset, so dark themes scale it down further with --highlight-yellow-scale.
export function highlightFill(colour: unknown) {
  const strength = highlightKey(colour) === "yellow" ? "calc(var(--highlight-strength, 50%) * var(--highlight-yellow-scale, 1))" : "var(--highlight-strength, 50%)";
  return `color-mix(in srgb, ${highlightHex(colour)} ${strength}, transparent)`;
}

const ruled = new Set<string>();
let sheet: CSSStyleSheet | null = null;

/** The CSS custom highlight name for this colour under `prefix`, with its ::highlight rule in place. */
function highlightName(prefix: string, colour: unknown) {
  const name = `${prefix}-${highlightKey(colour)}`;
  if (!ruled.has(name)) {
    if (!sheet) {
      const style = document.createElement("style");
      style.dataset.highlightColours = "";
      document.head.append(style);
      sheet = style.sheet;
    }
    sheet?.insertRule(`::highlight(${name}) { background-color: ${highlightFill(colour)}; }`, sheet.cssRules.length);
    ruled.add(name);
  }
  return name;
}

/** Sets one registry entry per colour under `prefix` and drops the ones no longer painted. */
export function paintHighlights(prefix: string, ranges: ReadonlyMap<string, readonly Range[]>, painted: Set<string>) {
  if (!globalThis.Highlight || !CSS.highlights) return;
  // "amber" and "orange" paint the same: one entry, or the second would replace the first.
  const byName = new Map<string, Range[]>();
  for (const [colour, list] of ranges) if (list.length) {
    const name = highlightName(prefix, colour);
    byName.set(name, [...byName.get(name) ?? [], ...list]);
  }
  for (const [name, list] of byName) CSS.highlights.set(name, new Highlight(...list));
  for (const name of painted) if (!byName.has(name)) CSS.highlights.delete(name);
  painted.clear();
  for (const name of byName.keys()) painted.add(name);
}
