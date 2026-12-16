import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const spacer = Array.from({ length: 14 }, (_, i) => `Clinical note ${i + 1} separates the two linked passages cleanly.`).join("\n\n");
const note = [
  "# Mechanism",
  "",
  "Loop diuretics inhibit the NKCC2 cotransporter in the thick ascending limb.",
  "",
  spacer,
  "",
  "## Adverse Effects",
  "",
  "Hypokalemia and metabolic alkalosis follow loop diuretic therapy.",
  "",
].join("\n");

const lines = note.split("\n");
const lineOf = prefix => lines.findIndex(line => line.startsWith(prefix)) + 1;
const MECHANISM = lineOf("Loop diuretics inhibit");
const ADVERSE = lineOf("Hypokalemia and metabolic");
const anchor = (line, heading) => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: [heading], line }] });

const { app, page, errors, t, folder } = await launch("en", { "renal.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // Seed one short arrow and one long two-way arrow between two passages.
  await page.evaluate(async ({ mAnchor, aAnchor, nearAnchor }) => {
    const add = (magnet, fields) => window.desktop.glass({ note: "renal.md", action: "add", magnet, fields });
    const r1 = await add("arrow-long", {
      kind: "arrow",
      from: { kind: "element", element: "mech", anchor: mAnchor },
      to: { kind: "element", element: "adv", anchor: aAnchor },
      style: "curved",
      color: "blue",
      head: "solid",
      label: "Causes",
    });
    if (!r1?.ok) throw new Error(r1?.error ?? "arrow-long failed");
    const r2 = await add("arrow-short", {
      kind: "arrow",
      from: { kind: "element", element: "mech", anchor: mAnchor },
      to: { kind: "element", element: "near", anchor: nearAnchor },
      style: "straight",
      color: "green",
      head: "solid",
      label: "Next",
    });
    if (!r2?.ok) throw new Error(r2?.error ?? "arrow-short failed");
  }, {
    mLine: MECHANISM,
    aLine: ADVERSE,
    mAnchor: anchor(MECHANISM, "Mechanism"),
    aAnchor: anchor(ADVERSE, "Adverse Effects"),
    nearAnchor: anchor(lineOf("Clinical note 1 "), "Mechanism"),
  });

  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // On the page: long arrow fades more with distance than the short arrow.
  const longArrow = page.locator('g.glass-arrow[data-arrow="arrow-long"]');
  const shortArrow = page.locator('g.glass-arrow[data-arrow="arrow-short"]');
  await expect(longArrow).toBeVisible();
  await expect(shortArrow).toBeVisible();
  const longOp = Number(await longArrow.getAttribute("data-arrow-opacity"));
  const shortOp = Number(await shortArrow.getAttribute("data-arrow-opacity"));
  assert.ok(longOp < shortOp, `long arrow (${longOp}) should fade more than short arrow (${shortOp})`);

  // Open Explode view: arrow becomes a live two-way link; tapping either end flies to the other end.
  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  const view = page.locator(".explode-view");
  await expect(view).toHaveAttribute("data-ready", "true");

  // Long ink link edge renders in ExplodeView with distance-faded opacity.
  const explodeEdge = view.locator('.react-flow__edge.explode-ink-link').first();
  await expect(explodeEdge).toBeVisible();

  // Focus Mechanism part and click its link pill -> flies to Adverse Effects!
  const mechNode = view.locator(`.react-flow__node[data-id="p:${MECHANISM}"]`);
  const advNode = view.locator(`.react-flow__node[data-id="p:${ADVERSE}"]`);
  await mechNode.locator(`[data-ink-link-fly="p:${ADVERSE}"]`).click();
  await expect(view).toHaveAttribute("data-focus", `p:${ADVERSE}`);
  await settle(page);

  // Two-way: tap the other end's link pill on Adverse Effects -> flies right back to Mechanism!
  await advNode.locator(`[data-ink-link-fly="p:${MECHANISM}"]`).click();
  await expect(view).toHaveAttribute("data-focus", `p:${MECHANISM}`);

  assert.equal(await readFile(path.join(folder, "renal.md"), "utf8"), note);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-153 ink arrow live two-way links, distance fade, and tap-either-end fly.");
