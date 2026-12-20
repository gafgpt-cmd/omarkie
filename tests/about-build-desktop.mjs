// Intent: several packaged 0.4.0 builds were installed in turn and About kept reading 0.4.0, the build name in
// parentheses behind it. A packaged app's About, opened from the app menu, shows the whole build name on a line of
// its own: the name `pacman -Q omarkie` prints, read here from Git itself.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "playwright/test";
import pkg from "../package.json" with { type: "json" };
import { prepareElectronApplication } from "../scripts/prepare-electron.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const git = args => execFileSync("git", args, { encoding: "utf8" }).trim();
const build = `${pkg.version}.r${git(["rev-list", "--count", "HEAD"])}.g${git(["rev-parse", "--short", "HEAD"])}`;
const t = createTranslator("en");

await promisify(execFile)(process.execPath, ["scripts/icon.mjs"]);
const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-about-build-")), data = path.join(root, "data");
await mkdir(data);
// Own application copy per run: shards share build/ and one shard's prepare would delete another's app.
const application = await prepareElectronApplication(process.platform === "win32" ? "windows" : process.platform, path.join(root, "application"));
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
  const [line, next] = (await details.innerText()).split("\n");
  assert.equal(line, build, "About must give the packaged build name a line of its own, not the bare version");
  assert.equal(next, t("本地 Markdown 写作空间"));
  console.log(`ok About names the packaged build: ${line}`);
} finally {
  await closeElectron(app);
  await rm(root, { recursive: true, force: true });
}
