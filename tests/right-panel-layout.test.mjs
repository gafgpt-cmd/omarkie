import test from "node:test";
import assert from "node:assert/strict";
import {
  nextRightPanelState,
  normalRightPanelMax,
  PAGE_MIN,
  RIGHT_PANEL_MIN,
  wideRightPanelWidth,
} from "../shared/right-panel-layout.mjs";

test("normalRightPanelMax and wideRightPanelWidth respect minimum readable page width", () => {
  assert.equal(normalRightPanelMax(1440, 264), 816);
  assert.equal(normalRightPanelMax(1440, 0), Math.round(1440 * 0.6));
  assert.equal(wideRightPanelWidth(1440, 0), Math.min(Math.round(1440 * 0.8), 1440 - PAGE_MIN));
  assert.equal(wideRightPanelWidth(1440, 264), 1440 - 264 - PAGE_MIN);
  assert.equal(wideRightPanelWidth(500, 200), RIGHT_PANEL_MIN);
});

test("nextRightPanelState preserves normal width across wide and collapse toggles", () => {
  const initial = { width: 420, collapsed: false, wide: false };
  const widened = nextRightPanelState(initial, { type: "toggle-wide" });
  assert.deepEqual(widened, { width: 420, collapsed: false, wide: true });

  const restored = nextRightPanelState(widened, { type: "toggle-wide" });
  assert.deepEqual(restored, { width: 420, collapsed: false, wide: false });

  const collapsed = nextRightPanelState(widened, { type: "toggle-collapse" });
  assert.deepEqual(collapsed, { width: 420, collapsed: true, wide: false });

  const resized = nextRightPanelState(widened, { type: "resize", width: 500 });
  assert.deepEqual(resized, { width: 500, collapsed: false, wide: false });

  const reset = nextRightPanelState(widened, { type: "reset" });
  assert.deepEqual(reset, { width: undefined, collapsed: false, wide: false });
});
