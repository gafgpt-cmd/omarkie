// Glass tiles in Fold: every unit is a pane of ice drawn by CSS. A unit the stop hides takes its tile
// along; the nearest line still shown carries a small count of the tiles folded under it.
import type { Riders } from "./morph";

export function markHiddenTiles(units: readonly { root: HTMLElement }[]) {
  const counts = new Map<HTMLElement, number>();
  let shown: HTMLElement | undefined, leading = 0;
  for (const { root } of units) {
    if (root.classList.contains("fold-off")) {
      if (shown) counts.set(shown, (counts.get(shown) ?? 0) + 1);
      else leading += 1;
      continue;
    }
    // Tiles above the first shown line fold onto it.
    if (!shown && leading) counts.set(root, leading);
    shown = root;
  }
  for (const { root } of units) {
    const count = counts.get(root), next = count ? String(count) : undefined;
    if (root.dataset.tileHidden === next) continue;
    if (next) root.dataset.tileHidden = next;
    else delete root.dataset.tileHidden;
  }
}

export function clearHiddenTiles(units: readonly { root: HTMLElement }[]) {
  for (const { root } of units) if (root.dataset.tileHidden !== undefined) delete root.dataset.tileHidden;
}

// The markers follow every commit: rails paint first, then the counts settle on the shown lines.
export function tileRiders(riders: Riders, units: () => readonly { root: HTMLElement }[]): Riders {
  return {
    capture: () => riders.capture(),
    paint: () => { const glides = riders.paint(); markHiddenTiles(units()); return glides; },
  };
}
