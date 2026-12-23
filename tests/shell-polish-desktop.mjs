import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { openView, viewWord } from "./shell-views.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { appReady } from "./app-readiness.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-shell-polish-desktop-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const root = fileURLToPath(new URL("..", import.meta.url));
const cleaner = fileURLToPath(new URL("./fixtures/clean-script.cjs", import.meta.url));
const name = "A Markdown NOTE.md";
const text = `# A Markdown NOTE\n\npublisher artifact\n\n| First | Second |\n|---|---|\n| One | Two |\n\n${Array.from({ length: 28 }, (_, i) => `Paragraph ${i + 1} keeps the changes pane long enough to scroll.`).join("\n\n")}\n\nMethods\n\nA reconst-\nruction.\n`;

async function withShell(language, run) {
  const data = await realpath(await mkdtemp(path.join(scratch, `omarkie-shell-polish-${language}-`)));
  const folder = path.join(data, "vault"), file = path.join(folder, name);
  await mkdir(folder);
  await writeFile(file, text);
  const record = { id: name, path: file, name, content: text, savedContent: text, diskHash: createHash("sha256").update(text).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(data, "session.json"), JSON.stringify({ version: 1, activeId: name, folder, documents: [record] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: language, OMARKIE_CLEAN_SCRIPT: JSON.stringify([process.execPath, cleaner, "complete"]) });
  delete env.OMARKIE_DEV_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  if (process.env.OMARKIE_SHELL_DEV_URL) env.OMARKIE_DEV_URL = process.env.OMARKIE_SHELL_DEV_URL;
  const app = await electron.launch({ args: [root, ...headlessArguments], env });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on("pageerror", error => errors.push(error.message));
    const viewport = async (width, height, zoom = 1) => {
      await app.evaluate(({ BrowserWindow }, [width, height, zoom]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(width, height);
        win.webContents.setZoomFactor(zoom);
      }, [width, height, zoom]);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width / zoom);
    };
    await viewport(1440, 900);
    await page.reload();
    await appReady(app, page);
    const t = createTranslator(language);
    const button = key => page.getByRole("button", { name: t(key), exact: true });
    const menu = async (group, caption) => {
      await page.locator(".menu-bar").getByRole("button", { name: t(group), exact: true }).press("Enter");
      const item = page.locator(".menu-bar-panel").getByRole("menuitem", { name: caption, exact: true });
      await expect(item).toBeVisible();
      return item;
    };
    await run({ page, app, viewport, t, button, menu });
    assert.deepEqual(errors, [], "renderer errors");
  } finally {
    await closeElectron(app);
  }
}

async function fieldGeometry(control) {
  assert.ok(await control.evaluate(el => {
    const label = el.closest("label"), text = document.createRange();
    text.selectNode(label.firstChild);
    const words = text.getBoundingClientRect(), field = el.getBoundingClientRect();
    return Math.abs(words.left - field.left) <= 1 && field.top - words.bottom >= 4;
  }), `left aligned label with a gap: ${await control.getAttribute("aria-label")}`);
}

async function targets(target) {
  await expect(target.first()).toBeVisible();
  assert.deepEqual(await target.evaluateAll(buttons => buttons.flatMap(button => {
    const box = button.getBoundingClientRect();
    const points = [[3, box.height / 2], [box.width - 3, box.height / 2], [box.width / 2, 3], [box.width / 2, box.height - 3]];
    return box.width >= 24 && box.height >= 24 && points.every(([x, y]) => button.contains(document.elementFromPoint(box.x + x, box.y + y))) ? [] : [button.getAttribute("aria-label") || button.textContent];
  })), [], "24 × 24 and hits at the edges");
}

const linux = process.platform === "linux";
test("EN shell: T1 centered title, T2 sentence-case menus, T3 dialog spacing, T4 targets, T6 Clean clearance, T7 visual focus order", { skip: !linux }, async () => {
  await withShell("en", async ({ page, viewport, t, button, menu }) => {
    const switcher = page.locator(".sidebar-switcher");
    if (!(await switcher.isVisible())) await button("切换侧栏").click();
    await switcher.hover();
    const heading = await page.locator(".sidebar-heading").boundingBox(), title = await switcher.boundingBox(), chevron = await switcher.locator("svg").boundingBox();
    assert.ok(Math.abs(title.y + title.height / 2 - heading.y - heading.height / 2) <= 1, "T1 heading is vertically centered");
    assert.ok(chevron.x >= title.x && chevron.x + chevron.width <= title.x + title.width, "T1 chevron is inside its button");

    // Tab walks the view words in the order they are read, then enters the left column.
    await viewWord(page, "files").focus();
    for (const id of ["layers", "study", "draw", "explode", "canvas", "reader", "tutor", "outline"]) {
      await page.keyboard.press("Tab");
      await expect(viewWord(page, id)).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(switcher).toBeFocused();
    await page.locator(".sidebar-footer button").last().focus();
    await page.keyboard.press("Tab");
    await expect(page.locator(".quick-actions .sidebar-toggle")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator(".sidebar-footer button").last()).toBeFocused();

    await menu("文件", "Open file…");
    await expect(page.getByRole("menuitem", { name: "Export PDF…", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Import Word / other formats…", exact: true })).toBeVisible();
    await expect(page.locator(".document-title")).toHaveText(name);
    await page.keyboard.press("Escape");
    await menu("段落", "YAML front matter");
    await expect(page.getByRole("menuitem", { name: "Table of contents", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    await (await menu("文件", "New file in folder…")).click();
    const newFile = page.getByRole("textbox", { name: t("文件名称"), exact: true });
    await fieldGeometry(newFile);
    const pathText = await page.locator(".file-operation-path").boundingBox();
    const nameLabel = await page.locator(".file-operation-path + label").boundingBox();
    assert.ok(nameLabel.y - pathText.y - pathText.height >= 10, "T3 path and Name are separated");
    await page.keyboard.press("Escape");
    await (await menu("文件", "Properties…")).click();
    await fieldGeometry(page.getByRole("textbox", { name: t("属性名称"), exact: true }));
    await fieldGeometry(page.getByRole("textbox", { name: t("JSON 值"), exact: true }));
    await page.keyboard.press("Escape");

    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await rich.locator("td").first().click();
    await targets(page.locator(".document-editor:not([hidden]) .table-grip:visible"));
    await targets(page.locator(".document-editor:not([hidden]) .table-tools:visible button"));
    for (const axis of ["row", "column"]) {
      const size = await page.locator(`.table-grip-${axis}:visible svg`).boundingBox();
      assert.deepEqual([size.width, size.height], axis === "row" ? [8, 14] : [14, 8]);
    }
    await page.getByTestId("learning-mode-toggle").click();
    await openView(page, "study");
    await page.locator("[data-study-more]").click();
    await page.locator("details.study-confidence > summary").click();
    const dot = page.locator(".study-confidence:visible button").first();
    await dot.scrollIntoViewIfNeeded();
    await targets(dot);
    assert.equal(await dot.evaluate(element => getComputedStyle(element, "::after").width), "10px");
    await dot.click({ position: { x: 3, y: 12 } });
    await expect(dot).toHaveAttribute("data-confidence", "1");
    await page.getByTestId("learning-mode-toggle").click();

    for (const zoom of [1, 2]) {
      await viewport(1440, 900, zoom);
      await (await menu("文件", "Clean converted text…")).click();
      await button("查看差异").click();
      const scroll = page.locator(".clean-layer-scroll");
      await scroll.focus();
      await page.keyboard.press("End");
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      assert.ok(await scroll.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector(".statusbar").getBoundingClientRect().top + 1), `T6 at ${zoom * 100}%`);
      await expect(scroll.locator("pre").last()).toContainText("A reconstruction.");
      await page.keyboard.press("Escape");
      await expect(scroll).toHaveCount(0);
    }
    // A frame-late focus hand-off from Clean once sent the next key, the File menu's Enter, into the editor.
    await (await menu("文件", "Clean converted text…")).click();
    assert.equal(await page.locator(".clean-layer-scroll").evaluate(async scroll => {
      scroll.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await Promise.resolve(); await Promise.resolve();
      return !!document.activeElement?.closest(".document-editor");
    }), true, "closing Clean hands focus to the editor before the next key");
  });
});

test("ES shell at 720 CSS px: T3 Theme, T8 plugin actions, T9 dictionary names, T10 Payload buttons, T11 terms", { skip: !linux }, async () => {
  await withShell("es", async ({ page, viewport, t, button, menu }) => {
    await viewport(1440, 900, 2);
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog", { name: t("偏好设置"), exact: true })).toBeVisible();
    await fieldGeometry(page.getByRole("combobox", { name: t("主题"), exact: true }));
    const dictionaries = page.getByRole("group", { name: t("拼写检查语言"), exact: true });
    await expect(dictionaries.locator('label:has(input[value="ca"])')).toHaveText("catalán");
    await expect(dictionaries.locator('label:has(input[value="es-ES"])')).toHaveText(/español.*España/u);
    assert.deepEqual(await dictionaries.evaluate(el => {
      const names = new Intl.DisplayNames(document.documentElement.lang, { type: "language", fallback: "none" });
      return [...el.querySelectorAll("input")].filter(option => {
        let expected;
        try { expected = names.of(option.value); } catch { /* unsupported code */ }
        return option.closest("label").textContent.trim() !== (expected ?? option.value);
      }).map(option => option.value);
    }), [], "T9 option values stay dictionary codes; labels are localized with an honest fallback");
    await page.keyboard.press("Escape");
    await (await menu("文件", "Grafo de la bóveda…")).press("Escape");
    await page.locator(".menu-bar").getByRole("button", { name: t("显示"), exact: true }).press("Enter");
    await expect(page.getByRole("menuitemcheckbox", { name: "Dibujar", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await (await menu("Omarkie", "Gestión de complementos…")).click();
    const plugins = page.getByRole("dialog", { name: t("插件管理"), exact: true });
    await expect(plugins.getByText(/^Complementos de la comunidad/u)).toBeVisible();
    const actions = plugins.locator(".plugin-actions");
    await expect(actions.first()).toBeVisible();
    assert.deepEqual(await actions.evaluateAll(rows => rows.flatMap(row => [...row.children].flatMap(item => {
      const text = document.createRange(); text.selectNodeContents(item);
      const rect = item.getBoundingClientRect(), bounds = row.getBoundingClientRect();
      return text.getClientRects().length === 1 && rect.right <= bounds.right + 1 ? [] : [item.textContent];
    }))), [], "T8 rows can wrap but each caption or shortcut is one line and stays in its card");
    await page.keyboard.press("Escape");

    await button("Payload").click();
    const send = button("Send text for summary");
    const preferences = page.locator(".payload-panel").getByRole("button", { name: t("偏好设置"), exact: true });
    await expect(send).toBeDisabled();
    for (const control of [send, preferences]) {
      await expect(control).toBeVisible();
      assert.ok(await control.evaluate(el => {
        const style = getComputedStyle(el), panel = el.closest(".payload-panel").getBoundingClientRect(), box = el.getBoundingClientRect();
        return style.borderTopStyle === "solid" && parseFloat(style.borderTopWidth) >= 1 && box.height >= 24 && box.right <= panel.right;
      }), "T10 button has visible outline geometry and stays inside the panel");
    }
    await preferences.click();
    await expect(page.getByRole("dialog", { name: t("偏好设置"), exact: true })).toBeVisible();
  });
});

test("the top bar fits a narrow or zoomed window: every menu and view word stays inside, and Draw never slides the page", { skip: !linux }, async () => {
  for (const language of ["en", "es"]) await withShell(language, async ({ page, viewport }) => {
    const outside = selector => page.locator(selector).evaluateAll(items => items.flatMap(item => {
      const box = item.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.left >= 0 && box.right <= innerWidth && item.contains(hit) ? [] : [item.getAttribute("aria-label") ?? item.textContent];
    }));
    for (const [width, zoom] of [[720, 1], [1438, 2], [1280, 2], [960, 2], [720, 2]]) {
      const at = `${language} at ${width / zoom} CSS px`;
      await viewport(width, 900, zoom);
      await expect.poll(() => outside(".menu-bar-item > button, .view-word"), { message: `covered or off-window in the top bar, ${at}` }).toEqual([]);
      const files = page.locator('[data-view="files"]');
      if (await files.getAttribute("aria-pressed") !== "true") await files.click();
      await expect.poll(() => page.evaluate(() => document.querySelector(".sidebar").getBoundingClientRect().top - document.querySelector(".toolbar").getBoundingClientRect().bottom), { message: `the Files drawer starts right under the top bar, ${at}` }).toBe(0);
      await files.click();
      const menus = page.locator(".menu-bar-item > button");
      for (let index = 0; index < await menus.count(); index++) {
        await menus.nth(index).click();
        const panel = await page.locator(".menu-bar-panel").boundingBox();
        assert.ok(panel.x >= 0 && panel.x + panel.width <= width / zoom, `menu ${index} runs off the window, ${at}`);
        await page.keyboard.press("Escape");
      }
      const draw = page.locator('[data-view="draw"]');
      for (const pressed of ["true", "false"]) {
        await draw.click();
        await expect(draw).toHaveAttribute("aria-pressed", pressed);
        assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollLeft, document.documentElement.scrollWidth - innerWidth]), [0, 0], `Draw slides the page, ${at}`);
      }
    }
  });
});
