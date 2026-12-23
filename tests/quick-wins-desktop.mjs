import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-quick-wins-"));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: "zh" }); delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const application = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await application.firstWindow();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  const preferences = page.getByRole("dialog", { name: "偏好设置", exact: true });
  await expect(preferences).toBeVisible();
  for (const [id, name] of [["omarchy", "Omarchy（自动）"], ["toypora-omarchy", "白纸 · Omarchy 标题"], ["omarchy-toypora", "Omarchy 配色 · 阅读字体"]]) {
    await expect(preferences.getByLabel("主题", { exact: true }).locator(`option[value="${id}"]`)).toHaveText(name);
  }
  const available = await application.evaluate(({ session }) => session.defaultSession.availableSpellCheckerLanguages);
  const chosen = ["en-US", "es-ES", "ca"].filter(code => available.includes(code)).sort();
  const languages = preferences.getByRole("group", { name: "拼写检查语言", exact: true }), checked = () => languages.locator("input:checked").evaluateAll(boxes => boxes.map(box => box.value).sort());
  for (const code of await checked()) if (!chosen.includes(code)) await languages.locator(`input[value="${code}"]`).uncheck();
  for (const code of chosen) await languages.locator(`input[value="${code}"]`).check();
  await expect.poll(checked).toEqual(chosen);
  await expect.poll(() => application.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages())).toEqual(chosen);
  await expect.poll(async () => {
    const saved = await readFile(path.join(directory, "preferences.json"), "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return "{}";
    });
    return JSON.parse(saved).spellcheckLanguages;
  }).toEqual(chosen);
  await preferences.getByRole("button", { name: "完成", exact: true }).click();
  await expect(preferences).toBeHidden();
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  await expect.poll(checked).toEqual(chosen);
  await page.keyboard.press("Escape");
  await expect(preferences).toBeHidden();
  await expect.poll(() => application.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages())).toEqual(chosen);
  const response = await page.evaluate(() => window.desktop.spellcheckLanguages(["invalid-language", "en-US"])); assert.equal(response.ok, true);
  assert.deepEqual(await application.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages()), ["en-US"]);
  // Window content and remote dictionary hosts stay blocked.
  await assert.rejects(page.evaluate(() => fetch("https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-1.bdic")));
  await page.getByRole("button", { name: "Omarkie", exact: true }).click();
  await page.getByRole("menuitem", { name: "关于 Omarkie", exact: true }).click();
  const build = await page.locator('meta[name="omarkie-build"]').getAttribute("content");
  await expect(page.locator(".about-details")).toContainText(`(${build})`);
} finally { await closeElectron(application); }
