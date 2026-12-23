import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { openView } from "./shell-views.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-review-budget-"));
const shots = process.env.OMARKIE_REVIEW_SHOTS ?? path.join(home, "screens");
await mkdir(shots, { recursive: true });
const content = "# Review fixture\n\nA quiet, unchanged source note.\n";

for (const language of ["en", "es"]) {
  const t = createTranslator(language);
  const data = path.join(home, language), vault = path.join(data, "vault");
  await mkdir(vault, { recursive: true });
  for (const note of ["alpha.md", "beta.md"]) await writeFile(path.join(vault, note), content, "utf8");
  const service = await new GlassService({ root: vault, appData: data, device: "review-fixture", now: () => Date.now() - 30 * 86_400_000 }).open();
  try {
    await service.request({ action: "add", note: "alpha.md", text: "Initialize study storage" });
    for (const [note, durationMs] of [["alpha.md", 40_000], ["beta.md", 20_000]]) {
      for (let index = 1; index <= 2; index++) {
        const created = await service.request({ action: "srs-card", note, magnet: `card-${index}`, front: `${note} question ${index}`, back: "Stored answer" });
        await service.request({ action: "srs-review", id: created.card.id, grade: "good", durationMs });
      }
    }
    await service.request({ action: "add", note: "alpha.md", magnet: "prompt-1", fields: { kind: "card", card: "prompt",
      question: "What kind of note is this?", answer: "A quiet source note.",
      anchor: { landmarks: [{ kind: "block", block: "A quiet, unchanged source note.", headings: ["Review fixture"], line: 3 }] } } });
  } finally { await service.close(); }
  const file = path.join(vault, "alpha.md");
  await writeFile(path.join(data, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault,
    documents: [{ id: "fixture", path: file, name: "alpha.md", content, savedContent: content,
      diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [root, ...headlessArguments], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    if (process.platform === "linux") {
      await page.getByRole("button", { name: t("显示"), exact: true }).click();
      const mode = page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true });
      if (await mode.getAttribute("aria-checked") !== "true") await mode.click();
      await page.keyboard.press("Escape");
    }
    await openView(page, "study");
    const open = page.locator("[data-srs-open]").first();
    await expect(open).toHaveAttribute("data-srs-count", "5");
    for (const theme of ["light", "omarchy-dark"]) {
      await page.evaluate(theme => localStorage.setItem("omarkie-theme", theme), theme);
      await page.reload();
      await page.locator(".document-editor:not([hidden]) .rich-document").click({ position: { x: 4, y: 4 } });
      await openGlassFromSaved(page);
      await openView(page, "study");
      await expect(open).toHaveAttribute("data-srs-count", "5");
      await open.click();
      const panel = page.locator("[data-srs-panel]");
      await expect(panel.locator("[data-srs-front]")).toBeVisible();
      await panel.locator("[data-srs-budget]").fill("1");
      await expect(panel.locator("[data-srs-plan]")).toHaveText(t("{{selected}} / {{due}} due · about {{minutes}} min", { selected: 2, due: 4, minutes: 1 }));
      await expect(panel.locator("[data-srs-front]")).toContainText("alpha.md");
      await page.screenshot({ path: path.join(shots, `review-${language}-${theme}.png`) });
      await panel.locator("[data-srs-close]").first().click();
    }
    await open.click();
    const panel = page.locator("[data-srs-panel]");
    await expect(panel.locator("[data-srs-front]")).toBeVisible();
    await panel.locator("[data-srs-budget]").fill("1");
    await panel.locator("[data-srs-next]").click();
    await expect(panel.locator("[data-srs-front]")).toContainText("beta.md");
    await expect(panel.locator("[data-srs-budget]")).toBeDisabled();
    await panel.locator('[data-srs-grade="good"]').click();
    await expect(panel.locator("[data-srs-back]")).toHaveText("Stored answer");
    await panel.locator('[data-srs-grade="good"]').click();
    await expect(panel).toContainText(t("Session finished. Unanswered cards stay due."));
    await expect(open).toHaveAttribute("data-srs-count", "4");
    await panel.locator("[data-srs-close]").first().click();
    await page.clock.install();
    await open.click();
    await expect(panel.locator("[data-srs-front]")).toBeVisible();
    await panel.locator("[data-srs-budget]").fill("1");
    await page.clock.fastForward(61_000);
    await expect(panel).toContainText(t("Time is up. Unanswered cards stay due."));
    await expect(open).toHaveAttribute("data-srs-count", "4");
    assert.equal(await readFile(file, "utf8"), content);
    assert.equal(await readFile(path.join(vault, "beta.md"), "utf8"), content);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log(`review budget desktop ok · ${shots}`);
