import assert from "node:assert/strict";
import { test } from "node:test";
import { estudioCase } from "../src/components/fold/estudio-case.ts";

const node = id => ({ id, text: `Step ${id}`, evidence: [{ elementId: id, quote: `Sentence ${id}`, start: 0, end: 10 }] });
const edge = (from, to, label) => ({ from, to, label });
const flow = (nodes, edges) => ({ title: "Case", nodes: nodes.map(node), edges });
const build = (nodes, edges, grounded = () => true) => estudioCase(flow(nodes, edges), grounded);

test("finds the entry independent of note order and keeps authored branch labels and endpoints", () => {
  const graph = build(["recovered", "review", "entry", "monitor"], [
    edge("entry", "review", "Signal absent"), edge("entry", "monitor", "Signal present"), edge("review", "recovered"), edge("monitor", "recovered"),
  ]);
  assert.equal(graph.start, "entry");
  assert.deepEqual(graph.steps.get("entry").branches, [{ to: "review", label: "Signal absent" }, { to: "monitor", label: "Signal present" }]);
  assert.equal(graph.steps.get("review").branches[0].to, graph.steps.get("monitor").branches[0].to);
  assert.deepEqual(graph.steps.get("recovered").branches, []);
});

test("keeps a reassessment loop with an exit, rejects a branch that traps the learner", () => {
  const edges = [edge("start", "check"), edge("check", "repeat", "Still present"), edge("repeat", "check"), edge("check", "finish", "Resolved")];
  assert.ok(build(["start", "check", "repeat", "finish"], edges));
  assert.equal(build(["start", "check", "repeat", "finish", "trapped"], [
    ...edges.slice(0, 2), edge("check", "finish", "Resolved"), edge("repeat", "trapped"), edge("trapped", "repeat"),
  ]), null);
});

test("keeps linear flows but does not fabricate labels for ambiguous branches", () => {
  assert.deepEqual(build(["a", "b"], [edge("a", "b")]).steps.get("a").branches, [{ to: "b", label: "" }]);
  for (const label of [undefined, " yes  now ", "—?"]) {
    assert.equal(build(["a", "b", "c"], [edge("a", "b", "Yes now"), edge("a", "c", label)]), null);
  }
});

test("rejects missing evidence, unresolved text, multiple entries and disconnected subgraphs", () => {
  assert.equal(build(["a", "b"], [edge("a", "b")], entry => entry.elementId !== "b"), null);
  const unresolved = flow(["a", "b"], [edge("a", "b")]);
  unresolved.nodes[1].text = "Read at —?";
  assert.equal(estudioCase(unresolved, () => true), null);
  assert.equal(build(["a", "b", "c"], [edge("a", "c"), edge("b", "c")]), null);
  assert.equal(build(["a", "b", "c", "d"], [edge("a", "b"), edge("c", "d"), edge("d", "c")]), null);
});
