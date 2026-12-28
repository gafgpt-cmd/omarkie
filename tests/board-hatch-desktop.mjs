import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { isOpenNote } from "../shared/board-notes.mjs";

const note = [
  "# Ward Guide",
  "",
  "Intravenous furosemide relieves pulmonary congestion rapidly.",
  "",
  "Monitor serum potassium every six hours.",
  "",
].join("\n");

const lines = note.split("\n");
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: ["Ward Guide"], line }] });

const { app, page, errors, t, folder } = await launch("en", { "ward.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  await page.evaluate(async a => {
    const reply = await window.desktop.glass({
      note: "ward.md",
      action: "add",
      magnet: "note-1",
      fields: { kind: "sticky", text: "Weigh daily before round", color: "yellow", x: 10, y: 10, w: 180, h: 120, anchor: a },
    });
    if (!reply?.ok) throw new Error(reply?.error ?? "seed failed");
  }, anchor(3));

  // Open Explode view and focus the sticky note artefact.
  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  const explode = page.locator(".explode-view");
  await expect(explode).toHaveAttribute("data-ready", "true");
  await explode.locator('.react-flow__node[data-id="a:note-1"]').click();
  await expect(explode).toHaveAttribute("data-focus", "a:note-1");

  // 1-click free-board escape hatch: opens ward.canvas and flies directly to the focused card.
  await explode.locator("[data-board-mode=arrange]").click();
  const shell = page.locator(".canvas-shell");
  await expect(shell).toBeVisible();
  await expect(shell).toContainText("ward.canvas");
  const focusCardId = await shell.getAttribute("data-focus-card");
  assert.ok(focusCardId, "board should fly directly to the focused card");
  await expect(shell.locator(`.react-flow__node[data-id="${focusCardId}"]`)).toBeVisible();
  await expect(shell.locator(`.react-flow__node[data-id="${focusCardId}"]`)).toContainText("Weigh daily before round");
  // Short snapshot cards float their chips so the text fits, not cut mid-line.
  const compact = shell.locator(".canvas-compact .canvas-markdown");
  assert.ok(await compact.count() > 0, "short snapshot cards are compact");
  for (const fit of await compact.evaluateAll(items => items.map(item => item.scrollHeight <= item.clientHeight + 1)))
    assert.ok(fit, "a short snapshot card shows its whole text");

  // Disk .canvas file matches and stays standard JSON Canvas.
  // The note's own open box is one item of the file beside its cards.
  const canvasRaw = JSON.parse(await readFile(path.join(folder, "ward.canvas"), "utf8"));
  assert.deepEqual([canvasRaw.nodes.filter(isOpenNote).length, canvasRaw.nodes.length], [1, 5]);
  assert.equal(canvasRaw.edges.length, 1);

  // Backlink on the card jumps back to ward.md, and reopening free board reuses the exact same ward.canvas file!
  await shell.locator(`.react-flow__node[data-id="${focusCardId}"]`).getByRole("button", { name: t("Jump to source"), exact: true }).click();
  await expect(shell).toBeHidden();
  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  await expect(explode).toHaveAttribute("data-ready", "true");
  await explode.locator("[data-board-mode=arrange]").click();
  await expect(shell).toBeVisible();
  const canvasAgain = JSON.parse(await readFile(path.join(folder, "ward.canvas"), "utf8"));
  assert.equal(canvasAgain.nodes.length, 5, "reopening the same .canvas file must not duplicate cards");

  assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), note);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-154 free-board escape hatch opens same .canvas file both ways and flies to focused card.");
