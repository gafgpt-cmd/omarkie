import { select } from "d3-selection";
import { zoom, zoomIdentity, zoomTransform, type D3ZoomEvent } from "d3-zoom";
import { clearLabels, type Dot, type Graph, type Label } from "../vaultGraph";

export interface GraphScene { graph: Graph; near: number[][]; shown: number[]; places: Float32Array; current: number }
const nameOf = (relative: string) => {
  const name = Array.from(relative.split("/").at(-1)!.replace(/\.(md|markdown|mdown)$/i, ""));
  return name.length > 40 ? name.slice(0, 39).join("") + "…" : name.join("");
};
const font = 12;
// The zoom buttons lie over this corner of the canvas and would cut a name in half.
const corner = { width: 44, height: 128 };

/** Draws the graph on a canvas and owns its pan, zoom, hover and clicks. */
export function graphView(canvas: HTMLCanvasElement, open: (place: number) => void) {
  const context = canvas.getContext("2d")!, target = select(canvas);
  let scene: GraphScene | null = null, hovered = -1, moved = false, frame = 0, width = 0, height = 0;
  const at = (place: number) => zoomTransform(canvas).apply([scene!.places[place * 2], scene!.places[place * 2 + 1]]);
  const radius = (place: number) => Math.min(9, 3 + Math.sqrt(scene!.near[place].length)) * Math.min(1.6, Math.max(0.55, Math.sqrt(zoomTransform(canvas).k)));
  const placed = () => scene ? scene.shown.filter(place => !Number.isNaN(scene!.places[place * 2])) : [];

  function draw() {
    frame = 0;
    const ratio = window.devicePixelRatio, style = getComputedStyle(canvas), colour = (name: string) => style.getPropertyValue(name).trim();
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!scene) return;
    const { graph, near, current } = scene, notes = placed(), visible = new Set(notes), focus = visible.has(hovered) ? new Set([hovered, ...near[hovered]]) : null;
    const ink = colour("--ink"), accent = colour("--accent"), paper = colour("--paper");
    const lines = (wanted: (from: number, to: number) => boolean, stroke: string, alpha: number) => {
      context.beginPath();
      for (const [from, to] of graph.links) if (visible.has(from) && visible.has(to) && wanted(from, to)) { context.moveTo(...at(from)); context.lineTo(...at(to)); }
      context.strokeStyle = stroke; context.globalAlpha = alpha; context.lineWidth = 1; context.stroke();
    };
    lines((from, to) => from !== hovered && to !== hovered, ink, focus ? 0.07 : 0.22);
    if (focus) lines((from, to) => from === hovered || to === hovered, accent, 0.9);
    const dots: Dot[] = [];
    for (const place of notes) {
      const [x, y] = at(place), size = radius(place);
      if (x < -size || y < -size || x > width + size || y > height + size) continue;
      dots.push([x, y, size]);
      context.globalAlpha = focus && !focus.has(place) ? 0.2 : 1;
      context.fillStyle = place === current || place === hovered ? accent : ink;
      context.beginPath(); context.arc(x, y, place === current ? size + 2 : size, 0, Math.PI * 2); context.fill();
      if (place === current) { context.strokeStyle = accent; context.lineWidth = 1.5; context.beginPath(); context.arc(x, y, size + 5, 0, Math.PI * 2); context.stroke(); }
    }
    // The hovered note shows its whole path; then the open note, then the most linked ones, wherever a name still fits.
    context.font = `${font}px ${style.fontFamily}`; context.textBaseline = "middle"; context.lineJoin = "round";
    const text = (place: number) => place === hovered ? graph.notes[place].relative : nameOf(graph.notes[place].relative);
    const rank = (place: number) => place === hovered ? Infinity : place === current ? Number.MAX_VALUE : near[place].length;
    const names: Label[] = [];
    for (const place of notes.filter(note => !focus || focus.has(note)).sort((a, b) => rank(b) - rank(a))) {
      if (names.length === 400) break;
      const [x, y] = at(place), gap = radius(place) + (place === current ? 9 : 5), wide = context.measureText(text(place)).width;
      if (x < 0 || y < 0 || x > width || y > height) continue;
      const above = radius(place) + font / 2 + (place === current ? 9 : 4), middle = x - wide / 2;
      const spots: Label["spots"] = [[x + gap, y], [x - gap - wide, y], [middle, y - above], [middle, y + above]];
      const inside = spots.filter(([left, top]) => left >= 0 && left + wide <= width - (top > height - corner.height ? corner.width : 0) && top >= font / 2 && top <= height - font / 2);
      names.push({ place, width: wide, spots: inside.length || place !== hovered ? inside : [[Math.max(4, width - wide - 4), y]] });
    }
    // Few notes all get their name, even over a dot; in a crowd only the first ones may cover one.
    const sure = names.length <= 60 ? names.length : 12;
    for (const { place, x, y } of clearLabels(names, dots, font + 4, 70, sure)) {
      context.globalAlpha = 1; context.strokeStyle = paper; context.lineWidth = 4; context.strokeText(text(place), x, y);
      context.fillStyle = ink; context.fillText(text(place), x, y);
    }
    context.globalAlpha = 1;
  }
  const redraw = () => { frame ||= requestAnimationFrame(draw); };

  const behaviour = zoom<HTMLCanvasElement, unknown>().scaleExtent([0.01, 8]).on("zoom", (event: D3ZoomEvent<HTMLCanvasElement, unknown>) => {
    if (event.sourceEvent) moved = true;
    redraw();
  });
  // A double click would zoom before the first click opens the note.
  target.call(behaviour).on("dblclick.zoom", null);

  function fit() {
    moved = false;
    const notes = placed();
    if (!notes.length || !width || !height) return redraw();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const place of notes) {
      const x = scene!.places[place * 2], y = scene!.places[place * 2 + 1];
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const scale = Math.min(1.5, (width - 140) / Math.max(1, right - left), (height - 60) / Math.max(1, bottom - top));
    target.call(behaviour.transform, zoomIdentity.translate(width / 2, height / 2).scale(Math.max(0.01, scale)).translate(-(left + right) / 2, -(top + bottom) / 2));
  }
  const magnify = (factor: number) => { moved = true; target.call(behaviour.scaleBy, factor); };
  const pan = (x: number, y: number) => { moved = true; target.call(behaviour.translateBy, x / zoomTransform(canvas).k, y / zoomTransform(canvas).k); };

  function under(event: MouseEvent) {
    let found = -1, best = Infinity;
    for (const place of placed()) {
      const [x, y] = at(place), distance = Math.hypot(x - event.offsetX, y - event.offsetY);
      if (distance < best && distance <= Math.max(10, radius(place) + 4)) { best = distance; found = place; }
    }
    return found;
  }
  const hover = (place: number) => { if (place !== hovered) { hovered = place; canvas.style.cursor = place < 0 ? "" : "pointer"; redraw(); } };
  const keys: Record<string, () => void> = {
    ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60),
    "+": () => magnify(1.4), "=": () => magnify(1.4), "-": () => magnify(1 / 1.4), "0": fit,
  };
  target.on("mousemove.graph", (event: MouseEvent) => hover(event.buttons ? -1 : under(event))).on("mouseleave.graph", () => hover(-1))
    .on("click.graph", (event: MouseEvent) => { const place = under(event); if (place >= 0) open(place); })
    .on("keydown.graph", (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !keys[event.key]) return;
      event.preventDefault(); keys[event.key]();
    });
  const sizes = new ResizeObserver(() => {
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (moved) redraw(); else fit();
  });
  sizes.observe(canvas);

  return {
    /** `refit` brings the whole scene into view even after the reader moved it. */
    show(next: GraphScene, refit: boolean) { scene = next; if (refit || !moved) fit(); else redraw(); },
    fit, zoomIn: () => magnify(1.4), zoomOut: () => magnify(1 / 1.4),
    destroy() { sizes.disconnect(); cancelAnimationFrame(frame); target.on(".zoom", null).on(".graph", null); },
  };
}
