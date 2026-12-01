import assert from "node:assert/strict";
import test from "node:test";
import { frameFocus, layerOf, layoutExplode, peekTarget, tetherLive } from "../src/components/explode/explode-model.ts";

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

test("hiding an artefact layer removes its id from layout order and peekTarget", () => {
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

  assert.equal(layout.order.includes("a:clip-1"), false);
  assert.equal(layout.order.includes("a:note-1"), true);
  assert.equal(peekTarget(layout, { level: "element", id: "a:clip-1" }), undefined);
  assert.deepEqual(peekTarget(layout, { level: "element", id: "a:note-1" }), { from: "a:note-1", to: "p:3" });
  const fallback = frameFocus(layout, { level: "element", id: layout.parts[0].id }, { w: 1200, h: 800 });
  assert.ok(Number.isFinite(fallback.viewport.zoom) && fallback.viewport.zoom > 0);
});
