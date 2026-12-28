import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";

export interface GraphNote { token: string; relative: string; aliases: string[]; tags: string[] }
/** Two places in the note list, lower first. */
export type GraphLink = [number, number];
export interface Graph { notes: GraphNote[]; links: GraphLink[] }
interface Indexed {
  notes: GraphNote[];
  edges: { source: { relative: string }; ref: { image: boolean }; candidates: { relative: string }[] }[];
}

/** Every note once, and one link per pair of notes that mention each other. A link with several possible targets joins nothing. */
export function graphOf(index: Indexed): Graph {
  const notes = index.notes.map(({ token, relative, aliases, tags }) => ({ token, relative, aliases, tags }));
  const at = new Map(notes.map((note, place) => [note.relative, place])), seen = new Set<number>(), links: GraphLink[] = [];
  for (const { source, ref, candidates } of index.edges) {
    if (ref.image || candidates.length !== 1) continue;
    const from = at.get(source.relative), to = at.get(candidates[0].relative);
    if (from === undefined || to === undefined || from === to) continue;
    const low = Math.min(from, to), high = Math.max(from, to), pair = low * notes.length + high;
    if (seen.has(pair)) continue;
    seen.add(pair); links.push([low, high]);
  }
  return { notes, links };
}

export function neighbours({ notes, links }: Graph): number[][] {
  const near: number[][] = notes.map(() => []);
  for (const [from, to] of links) { near[from].push(to); near[to].push(from); }
  return near;
}

/** The notes at most `steps` links away from `origin`, itself included, in list order. */
export function around(near: number[][], origin: number, steps: number): number[] {
  const found = new Set([origin]);
  let edge = [origin];
  for (let step = 0; step < steps && edge.length; step++) edge = edge.flatMap(note => near[note].filter(next => !found.has(next) && found.add(next)));
  return [...found].sort((a, b) => a - b);
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Tests a note against every word of the filter: its path, aliases and tags. A word that starts with # looks at tags only. */
export function filterOf(query: string): (note: GraphNote) => boolean {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return note => {
    if (!words.length) return true;
    const tags = note.tags.map(tag => "#" + plain(tag)), text = [note.relative, ...note.aliases].map(plain).concat(tags).join("\n");
    return words.every(word => word.startsWith("#") ? tags.some(tag => tag.startsWith(word)) : text.includes(word));
  };
}

/** Settles `count` notes step by step. The same notes and links always end in the same places. */
export function arrangement(count: number, links: GraphLink[]) {
  // A step costs about n log n: a large vault gets fewer, so it settles in seconds.
  const steps = Math.max(60, Math.round(300 * Math.min(1, Math.sqrt(500 / Math.max(1, count)))));
  const nodes: SimulationNodeDatum[] = Array.from({ length: count }, () => ({}));
  const simulation = forceSimulation(nodes)
    .alphaDecay(1 - 0.001 ** (1 / steps))
    .force("link", forceLink(links.map(([source, target]) => ({ source, target }))).distance(40))
    .force("charge", forceManyBody().strength(-70).distanceMax(700))
    .force("x", forceX().strength(0.06))
    .force("y", forceY().strength(0.09))
    .stop();
  let left = steps;
  return {
    step() { simulation.tick(); return --left > 0; },
    /** x and y of each note, one after the other. */
    places: () => Float32Array.from(nodes.flatMap(node => [node.x!, node.y!])),
  };
}

export type Dot = [x: number, y: number, radius: number];
/** `spots` are the left end and middle height of each position the name may take, best first. */
export interface Label { place: number; width: number; spots: [x: number, y: number][] }
/** Finds each name, in the given order, a spot clear of the names already kept and of the dots. The first `sure` names may cover a dot when no spot is clear. */
export function clearLabels(names: Label[], dots: Dot[], height: number, limit: number, sure: number): { place: number; x: number; y: number }[] {
  const kept: { place: number; x: number; y: number; width: number }[] = [];
  for (const [rank, { place, width, spots }] of names.entries()) {
    if (kept.length === limit) break;
    const free = spots.filter(([x, y]) => kept.every(other => x + width + 6 <= other.x || other.x + other.width + 6 <= x || Math.abs(y - other.y) >= height));
    const spot = free.find(([x, y]) => dots.every(([left, top, radius]) => left + radius <= x || left - radius >= x + width || Math.abs(y - top) >= height / 2 + radius)) ?? (rank < sure ? free[0] : undefined);
    if (spot) kept.push({ place, x: spot[0], y: spot[1], width });
  }
  return kept;
}
