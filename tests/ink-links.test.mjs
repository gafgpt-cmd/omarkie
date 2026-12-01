import assert from "node:assert/strict";
import { test } from "node:test";
import { arrowDistanceOpacity } from "../src/glass/arrow-model.ts";
import { inkLinkOpacity, otherLinkEnd } from "../src/components/explode/explode-model.ts";

test("OM-153: arrowDistanceOpacity and inkLinkOpacity fade monotonically with distance", () => {
  assert.equal(arrowDistanceOpacity({ x: 0, y: 0 }, { x: 100, y: 0 }), 1);
  const mid = arrowDistanceOpacity({ x: 0, y: 0 }, { x: 1000, y: 0 });
  const far = arrowDistanceOpacity({ x: 0, y: 0 }, { x: 2500, y: 0 });
  assert.ok(mid < 1 && mid > far, `expected 1 > ${mid} > ${far}`);
  assert.equal(far, 0.22);

  const nearNode = { x: 0, y: 0, w: 680, h: 60 };
  const closeNode = { x: 0, y: 120, w: 680, h: 60 };
  const farNode = { x: 0, y: 2200, w: 680, h: 60 };
  assert.equal(inkLinkOpacity(nearNode, closeNode), 0.95);
  assert.equal(inkLinkOpacity(nearNode, farNode), 0.22);
});

test("OM-153: otherLinkEnd returns the opposite end for two-way navigation", () => {
  const link = { from: "p:3", to: "p:9" };
  assert.equal(otherLinkEnd(link, "p:3"), "p:9");
  assert.equal(otherLinkEnd(link, "p:9"), "p:3");
  assert.equal(otherLinkEnd(link, undefined), "p:3");
});
