// Intent: the user asked omarkie to follow Infinitary's release style without Arch's -1 suffix.
// A packaged app's About dialog, opened from the app menu, shows the version (0.5.0-alpha.N or 0.5.0),
// whether it is Alpha or Stable, what is new in plain everyday words, and the commit.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "playwright/test";
import { stampBuild } from "../scripts/build-version.mjs";
import { prepareElectronApplication } from "../scripts/prepare-electron.mjs";
import { loadReleaseNotes } from "../scripts/release-notes.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const t = createTranslator("en");
const { items: notes050 } = await loadReleaseNotes({ version: "0.5.0", channel: "stable" });

await promisify(execFile)(process.execPath, ["scripts/icon.mjs"]);
const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-about-build-"));
const alphaBuild = { version: "0.5.0-alpha.10", core: "0.5.0", channel: "alpha", commit: "cf5d15f1edcd" };
const stableBuild = { version: "0.5.0", core: "0.5.0", channel: "stable", commit: "cf5d15f1edcd" };
const rawIndex = await readFile("dist/index.html", "utf8");

try {
  // Own application copy per run: shards share build/ and one shard's prepare would delete another's app.
  const application = await prepareElectronApplication(
    process.platform === "win32" ? "windows" : process.platform,
    alphaBuild,
    path.join(root, "application"),
  );

  async function verifyPackagedAbout(build, expectedChannel, screenshotName) {
    const data = path.join(root, `data-${build.channel}`);
    await mkdir(data, { recursive: true });
    const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: "en" });
    delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: [application, ...headlessArguments], env });
    try {
      const page = await app.firstWindow();
      await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible({ timeout: 60_000 });
      await page.getByRole("button", { name: "Omarkie", exact: true }).click();
      await page.getByRole("menuitem", { name: t("关于 Omarkie"), exact: true }).click();
      const dialog = page.getByRole("dialog", { name: t("关于 Omarkie"), exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".about-version")).toHaveText(build.version);
      await expect(dialog.locator(".about-channel")).toHaveText(expectedChannel);
      const details = dialog.locator(".about-details");
      assert.deepEqual(
        (await details.innerText()).split("\n"),
        [t("本地 Markdown 写作空间"), t("MIT 开源 · 独立实现"), `Commit ${build.commit}`],
      );
      const whatsNew = dialog.locator(".about-whats-new");
      await expect(whatsNew.locator("h3")).toHaveText(t("What's new"));
      assert.deepEqual(await whatsNew.locator("li").allInnerTexts(), notes050);
      assert.ok(!(await dialog.innerText()).includes("-1"), "About must never show Arch's -1 package suffix");
      assert.equal(await app.evaluate(({ app }) => app.getVersion()), build.version, "the application must report the logical version");
      if (process.env.OMARKIE_QA_DIR) {
        await dialog.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, screenshotName) });
      }
    } finally {
      await closeElectron(app);
    }
  }

  await verifyPackagedAbout(alphaBuild, t("Alpha"), "about-alpha.png");
  // Re-stamp the same prepared app copy as the promoted stable build without re-copying node_modules.
  await writeFile(path.join(application, "dist/index.html"), stampBuild(rawIndex, { ...stableBuild, notes: notes050 }));
  const manifestPath = path.join(application, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, version: stableBuild.version }, null, 2));
  await verifyPackagedAbout(stableBuild, t("Stable"), "about-stable.png");
  console.log("ok About shows packaged alpha and stable versions, channel labels, plain What's new list and commit");
} finally {
  await rm(root, { recursive: true, force: true });
}
