import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect } from "playwright/test";
import { createTranslator } from "../shared/i18n.mjs";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const shots = process.env.OMARKIE_QA_DIR;
if (shots) await mkdir(shots, { recursive: true });
for (const language of ["en", "es"]) {
  const t = createTranslator(language);
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-concepts-desktop-"));
  const vault = path.join(home, "vault"), file = path.join(vault, "Review.md");
  const content = "# Review\n\nStudy **Kerma** in this paragraph.\n\nEnergy transfer matters too.\n\n`Kerma is code, not a hover target.`\n";
  const definition = "---\ntype: concept\nterm: Kerma\naliases: [Energy transfer]\n---\n# Kerma\n\nEnergy transferred per unit mass.\n";
  await mkdir(vault);
  await writeFile(file, content, "utf8");
  await writeFile(path.join(vault, "Kerma.md"), definition, "utf8");
  await writeFile(path.join(vault, "Course.md"), "# Course\n\nKerma is used across the vault.\n", "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: "Review.md", content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [root, ...headlessArguments], env });
  try {
    const page = await app.firstWindow(), errors = [], remote = [];
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    page.on("pageerror", failure => errors.push(failure.message));
    page.on("request", request => { if (/^https?:/u.test(request.url())) remote.push(request.url()); });
    await page.route(/^https?:/u, route => route.abort());
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await expect(rich.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await window.desktop.glass({ action: "concepts" })).value?.terms)).toEqual(["Energy transfer", "Kerma"]);
    for (const theme of ["light", "omarchy-dark"]) {
      await page.evaluate(theme => localStorage.setItem("omarkie-theme", theme), theme);
      await page.reload();
      if (await page.locator(".app-shell").evaluate(element => element.classList.contains("sidebar-hidden")))
        await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click();
      await page.getByRole("button", { name: "Review.md", exact: true }).click();
      await expect(rich.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Kerma.md", exact: true })).toBeVisible({ timeout: 60_000 });
      const term = rich.locator("strong", { hasText: "Kerma" });
      await term.hover();
      const card = page.getByRole("dialog", { name: t("Concept card"), exact: true });
      await expect(card).toBeVisible();
      await expect(card.locator(".concept-definition")).toHaveText("Energy transferred per unit mass.");
      await expect(card.getByRole("heading", { name: t("反向链接") })).toBeVisible();
      await expect(card.getByRole("button", { name: "Course.md:3", exact: true })).toBeVisible();
      await expect(card.getByRole("button", { name: "Review.md:5", exact: true })).toBeVisible();
      await card.hover();
      if (shots) await page.screenshot({ path: path.join(shots, `om137-${language}-${theme}.png`) });
      await page.keyboard.press("Escape");
      await expect(card).not.toBeVisible();
      await term.click();
      await page.keyboard.press("Alt+Enter");
      await expect(card).not.toBeVisible();
      await page.keyboard.press("Alt+D");
      await expect(card).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card).not.toBeVisible();
      assert.equal(await rich.evaluate(element => element.contains(document.activeElement)), true);
      await term.hover();
      await expect(card).toBeVisible();
      await expect(card).not.toBeFocused();
      await page.keyboard.press("Alt+D");
      await expect(card).toBeFocused();
      await rich.getByText("Energy transfer matters too.").hover({ position: { x: 20, y: 8 } });
      await page.waitForTimeout(500);
      await expect(card).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card).not.toBeVisible();
      assert.equal(await rich.evaluate(element => element.contains(document.activeElement)), true);
      await page.keyboard.press("Alt+D");
      await expect(card).toBeFocused();
      await card.getByRole("button", { name: "Course.md:3", exact: true }).click();
      await expect(rich.getByRole("heading", { name: "Course", exact: true })).toBeVisible();
      if (await page.locator(".app-shell").evaluate(element => element.classList.contains("sidebar-hidden")))
        await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click();
      const tab = page.getByRole("button", { name: "Review.md", exact: true });
      await tab.click();
      await expect(rich.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
    }
    await rich.locator("strong", { hasText: "Kerma" }).hover();
    const card = page.getByRole("dialog", { name: t("Concept card"), exact: true });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Kerma.md:8", exact: true }).click();
    await expect(rich.getByRole("heading", { name: "Kerma", exact: true })).toBeVisible();
    assert.equal(await readFile(file, "utf8"), content);
    assert.equal(await readFile(path.join(vault, "Kerma.md"), "utf8"), definition);
    assert.deepEqual(remote, []);
    assert.deepEqual(errors, []);
    console.log(`concept cards ${language}: hover, keyboard, backlinks, source, themes, offline/read-only passed`);
  } finally { await app.close(); }
}
