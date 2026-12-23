import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";
import { extractUnits, sha256 } from "../shared/fold-units.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { learning, openFold, theme, resize, slider } from "./fold-desktop.mjs";
import { openView } from "./shell-views.mjs";

const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
for (const language of ["en", "es"]) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-leech-desktop-")), folder = path.join(home, "vault");
  await mkdir(folder);
  const name = "gates.md", file = path.join(folder, name);
  const content = "# Gates\n\nUpper gate turns clockwise. Lower gate turns counterclockwise.\n\n"
    + "The keeper logs the water level at the start of watch. The chart by the door shows the normal range through the year. "
    + "After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. "
    + "Check the walkway for loose timber and ask the deck crew to clear it before any boat enters. "
    + "Record the time and direction of each crossing in the shift log. The next keeper reads the notes before taking the post.\n";
  const unit = extractUnits(content).find(unit => unit.text.includes("Upper gate"));
  const base = /^([a-z-]+-[0-9a-f]{8})(?:-\d+)?$/u.exec(unit.elementId)[1];
  const source = `estudio:${base}:${sha256(JSON.stringify([unit.text, unit.headings, undefined, undefined])).slice(0, 16)}`;
  await writeFile(file, content, "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder,
    documents: [{ id: "fixture", path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  let now = Date.parse("2026-01-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: home, device: "fixture", now: () => now }).open({ passive: false });
  let card;
  try {
    ({ card } = await service.request({ action: "srs-card", note: name, magnet: "gates", source,
      front: "How do the gates move?", back: "Upper gate turns clockwise; Lower gate turns counterclockwise" }));
    for (let lapse = 0; lapse < 3; lapse++) for (const grade of ["easy", "again"]) {
      const result = await service.request({ action: "srs-review", id: card.id, grade });
      now = Date.parse(result.card.due);
    }
  } finally { await service.close(); }
  const journalFile = path.join(folder, ".omarkie", "study.jsonl"), before = await readFile(journalFile, "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), t = createTranslator(language), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await resize(app, page, 1100);
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await learning(page, t);
    await openView(page, "study");
    const open = page.locator("[data-srs-open]").first();
    await expect(open).toHaveAttribute("data-srs-count", "1");
    await open.click();
    await page.locator("[data-srs-rescue]").click();
    const dialog = page.getByRole("dialog", { name: t("Leech rescue"), exact: true });
    await expect(dialog.locator("[data-rescue-confirm]")).toBeEnabled();
    for (const value of ["rewrite", "mnemonic", "split"]) {
      await dialog.locator(`[data-rescue-kind="${value}"]`).click();
      await expect(dialog.locator(`[data-rescue-kind="${value}"]`)).toHaveAttribute("aria-pressed", "true");
    }
    assert.equal(await readFile(journalFile, "utf8"), before, "opening and choosing must not write");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    assert.equal(await readFile(journalFile, "utf8"), before, "cancel must not write or grade");
    await page.keyboard.press("Escape");

    for (const value of ["omarchy-light", "omarchy-dark"]) {
      await theme(page, t, value);
      await open.click();
      await page.locator("[data-srs-rescue]").click();
      await expect(dialog.locator("[data-rescue-confirm]")).toBeEnabled();
      if (shots) await page.screenshot({ path: path.join(shots, `om134-${language}-${value}.png`) });
      await dialog.getByRole("button", { name: t("Cancel"), exact: true }).click();
      await page.keyboard.press("Escape");
    }
    if (language === "es") {
      await openFold(page, t);
      console.log("Fold entry:", JSON.stringify(await page.locator(".fold-bar, .fold-strip").allTextContents()));
      await slider(page, t).press("6");
      const study = page.getByRole("region", { name: t("Estudio"), exact: true });
      await study.getByRole("button", { name: t("Rescue card"), exact: true }).click();
    } else {
      await open.click();
      await page.locator("[data-srs-rescue]").click();
    }
    await expect(dialog.locator("[data-rescue-confirm]")).toBeEnabled();
    await dialog.locator('[data-rescue-kind="split"]').click();
    await dialog.locator("[data-rescue-confirm]").click();
    await expect(dialog).toHaveCount(0);
    const result = parseStudyText(await readFile(journalFile, "utf8"));
    assert.equal(result.cards.size, 2);
    assert.equal(result.cards.get(card.id).back, "Upper gate turns clockwise");
    assert.equal(result.reviews.length, 6);
    assert.equal(await readFile(file, "utf8"), content);
    assert.deepEqual(errors, []);
  } catch (failure) {
    console.error("Fold strip on failure:", JSON.stringify(await page.locator(".fold-strip").allTextContents()));
    throw failure;
  } finally { await closeElectron(app); await rm(home, { recursive: true, force: true }); }
}
console.log("PASS: offline leech rescue, confirmation and cancellation, review and Estudio, EN/ES light/dark.");
