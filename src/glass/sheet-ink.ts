import type { SheetStroke } from "../../shared/glass-clips.mjs";

interface Box { left: number; top: number; width: number; height: number }
interface Spot { x: number; y: number }

const units = (box: Box, { x, y }: Spot): [number, number] => [
  Math.max(0, Math.min(1000, (x - box.left) / box.width * 1000)), Math.max(0, Math.min(1000, (y - box.top) / box.height * 1000))];

// A page keeps ink in 0-1000 units on both axes and draws it twice as wide as its saved size.
export function sheetStrokeOf(box: Box, ink: { color: string; size: number }, spots: readonly Spot[]): SheetStroke | undefined {
  if (!(box.width > 0 && box.height > 0)) return undefined;
  const points: [number, number][] = [];
  for (const spot of spots) {
    const point = units(box, spot), last = points.at(-1);
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) >= 1.5) points.push(point);
  }
  if (points.length < 2) return undefined;
  const size = ink.size / Math.sqrt(box.width * box.height) * 1000 / 2;
  return { color: ink.color, size: Math.max(0.5, Math.min(24, size)), points };
}

// Returns the strokes left after a touch at `spot`, or undefined when nothing was touched.
export function eraseSheetInk(strokes: readonly SheetStroke[], box: Box, spot: Spot, radius: number, mode: "bite" | "stroke"): SheetStroke[] | undefined {
  if (!(box.width > 0 && box.height > 0)) return undefined;
  const px = ([x, y]: readonly [number, number]): Spot => ({ x: box.left + x / 1000 * box.width, y: box.top + y / 1000 * box.height });
  const scale = Math.sqrt(box.width * box.height) / 1000;
  let changed = false;
  const left = strokes.flatMap(stroke => {
    const reach = radius + stroke.size * scale;
    // Two saved points can lie further apart than the eraser is wide, so the line is cut at even steps, not only at its points.
    const line = stroke.points.flatMap((point, index): { point: [number, number]; own: boolean }[] => {
      const before = stroke.points[index - 1];
      if (!before) return [{ point, own: true }];
      const a = px(before), b = px(point);
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (radius / 2)));
      return Array.from({ length: steps }, (_, step) => {
        const part = (step + 1) / steps;
        return { point: [before[0] + (point[0] - before[0]) * part, before[1] + (point[1] - before[1]) * part], own: step === steps - 1 };
      });
    });
    const touched = line.map(({ point }) => { const at = px(point); return Math.hypot(at.x - spot.x, at.y - spot.y) <= reach; });
    if (!touched.includes(true)) return [stroke];
    changed = true;
    if (mode === "stroke") return [];
    const parts: SheetStroke[] = [];
    let run: typeof line = [];
    // Of the steps only a cut end is kept: the page has a limit on points.
    const close = () => {
      if (run.length > 1) parts.push({ ...stroke, points: run.filter((step, index) => step.own || !index || index === run.length - 1).map(step => step.point) });
      run = [];
    };
    line.forEach((point, index) => { if (touched[index]) close(); else run.push(point); });
    close();
    return parts;
  });
  return changed ? left : undefined;
}
