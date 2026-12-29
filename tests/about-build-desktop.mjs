// Intent: the user asked for plain version numbers with nothing added to the end, and the commit of an installed build
// must stay findable for bug reports. A packaged app's About, opened from the app menu, shows the version alone on its
// first line and the commit on its last. scripts/build-version.mjs works both out; tests/build-version.test.mjs owns that.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "playwright/test";
import { prepareElectronApplication } from "../scripts/prepare-electron.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Not package.json's version: main counts on from the version typed there.
const build = { version: "0.4.37", commit: "1c6fa8ee04d1" };
const t = createTranslator("en");

await promisify(execFile)(process.execPath, ["scripts/icon.mjs"]);
const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-about-build-")), data = path.join(root, "data");
await mkdir(data);
// Own application copy per run: shards share build/ and one shard's prepare would delete another's app.
const application = await prepareElectronApplication(process.platform === "win32" ? "windows" : process.platform, build, path.join(root, "application"));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [application, ...headlessArguments], env });
try {
  const page = await app.firstWindow();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Omarkie", exact: true }).click();
  await page.getByRole("menuitem", { name: t("关于 Omarkie"), exact: true }).click();
  const details = page.getByRole("dialog", { name: t("关于 Omarkie"), exact: true }).locator(".about-details");
  await expect(details).toBeVisible();
  assert.deepEqual((await details.innerText()).split("\n"), ["0.4.37", t("本地 Markdown 写作空间"), t("MIT 开源 · 独立实现"), "Commit 1c6fa8ee04d1"]);
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), "0.4.37", "the application must report the version its package carries");
  if (process.env.OMARKIE_QA_DIR) await page.getByRole("dialog", { name: t("关于 Omarkie"), exact: true }).screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, "about-build.png") });
  console.log("ok About shows the packaged version and its commit");
} finally {
  await closeElectron(app);
  await rm(root, { recursive: true, force: true });
}
