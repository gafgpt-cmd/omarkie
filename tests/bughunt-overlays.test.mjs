import assert from "node:assert/strict";
import test from "node:test";
import { frameFocus, initHistory, layerOf, layoutExplode, pushHistory, reconcileExplode, tetherLive } from "../src/components/explode/explode-model.ts";

test("tetherLive matches between map lookup and linear fallback", () => {
  const layout = layoutExplode(
    [
      { line: 1, kind: "heading", source: "# Intro" },
      { line: 3, kind: "text", source: "Core pharmacology passage." },
    ],
    [{ id: "clip-1", line: 3, kind: "clip", text: "Core pharmacology" }],
    "kind",
  );
  const artefact = layout.artefacts[0];
  const partsById = new Map(layout.parts.map(part => [part.id, part]));
  const view = { w: 1200, h: 800 };
  const visibleViewport = { x: 400, y: 100, zoom: 1 };
  const offscreenViewport = { x: -5000, y: -5000, zoom: 1 };

  assert.equal(tetherLive(layout, artefact, visibleViewport, view), true);
  assert.equal(tetherLive(layout, artefact, visibleViewport, view, partsById), true);
  assert.equal(tetherLive(layout, artefact, offscreenViewport, view), false);
  assert.equal(tetherLive(layout, artefact, offscreenViewport, view, partsById), false);
  assert.equal(tetherLive(layout, artefact, visibleViewport, view, new Map()), false);
});

test("reconcileExplode clears ghost focus and active peek when an artefact layer is hidden", () => {
  const parts = [
    { line: 1, kind: "heading", source: "# Intro" },
    { line: 3, kind: "text", source: "Target paragraph." },
  ];
  const artefacts = [
    { id: "clip-1", line: 3, kind: "clip", text: "Target" },
    { id: "note-1", line: 3, kind: "note", text: "Margin note" },
  ];
  const hidden = new Set(["clips"]);
  const filtered = artefacts.filter(item => !hidden.has(layerOf(item.kind)));
  const layout = layoutExplode(parts, filtered, "kind");

  const history = pushHistory(initHistory({ level: "element", id: "p:3" }), { level: "element", id: "a:clip-1" });
  const reconciled = reconcileExplode(layout, history, { from: "a:clip-1", to: "p:3" });

  assert.equal(reconciled.peeking, null);
  assert.equal(reconciled.history.index, 1);
  assert.deepEqual(reconciled.history.stack[0], { level: "element", id: "p:3" });
  assert.deepEqual(reconciled.history.stack[1], { level: "element", id: "p:1" });
  const framed = frameFocus(layout, reconciled.history.stack[reconciled.history.index], { w: 1200, h: 800 });
  assert.ok(Number.isFinite(framed.viewport.zoom) && framed.viewport.zoom > 0);

  const visibleHistory = initHistory({ level: "element", id: "a:note-1" });
  const visiblePeek = { from: "a:note-1", to: "p:3" };
  const unchanged = reconcileExplode(layout, visibleHistory, visiblePeek);
  assert.equal(unchanged.history, visibleHistory);
  assert.equal(unchanged.peeking, visiblePeek);

  const staleTarget = reconcileExplode(layout, visibleHistory, { from: "a:note-1", to: "p:999" });
  assert.equal(staleTarget.history, visibleHistory);
  assert.equal(staleTarget.peeking, null);

  const emptyLayout = layoutExplode([], [], "kind");
  const noteFallback = reconcileExplode(emptyLayout, history, { from: "a:clip-1", to: "p:3" });
  assert.equal(noteFallback.peeking, null);
  assert.deepEqual(noteFallback.history.stack[noteFallback.history.index], { level: "note" });
});
