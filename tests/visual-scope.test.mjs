import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { CHROME, maskBoxes, scoped } from "./visual-scope.mjs";

// Intent: a view must not fail for drift in chrome another view owns (the structural fix for visual-bench scope).
const W = 200, H = 120, DPR = 2;
const base = { toolbar: [0, 0, 100, 10], content: [0, 10, 100, 50] };
// A window at DPR 2: toolbar band on top, content below, each a flat colour.
const frame = (toolbar, content) => sharp({ create: { width: W, height: H, channels: 4, background: content } })
  .composite([{ input: { create: { width: W, height: 20, channels: 4, background: toolbar } }, left: 0, top: 0 }]).png().toBuffer();
const raw = async png => (await sharp(png).ensureAlpha().raw().toBuffer());
const same = async (a, b) => (await raw(a)).equals(await raw(b));

test("only the shell flow owns the chrome", () => {
  assert.equal(scoped("shell"), false);
  for (const flow of ["glass", "fold", "documents", "swap"]) assert.equal(scoped(flow), true);
  assert.deepEqual(CHROME, [".toolbar", ".sidebar", ".statusbar"]);
});

test("toolbar drift is hidden from a scoped view", async () => {
  const toolbar = [base.toolbar];
  const before = await maskBoxes(await frame("#202020", "#f0f0f0"), toolbar, DPR, W, H);
  const drifted = await maskBoxes(await frame("#2a2a2a", "#f0f0f0"), toolbar, DPR, W, H);
  assert.ok(await same(before, drifted));
});

test("content drift still fails a scoped view", async () => {
  const toolbar = [base.toolbar];
  const before = await maskBoxes(await frame("#202020", "#f0f0f0"), toolbar, DPR, W, H);
  const drifted = await maskBoxes(await frame("#202020", "#f0f0f1"), toolbar, DPR, W, H);
  assert.ok(!await same(before, drifted));
});

test("an unscoped comparison still sees toolbar drift", async () => {
  assert.ok(!await same(await frame("#202020", "#f0f0f0"), await frame("#2a2a2a", "#f0f0f0")));
});
