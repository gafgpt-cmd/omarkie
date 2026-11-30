import { NUMBER_GAP } from "../../../shared/fold-check.mjs";
import type { EstudioSheet, Evidence } from "../../../shared/fold-format.mjs";

type Flow = EstudioSheet["flujo"][number];
interface Branch { to: string; label: string }
interface Step { node: Flow["nodes"][number]; branches: Branch[]; incoming: string[] }
export interface EstudioCaseRun { flow: number; version: string; at: string; choice?: string }
// Where Estudio resumes after a jump to the editor: the pane's scroll, the cell that jumped and the case playing.
export interface EstudioCaseResume { scrollTop: number; fact?: string; run?: EstudioCaseRun }
export interface EstudioCaseGraph { start: string; steps: ReadonlyMap<string, Step>; version: string }

export function estudioCase(flow: Flow, grounded: (entry: Evidence) => boolean): EstudioCaseGraph | null {
  const steps = new Map<string, Step>();
  for (const node of flow.nodes) {
    if (!node.text.trim() || node.text.includes(NUMBER_GAP) || !node.evidence.some(grounded) || steps.has(node.id)) return null;
    steps.set(node.id, { node, branches: [], incoming: [] });
  }
  for (const edge of flow.edges) {
    const from = steps.get(edge.from), to = steps.get(edge.to), label = edge.label?.trim() ?? "";
    if (!from || !to || from === to || label.includes(NUMBER_GAP) || from.branches.some(branch => branch.to === edge.to)) return null;
    from.branches.push({ to: edge.to, label });
    to.incoming.push(edge.from);
  }
  const entries: string[] = [], destinations: string[] = [];
  for (const [id, { branches, incoming }] of steps) {
    if (!incoming.length) entries.push(id);
    if (!branches.length) destinations.push(id);
    if (branches.length > 1) {
      const labels = new Set(branches.map(branch => branch.label.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ")));
      if (labels.has("") || labels.size !== branches.length) return null;
    }
  }
  if (entries.length !== 1 || !destinations.length || !flow.edges.length) return null;

  function reach(start: string[], reverse: boolean) {
    const seen = new Set(start);
    for (const id of seen) {
      const step = steps.get(id)!;
      if (reverse) for (const prior of step.incoming) seen.add(prior);
      else for (const branch of step.branches) seen.add(branch.to);
    }
    return seen.size;
  }
  // Reassessment can loop, but no choice should strand the learner in one.
  if (reach(entries, false) !== steps.size || reach(destinations, true) !== steps.size) return null;
  return { start: entries[0], steps, version: JSON.stringify(flow) };
}
