import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeView, openView, studyBar } from "./shell-views.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// OM-147 B4 calm UI: Q12 hover-only Fold underline, Q13 3-word reading rail, Q14 labeled Glass dock (no stray 0), Q15 selection menu icons + shortcuts.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-calm-ui-"));
const vault = path.join(home, "vault"), file = path.join(vault, "block.md");
const passage = "Interscalene block covers the superior and middle trunks for shoulder analgesia.";
const source = `# Brachial plexus\n\n${passage}\n\nMonitor phrenic nerve palsy carefully and keep lipid emulsion ready.\n\n| Block | Target |\n|---|---|\n| Interscalene | C5-C6 |\n| Supraclavicular | Trunks |\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: "block.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "es" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.reload();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Brachial plexus" })).toBeVisible();
  await page.locator('[data-testid="learning-mode-toggle"]').click();
  const rail = page.locator(".study-rail");
  await expect(rail).toBeVisible();

  // Q13: one short Study bar (Test, Tarjetas, Repasar…), no dangling local badge, Understanding folded by default.
  await openView(page, "study");
  await expect(studyBar(page).locator(".fold-route")).toHaveCount(0);
  await studyBar(page).locator("[data-study-more]").click();
  const understanding = studyBar(page).locator("details.study-confidence");
  await expect(understanding).toBeVisible();
  assert.equal(await understanding.evaluate(el => el.open), false, "Understanding dot wall starts collapsed");
  await closeView(page, "study");

  // Q15: selection menu has consistent icons and visible shortcut hints (N, D, W, C).
  await rich.getByText(passage, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  const menu = page.locator(".layers-selection");
  await expect(menu).toBeVisible();
  const hints = await menu.locator("> button .layers-key").allTextContents();
  for (const key of ["N", "D", "W", "C"]) assert.ok(hints.includes(key), `selection menu shows shortcut ${key}: ${hints}`);
  const missingIcon = await menu.locator("> button").evaluateAll(buttons => buttons.filter(b => !b.querySelector("svg")).map(b => b.textContent));
  assert.deepEqual(missingIcon, [], "every selection menu button carries an icon");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Q14: Glass dock shows visible Spanish labels at 1440px and hides empty trash "0".
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const tray = page.locator("[data-glass-tray]");
  await expect(tray).toBeVisible();
  const labels = await tray.locator(".glass-tray-label").evaluateAll(nodes => nodes.filter(n => getComputedStyle(n).display !== "none").map(n => n.textContent));
  for (const word of ["Elegir", "Nota", "Lápiz", "Resaltar", "Tarjeta", "Examen", "Papelera"]) {
    assert.ok(labels.includes(word), `dock shows label ${word}: ${labels}`);
  }
  const trashZeroHidden = await tray.locator("[data-glass-trash-count]").evaluate(el => getComputedStyle(el).display === "none" && el.textContent === "0");
  assert.equal(trashZeroHidden, true, "empty trash count 0 is hidden visually");

  // Q12: Fold underline is hidden at rest and appears on hover.
  await openView(page, "study");
  await page.locator(".fold-toggle").click();
  await expect(page.locator(".fold-view")).toHaveAttribute("data-ready", "true");
  const restDeco = await page.evaluate(() => {
    const w = [...document.querySelectorAll(".fold-document .fold-w:not(.fold-added, .fold-atom)")].find(el => el.getClientRects().length > 0);
    return w && getComputedStyle(w).textDecorationLine;
  });
  assert.equal(restDeco, "none", "Fold words have no underline noise at rest");
  await page.locator(".fold-document .fold-unit:has(.fold-w:not(.fold-added, .fold-atom))").first().hover();
  const hoverDeco = await page.evaluate(() => {
    const u = document.querySelector(".fold-document .fold-unit:hover");
    const w = u && [...u.querySelectorAll(".fold-w:not(.fold-added, .fold-atom)")].find(el => el.getClientRects().length > 0);
    return w && getComputedStyle(w).textDecorationLine;
  });
  assert.equal(hoverDeco, "underline", "Fold author words show source-ink underline on hover");
  assert.deepEqual(errors, []);
  console.log("PASS: B4 calm UI (Q12 hover-only Fold underline, Q13 3-word rail, Q14 labeled Glass dock, Q15 menu icons & shortcuts)");
} finally {
  await closeElectron(app);
}
