import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const note = [
  "# Fluid Balance",
  "",
  "Loop diuretics reduce pulmonary edema quickly.",
  "",
  "Check electrolytes daily during diuresis.",
  "",
].join("\n");

const lines = note.split("\n");
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: ["Fluid Balance"], line }] });

const { app, page, errors, t, folder } = await launch("en", { "fluids.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  await page.evaluate(async ({ a3, a5 }) => {
    const add = (magnet, fields) => window.desktop.glass({ note: "fluids.md", action: "add", magnet, fields });
    const r1 = await add("sticky-1", { kind: "sticky", text: "Weigh daily", color: "yellow", x: 10, y: 10, w: 180, h: 120, anchor: a3 });
    if (!r1?.ok) throw new Error(r1?.error ?? "sticky failed");
    const r2 = await add("card-1", { kind: "card", card: "ai", title: "Lab", question: "What to check daily?", answer: "Electrolytes", anchor: a5, x: 0, y: 0, folded: true });
    if (!r2?.ok) throw new Error(r2?.error ?? "card failed");
  }, { a3: anchor(3), a5: anchor(5) });

  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  const view = page.locator(".explode-view");
  await expect(view).toHaveAttribute("data-ready", "true");

  // 1) Camera history (Alt+ArrowLeft / Alt+ArrowRight) + Backspace step-out.
  await view.locator('.react-flow__node[data-id="p:3"]').click();
  await expect(view).toHaveAttribute("data-focus", "p:3");
  await view.locator('.react-flow__node[data-id="a:sticky-1"]').click();
  await expect(view).toHaveAttribute("data-focus", "a:sticky-1");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(view).toHaveAttribute("data-focus", "p:3");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(view).toHaveAttribute("data-focus", "a:sticky-1");

  // 2) Per-piece side fling override (Shift+ArrowLeft moves right-docked sticky note to left and persists).
  const sticky = view.locator('.react-flow__node[data-id="a:sticky-1"] .explode-artefact');
  await expect(sticky).toHaveAttribute("data-side", "right");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(sticky).toHaveAttribute("data-side", "left");

  // 3) Backspace steps out one preset level: element -> section -> note.
  await page.keyboard.press("Backspace");
  await expect(view).toHaveAttribute("data-level", "section");
  await page.keyboard.press("Backspace");
  await expect(view).toHaveAttribute("data-level", "note");

  // 4) 1-tap layer toggles hide/show Cards layer without touching document parts.
  const cardsToggle = view.locator('[data-explode-layer="cards"]');
  await expect(cardsToggle).toHaveAttribute("aria-pressed", "true");
  await expect(view.locator('.react-flow__node[data-id="a:card-1"]')).toHaveCount(1);
  await cardsToggle.click();
  await expect(cardsToggle).toHaveAttribute("aria-pressed", "false");
  await expect(view.locator('.react-flow__node[data-id="a:card-1"]')).toHaveCount(0);
  await cardsToggle.click();
  await expect(view.locator('.react-flow__node[data-id="a:card-1"]')).toHaveCount(1);

  // 5) AI yellow square opens Tutor on the piece and closes Explode.
  await view.locator('.react-flow__node[data-id="p:3"]').click();
  await settle(page);
  await view.locator('[data-explode-ai="p:3"]').click();
  await expect(view).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: t("Tutor") })).toBeVisible();

  assert.equal(await readFile(path.join(folder, "fluids.md"), "utf8"), note);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: canvas-polish layer toggles, Backspace step-out, Alt+Left/Right history, side fling, and AI yellow square.");
