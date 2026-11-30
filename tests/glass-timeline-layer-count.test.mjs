import assert from "node:assert/strict";
import test from "node:test";
import { glassLayerOf, layerCounts } from "../shared/glass-layers.mjs";

test("timelines and timestamps share the media rail and count with other media", () => {
  assert.equal(glassLayerOf("timeline"), "media");
  assert.equal(glassLayerOf("timestamp"), "media");
  assert.deepEqual(layerCounts([{ kind: "timeline" }, { fields: { kind: "timestamp" } }, { kind: "voice" }]),
    { ink: 0, notes: 0, media: 3, cards: 0, comments: 0 });
});
