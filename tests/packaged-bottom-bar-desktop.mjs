// Every bottom-bar button on the installed app: the sidebar Navigate row, the View/Study/Sync groups and the Fold bar's Compare and export row.
// Same knobs as packaged-editing-desktop: OMARKIE_EXECUTABLE, OMARKIE_APP, OMARKIE_SHOTS (one screenshot per step), OMARKIE_NO_SANDBOX.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const executablePath = process.env.OMARKIE_EXECUTABLE || (await import("electron")).default;
const app = process.env.OMARKIE_APP || (process.env.OMARKIE_EXECUTABLE ? undefined : ".");
const args = [...(app ? [app] : []), ...headlessArguments, "--enable-features=CDPScreenshotNewSurface", ...(process.env.OMARKIE_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])];
const shots = process.env.OMARKIE_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const sha = text => createHash("sha256").update(text).digest("hex");
const source = ["# Beta blockers", "", "## Mechanism", "",
  "Beta blockers block beta-1 receptors in the heart, so heart rate and contractility fall and myocardial oxygen demand drops with them.", "",
  "Cardioselective agents such as metoprolol and bisoprolol act mostly on beta-1 receptors at usual doses, which spares the bronchi.", "",
  "## Uses", "",
  "They are used for angina, heart failure with reduced ejection fraction, rate control in atrial fibrillation and after myocardial infarction.", "",
  "Perioperatively they are continued in patients who already take them, because stopping them abruptly causes rebound tachycardia.", ""].join("\n");

let language, application, page;
const pass = (step, detail) => console.log(`ok ${language} ${step}: ${detail}`);
const shot = name => shots ? page.screenshot({ path: path.join(shots, `${language}-${name}.png`) }) : undefined;
const quick = () => page.locator(".quick-actions");
const footer = () => page.locator(".sidebar-footer");
const dialog = () => page.locator('.utility-dialog[role="dialog"]');

// Esc closes the panel and gives focus back to the button that opened it.
async function opensAndEscapes(button, step, panel = dialog()) {
  await button.click();
  await expect(panel).toBeVisible();
  await shot(step);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
  pass(step, "opens a panel; Esc closes it and focus returns");
}

async function run(lang) {
  language = lang;
  const home = await mkdtemp(path.join(os.tmpdir(), `omarkie-bottom-bar-${lang}-`));
  const vault = path.join(home, "vault"), other = path.join(home, "other"), file = path.join(vault, "note.md"), exported = path.join(home, "export.md");
  await mkdir(vault); await mkdir(other);
  await writeFile(path.join(other, "third.md"), "# Third\n");
  await writeFile(file, source);
  await writeFile(path.join(vault, "second.md"), "# Second\n\nAnother note.\n");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "n", folder: null,
    documents: [{ id: "n", path: file, name: "note.md", content: source, savedContent: source, diskHash: sha(source), lineEnding: "\n" }] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: lang, OMARKIE_TEST_HIDDEN: "0" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ executablePath, args, env, timeout: 60000 });
  try {
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await application.evaluate(({ BrowserWindow, dialog }, [folder, out]) => {
      BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1400, height: 900 });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      let saved = 0;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: out.replace(/\.md$/, `-${++saved}.md`) });
    }, [other, exported]);
    await page.locator(".rich-document:visible").first().waitFor({ timeout: 60000 });
    await expect(page.locator("aside.sidebar")).toBeVisible({ timeout: 60000 });
    await shot("01-launch");

    // Every bottom-bar button names its job; a button that cannot act says why.
    const buttons = page.locator(".sidebar-footer button, .quick-actions .quick-group button");
    const count = await buttons.count();
    assert.ok(count >= 8, `expected at least 8 bottom-bar buttons, saw ${count}`);
    for (let index = 0; index < count; index++) {
      const button = buttons.nth(index), label = await button.getAttribute("aria-label"), title = await button.getAttribute("title");
      assert.ok(label && title, `button ${index} has a name and a tooltip`);
      if (await button.getAttribute("aria-disabled") === "true") assert.ok(await button.getAttribute("aria-description"), `${label} is disabled with a reason`);
    }
    if (lang !== "zh") {
      const chrome = await page.locator(".sidebar-footer, .quick-actions, .menu-bar").evaluateAll(nodes => nodes.map(node => [node.textContent, ...[...node.querySelectorAll("[aria-label],[title]")].flatMap(el => [el.getAttribute("aria-label"), el.getAttribute("title")])].join(" ")).join(" "));
      assert.doesNotMatch(chrome, /[㐀-鿿]/, "no untranslated Chinese key in the bars");
    }
    pass("labels", `${count} buttons named, disabled ones give a reason`);

    // Navigate: Search and Recent open panels; Open folder runs last, after the Fold exports.
    await opensAndEscapes(footer().getByRole("button").nth(0), "02-search");
    await opensAndEscapes(footer().getByRole("button").nth(1), "03-recent");

    // View: sidebar, source, focus, theme.
    const view = quick().locator(".quick-group").first();
    const sidebar = view.getByRole("button").nth(0), sourceToggle = view.locator(".source-toggle"), focus = view.locator(".focus-toggle"), theme = view.locator(".theme-toggle");
    await sidebar.click();
    await expect(page.locator(".app-shell")).toHaveClass(/sidebar-hidden/);
    await shot("05-sidebar-hidden");
    await sidebar.click();
    await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
    pass("sidebar", "hides and shows");
    await sourceToggle.click();
    await expect(sourceToggle).toHaveAttribute("aria-pressed", "true");
    await shot("06-source");
    await sourceToggle.click();
    await expect(sourceToggle).toHaveAttribute("aria-pressed", "false");
    pass("source", "pressed state follows the mode");
    await focus.click();
    await expect(page.locator(".app-shell")).toHaveClass(/focus-mode/);
    await shot("07-focus");
    await page.keyboard.press("Escape");
    await expect(page.locator(".app-shell")).not.toHaveClass(/focus-mode/);
    pass("focus", "on with the button, off with Esc");
    const appearance = () => page.evaluate(() => document.documentElement.dataset.appearance);
    const before = await appearance();
    await theme.click();
    await expect.poll(appearance).not.toBe(before);
    await shot("08-theme");
    await theme.click();
    await expect.poll(appearance).toBe(before);
    pass("theme", `${before} -> other -> ${before}`);

    // Study: Study plan opens on the open folder. AI summary, on by default like every feature, opens its panel with
    // Send off until an endpoint is set up; Esc hands the caret back to the note (PayloadPanel's close), not to the button.
    const study = quick().locator(".quick-group").nth(1).getByRole("button").first();
    await expect(study).not.toHaveAttribute("aria-disabled", "true");
    await opensAndEscapes(study, "09-study-plan", page.locator("aside.study-plan"));
    const summary = quick().locator(".quick-group").nth(1).getByRole("button").nth(1);
    await expect(summary).not.toHaveAttribute("aria-disabled", "true");
    await summary.click();
    const payload = page.locator("aside.payload-panel");
    await expect(payload).toBeVisible();
    await expect(summary).toHaveAttribute("aria-expanded", "true");
    await expect(payload.locator("button.primary-button")).toBeDisabled();
    await shot("09-ai-summary");
    await page.keyboard.press("Escape");
    await expect(payload).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".rich-document"))).toBe(true);
    pass("ai summary", "opens its panel; Esc closes it and the note has focus");

    // Sync opens its panel.
    await opensAndEscapes(page.getByTestId("sync-button"), "10-sync");

    // Fold bar: Compare and export, one labelled row.
    await page.locator(".rich-document:visible").first().click();
    await page.keyboard.press("Control+Shift+H");
    const extras = page.locator(".fold-extras");
    await expect(extras).toBeVisible({ timeout: 30000 });
    await shot("11-fold");
    const extraButtons = extras.getByRole("button");
    let exports = 0;
    for (let index = 0, total = await extraButtons.count(); index < total; index++) {
      const button = extraButtons.nth(index), name = await button.getAttribute("aria-label") || (await button.textContent()).trim();
      if (await button.isDisabled() || await button.getAttribute("aria-disabled") === "true") {
        assert.match(await button.getAttribute("title") || "", /: /, `${name} says why it is disabled`);
        pass(`fold ${name}`, `disabled: ${await button.getAttribute("title")}`);
        continue;
      }
      const pressed = await button.getAttribute("aria-pressed");
      await button.click();
      if (pressed !== null && await button.evaluate(element => element.classList.contains("fold-edition-toggle"))) {
        // Edition asks which earlier edition first; Esc leaves the fold as it was. The picker mounts in a React
        // transition, so an Esc sent before it shows reaches the fold itself and closes it.
        const picker = page.locator(".fold-edition-pick");
        await expect(picker).toBeVisible();
        await shot(`12-fold-${index}`);
        await page.keyboard.press("Escape");
        await expect(picker).toHaveCount(0);
        await expect(button).toHaveAttribute("aria-pressed", "false");
        await expect(extras).toBeVisible();
        pass(`fold ${name}`, "opens the edition picker; Esc leaves the fold as it was");
      } else if (pressed !== null) {
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await shot(`12-fold-${index}`);
        await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "false");
        pass(`fold ${name}`, "toggles on and off");
      } else if (await button.getAttribute("aria-haspopup") === "dialog" || await dialog().count()) {
        await expect(page.locator('[role="dialog"]').last()).toBeVisible();
        await shot(`12-fold-${index}`);
        await page.keyboard.press("Escape");
        await expect(button).toBeFocused();
        pass(`fold ${name}`, "opens; Esc closes and focus returns");
      } else {
        const written = exported.replace(/\.md$/, `-${++exports}.md`);
        await expect.poll(() => stat(written).then(file => file.size > 0, () => false)).toBe(true);
        await shot(`12-fold-${index}`);
        pass(`fold ${name}`, "writes the export file");
      }
    }
    assert.equal(exports, 2, "Markdown and Marp both exported");

    await page.keyboard.press("Control+Shift+H");
    await expect(extras).toHaveCount(0);
    // Fold left Learning mode on, so the sidebar shows Layers: read the open folder from the app.
    const listed = () => page.evaluate(async () => (await window.desktop.scan()).value?.files.map(entry => entry.name));
    await footer().getByRole("button").nth(2).click();
    await expect.poll(listed).toEqual(["third.md"]);
    // The chosen folder stays, even though the open note lives elsewhere.
    await page.waitForTimeout(2000);
    assert.deepEqual(await listed(), ["third.md"]);
    await shot("13-folder");
    pass("open folder", "the chosen folder opens and stays open");
    // The open note sits outside the open folder yet stays saved on disk, so Fold export still works without changing the open folder.
    await page.locator(".rich-document:visible").first().click();
    await page.keyboard.press("Control+Shift+H");
    await expect(extras).toBeVisible({ timeout: 30000 });
    const markdown = extras.locator(".fold-export").first();
    await expect(markdown).not.toHaveAttribute("aria-disabled", "true");
    await markdown.click();
    const outsideExport = exported.replace(/\.md$/, `-${++exports}.md`);
    await expect.poll(() => stat(outsideExport).then(file => file.size > 0, () => false)).toBe(true);
    assert.deepEqual(await listed(), ["third.md"]);
    pass("fold export outside folder", "exports saved note outside open folder without changing open folder");
    // An unsaved new note disables Fold export and explains why it waits.
    await page.keyboard.press("Control+n");
    await expect(page.locator(".rich-document:visible").first()).toHaveAttribute("contenteditable", "true");
    await page.keyboard.type("# Unsaved draft\n\nSome paragraph long enough for fold.\n");
    await page.keyboard.press("Control+Shift+H");
    await expect(extras).toBeVisible({ timeout: 30000 });
    await expect(markdown).toHaveAttribute("aria-disabled", "true");
    assert.ok(await markdown.getAttribute("aria-description"), "export says why it waits");
    pass("fold export unsaved note", `disabled: ${await markdown.getAttribute("title")}`);
  } finally {
    await closeElectron(application);
  }
}

for (const lang of ["en", "es"]) await run(lang);
