// Reading the links of thousands of notes and settling them takes seconds: neither may hold up the window.
import { referenceIndex } from "../../shared/references.mjs";
import type { VaultNote } from "../types";
import type { Preferences } from "../preferences";
import { arrangement, graphOf, type Graph } from "../vaultGraph";

export type GraphRequest =
  | { kind: "read"; notes: VaultNote[]; syntax: Partial<Preferences> }
  /** `members` null settles every note. */
  | { kind: "arrange"; id: number; members: number[] | null };
/** `places` holds x and y for every note of the vault; NaN for one outside `members`. */
export type GraphAnswer = { kind: "graph"; graph: Graph } | { kind: "places"; id: number; places: Float32Array; settled: boolean };

const answer = (message: GraphAnswer) => postMessage(message);
let graph: Graph = { notes: [], links: [] }, latest = 0, whole: Float32Array | null = null;

async function arrange(id: number, members: number[] | null) {
  if (!members && whole) return answer({ kind: "places", id, places: whole, settled: true });
  const local = members && new Map(members.map((note, at) => [note, at]));
  const links = local ? graph.links.filter(([from, to]) => local.has(from) && local.has(to)).map(([from, to]): [number, number] => [local.get(from)!, local.get(to)!]) : graph.links;
  const work = arrangement(members ? members.length : graph.notes.length, links);
  const spread = () => {
    const settled = work.places();
    if (!members) return settled;
    const places = new Float32Array(graph.notes.length * 2).fill(NaN);
    members.forEach((note, at) => { places[note * 2] = settled[at * 2]; places[note * 2 + 1] = settled[at * 2 + 1]; });
    return places;
  };
  let shown = performance.now();
  while (work.step()) {
    if (performance.now() - shown < 120) continue;
    answer({ kind: "places", id, places: spread(), settled: false });
    // A newer request waits in the queue: let it in.
    await new Promise(resolve => setTimeout(resolve));
    if (id !== latest) return;
    shown = performance.now();
  }
  const places = spread();
  if (!members) whole = places;
  answer({ kind: "places", id, places, settled: true });
}

self.onmessage = ({ data }: MessageEvent<GraphRequest>) => {
  if (data.kind === "read") {
    graph = graphOf(referenceIndex({ notes: data.notes, assets: [], truncated: false }, data.syntax));
    answer({ kind: "graph", graph });
  } else {
    latest = data.id;
    void arrange(data.id, data.members);
  }
};
