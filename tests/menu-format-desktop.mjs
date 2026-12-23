// Menu audit, part 1 of 3: writing-mode checks, preferences, fonts, themes, heading and inline formatting, dialogs.
import { expect } from "playwright/test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import groups from "../shared/commands.json" with { type: "json" };
import { closeElectron } from "./desktop-window.mjs";
import { application, auditEdits, command, data, dialogs, fixture, formatEdits, launch, menu, page, pass, preferenceState, preferences, rich, runMenuAudit, sourceText, t } from "./menu-audit.mjs";
async function auditFontRestart() {
  await preferences().getByLabel("Text font", { exact: true }).selectOption("literata");
  await preferences().getByLabel("Heading font", { exact: true }).selectOption("inter");
  await preferences().getByLabel("Code font", { exact: true }).selectOption("jetbrains-mono");
  await preferences().getByLabel("Interface font", { exact: true }).selectOption("lato");
  await preferences().getByLabel("Body font size", { exact: true }).fill("19");
  await closeElectron(application); await launch();
  await expect(rich()).toHaveCSS("font-size", "19px");
  await expect(rich()).toHaveCSS("font-family", /Literata/);
  await expect(rich().locator("h1")).toHaveCSS("font-family", /Inter/);
  await expect(rich().locator(".fence-body:visible").first()).toHaveCSS("font-family", /JetBrains/);
  await expect(page.locator(".menu-bar-item > button").first()).toHaveCSS("font-family", /Lato/);
  pass("Font and size restart persistence", "19 px Literata survives a full app restart");
}
await runMenuAudit(async () => {
  if (process.argv.includes("--font-restart-only")) {
    await page.getByRole("button", { name: "space-explainer.md", exact: true }).click({ force: true });
    await expect(rich().getByRole("heading", { name: /How Far Is a Light-Year/ })).toBeVisible();
    await menu("Omarkie", "Preferences…");
    await auditFontRestart();
    return;
  }
  await expect.poll(() => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("bold").enabled)).toBe(true);
  await command("source");
  await expect.poll(() => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("bold").enabled)).toBe(false);
  await command("source");
  await expect.poll(() => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("bold").enabled)).toBe(true);
  pass("Native context availability", "Rich formatting is disabled while source mode is active");
  // Focus is a bottom-bar toggle: its pressed state is the mark; More no longer repeats it.
  await command("focus", "shortcut");
  await expect(page.locator(".quick-actions .focus-toggle")).toHaveAttribute("aria-pressed", "true");
  await command("focus", "toolbar");
  await expect(page.locator(".quick-actions .focus-toggle")).toHaveAttribute("aria-pressed", "false");
  pass("Bottom bar Focus toggle", "Shortcut and the bottom-bar button share one pressed state");
  for (const action of ["typewriter"]) {
    await command(action, "shortcut");
    const group = groups.find(entry => entry.items.some(item => item.action === action));
    const opener = page.locator(".menu-bar").getByRole("button", { name: t(group.title), exact: true });
    await opener.press("Enter");
    const label = t(group.items.find(item => item.action === action).label);
    const toggle = page.locator(".menu-bar-panel").getByRole("menuitemcheckbox", { name: label, exact: true });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(toggle).toContainText("✓");
    await opener.press("Enter"); await command(action, "shortcut");
    pass(`Menu bar checked mark: ${action}`, "Visible checkmark and ARIA state match the active writing mode");
  }
  await fixture("# Other document\n");
  await menu(t("帮助"), t("展示示例"));
  await expect(rich().getByRole("heading", { name: /Seven Days on the Lighthouse Coast/ })).toBeVisible();
  pass("Help > Showcase Examples", "Opens the bundled showcase");
  await page.getByRole("button", { name: "space-explainer.md", exact: true }).click({ force: true });
  await expect(rich().getByRole("heading", { name: /How Far Is a Light-Year/ })).toBeVisible();
  await command("showcase", "native");
  await expect(rich().getByRole("heading", { name: /Seven Days on the Lighthouse Coast/ })).toBeVisible();
  pass("Native Help > Showcase Examples", "Switches from another document to the bundled travel journal");
  await page.getByRole("button", { name: "space-explainer.md", exact: true }).click({ force: true });
  await expect(rich().getByRole("heading", { name: /How Far Is a Light-Year/ })).toBeVisible();
  await menu("Omarkie", "Preferences…");
  const hasHelvetica = await page.evaluate(async () => { try { await new FontFace("audit-local", 'local("Helvetica Neue")').load(); return true; } catch { return false; } });
  if (!hasHelvetica) {
    await page.evaluate(() => localStorage.setItem("omarkie-preferences", JSON.stringify({ documentFont: "helvetica" })));
    await page.reload(); await expect(rich()).toBeVisible();
    await page.getByRole("button", { name: "space-explainer.md", exact: true }).click({ force: true });
    await expect(rich().getByRole("heading", { name: /How Far Is a Light-Year/ })).toBeVisible();
    await command("preferences");
    // The saved choice is kept and still shown; only unchosen fields stop offering the missing font.
    await expect(preferences().getByLabel("Text font", { exact: true })).toHaveValue("helvetica");
    await expect(preferences().getByLabel("Heading font", { exact: true }).locator('option[value="helvetica"]')).toHaveCount(0);
    await expect.poll(async () => (await preferenceState()).documentFont).toBe("helvetica");
    await preferences().getByLabel("Text font", { exact: true }).selectOption("theme");
    pass("Unavailable saved local font", "A saved font missing on this system stays saved and selected; it is not offered elsewhere");
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
  const targets = [["Text font", ".rich-document p"], ["Heading font", ".rich-document h1"], ["Code font", ".rich-document .fence-body:visible"], ["Interface font", ".menu-bar-item > button"]];
  const families = { "open-sans": "Open Sans", "pt-serif": "PT Serif", merriweather: "Merriweather", lato: "Lato", vollkorn: "Vollkorn", helvetica: "Helvetica Neue", "toypora-mono": "Lucida Console", literata: "Literata", inter: "Inter", "jetbrains-mono": "JetBrains Mono", "liberation-sans": "Arimo", "liberation-serif": "Tinos" };
  for (const [label, selector] of targets) {
    const select = preferences().getByLabel(label, { exact: true });
    const choices = await select.locator("option").evaluateAll(options => options.map(option => ({ id: option.value, name: option.textContent })));
    for (const { id, name } of choices) {
      await select.selectOption(id);
      const target = page.locator(".document-editor:not([hidden]) " + selector).first();
      const element = label === "Interface font" ? page.locator(selector).first() : target;
      const expected = families[id];
      if (expected && !["helvetica", "toypora-mono"].includes(id)) {
        // The CSS that registers a bundled face is loaded on demand.
        await expect.poll(() => page.evaluate(async family =>
          (await document.fonts.load(`16px "${family}"`, "Omarkie")).some(face => face.status === "loaded"), expected)).toBe(true);
      }
      await element.evaluate(element => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) if (/[A-Za-z]/.test(node.textContent || "") && node.parentElement.getClientRects().length) {
          node.parentElement.dataset.fontAudit = "true";
          node.parentElement.getBoundingClientRect();
          return;
        }
        throw new Error("Font target has no visible text");
      });
      await page.evaluate(() => document.fonts.ready);
      const computed = await element.evaluate(element => getComputedStyle(element).fontFamily);
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: '[data-font-audit="true"]' });
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      assert.ok(fonts.some(font => font.glyphCount > 0), `${label} ${name}: actual glyphs are rendered`);
      await page.locator('[data-font-audit="true"]').evaluate(element => { delete element.dataset.fontAudit; });
      if (families[id]) {
        assert.ok(computed.includes(expected), `${label} ${name}: computed ${computed}`);
        assert.equal(name, expected, `${label}: label names the actual font`);
        if (["helvetica", "toypora-mono"].includes(id))
          assert.ok(await page.evaluate(async family => { try { await new FontFace("audit-local", `local("${family}")`).load(); return true; } catch { return false; } }, expected), `${name}: chosen local face exists, no silent fallback`);
        const renderedFamilies = [expected, ...({ "jetbrains-mono": ["JetBrainsMono Nerd Font"], "liberation-sans": ["Liberation Sans"], "liberation-serif": ["Liberation Serif"] }[id] || [])];
        assert.ok(fonts.some(font => font.glyphCount > 0 && renderedFamilies.some(family => font.familyName.replaceAll(" ", "").toLowerCase().includes(family.replaceAll(" ", "").toLowerCase()))), `${label} ${name}: selected face renders actual glyphs (${fonts.map(font => font.familyName)})`);
      } else assert.ok(computed, `${name}: computed font`);
      pass(`${label}: ${name}`, "Matching element uses a loaded font", `${computed}; ${fonts.map(font => font.familyName).join(", ")}`);
    }
    await select.selectOption("theme");
  }
  const size = preferences().getByLabel("Body font size", { exact: true });
  for (const n of [20, 14, 28, 12, 18]) {
    await size.fill(String(n)); await expect(rich()).toHaveCSS("font-size", `${n}px`);
  }
  pass("Body font size increase/decrease/bounds", "Computed font size follows the control from 12 to 28 px");
  await auditFontRestart();
  await menu("Omarkie", "Preferences…");
  await preferences().getByRole("button", { name: "Restore Toypora classic reading", exact: true }).click({ force: true });
  await expect(rich()).toHaveCSS("font-size", "16px");
  await expect(rich()).toHaveCSS("font-family", /Open Sans/);
  for (const label of ["Text font", "Heading font", "Code font", "Interface font"]) await expect(preferences().getByLabel(label, { exact: true })).toHaveValue("theme");
  await expect(preferences().getByLabel("Theme", { exact: true })).toHaveValue("toypora");
  pass("Restore Toypora classic reading", "Resets fonts, size and theme");
  await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
  await rich().focus(); await page.keyboard.press("F9");
  await expect(page.locator(".app-shell")).toHaveClass(/typewriter-mode/);
  await page.locator(".menu-bar").getByRole("button", { name: "Display", exact: true }).press("Enter");
  await expect(page.locator(".menu-bar-panel").getByRole("menuitemcheckbox", { name: /Typewriter mode/ })).toBeChecked();
  await page.keyboard.press("Escape"); await page.keyboard.press("F9");
  pass("Typewriter menu check", "Checked mark follows keyboard state");
  await page.locator(".menu-bar").getByRole("button", { name: "File", exact: true }).press("Enter");
  await expect(page.locator(".menu-bar-panel").getByText(t("新建窗口"), { exact: true })).toHaveCount(0);
  await expect(page.locator(".menu-bar-panel").getByText(t("新建标签页"), { exact: true })).toHaveCount(0);
  assert.equal(await application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("newWindow") != null), false);
  assert.equal(await application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("newTab") != null), false);
  await page.keyboard.press("Escape");
  await expect(page.locator(".quick-actions").getByRole("button", { name: t("新建窗口"), exact: true })).toHaveCount(0);
  await expect(page.locator(".quick-actions").getByRole("button", { name: t("新建标签页"), exact: true })).toHaveCount(0);
  pass("Unsupported Electron window/tab commands", "Unavailable native window controls are hidden");
  for (const [action, key, className] of [["focus", "F8", "focus-mode"], ["typewriter", "F9", "typewriter-mode"], ["sidebar", "Control+Shift+l", "sidebar-hidden"]]) {
    for (const route of ["menu", "toolbar", "native", "shortcut"]) {
      await rich().focus();
      const before = (await page.locator(".app-shell").getAttribute("class")).includes(className);
      await command(action, route);
      await expect.poll(async () => (await page.locator(".app-shell").getAttribute("class")).includes(className)).toBe(!before);
      const checked = action === "sidebar" ? before : !before;
      await expect.poll(() => application.evaluate(({ Menu }, action) => Menu.getApplicationMenu().getMenuItemById(action).checked, action)).toBe(checked);
      await page.locator(".menu-bar").getByRole("button", { name: "Display", exact: true }).press("Enter");
      await expect(page.getByRole("menuitemcheckbox", { name: t(groups.flatMap(group => group.items).find(item => item.action === action).label), exact: true })).toHaveAttribute("aria-checked", String(checked));
      await page.keyboard.press("Escape");
      await command(action);
      pass(`${action}: ${route} (${key})`, "Observable view and both menu checkmarks agree");
    }
  }
  await command("preferences", "shortcut");
  const themeSelect = preferences().getByLabel("Theme", { exact: true });
  const themeIds = await themeSelect.locator("option").evaluateAll(options => options.map(option => option.value));
  for (const [index, id] of themeIds.entries()) {
    await themeSelect.selectOption(id);
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await expect(preferences().locator('.theme-choice[aria-pressed="true"]')).toHaveCount(1);
    const ink = await preferences().locator('.theme-choice[aria-pressed="true"] .theme-preview').evaluate(element => getComputedStyle(element).color);
    await expect(rich()).toHaveCSS("color", ink);
    pass(`Theme: ${id}`, "Theme and selected preview change together");
    await themeSelect.selectOption(id === "toypora" ? "light" : "toypora");
    await preferences().locator(".theme-choice").nth(index).click({ force: true });
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await expect(rich()).toHaveCSS("color", ink);
    pass(`Theme preview button: ${id}`, "Clicking the preview applies the advertised colors");
  }
  await themeSelect.selectOption("toypora");
  for (const [key, label, value] of [["readingSpeed", "阅读速度（词/分钟）", 300], ["tabSize", "缩进宽度", 4], ["imageFolder", "复制图片到", "audit images"], ["imageUploader", "PicGo Server 地址", "http://127.0.0.1:36677/upload"], ["pdfPaper", "PDF 纸张", "letter"], ["pdfMargin", "PDF 页边距", 45], ["pdfHeader", "PDF 页眉", "Audit header"], ["pdfFooter", "PDF 页脚", "Audit footer"]]) {
    const field = preferences().getByLabel(t(label), { exact: true });
    if (await field.evaluate(element => element.tagName === "SELECT")) await field.selectOption(String(value));
    else await field.fill(String(value));
    await expect.poll(async () => (await preferenceState())[key]).toBe(value);
    pass(`Preferences: ${t(label)}`, "Control saves its value for its consumer", String(value));
  }
  for (const [key, label] of [["imageAutoUpload", "插入后通过 PicGo 自动上传"], ["remoteImages", "显示远程图片"], ["imagePrefix", "相对图片路径使用 ./ 前缀"], ["imageEscape", "自动转义图片路径"], ["spellcheck", "拼写检查"], ["autoPair", "自动配对括号与引号"], ["highlight", "高亮：==文字=="], ["subscript", "下标：H~2~O"], ["superscript", "上标：X^2^"], ["emoji", "Emoji：:smile:"], ["inlineMath", "行内公式：$x^2$"]]) {
    const field = preferences().getByLabel(t(label), { exact: true });
    for (const checked of [false, true]) {
      await field.setChecked(checked, { force: true });
      await expect.poll(async () => (await preferenceState())[key]).toBe(checked);
      // The app draws its own underlines; Chromium's native marking stays off.
      if (key === "spellcheck") {
        await expect(rich()).toHaveAttribute("spellcheck", "false");
        await expect.poll(() => page.evaluate(() => CSS.highlights.has("omarkie-spelling"))).toBe(checked);
      }
    }
    if (["imageAutoUpload", "remoteImages"].includes(key)) await field.uncheck({ force: true });
    pass(`Preferences: ${t(label)}`, "Both checkbox states save; remote access restored to off");
  }
  const css = path.join(data, "audit-theme.css");
  await writeFile(css, ".rich-document { color: rgb(12, 34, 56) !important; }", "utf8");
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, css);
  await preferences().getByRole("button", { name: t("安装 CSS 主题…"), exact: true }).click({ force: true });
  await expect(rich()).toHaveCSS("color", "rgb(12, 34, 56)");
  pass("Install CSS theme", "Installed CSS changes actual document style");
  await themeSelect.selectOption("toypora");
  await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
  await fixture("Audit text\n\n==marked== H~2~O X^2^ :smile: $x^2$\n");
  await command("preferences");
  for (const [label, selector] of [["高亮：==文字==", "mark"], ["下标：H~2~O", "sub"], ["上标：X^2^", "sup"], ["行内公式：$x^2$", ".mathjax-node"]]) {
    const field = preferences().getByLabel(t(label), { exact: true });
    await field.uncheck({ force: true }); await expect(rich().locator(selector)).toHaveCount(0);
    await field.check({ force: true }); await expect(rich().locator(selector)).toHaveCount(1);
    pass(`Render preference: ${t(label)}`, "Disabling and enabling changes actual rendered syntax");
  }
  await preferences().getByLabel(t("Emoji：:smile:"), { exact: true }).uncheck({ force: true });
  await expect(rich()).toContainText(":smile:");
  await preferences().getByLabel(t("Emoji：:smile:"), { exact: true }).check({ force: true });
  await expect(rich()).toContainText("😄");
  pass("Emoji rendering preference", "Literal shortcode switches to actual emoji");
  await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
  for (const paired of [false, true]) {
    await fixture("Audit text\n");
    await command("preferences");
    await preferences().getByLabel(t("自动配对括号与引号"), { exact: true }).setChecked(paired, { force: true });
    await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
    await rich().focus(); await page.keyboard.press("End"); await page.keyboard.type("(");
    const text = await sourceText();
    assert.equal(text.includes("()"), paired);
    pass(`Auto-pair: ${paired}`, "Typing creates a closing bracket only when enabled");
  }
  await fixture("Audit text\n"); await command("source");
  const source = page.locator(".document-editor:not([hidden]) .cm-content");
  await expect(source).toBeVisible();
  await source.locator(".cm-line").first().click({ force: true }); await page.keyboard.press("Home"); await page.keyboard.press("Tab");
  await expect.poll(() => source.locator(".cm-line").first().textContent()).toBe("    Audit text");
  await command("source");
  pass("Indent width preference", "Tab inserts the selected four spaces in source mode");
  await fixture("word ".repeat(600));
  for (const [speed, minutes] of [[50, 12], [300, 2]]) {
    await command("preferences");
    await preferences().getByLabel(t("阅读速度（词/分钟）"), { exact: true }).fill(String(speed));
    await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
    await command("statistics");
    await expect(page.getByRole("dialog").locator("dd").last()).toHaveText(t("{{count}} 分钟", { count: minutes }));
    await page.keyboard.press("Escape");
    pass(`Reading speed: ${speed}`, "Actual reading-time estimate changes", `${minutes} minutes for 600 words`);
  }
  const remoteImage = await sharp({ create: { width: 16, height: 16, channels: 4, background: "#96abc1" } }).png().toBuffer();
  await page.route("https://example.invalid/audit-remote.png", route => route.fulfill({ contentType: "image/png", body: remoteImage }));
  await fixture("Audit text\n\n![remote](https://example.invalid/audit-remote.png)\n");
  await expect(rich().locator(".remote-image")).toHaveCount(1);
  await expect(rich().locator("img")).toHaveCount(0);
  await command("preferences"); await preferences().getByLabel(t("显示远程图片"), { exact: true }).check({ force: true });
  await expect(rich().locator("img")).toHaveAttribute("src", "https://example.invalid/audit-remote.png");
  await preferences().getByLabel(t("显示远程图片"), { exact: true }).uncheck({ force: true });
  await expect(rich().locator("img")).toHaveCount(0);
  await expect(rich().locator(".remote-image")).toHaveCount(1);
  await preferences().getByRole("button", { name: "Done", exact: true }).click({ force: true });
  await page.unroute("https://example.invalid/audit-remote.png");
  pass("Remote image permission", "Off blocks image elements, On enables them, Off blocks them again; test URL intercepted locally");
  await auditEdits(formatEdits);
  for (const [action, title] of dialogs) {
    const definition = groups.flatMap(group => group.items).find(item => item.action === action);
    for (const route of ["menu", "toolbar", "native", ...((definition.pcKey ?? definition.key) ? ["shortcut"] : [])]) {
      await rich().focus(); await command(action, route);
      const dialog = page.getByRole("dialog", { name: t(title), exact: true });
      await expect(dialog).toBeVisible();
      // Preferences focuses the dialog itself and the others their first field; either way keyboard focus is inside it.
      await expect(dialog.and(page.locator(":focus-within"))).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      pass(`${action}: ${route}`, "Opens its working dialog");
    }
  }
});
