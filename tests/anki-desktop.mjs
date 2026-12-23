import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { openView } from "./shell-views.mjs";
import { readAnkiPackage } from "../electron/anki-package.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { learning, resize, theme } from "./fold-desktop.mjs";

// Packages written by Anki itself: the current format first, then the same cards in the older one.
const fixture = name => fileURLToPath(new URL(`./fixtures/anki/${name}`, import.meta.url));
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
for (const language of ["en", "es"]) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-anki-desktop-")), folder = path.join(home, "vault");
  await mkdir(folder);
  const name = "ward.md", file = path.join(folder, name), content = "# Ward round\n\nBring the airway trolley.\n", out = path.join(home, "out.apkg");
  await writeFile(file, content, "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder,
    documents: [{ id: "fixture", path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), t = createTranslator(language), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // The native file dialogs cannot be driven; each answers with the file the test names.
  const choose = picked => app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = async () => ({ canceled: !chosen, filePaths: chosen ? [chosen] : [] });
    dialog.showSaveDialog = async () => ({ canceled: !chosen, filePath: chosen ?? undefined });
  }, picked);
  const journal = async () => parseStudyText(await readFile(path.join(folder, ".omarkie", "study.jsonl"), "utf8").catch(() => ""));
  try {
    await resize(app, page, 1100);
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await learning(page, t);
    await openView(page, "study");
    const open = page.locator("[data-srs-open]").first(), panel = page.locator("[data-srs-panel]");
    const bring = panel.getByRole("button", { name: t("Import from Anki…"), exact: true }), send = panel.getByRole("button", { name: t("Export to Anki…"), exact: true });
    const note = panel.locator("[data-anki-note]"), front = panel.locator("[data-srs-front]");
    await expect(open).toHaveAttribute("data-srs-count", "0");
    await open.click();

    await choose(null);
    await bring.click();
    await expect(bring).toBeEnabled();
    await expect(note).toHaveCount(0);
    assert.equal((await journal()).cards.size, 0, "a cancelled dialog imports nothing");
    await choose(out);
    await send.click();
    await expect(panel.getByRole("alert")).toHaveText(t("No study cards to export yet."));
    await choose(file);
    await bring.click();
    await expect(panel.getByRole("alert")).toHaveText(t("This file is not an Anki package."));

    await choose(fixture("latest.apkg"));
    await bring.click();
    const left = t("{{count}} cards left out: nothing to ask as text", { count: 1 });
    await expect(note).toHaveText(`${t("{{count}} cards imported", { count: 7 })} · ${left}`);
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(open).toHaveAttribute("data-srs-count", "6");
    await expect(open).toHaveAttribute("data-srs-total", "6");
    assert.deepEqual((await readdir(path.join(folder, "Anki"), { recursive: true })).sort(), ["Airway.md", "Pharma", "Pharma/Opioids.md", "media", "media/beep.mp3", "media/mu receptor.png"]);
    assert.equal(await readFile(file, "utf8"), content);

    // The card with a picture: its answer shows the image the package carried.
    const picture = async () => {
      for (let skipped = 0; skipped < 6 && !(await front.textContent()).includes("Morphine"); skipped += 1) await panel.locator("[data-srs-next]").click();
      await expect(front).toHaveText("Morphine: main receptor?");
      await panel.locator("[data-srs-grade='good']").click();
      await expect(panel.locator("[data-srs-back] [data-srs-picture]")).toHaveJSProperty("naturalWidth", 1);
      await expect(panel.locator("[data-srs-back]")).toContainText("μ-opioid agonist");
    };
    await picture();

    await choose(fixture("legacy.apkg"));
    await bring.click();
    await expect(note).toHaveText(`${t("{{count}} cards were already here", { count: 7 })} · ${left}`);
    assert.equal((await journal()).cards.size, 7, "the same cards are not imported twice");

    await choose(out);
    for (const value of ["omarchy-light", "omarchy-dark"]) {
      await page.keyboard.press("Escape");
      await theme(page, t, value);
      await openView(page, "study");
      await open.click();
      await picture();
      await send.click();
      await expect(note).toHaveText(t("{{count}} cards exported", { count: 7 }));
      if (shots) await page.screenshot({ path: path.join(shots, `om141-${language}-${value}.png`) });
    }
    const pack = await readAnkiPackage(out);
    try {
      assert.equal(pack.cards.length, 7);
      assert.equal((await pack.media("mu receptor.png")).toString("latin1", 1, 4), "PNG");
    } finally { await pack.close(); }

    // An imported card is answered like any other: the grade lands in the study journal.
    const answers = (await journal()).reviews.length;
    await panel.locator("[data-srs-grade='good']").click();
    // The answer moves on: to the next card, or to "Session finished" when this card was the plan's last.
    await expect(front.filter({ hasText: "Morphine: main receptor?" })).toHaveCount(0);
    assert.equal((await journal()).reviews.length, answers + 1);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); await rm(home, { recursive: true, force: true }); }
}
console.log("PASS: Anki import (current and older format), repeat import, picture in review, export, answer; EN/ES light/dark.");
