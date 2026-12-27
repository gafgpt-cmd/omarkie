import { rmSync } from "node:fs";
// Glass UI audit regressions (UiGlassCore G02-G21, UiGlassStudy GS-*): placement, focus, layout and contrast
// in the real app. Oracles: rects, computed colours as WCAG ratios, document.activeElement, axe, journal bytes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import axe from "axe-core";
import electron from "electron";
import sharp from "sharp";
import { decode } from "@toon-format/toon";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { openLayerMore } from "./shell-views.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { cardLink } from "../shared/board-links.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { parseCanvas } from "../shared/json-canvas.mjs";
import { encodeVoiceWav } from "../shared/voice.mjs";
import { arrow, placeSticker } from "./glass-proof.mjs";
import { closeList, findTool, toolList, toolSelector, useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
const started = Date.now();
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-ui-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const vault = path.join(home, "vault"), doc = "audit.md", file = path.join(vault, doc);
const shots = process.env.OMARKIE_EVIDENCE;
if (shots) await mkdir(shots, { recursive: true });
await mkdir(vault);
const kerma = "Kerma is the kinetic energy released per unit mass of tissue.";
const filler = Array.from({ length: 26 }, (_, index) => `Paragraph ${index + 1} about spaced retrieval, worked examples and the testing effect in long study sessions.`);
const closing = "Closing paragraph about review spacing over several days.";
const source = `# Glass audit\n\n${kerma}\n\n${filler.join("\n\n")}\n\n![Badge](badge.png)\n\n${closing}\n`;
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, "badge.png"), await sharp({ create: { width: 640, height: 480, channels: 3, background: "#8ab3d7" } }).png().toBuffer());
const script = name => path.join(home, `${name}.mjs`);
await writeFile(script("enhance"), `import { copyFile } from "node:fs/promises";\nawait copyFile(process.argv[2], process.argv[3]);\n`);
await writeFile(script("stt"), `process.stdout.write("a short memo");\n`);
// Chromium's default fake microphone beeps twice a second, so what a short recording hears depends on timing.
const silence = path.join(home, "silence.wav");
await writeFile(silence, encodeVoiceWav(new Float32Array(48_000), 48_000));
function session(content) {
  return { version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
    content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] };
}
// A window that is never shown paints once a second, so one resize takes seconds to settle and outlasts a click's wait for a still target.
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
  OMARKIE_ENHANCE: JSON.stringify(["node", script("enhance")]), OMARKIE_STT: JSON.stringify(["node", script("stt")]) });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const axi = async (...args) => decode((await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 })).stdout);
const block = (text, line) => ({ version: 2, landmarks: [{ kind: "block", block: text, headings: ["Glass audit"], line }] });

const failures = [];
let selected = 0;
const only = process.env.GLASS_UI_ONLY ? new RegExp(process.env.GLASS_UI_ONLY) : null;
async function check(name, run) {
  if (only && !only.test(name)) return;
  selected += 1;
  try { await run(); console.log(`ok   ${name}`); }
  catch (error) {
    failures.push(name);
    console.log(`OMARKIE_REGRESSION_ERROR ${JSON.stringify({ case: name, name: error.name, code: error.code, assertion: error.code === "ERR_ASSERTION" || Boolean(error.matcherResult), message: error.message, stack: error.stack })}`);
    console.log(`FAIL ${name}\n     ${String(error?.message ?? error).split("\n").slice(0, 20).join("\n     ")}`);
  }
}

// Colour maths in the page: computed colours, composited over what is behind them, as WCAG ratios.
function installColourKit() {
  const parse = value => { const n = value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0], scale = value.startsWith("color(srgb ") ? 255 : 1; return { r: n[0] * scale, g: n[1] * scale, b: n[2] * scale, a: n.length > 3 ? n[3] : 1 }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // The painted background: own background composited over every ancestor's, down to the page paper.
  const backdrop = element => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) layers.push(parse(getComputedStyle(node).backgroundColor));
    let colour = { r: 255, g: 255, b: 255, a: 1 };
    const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
    if (paper) { const probe = document.createElement("i"); probe.style.color = paper; document.body.append(probe); colour = parse(getComputedStyle(probe).color); probe.remove(); }
    for (const layer of layers.reverse()) colour = over(layer, colour);
    return colour;
  };
  globalThis.__glassColourKit = { parse, over, ratio, backdrop };
}

async function open(extra = {}) {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${silence}`], env: { ...env, ...extra } });
  const page = await app.firstWindow(), errors = [];
  await page.addInitScript(installColourKit);
  await page.evaluate(installColourKit);
  page.setDefaultTimeout(5_000);
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Glass audit", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await page.getByRole("button", { name: extra.OMARKIE_LANGUAGE === "es" ? "Ver" : "Display", exact: true }).click();
  const learning = page.getByRole("menuitemcheckbox", { name: extra.OMARKIE_LANGUAGE === "es" ? "Capas" : "Layers", exact: true });
  if ((await learning.getAttribute("aria-checked")) !== "true") await learning.click();
  await page.keyboard.press("Escape");
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await rich.click({ position: { x: 4, y: 4 } });
  if (!await page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible === true)) await page.keyboard.press("g");
  try { await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on", { timeout: 15_000 }); }
  catch (error) {
    console.log("Glass setup:", JSON.stringify(await page.evaluate(async () => ({ state: await window.desktop.glassState({ action: "read" }),
      rich: document.querySelector(".rich-document")?.outerHTML.slice(0, 160), body: document.body.innerText.slice(-1200) }))), errors);
    await closeElectron(app);
    throw error;
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  return { app, page, rich, errors };
}
async function reload(page) {
  await page.reload();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document").getByRole("heading", { name: "Glass audit", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on", { timeout: 15_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
}
const listed = page => page.evaluate(async note => (await window.desktop.glass({ note, action: "list" })).value?.magnets ?? [], doc);
const kinds = async page => (await listed(page)).map(magnet => magnet.fields?.kind);
const count = async (page, kind) => (await kinds(page)).filter(value => value === kind).length;
const active = page => page.evaluate(() => { const e = document.activeElement; return e === document.body ? "BODY" : `${e.tagName}${e.dataset ? Object.keys(e.dataset).map(key => `[${key}]`).join("") : ""}.${e.className?.baseVal ?? e.className}`; });
const focusInside = (page, selector) => page.evaluate(selector => !!document.activeElement?.closest(selector), selector);
const shoot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
async function setTheme(page, theme) {
  await page.evaluate(theme => localStorage.setItem("omarkie-theme", theme), theme);
  await reload(page);
}
async function seed(page, magnet, fields) {
  const value = await page.evaluate(async ([note, magnet, fields]) => window.desktop.glass({ note, action: "add", magnet, fields }), [doc, magnet, fields]);
  assert.ok(value?.ok, `seed ${magnet}: ${value?.error}`);
}
async function removeFixtures(page, ids) {
  await page.evaluate(async ([note, ids]) => {
    for (const magnet of ids) {
      const reply = await window.desktop.glass({ note, action: "delete", magnet });
      if (!reply?.ok) throw new Error(reply?.error ?? `Could not remove ${magnet}`);
    }
  }, [doc, ids]);
}
const keyboardFocus = async (page, selector) => {
  await page.keyboard.press("Shift");
  await page.locator(selector).first().evaluate(element => element.focus());
};
const ring = (page, selector) => page.locator(selector).first().evaluate(element => {
  const { parse, ratio, backdrop } = globalThis.__glassColourKit, style = getComputedStyle(element);
  const behind = element instanceof SVGElement ? backdrop(element.ownerSVGElement.parentElement) : backdrop(element.parentElement ?? element);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  const probe = document.createElement("i"); probe.style.color = accent; document.body.append(probe);
  const accentColour = getComputedStyle(probe).color; probe.remove();
  return { style: style.outlineStyle, width: parseFloat(style.outlineWidth), colour: style.outlineColor, accent: accentColour,
    contrast: Math.round(ratio(parse(style.outlineColor), behind) * 100) / 100 };
});

async function checkLabelAccessibility(page, rich) {
  await page.evaluate(axe.source);
  await useTool(page, '[data-glass-tool="label"]');
  const badge = rich.locator('img[alt="Badge"]');
  await badge.scrollIntoViewIfNeeded();
  const box = await badge.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".glass-label-text, .glass-label-input, [data-label-text]").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator('[data-glass-tool="select"]').click();
  const violations = await page.evaluate(async () => {
    const report = await window.axe.run(document, { runOnly: { type: "rule", values: ["aria-allowed-role", "nested-interactive", "aria-prohibited-attr"] } });
    return report.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(" ")).join(", ")}`);
  });
  assert.deepEqual(violations.filter(line => /glass|bubble|label|card|clip|voice/i.test(line)), []);
  await keyboardFocus(page, ".glass-label [data-label-delete]");
  await page.keyboard.press("Enter");
  await expect(page.locator(".glass-label")).toHaveCount(0);
}

await writeFile(path.join(home, "session.json"), JSON.stringify(session(source)), "utf8");

// ---- Phase 1: one long note ---------------------------------------------------------------------------------
{
  const { app, page, rich, errors } = await open();
  try {
    const scroller = page.locator(".document-editor:not([hidden]) .rich-scroller");
    await seed(page, "s-far", { kind: "sticky", text: "Far right", color: "rose", x: 1100, y: 0, w: 232, h: 168, anchor: block(kerma, 3) });
    await seed(page, "s-one", { kind: "sticky", text: "One", color: "rose", x: 8, y: 30, w: 200, h: 120, anchor: block(filler[1], 7) });
    await seed(page, "s-two", { kind: "sticky", text: "Two", color: "blue", x: 260, y: 30, w: 200, h: 120, anchor: block(filler[3], 11) });
    await seed(page, "a-one", { kind: "arrow", from: { kind: "magnet", magnet: "s-one" }, to: { kind: "magnet", magnet: "s-two" }, style: "straight", color: "red", head: "solid", label: "" });
    await seed(page, "c-ai", { kind: "card", card: "ai", layer: "ai-cards", title: "Spacing", question: "When to review?", answer: "After a day.", answerAt: "2026-01-01T00:00:00.000Z", folded: true, anchor: block(filler[5], 15) });
    await seed(page, "c-clip", { kind: "clip", title: "Clip one", text: "Clipped words", anchor: block(filler[7], 19), x: 20, y: 10, w: 260, h: 200, folded: false });
    const elements = await axi("element", "list", "--note", doc);
    const paragraph = elements.elements.find(element => element.kind === "paragraph" && element.text.startsWith("Kerma is"));
    const bubble = await axi("glass", "bubble", "add", "--note", doc, "--element", paragraph.id, "--text", "What is kerma measured in?");
    await reload(page);
    await expect(page.locator(`[data-bubble="${bubble.bubble.id}"]`)).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.glass-note[data-magnet="s-one"]')).toBeVisible();

    await check("T01 the active Pen opens a horizontal palette of round colour swatches", async () => {
      const pen = page.locator('[data-glass-tool="ink"]'), palette = page.locator("[data-ink-palette]");
      await pen.click();
      await expect(palette).toBeVisible();
      assert.ok((await palette.boundingBox()).y + (await palette.boundingBox()).height <= (await pen.boundingBox()).y);
      const swatches = palette.locator("[data-ink-colour]");
      await expect(swatches).toHaveCount(3);
      const boxes = await swatches.evaluateAll(nodes => nodes.map(node => {
        const { width, height, top } = node.getBoundingClientRect();
        return { width, height, top, radius: getComputedStyle(node).borderTopLeftRadius };
      }));
      for (const { width, height, top, radius } of boxes) {
        assert.equal(width, height, "swatch is square before rounding");
        assert.ok(radius === "50%" || parseFloat(radius) >= width / 2, `swatch radius ${radius}`);
        assert.equal(top, boxes[0].top, "swatches share a row");
      }
      await page.keyboard.press("Escape");
    });

    await check("T08 notes and stickers use the same keyboard focus ring as the pencil case", async () => {
      const { magnet } = await axi("glass", "add", "--note", doc, "--kind", "sticker", "--sticker", "heart", "--near", kerma, "--magnet", "m-focus-ring");
      try {
        await expect(page.locator(`.glass-sticker[data-magnet="${magnet.id}"]`)).toBeVisible();
        for (const selector of ['[data-glass-tool="select"]', '.glass-note[data-magnet="s-one"]', `.glass-sticker[data-magnet="${magnet.id}"]`]) {
          await keyboardFocus(page, selector);
          const { style, width, colour, accent } = await ring(page, selector);
          assert.deepEqual([style, width, colour], ["solid", 2, accent], selector);
        }
      } finally { await removeFixtures(page, [magnet.id]); }
    });

    await check("G18 P then H leaves only the Highlighter pressed", async () => {
      await page.locator("body").evaluate(() => document.activeElement?.blur());
      await page.keyboard.press("p");
      await page.keyboard.press("h");
      const pressed = await page.locator(".glass-tray [data-glass-tool][aria-pressed='true']").evaluateAll(list => list.map(button => button.getAttribute("aria-label")));
      assert.deepEqual(pressed, ["Highlighter"]);
    });

    await check("G21 eraser modes fit their label on one line", async () => {
      await page.locator('[data-glass-tool="eraser"]').click();
      const box = await page.locator('[data-ink-eraser="stroke"]').evaluate(button => ({ scroll: button.scrollWidth, client: button.clientWidth,
        height: button.getBoundingClientRect().height, line: parseFloat(getComputedStyle(button).lineHeight) || 16, rects: button.firstChild ? (() => { const range = document.createRange(); range.selectNodeContents(button); return range.getClientRects().length; })() : 1 }));
      assert.ok(box.scroll <= box.client, `scrollWidth ${box.scroll} > clientWidth ${box.client}`);
      assert.equal(box.rects, 1, "label wraps to more than one line");
      await page.locator('[data-glass-tool="select"]').click();
    });

    await check("G16 a focused arrow shows a 2 px accent ring with 3:1 against the paper", async () => {
      await keyboardFocus(page, '[data-arrow-path="a-one"]');
      const seen = await ring(page, '[data-arrow-path="a-one"]');
      await shoot(page, "g16-arrow-focus-light");
      assert.equal(seen.style, "solid");
      assert.equal(seen.width, 2);
      assert.equal(seen.colour, seen.accent);
      assert.ok(seen.contrast >= 3, `ring contrast ${seen.contrast}`);
    });

    await check("GS-14 magnet wrappers and layer sliders share the 2 px accent ring", async () => {
      for (const selector of ['.glass-note[data-magnet="s-one"]', '.glass-card[data-card="c-ai"]', '.glass-clip[data-magnet="c-clip"]', ".glass-layer-opacity input"]) {
        if (selector.includes("layer-opacity")) await openLayerMore(page.locator(".layers-rail li.glass-layer-row", { has: page.locator(".glass-layer-opacity") }).first());
        if (!await page.locator(selector).count()) { throw new Error(`${selector} missing`); }
        await keyboardFocus(page, selector);
        const seen = await ring(page, selector);
        assert.equal(seen.style, "solid", `${selector} outline ${seen.style}`);
        assert.equal(seen.width, 2, `${selector} width ${seen.width}`);
        assert.equal(seen.colour, seen.accent, `${selector} colour`);
      }
    });

    await check("GS-29 cards, clips and memos are named groups; no ARIA misuse on the glass (axe)", async () => {
      assert.equal(await page.getByRole("group", { name: "AI card: Spacing" }).count(), 1);
      assert.equal(await page.getByRole("group", { name: "Clipped page: Clip one" }).count(), 1);
    });

    await check("GS-13 card action buttons show a 2 px accent ring on focus", async () => {
      await page.locator('.glass-card[data-card="c-ai"] [data-card-pill]').click();
      const action = '.glass-card[data-card="c-ai"] .glass-card-actions button';
      await expect(page.locator(action).first()).toBeVisible();
      await keyboardFocus(page, action);
      const seen = await ring(page, action);
      await shoot(page, "gs13-card-action-focus-light");
      assert.equal(seen.style, "solid");
      assert.equal(seen.width, 2);
      assert.ok(seen.contrast >= 3, `ring contrast ${seen.contrast}`);
    });

    await check("GS-11 Esc on an open card returns focus to its pill", async () => {
      const action = '.glass-card[data-card="c-ai"] .glass-card-actions button';
      await keyboardFocus(page, action);
      await page.keyboard.press("Escape");
      await expect(page.locator('.glass-card[data-card="c-ai"]')).toHaveAttribute("data-folded", "true");
      assert.ok(await page.evaluate(() => document.activeElement?.matches('.glass-card[data-card="c-ai"] [data-card-pill]') === true), `focus on ${await active(page)}`);
    });

    await check("G20 English: no aria-allowed-role or nested-interactive; GS-29 no prohibited ARIA on glass wrappers",
      () => checkLabelAccessibility(page, rich));

    await check("G05 Tab leaves a bubble chip both ways; the read-only element walk reaches the pencil case", async () => {
      const chip = `[data-bubble="${bubble.bubble.id}"]`;
      await keyboardFocus(page, chip);
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(chip => document.activeElement?.matches(chip) === true, chip), false, "Tab stays on the chip");
      await keyboardFocus(page, chip);
      await page.keyboard.press("Shift+Tab");
      assert.equal(await page.evaluate(chip => document.activeElement?.matches(chip) === true, chip), false, "Shift+Tab stays on the chip");
      const selected = page.locator(".element-halo-box.is-selected");
      await rich.focus();
      await rich.evaluate(element => element.blur());
      assert.equal(await active(page), "BODY");
      await page.keyboard.press("Escape");
      await expect(selected).toBeHidden();
      await page.keyboard.press("Tab");
      await expect(selected).toHaveAttribute("data-element-selected", /.+/);
      const first = await selected.getAttribute("data-element-selected");
      await page.keyboard.press("Tab");
      await expect(selected).not.toHaveAttribute("data-element-selected", first);
      await page.keyboard.press("Shift+Tab");
      await expect(selected).toHaveAttribute("data-element-selected", first);
      await page.keyboard.press("Shift+Tab");
      await expect(selected).toBeHidden();
      await rich.focus();
      await rich.evaluate(element => element.blur());
      assert.equal(await active(page), "BODY");
      let reached = false;
      for (let step = 0; step < 160 && !reached; step++) { await page.keyboard.press("Tab"); reached = await focusInside(page, ".glass-tray"); }
      assert.ok(reached, "160 Tabs never reach the pencil case");
      const tray = page.locator(".glass-tray");
      const stop = tray.locator("button[tabindex='0']");
      const previous = await stop.elementHandle();
      await expect(tray.locator("button[tabindex='0']")).toHaveCount(1);
      await page.keyboard.press("ArrowRight");
      assert.ok(await focusInside(page, ".glass-tray"));
      assert.ok(previous && !await previous.evaluate(button => button === document.activeElement), "an arrow key moves within the pencil case");
      await page.keyboard.press("Tab");
      assert.equal(await focusInside(page, ".glass-tray"), false, "Tab leaves after one toolbar stop");
      await page.keyboard.press("Escape");
    });

    await check("G08 the Layers rail updates for a new sticky, sticker and arrow without toggling Glass", async () => {
      const row = page.getByRole("region", { name: "Layers", exact: true }).locator('[data-glass-layer-row="notes"] small');
      const before = Number(await row.textContent() || 0);
      const existing = new Set((await listed(page)).map(mark => mark.id));
      const added = [];
      try {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press("n");
        await expect.poll(() => count(page, "sticky")).toBe(4);
        added.push((await listed(page)).find(mark => !existing.has(mark.id) && mark.fields?.kind === "sticky").id);
        await expect(row).toHaveText(String(before + 1));
        await page.keyboard.press("Escape");
        added.push(await placeSticker(page, filler[6], "check", { x: 450 }));
        await expect(row).toHaveText(String(before + 2));
        await page.keyboard.press("Escape");
        added.push(await arrow(page, filler[7], filler[9]));
        await expect(row).toHaveText(String(before + 3));
        const note = page.locator(`.glass-note[data-magnet="${added[0]}"]`);
        await note.focus();
        await page.keyboard.press("Delete");
        await expect(note).toHaveCount(0);
        await expect(row).toHaveText(String(before + 2));
        added.shift();
        const sticker = page.locator(`.glass-sticker[data-magnet="${added[0]}"]`);
        await sticker.focus();
        await page.keyboard.press("Delete");
        await expect(sticker).toHaveCount(0);
        await expect(row).toHaveText(String(before + 1));
        added.shift();
        const arrowPath = page.locator(`[data-arrow-path="${added[0]}"]`);
        await arrowPath.focus();
        await page.keyboard.press("Enter");
        await page.locator(`[data-arrow-tools="${added[0]}"]`).getByRole("button", { name: "Delete arrow", exact: true }).click();
        await expect(arrowPath).toHaveCount(0);
        await expect(row).toHaveText(String(before));
        added.shift();
      } finally {
        await page.locator('[data-glass-tool="select"]').click();
        await removeFixtures(page, added);
      }
    });

    await check("G08 Layers rail: a new layer is drawn on, renamed, dimmed, moved, soloed and deleted; Clear empties a layer", async () => {
      const rail = page.getByRole("region", { name: "Layers", exact: true });
      const saved = () => page.evaluate(async note => (await window.desktop.glass({ note, action: "layers" })).value, doc);
      const rows = () => rail.locator(".glass-layer-list [data-glass-layer-row]").evaluateAll(nodes => nodes.map(node => node.dataset.glassLayerRow));
      await rail.locator("[data-layer-new]").click();
      await rail.locator(".glass-layer-new input").fill("Exam prep");
      await rail.locator(".glass-layer-new input").press("Enter");
      const mine = rail.locator(".glass-layer-row[data-manual]");
      await expect(mine).toHaveCount(1);
      const id = await mine.getAttribute("data-glass-layer-row");
      try {
        await openLayerMore(mine);
        await expect(mine.locator(".glass-layer-pencil")).toHaveAttribute("aria-pressed", "true");
        await mine.locator(".glass-layer-pencil").click();
        await expect(mine.locator(".glass-layer-pencil")).toHaveAttribute("aria-pressed", "false");
        await mine.locator(".glass-layer-name").dblclick();
        await mine.locator("input.glass-layer-rename").fill("Finals");
        await mine.locator("input.glass-layer-rename").press("Enter");
        await expect(mine.locator(".glass-layer-name")).toHaveText("Finals");
        await expect.poll(async () => (await saved()).stack.find(entry => entry.id === id)?.name).toBe("Finals");

        await openLayerMore(mine);
        await mine.locator(".glass-layer-opacity input").fill("50");
        await mine.locator(".glass-layer-opacity input").blur();
        await expect.poll(async () => (await saved()).layers[id]?.opacity).toBe(50);

        const notesEye = rail.locator('[data-glass-layer-row="notes"] .glass-layer-eye');
        await notesEye.click({ modifiers: ["Alt"] });
        await expect(notesEye).toHaveAttribute("data-solo", "true");
        await notesEye.click({ modifiers: ["Alt"] });
        await expect(notesEye).not.toHaveAttribute("data-solo");
        const key = await mine.locator(".glass-layer-eye").getAttribute("data-layer-key");
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press(`Alt+Digit${key}`);
        await expect(mine.locator(".glass-layer-eye")).toHaveAttribute("aria-pressed", "false");
        await page.keyboard.press(`Alt+Digit${key}`);
        await expect(mine.locator(".glass-layer-eye")).toHaveAttribute("aria-pressed", "true");

        const at = (await rows()).indexOf(id);
        await mine.focus();
        await page.keyboard.press("Alt+ArrowDown");
        await expect.poll(async () => (await rows()).indexOf(id)).toBe(at + 1);
        await mine.focus();
        await page.keyboard.press("Alt+ArrowUp");
        await expect.poll(async () => (await rows()).indexOf(id)).toBe(at);
        await mine.dragTo(rail.locator(`[data-glass-layer-row="${(await rows())[at + 2]}"]`), { targetPosition: { x: 20, y: 18 } });
        await expect.poll(async () => (await rows()).indexOf(id)).toBeGreaterThan(at);

        // Clear asks twice, then sends every mark on the layer to Trash.
        await page.locator('[data-glass-tool="ink"]').click();
        const target = await rich.getByText(filler[0]).boundingBox();
        await page.mouse.move(target.x + 20, target.y + 8); await page.mouse.down(); await page.mouse.move(target.x + 160, target.y + 10, { steps: 6 }); await page.mouse.up();
        await expect.poll(() => count(page, "ink")).toBeGreaterThan(0);
        await page.locator('[data-glass-tool="select"]').click();
        await openLayerMore(rail.locator('[data-glass-layer-row="ink"]'));
        const clear = rail.locator('[data-glass-layer-clear="ink"]');
        await clear.click();
        await expect(clear).toHaveAttribute("data-confirm", "true");
        await clear.click();
        await expect.poll(() => count(page, "ink")).toBe(0);
      } finally {
        await page.locator('[data-glass-tool="select"]').click();
        const remove = mine.locator(".glass-layer-delete");
        if (await remove.count()) {
          await openLayerMore(mine);
          await remove.click();
          await expect(remove).toHaveAttribute("data-confirm", "true");
          await remove.click();
        }
        await expect(mine).toHaveCount(0);
      }
    });

    await check("G16 an arrow's middle handle adds a corner, double-click drops it, and its end handle re-attaches it", async () => {
      const id = await arrow(page, filler[7], filler[9]);
      const fields = async () => (await listed(page)).find(mark => mark.id === id)?.fields;
      try {
        const line = page.locator(`[data-arrow-path="${id}"]`);
        // Keep the middle handle clear of the bottom tray palette.
        await line.evaluate(el => el.scrollIntoView({ block: "center" }));
        await line.focus();
        await line.press("Enter");
        await expect(page.locator(`[data-arrow-tools="${id}"]`)).toBeVisible();
        const insert = await page.locator('[data-arrow-shape-handle="insert"][data-arrow-shape-index="0"]').boundingBox();
        await page.mouse.move(insert.x + insert.width / 2, insert.y + insert.height / 2);
        await page.mouse.down();
        await page.mouse.move(insert.x + 80, insert.y - 30, { steps: 10 });
        await page.mouse.up();
        await expect.poll(async () => (await fields())?.bends?.length ?? 0).toBe(1);
        await page.locator('[data-arrow-shape-handle="bend"][data-arrow-shape-index="0"]').dblclick();
        await expect.poll(async () => (await fields())?.bends?.length ?? 0).toBe(0);
        // The arrow's tool palette can sit over one end; drag the end that is clear.
        const ends = await Promise.all(["from", "to"].map(async side => {
          const box = await page.locator(`[data-arrow-handle="${side}"]`).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
          return { side, x, y, clear: await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.matches("[data-arrow-handle]"), [x, y]) };
        }));
        const grip = ends.find(item => item.clear);
        assert.ok(grip, "one arrow end handle is clear of the palette");
        const before = JSON.stringify((await fields())[grip.side]);
        const onto = await rich.getByText(filler[5]).boundingBox();
        await page.mouse.move(grip.x, grip.y);
        await page.mouse.down();
        await page.mouse.move(onto.x + 40, onto.y + 8, { steps: 12 });
        await page.mouse.up();
        await expect.poll(async () => JSON.stringify((await fields())?.[grip.side])).not.toBe(before);
      } finally {
        await page.keyboard.press("Escape");
        await page.locator('[data-glass-tool="select"]').click();
        await removeFixtures(page, [id]);
      }
    });

    await check("G12 light: a hovered sticky swatch keeps its colour", async () => {
      const note = page.locator('.glass-note[data-magnet="s-one"]');
      await note.click({ position: { x: 100, y: 8 } });
      const swatch = note.locator('.glass-note-colour[data-colour="rose"]');
      const resting = await swatch.evaluate(element => getComputedStyle(element).backgroundColor);
      await swatch.hover();
      assert.equal(await swatch.evaluate(element => getComputedStyle(element).backgroundColor), resting);
    });

    await check("G04 X-ray selection stays onscreen without scrolling the shell at 100% and 200%", async () => {
      await seed(page, "xray-sticker", { kind: "sticker", sticker: "star", x: 280, y: 16, anchor: block(kerma, 3) });
      await reload(page);
      const sticky = page.locator('.glass-note[data-magnet="s-one"]');
      const sticker = page.locator('.glass-sticker[data-magnet="xray-sticker"]');
      const arrow = page.locator('[data-arrow-path="a-one"]');
      try {
        for (const zoom of [1, 2]) {
          await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), zoom);
          await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440 / zoom);
          const before = await page.evaluate(() => [document.documentElement.scrollHeight, scrollY]);
          for (const [id, mark] of [["s-one", sticky], ["xray-sticker", sticker], ["a-one", arrow]]) {
            if (mark === arrow) { await mark.focus(); await page.keyboard.press("Enter"); }
            else await mark.click({ position: { x: 12, y: 10 } });
            const xray = page.locator(`[data-glass-xray-open="${id}"]`);
            await expect(xray).toBeVisible();
            await xray.focus();
            await expect(xray).toBeInViewport({ ratio: 1 });
            assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollHeight, scrollY]), before, `${id}: focus shifted the shell at ${zoom * 100}%`);
            const contrast = await xray.evaluate(button => {
              const { parse, ratio, backdrop } = globalThis.__glassColourKit;
              return ratio(parse(getComputedStyle(button).color), backdrop(button));
            });
            assert.ok(contrast >= 4.5, `${id}: X-ray contrast ${contrast} at ${zoom * 100}%`);
          }
        }
        await shoot(page, "g04-xray-bar-light");
      } finally {
        await removeFixtures(page, ["xray-sticker"]);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
        await sticky.click({ position: { x: 100, y: 8 } });
      }
    });

    await check("G11 X-ray: focus moves in, Tab stays in, Esc closes from outside, focus returns", async () => {
      await page.locator('.glass-note[data-magnet="s-two"]').click({ position: { x: 100, y: 8 } });
      const trigger = page.locator("[data-glass-xray-open]");
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-glass-xray]")).toBeVisible();
      assert.ok(await focusInside(page, "[data-glass-xray]"), `focus on ${await active(page)}`);
      for (let step = 0; step < 8; step++) { await page.keyboard.press("Tab"); assert.ok(await focusInside(page, "[data-glass-xray]"), "Tab left the X-ray"); }
      await page.evaluate(() => { document.activeElement?.blur(); });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-glass-xray]")).toHaveCount(0);
      await expect(trigger).toBeFocused();
      const frames = await page.evaluate(async () => {
        const frames = [];
        for (let frame = 0; frame < 12; frame++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const scroller = document.querySelector(".document-editor:not([hidden]) .rich-scroller");
          const note = document.querySelector('.glass-note[data-magnet="s-two"]');
          frames.push({ scroll: scroller.scrollTop, page: scroller.scrollHeight, top: note.getBoundingClientRect().top,
            height: note.getBoundingClientRect().height, class: note.className, measures: document.querySelector(".glass-layer").dataset.glassMeasures });
        }
        return frames;
      });
      console.log(`X-ray settled frames: ${JSON.stringify(frames)}`);
      assert.equal(new Set(frames.slice(-6).map(({ top, height }) => JSON.stringify([top, height]))).size, 1, "closing X-ray leaves marks moving");
    });

    await check("G11 merge dialog: focus moves in, Esc closes, focus is not dropped", async () => {
      const note = page.locator('.glass-note[data-magnet="s-two"]');
      await note.focus();
      const trigger = note.locator("[data-glass-merge]");
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-glass-merge-dialog]")).toBeVisible({ timeout: 10_000 });
      assert.ok(await focusInside(page, "[data-glass-merge-dialog]"), `focus on ${await active(page)}`);
      for (let step = 0; step < 8; step++) { await page.keyboard.press("Tab"); assert.ok(await focusInside(page, "[data-glass-merge-dialog]"), "Tab left the merge dialog"); }
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-glass-merge-dialog]")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    await check("G11 the trash popover takes focus; deleting a focused sticky keeps focus off the body", async () => {
      const note = page.locator('.glass-note[data-magnet="s-two"]');
      await note.focus();
      await note.locator('[aria-label="Move note to trash"]').focus();
      await page.keyboard.press("Enter");
      await expect(note).toHaveCount(0);
      assert.notEqual(await active(page), "BODY");
      await page.locator("[data-glass-trash]").click();
      await expect(page.locator(".glass-trash")).toBeVisible();
      assert.ok(await focusInside(page, ".glass-trash"), `focus on ${await active(page)}`);
      await page.keyboard.press("Escape");
      await expect(page.locator(".glass-trash")).toHaveCount(0);
      await page.locator('[data-glass-restore], [data-glass-trash]').first().count();
      await page.evaluate(async note => window.desktop.glass({ note, action: "restore", magnet: "s-two" }), doc);
      await reload(page);
    });

    await check("G11 the scrub dialog closes from outside and restores its remounted trigger", async () => {
      // Time scrub is a row of the Page list, so its focus goes back to Page.
      const trigger = page.locator("[data-glass-page]");
      await trigger.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("End");
      await expect(page.locator("[data-glass-scrub-open]")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator(".glass-scrub[role=dialog]")).toBeVisible();
      await expect(page.locator("[data-glass-scrub-range]")).toBeFocused();
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press("Escape");
      await expect(page.locator(".glass-scrub[role=dialog]")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    await check("G14 a drag with a locked Ink layer says so and selects no text", async () => {
      await openLayerMore(page.locator('.layers-rail [data-glass-layer-row="ink"]'));
      const lock = page.locator('.layers-rail .glass-layer-lock[aria-label$="Ink layer"]');
      if (!await lock.count()) {
        // The rail lists ink once there is some: draw one stroke first.
        await page.locator('[data-glass-tool="ink"]').click();
        const target = await rich.getByText(filler[0]).boundingBox();
        await page.mouse.move(target.x + 20, target.y + 8); await page.mouse.down(); await page.mouse.move(target.x + 160, target.y + 10, { steps: 6 }); await page.mouse.up();
        await expect.poll(() => count(page, "ink")).toBe(1);
      }
      await lock.click();
      await expect(lock).toHaveAttribute("aria-pressed", "true");
      const inkBefore = await count(page, "ink");
      await page.locator('[data-glass-tool="ink"]').click();
      const target = await rich.getByText(filler[2]).boundingBox();
      // The notice is a 3 s toast from the press; each idle synthetic move can take ~1 s, so read it before dragging.
      await page.mouse.move(target.x + 20, target.y + 8); await page.mouse.down();
      await expect(page.locator(".glass-notice")).toHaveText("Ink layer is locked.");
      await page.mouse.move(target.x + 260, target.y + 12, { steps: 8 }); await page.mouse.up();
      assert.equal(await page.evaluate(() => getSelection()?.toString() ?? ""), "");
      assert.equal(await count(page, "ink"), inkBefore);
      await page.locator('[data-glass-tool="select"]').click();
      await lock.click();
      await expect(lock).toHaveAttribute("aria-pressed", "false");
    });

    await check("GS-09 a new card anchors to the paragraph the reader clicked", async () => {
      await rich.getByText(filler[9]).evaluate(element => element.scrollIntoView({ block: "center" }));
      // Unarmed, a click on the paragraph selects it as a page element.
      await rich.getByText(filler[9]).click();
      await expect(page.locator(".element-halo-box.is-selected")).toBeVisible();
      // Armed, the card tool's surface takes the click: the card lands where the reader clicks.
      await page.locator('[data-glass-tool="card"]').click();
      await rich.getByText(filler[9]).click({ force: true });
      const dialog = page.locator("[data-card-new]");
      await expect(dialog).toBeVisible();
      // Placing the card clears the paragraph selection: its action pill must not cover the new card.
      await expect(page.locator(".element-halo-pill")).toHaveCount(0);
      await dialog.locator('[data-card-new-kind="static"]').click();
      // The picker walks this note's headings by keyboard; the typed link below replaces the pick.
      const search = dialog.locator("[data-card-new-link-search]");
      await search.fill("glass audit");
      await search.press("ArrowDown");
      await search.press("ArrowUp");
      await search.press("Enter");
      await expect(dialog.locator("[data-card-new-link-picked]")).toContainText("Glass audit");
      await dialog.locator(".glass-card-link-raw summary").click();
      await dialog.locator("[data-card-new-link]").fill("[[Other#Section]]");
      await dialog.locator("[data-card-new-submit]").click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await listed(page)).filter(magnet => magnet.fields?.card === "static").map(magnet => magnet.fields.anchor?.landmarks?.[0]?.block)).toEqual([filler[9]]);
      const made = page.locator('.glass-card[data-card-kind="static"]').last();
      // A new card opens on its title field: Enter keeps the name, Escape puts the kept name back.
      const field = made.locator("[data-card-title-edit]"), shown = made.locator("[data-card-title-show]");
      await expect(field).toBeFocused();
      await field.fill("Anchor card");
      await field.press("Enter");
      await expect(shown).toHaveText("Anchor card");
      await shown.click();
      await expect(field).toBeFocused();
      await field.fill("Discarded name");
      await field.press("Escape");
      await expect(shown).toHaveText("Anchor card");
      await expect.poll(async () => (await listed(page)).find(magnet => magnet.fields?.card === "static")?.fields.title).toBe("Anchor card");
      // A placed card is free: its edge widens it and narrows it back.
      const width = async () => Math.round((await made.boundingBox()).width);
      const wide = await width(), grip = await made.locator("[data-card-grip]").boundingBox();
      const edge = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
      await page.mouse.move(edge.x, edge.y);
      await page.mouse.down();
      await page.mouse.move(edge.x + 40, edge.y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(width).toBe(wide + 40);
      const back = await made.locator("[data-card-grip]").boundingBox();
      await page.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
      await page.mouse.down();
      await page.mouse.move(back.x + back.width / 2 - 40, back.y + back.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(width).toBe(wide);
      // Fold it so its panel does not cover the next paragraph.
      await made.locator("[data-card-pill]").click();
      await expect(made).toHaveAttribute("data-folded", "true");
      // The pill is the handle: a drag moves the card and stays folded; arrow keys nudge it; each comes back.
      const corner = async () => { const box = await made.boundingBox(); return { x: Math.round(box.x), y: Math.round(box.y) }; };
      const rest = await corner();
      const drag = async (dx, dy) => {
        const pill = await made.locator("[data-card-pill]").boundingBox(), from = { x: pill.x + 10, y: pill.y + pill.height / 2 };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
        await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
        await page.mouse.up();
      };
      await drag(60, 30);
      await expect.poll(corner).toEqual({ x: rest.x + 60, y: rest.y + 30 });
      await expect(made).toHaveAttribute("data-folded", "true");
      await drag(-60, -30);
      await expect.poll(corner).toEqual(rest);
      await made.focus();
      await page.keyboard.press("ArrowDown");
      await expect.poll(corner).toEqual({ x: rest.x, y: rest.y + 8 });
      await page.keyboard.press("ArrowUp");
      await expect.poll(corner).toEqual(rest);
      await expect(made).toHaveAttribute("data-folded", "true");
    });

    await check("GS-28 an AI card made without a title is named by its question", async () => {
      // The pencil case floats over the pane's bottom edge; a reader scrolls the paragraph up before clicking it.
      await rich.getByText(filler[11]).evaluate(element => element.scrollIntoView({ block: "center" }));
      // Armed, the card tool's surface takes the click: the card lands where the reader clicks.
      await page.locator('[data-glass-tool="card"]').click();
      await rich.getByText(filler[11]).click({ force: true });
      const dialog = page.locator("[data-card-new]");
      await dialog.locator('[data-card-new-kind="ai"]').click();
      await dialog.locator("[data-card-new-question]").fill("What is kerma measured in?");
      await dialog.locator("[data-card-new-submit]").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("group", { name: "AI card: What is kerma measured in?" })).toHaveCount(1);
    });

    await check("G03/GS-04 every placement tool places below the first screenful of a scrolled note", async () => {
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await page.waitForTimeout(150);
      // Bottom-up: each mark grows down and right from its click, so it never covers the next, higher target.
      const centre = async locator => { const box = await locator.boundingBox(); return { x: box.x + Math.min(box.width / 2, 200), y: box.y + box.height / 2 }; };
      const targets = { label: () => centre(rich.locator('img[alt="Badge"]')), sticky: () => centre(rich.getByText(closing)),
        sticker: () => centre(rich.getByText(filler[25])), clip: () => centre(rich.getByText(filler[24])), "extra-page": () => centre(rich.getByText(filler[23])) };
      const reference = page.locator('.glass-note[data-magnet="s-one"]');
      const firstScreen = await page.evaluate(() => innerHeight);
      const layout = async () => ({ height: await scroller.evaluate(element => element.scrollHeight), top: (await reference.boundingBox())?.y ?? null });
      const landsOnSurface = at => page.evaluate(({ x, y }) => { const hit = document.elementFromPoint(x, y); return hit?.closest("[data-glass-surface]") ? "surface" : `${hit?.tagName}.${hit?.className?.baseVal ?? hit?.className}`; }, at);
      for (const tool of ["label", "sticky", "sticker", "clip", "extra-page"]) {
        await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
        const before = await layout(), was = await count(page, tool);
        await useTool(page, toolSelector(tool));
        assert.deepEqual(await layout(), before, `arming ${tool} moved the page or its marks`);
        const at = await targets[tool]();
        assert.ok(at.y > 0 && at.y < firstScreen, "target is on screen");
        assert.ok(await scroller.evaluate(element => element.scrollTop) > 400, "note is scrolled");
        assert.equal(await landsOnSurface(at), "surface", `${tool}: the click misses the placement surface`);
        await page.mouse.click(at.x, at.y);
        await expect.poll(() => count(page, tool), { message: `${tool} placed nothing (${await page.locator(".glass-notice").textContent().catch(() => "no notice")})` }).toBe(was + 1);
        await page.keyboard.press("Escape");
        await page.locator('[data-glass-tool="select"]').click();
      }
      for (const tool of ["voice", "memo", "lecture"]) {
        await rich.getByText(filler[21]).scrollIntoViewIfNeeded();
        // Voice tools live in the Media menu.
        await page.locator("[data-glass-media]").click();
        await page.locator(`[data-glass-media-menu] [data-glass-tool="${tool}"]`).click();
        const at = await centre(rich.getByText(filler[21]));
        assert.equal(await landsOnSurface(at), "surface", `${tool}: the click misses the placement surface`);
        await page.mouse.click(at.x, at.y);
        await expect(page.locator("[data-voice-pill]"), `${tool} did not start`).toBeVisible({ timeout: 5_000 });
        // Past the segmenter's 4 s buffer and the archive's first 1 s slice, every lecture cancels in the same state.
        if (tool === "lecture") await expect(page.locator("[data-voice-clock]")).toHaveText(/^00:0[5-9]$/, { timeout: 10_000 });
        await page.locator("[data-voice-cancel]").click();
        await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
        await page.locator('[data-glass-tool="select"]').click();
      }
      await shoot(page, "g03-placement-scrolled-light");
      await keyboardFocus(page, ".glass-label [data-label-delete]");
      await page.keyboard.press("Enter");
      await expect(page.locator(".glass-label")).toHaveCount(0);
    });

    await check("GS-23 the cutout/clip Back link reads 4.5:1 in dark", async () => {
      await setTheme(page, "dark");
      await page.locator('.glass-clip[data-magnet="c-clip"] [data-clip-jump]').click();
      const back = page.locator("[data-glass-back-skip]");
      await expect(back).toBeVisible();
      const contrast = await back.evaluate(button => { const { parse, ratio, backdrop } = globalThis.__glassColourKit; return ratio(parse(getComputedStyle(button).color), backdrop(button)); });
      await shoot(page, "gs23-back-dark");
      assert.ok(contrast >= 4.5, `contrast ${contrast}`);
    });

    await check("G04 the X-ray bar reads 4.5:1 in dark", async () => {
      await page.locator('.glass-note[data-magnet="s-one"]').click({ position: { x: 100, y: 8 } });
      const xray = page.locator("[data-glass-xray-open]");
      await expect(xray).toBeVisible();
      const contrast = await xray.evaluate(button => { const { parse, ratio, backdrop } = globalThis.__glassColourKit; return ratio(parse(getComputedStyle(button).color), backdrop(button)); });
      await shoot(page, "g04-xray-bar-dark");
      assert.ok(contrast >= 4.5, `contrast ${contrast}`);
    });

    await check("G12 dark: every hovered sticky tool glyph keeps 3:1", async () => {
      const note = page.locator('.glass-note[data-magnet="s-one"]');
      await note.click({ position: { x: 100, y: 8 } });
      for (const name of ["Fold note", "Merge down", "Move note to trash"]) {
        const tool = note.getByRole("button", { name, exact: true });
        await tool.hover();
        const contrast = await tool.evaluate(button => {
          const { parse, over, ratio, backdrop } = globalThis.__glassColourKit;
          const behind = backdrop(button);
          return ratio(over(parse(getComputedStyle(button).color), behind), behind);
        });
        assert.ok(contrast >= 3, `${name}: contrast ${contrast.toFixed(2)}`);
      }
      await shoot(page, "g12-tool-hover-dark");
    });
    await setTheme(page, "light");

    await check("GS-12/GS-22/GS-11 swap panel: focus moves in, Esc closes from any field, focus returns to Change", async () => {
      const panel = page.getByRole("dialog", { name: "Change element", exact: true });
      const badge = rich.locator('img[alt="Badge"]');
      const openPanel = async () => {
        await badge.scrollIntoViewIfNeeded();
        const box = await badge.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await badge.click();
        await expect(page.locator(".element-halo-box.is-selected")).toBeVisible({ timeout: 10_000 });
        await page.locator('[data-element-action="change"]').click();
        await expect(panel).toBeVisible();
      };
      const onChange = () => page.evaluate(() => document.activeElement?.matches('[data-element-action="change"]') === true);
      await openPanel();
      assert.ok(await focusInside(page, "[data-swap-panel]"), `focus on ${await active(page)}`);
      await expect(panel.locator("[data-swap-complaint]")).toBeEnabled({ timeout: 20_000 });
      await panel.locator("[data-swap-complaint]").focus();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      assert.ok(await onChange(), `after Esc in the field focus is on ${await active(page)}`);
      await openPanel();
      await panel.locator("[data-swap-close]").focus();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      assert.ok(await onChange(), `after Esc on a button focus is on ${await active(page)}`);
      await openPanel();
      await panel.locator("[data-swap-close]").click();
      await expect(panel).toHaveCount(0);
      assert.ok(await onChange(), `after Close focus is on ${await active(page)}`);
    });

    await check("GS-01/GS-06/GS-23/GS-29 swap: licence line is whole, compare slider has height, handle glyph 3:1, mic state exposed", async () => {
      const panel = page.locator("[data-swap-panel]");
      const badge = rich.locator('img[alt="Badge"]');
      await badge.click();
      await page.locator('[data-element-action="change"]').click();
      await expect(panel).toBeVisible();
      await expect(panel.locator("[data-swap-mic]")).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
      await panel.locator('[data-swap-kind="enhance"]').click();
      await expect(panel.locator("[data-swap-cards]")).toBeVisible({ timeout: 20_000 });
      await expect(panel.locator("[data-swap-compare]")).toBeVisible();
      await page.waitForTimeout(300);
      const cut = await panel.locator(".glass-swap-meta").evaluateAll(list => list.filter(meta => meta.scrollWidth > meta.clientWidth + 1).map(meta => meta.textContent));
      assert.deepEqual(cut, []);
      const compare = await panel.locator("[data-swap-compare]").evaluate(frame => ({ height: frame.getBoundingClientRect().height,
        images: [...frame.querySelectorAll("img")].map(image => Math.round(image.getBoundingClientRect().height)) }));
      assert.ok(compare.height >= 120, `compare height ${compare.height}`);
      assert.ok(compare.images.length > 0 && compare.images.every(height => height > 100), `image heights ${compare.images}`);
      await shoot(page, "gs06-swap-compare-light");
      await setTheme(page, "dark");
      await badge.click();
      await page.locator('[data-element-action="change"]').click();
      await panel.locator('[data-swap-kind="enhance"]').click();
      const handle = panel.locator(".glass-compare-handle");
      await expect(handle).toBeVisible({ timeout: 20_000 });
      const contrast = await handle.evaluate(element => { const { parse, ratio } = globalThis.__glassColourKit, style = getComputedStyle(element); return ratio(parse(style.color), parse(style.backgroundColor)); });
      await shoot(page, "gs23-compare-handle-dark");
      assert.ok(contrast >= 3, `handle glyph contrast ${contrast}`);
      await panel.locator("[data-swap-close]").click();
      await setTheme(page, "light");
    });

    await check("GS-11 Esc in the glass export dialog returns focus to its opener", async () => {
      await rich.focus();
      assert.equal(await rich.evaluate(element => document.activeElement === element), true, "the page owns focus before export");
      await page.locator('header button[aria-haspopup="menu"]').nth(1).click();
      await page.locator('[role="menuitem"]').filter({ hasText: /^Export…/ }).first().click();
      const dialog = page.locator(".utility-dialog");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".rich-document")), { message: "focus did not return to the page" }).toBe(true);
    });

    await check("G07/GS-18 at 200% the tray is one scrollable row and expanded cards stay above it", async () => {
      await seed(page, "zoom-card", { kind: "card", card: "ai", title: "Zoomed study cue", question: "What survives zoom?",
        answer: Array(12).fill("The complete cached explanation remains scrollable.").join("\n\n"), folded: true, anchor: block(kerma, 3) });
      await reload(page);
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1440, 900); win.webContents.setZoomFactor(2); });
      try {
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720);
        await scroller.evaluate(element => { element.scrollTop = 0; });
        await page.locator('[data-card="zoom-card"] [data-card-pill]').click();
        await expect.poll(() => page.locator('[data-card="zoom-card"] [data-card-panel]').evaluate(panel =>
          panel.getBoundingClientRect().bottom <= document.querySelector("[data-glass-tray]").getBoundingClientRect().top - 6), { message: "expanded card stays above the tray" }).toBe(true);
        const tray = await page.locator("[data-glass-tray]").evaluate(element => ({ height: element.getBoundingClientRect().height,
          scroll: element.scrollWidth, client: element.clientWidth, wrap: getComputedStyle(element).flexWrap, overflow: getComputedStyle(element).overflowX }));
        assert.equal(tray.wrap, "nowrap");
        assert.equal(tray.overflow, "auto");
        assert.ok(tray.height <= 52, `tray height ${tray.height}`);
        assert.ok(tray.scroll > tray.client, "all tray controls remain reachable by scrolling");
        await shoot(page, "g07-gs18-200percent");
      } finally {
        await removeFixtures(page, ["zoom-card"]);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
        await reload(page);
      }
    });

    await check("G13/GS-10 omarchy-dark muted text has at least 4.5:1 on its actual Glass surfaces", async () => {
      await seed(page, "contrast-card", { kind: "card", card: "ai", title: "Readable metadata", question: "Readable question",
        answer: "Cached answer.", answerAt: "2026-01-01T00:00:00.000Z", folded: false, anchor: block(kerma, 3) });
      await setTheme(page, "omarchy-dark");
      await scroller.evaluate(element => { element.scrollTop = 0; });
      await expect(page.locator('[data-card="contrast-card"] .glass-card-cache')).toBeVisible();
      assert.ok(await page.locator('[data-card="contrast-card"] .glass-card-cache').evaluate(element => parseFloat(getComputedStyle(element).fontSize)) >= 11, "GT-03: cache text is at least 11 px");
      const results = await page.evaluate(() => {
        const { parse, ratio, backdrop } = globalThis.__glassColourKit;
        return [...document.querySelectorAll(".glass-tray-status, .glass-card-cache, .glass-clip-pill small, .glass-orphans strong, .glass-check strong")]
          .filter(element => element.getClientRects().length && getComputedStyle(element).visibility !== "hidden")
          .map(element => ({ selector: element.className || element.tagName, contrast: ratio(parse(getComputedStyle(element).color), backdrop(element)) }));
      });
      assert.ok(results.length >= 2, "the tray and card metadata were measured");
      for (const result of results) assert.ok(result.contrast >= 4.5, `muted Glass contrast ${result.selector}: ${result.contrast}`);
      const readable = async (selector, threshold = 4.5) => {
        const text = page.locator(selector).first();
        await expect(text).toBeVisible();
        const contrast = await text.evaluate(element => {
          const { parse, ratio, backdrop, over } = globalThis.__glassColourKit;
          const background = backdrop(element);
          return ratio(over(parse(getComputedStyle(element).color), background), background);
        });
        assert.ok(contrast >= threshold, `${selector}: contrast ${contrast.toFixed(2)} < ${threshold}`);
      };
      await readable('[data-glass-layer-row="notes"] small');
      await page.locator('[data-glass-tool="sticker"]').click();
      await readable(".glass-palette-title");
      await readable(".glass-palette-hint");
      await page.keyboard.press("Escape");
      await page.locator(`[data-bubble="${bubble.bubble.id}"]`).press("Enter");
      const panel = page.locator(`[data-bubble-panel="${bubble.bubble.id}"]`);
      await expect(panel).toBeVisible();
      await panel.locator("summary").click();
      for (const selector of [".bubble-kind", ".bubble-path", ".bubble-quote"]) await readable(selector);
      await panel.getByRole("button", { name: "Close comment", exact: true }).click();
      await page.locator('.glass-note[data-magnet="s-one"]').click({ position: { x: 100, y: 8 } });
      await page.locator('[data-glass-xray-open="s-one"]').click();
      await readable(".glass-xray header span");
      await readable(".glass-xray-meta");
      await page.keyboard.press("Escape");
      await page.locator('[data-glass-merge="s-one"]').click();
      await readable(".glass-merge-meta");
      await readable('.glass-merge-diff [data-diff="add"] span', 3);
      await page.keyboard.press("Escape");
      await useTool(page, "[data-glass-scrub-open]");
      await readable("[data-glass-scrub-at]");
      await page.keyboard.press("Escape");
      await removeFixtures(page, ["contrast-card"]);
      await setTheme(page, "light");
    });

    await check("G15 anchored discussion chips hide offscreen and clear the status bar at 100% and 200%", async () => {
      const chip = page.locator(`[data-bubble="${bubble.bubble.id}"].bubble-chip`);
      try {
        for (const zoom of [1, 2]) {
          await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), zoom);
          await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440 / zoom);
          await scroller.evaluate(element => { element.scrollTop = 0; });
          await expect(chip).toBeVisible();
          const clearStatus = () => chip.evaluate(element => {
            const status = document.querySelector(".statusbar");
            if (!status?.getClientRects().length) return true;
            const a = element.getBoundingClientRect(), b = status.getBoundingClientRect();
            return a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
          });
          await expect.poll(clearStatus, { message: `chip covers status bar at ${zoom * 100}%` }).toBe(true);
          await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
          await expect(chip, `offscreen discussion chip at ${zoom * 100}%`).toBeHidden();
          await scroller.evaluate(element => { element.scrollTop = 0; });
          await expect(chip).toBeVisible();
        }
      } finally {
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
      }
    });

    await check("G17/GS-08/GS-15/GS-31 Glass controls meet 24 px and an edge memo stays reachable", async () => {
      await seed(page, "target-card", { kind: "card", card: "ai", title: "Target sizes", question: "A small glyph in a usable target",
        answer: "Answer", folded: false, anchor: block(kerma, 3) });
      await seed(page, "target-clip", { kind: "clip", title: "Target clip", text: "Clipped words", folded: false,
        anchor: block(filler[7], 19), x: 0, y: 0, w: 260, h: 200 });
      const picture = elements.elements.find(element => element.kind === "image");
      assert.ok(picture, "the native image is available for a real label");
      await seed(page, "target-label", { kind: "label", text: "Label target", target: { kind: "element", element: picture.id, anchor: block("![Badge](badge.png)", 57) },
        nx: 0.5, ny: 0.5, dx: 24, dy: 0 });
      const memo = await page.evaluate(async note => window.desktop.glass({ note, action: "voice-memo", magnet: "target-voice",
        text: "A memo target", durationMs: 1200, lang: "en", anchor: { landmarks: [{ kind: "block", block: "Kerma is the kinetic energy released per unit mass of tissue.", headings: ["Glass audit"], line: 3 }] },
        audio: { mime: "audio/webm", base64: btoa("synthetic audio fixture") }, x: 1164, y: 0, w: 320, h: 64 }), doc);
      assert.ok(memo?.ok, "the real service created the memo");
      await reload(page);
      await page.locator('[data-card="target-card"] [data-card-panel]').evaluate(panel => Promise.all(panel.getAnimations().map(animation => animation.finished)));
      await scroller.evaluate(element => { element.scrollTop = 0; });
      await expect(page.locator('[data-voice-memo="target-voice"]').getByRole("button", { name: "Delete voice memo", exact: true })).toBeInViewport({ ratio: 1 });
      const selectors = ['.glass-note[data-magnet="s-far"] .glass-note-colour', '.glass-note[data-magnet="s-far"] .glass-note-tool',
        '[data-card="target-card"] .glass-card-actions button', '.glass-clip[data-magnet="target-clip"] .glass-sheet-actions button',
        '[data-label="target-label"] .glass-label-pin', '[data-label="target-label"] .glass-label-tools button',
        '[data-voice-memo="target-voice"] button', ".bubble-chip"];
      const target = async selector => {
        const controls = page.locator(selector);
        await expect(controls.first()).toBeVisible();
        const sizes = await controls.evaluateAll(elements => elements.map(element => {
          const rect = element.getBoundingClientRect(); return { width: rect.width, height: rect.height };
        }));
        for (const size of sizes) assert.ok(size.width >= 24 && size.height >= 24, `Glass target size ${selector}: ${JSON.stringify(size)}`);
      };
      for (const selector of selectors) await target(selector);
      // The tool menu with words, and with icons only in a narrow window.
      const width = async value => {
        await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].setContentSize(value, 900), value);
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(value);
      };
      await target(".glass-tray button");
      await width(1100);
      try { await target(".glass-tray button"); } finally { await width(1440); }
      const glyphs = await page.locator('[data-card="target-card"] .glass-card-actions svg').evaluateAll(elements =>
        elements.map(element => [element.getBoundingClientRect().width, element.getBoundingClientRect().height]));
      assert.ok(glyphs.length > 0 && glyphs.every(([width, height]) => width === 13 && height === 13), `glyphs: ${JSON.stringify(glyphs)}`);
      await page.locator(`[data-bubble="${bubble.bubble.id}"]`).press("Enter");
      const comment = page.locator(`[data-bubble-panel="${bubble.bubble.id}"]`);
      await target(".glass-bubble .bubble-close");
      await comment.getByRole("button", { name: "Close comment", exact: true }).click();
      await page.locator('[data-glass-merge="s-one"]').click();
      await target(".glass-merge-close");
      await page.keyboard.press("Escape");
      await useTool(page, "[data-glass-scrub-open]");
      await target("[data-glass-scrub-range]");
      await page.keyboard.press("Escape");
      await page.locator('[data-arrow-path="a-one"]').press("Enter");
      await target('[data-arrow-tools="a-one"] button');
      await page.keyboard.press("Escape");
      // G03 leaves a default (star) sticker on the page; a kind no other case places keeps the count exact.
      const stickerId = await placeSticker(page, filler[6], "question", { x: 450 });
      const sticker = page.locator(`.glass-sticker[data-magnet="${stickerId}"]`);
      await page.keyboard.press("Escape");
      await sticker.click();
      for (const selector of ["[data-sticker-rotate]", "[data-sticker-delete]"]) await target(selector);
      await sticker.locator("[data-sticker-delete]").click();
      await page.locator("[data-glass-trash]").click();
      await target(`[data-glass-restore="${stickerId}"]`);
      await page.keyboard.press("Escape");
      await removeFixtures(page, ["target-card", "target-clip", "target-label", "target-voice"]);
      await reload(page);
    });

    await check("GS-17 narrow 720 px pills occupy a permanent gutter, not source text, with no unfold reflow", async () => {
      await seed(page, "gutter-card", { kind: "card", card: "ai", title: "Margin cue", question: "A narrow cue", answer: "Answer",
        folded: true, anchor: block(filler[5], 15) });
      await reload(page);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900));
      try {
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720);
        const pill = page.locator('[data-card="gutter-card"] [data-card-pill]');
        await pill.scrollIntoViewIfNeeded();
        const before = await rich.getByText(filler[5], { exact: true }).boundingBox();
        const rect = await pill.boundingBox();
        assert.ok(before && rect && rect.x >= before.x + before.width + 4, `pill ${JSON.stringify(rect)} overlaps source ${JSON.stringify(before)}`);
        assert.equal(rect.width, 24);
        await pill.click();
        assert.deepEqual(await rich.getByText(filler[5], { exact: true }).boundingBox(), before, "unfolding never moves source geometry");
        await expect(page.locator('[data-card="gutter-card"] [data-card-panel]')).toBeVisible();
      } finally {
        await removeFixtures(page, ["gutter-card"]);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
        await reload(page);
      }
    });

    await check("Glass016 the pencil case has one Tab stop, roves with arrows and Home/End, and lets Tab leave", async () => {
      const tray = page.locator("[data-glass-tray]");
      assert.equal(await tray.locator("button").evaluateAll(buttons => buttons.filter(button => !button.disabled && button.tabIndex === 0).length), 1,
        "the pencil case exposes exactly one native Tab stop");
      await tray.locator("button[tabindex='0']").focus();
      const first = await tray.locator("button[tabindex='0']").elementHandle();
      await page.keyboard.press("ArrowRight");
      assert.ok(first && !await first.evaluate(button => button === document.activeElement), "Right moves to the next enabled tool");
      await page.keyboard.press("End");
      assert.equal(await tray.evaluate(element => document.activeElement === [...element.querySelectorAll("button:not(:disabled)")].at(-1)), true);
      await page.keyboard.press("Home");
      assert.equal(await tray.evaluate(element => document.activeElement === element.querySelector("button:not(:disabled)")), true);
      await page.keyboard.press("Tab");
      assert.equal(await focusInside(page, "[data-glass-tray]"), false, "Tab leaves the whole toolbar");
    });

    await check("Glass016 ink stays a popover above the pencil case with named round 24 px swatches", async () => {
      await page.locator('[data-glass-tool="ink"]').click();
      const palette = page.locator("[data-ink-palette]");
      await expect(palette).toBeVisible();
      const box = await palette.boundingBox(), tray = await page.locator("[data-glass-tray]").boundingBox();
      assert.ok(box && tray && box.y + box.height <= tray.y, "the ink palette stays above, not inline inside, the pencil case");
      const swatches = await palette.locator("[data-ink-colour]").evaluateAll(elements => elements.map(element => ({
        width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height,
        radius: getComputedStyle(element).borderRadius, title: element.title, label: element.getAttribute("aria-label"),
      })));
      assert.ok(swatches.length > 0);
      for (const swatch of swatches) {
        assert.ok(swatch.width >= 24 && swatch.height >= 24, `ink swatch target ${JSON.stringify(swatch)}`);
        assert.equal(swatch.radius, "50%", "ink swatches remain round");
        assert.ok(swatch.title && swatch.label.includes(swatch.title), "the accessible colour name matches the human tooltip");
        assert.doesNotMatch(swatch.label, /#[0-9a-f]{6}/iu);
      }
      await page.locator('[data-glass-tool="select"]').click();
    });

    await check("Glass016 one Glass stack undoes newer ink before an older sticky colour and redoes both", async () => {
      await seed(page, "shared-history-note", { kind: "sticky", text: "Shared history", color: "yellow",
        anchor: block(filler[2], 9), x: 300, y: 0, w: 232, h: 168, folded: false });
      await reload(page);
      const before = new Set((await listed(page)).map(mark => mark.id));
      try {
        await expect(page.locator("[data-glass-undo]"), "one shared Glass undo control is present").toBeVisible();
        await page.locator('[data-magnet="shared-history-note"] .glass-note-colour[data-colour="blue"]').click();
        await expect(page.locator('[data-magnet="shared-history-note"]')).toHaveAttribute("data-colour", "blue");
        const paragraph = rich.getByText(filler[16], { exact: true });
        await paragraph.scrollIntoViewIfNeeded();
        await page.locator('[data-glass-tool="ink"]').click();
        const rect = await paragraph.boundingBox();
        assert.ok(rect);
        await page.mouse.move(rect.x + 80, rect.y + 12);
        await page.mouse.down();
        await page.mouse.move(rect.x + 250, rect.y + 12, { steps: 8 });
        await page.mouse.up();
        await expect.poll(async () => (await listed(page)).filter(mark => mark.fields.kind === "ink" && !before.has(mark.id)).length).toBe(1);
        const stroke = (await listed(page)).find(mark => mark.fields.kind === "ink" && !before.has(mark.id));
        await page.locator('[data-glass-tool="select"]').click();
        await page.locator("[data-glass-undo]").click();
        await expect(page.locator(`[data-ink="${stroke.id}"]`)).toHaveCount(0);
        assert.equal((await listed(page)).find(mark => mark.id === "shared-history-note").fields.color, "blue");
        await page.locator("[data-glass-undo]").click();
        await expect.poll(async () => (await listed(page)).find(mark => mark.id === "shared-history-note").fields.color,
          { message: "shared Glass undo restores the older sticky colour after removing newer ink" }).toBe("yellow");
        await page.locator("[data-glass-redo]").click();
        await expect.poll(async () => (await listed(page)).find(mark => mark.id === "shared-history-note").fields.color).toBe("blue");
        await page.locator("[data-glass-redo]").click();
        await expect(page.locator(`[data-ink="${stroke.id}"]`).first()).toBeVisible();
        await reload(page);
        await expect(page.locator(`[data-ink="${stroke.id}"]`).first()).toBeVisible();
        assert.equal((await listed(page)).find(mark => mark.id === "shared-history-note").fields.color, "blue");
      } finally {
        const created = (await listed(page)).filter(mark => !before.has(mark.id)).map(mark => mark.id);
        await removeFixtures(page, ["shared-history-note", ...created]);
        await reload(page);
      }
    });

    const inkOf = tool => page.locator(".glass-ink path[data-ink]").evaluateAll((paths, tool) => paths.filter(path => path.dataset.inkTool === tool)
      .map(path => { const { x, y, width, height } = path.getBoundingClientRect(); return { id: path.dataset.ink, x, y, width, height }; }), tool);
    const dragThrough = async points => {
      await page.mouse.move(...points[0]);
      await page.mouse.down();
      for (const point of points.slice(1)) await page.mouse.move(...point);
      await page.mouse.up();
    };
    const inkWay = async selector => {
      await page.locator(`button${selector}`).click();
      await expect(page.locator(`button${selector}`)).toHaveAttribute("aria-pressed", "true");
    };

    await check("Highlighter: Straight levels a wavering drag, Freehand keeps it, and Along words colours the words and draws nothing", async () => {
      const before = new Set((await listed(page)).map(mark => mark.id));
      const painted = () => page.evaluate(() => [...CSS.highlights].filter(([name]) => name.startsWith("study-"))
        .flatMap(([name, ranges]) => [...ranges].map(range => `${name.slice(6)}: ${range.toString()}`)));
      try {
        const paragraph = rich.getByText(filler[20], { exact: true });
        await paragraph.scrollIntoViewIfNeeded();
        await page.locator('[data-glass-tool="highlighter"]').click();
        const rect = await paragraph.boundingBox();
        const waver = Array.from({ length: 25 }, (_, index) => [rect.x + 60 + index * 10, rect.y + 12 + Math.round(Math.sin(index * Math.PI / 6) * 24)]);
        const fresh = async () => (await inkOf("highlighter")).filter(stroke => !before.has(stroke.id));
        const span = strokes => ({ width: Math.max(...strokes.map(item => item.x + item.width)) - Math.min(...strokes.map(item => item.x)),
          height: Math.max(...strokes.map(item => item.y + item.height)) - Math.min(...strokes.map(item => item.y)) });

        await inkWay('[data-ink-way="straight"]');
        await dragThrough(waver);
        await expect.poll(async () => new Set((await fresh()).map(stroke => stroke.id)).size).toBe(1);
        const straight = await fresh(), line = span(straight);
        assert.ok(line.width >= 230, `the straight line keeps the drag's length: ${line.width}`);
        assert.ok(line.height <= 30, `a hand wavering 48 px still draws a level line: ${line.height}`);

        await inkWay('[data-ink-way="freehand"]');
        await dragThrough(waver);
        const free = async () => (await fresh()).filter(stroke => stroke.id !== straight[0].id);
        await expect.poll(async () => new Set((await free()).map(stroke => stroke.id)).size).toBe(1);
        assert.ok(span(await free()).height >= 48, "Freehand keeps the hand's own shape");

        const ink = await count(page, "ink"), marks = await painted();
        await inkWay('[data-ink-way="words"]');
        await inkWay('[data-word-colour="green"]');
        const [from, to] = await paragraph.evaluate(element => {
          const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode(), start = text.textContent.indexOf("worked examples");
          return [start + 2, start + 11].map(at => {
            const range = document.createRange();
            range.setStart(text, at); range.setEnd(text, at + 1);
            const box = range.getBoundingClientRect();
            return [box.x + box.width / 2, box.y + box.height / 2];
          });
        });
        await dragThrough([from, [(from[0] + to[0]) / 2, from[1]], to]);
        await expect.poll(async () => (await painted()).filter(mark => !marks.includes(mark))).toEqual(["green: worked examples"]);
        assert.equal(await count(page, "ink"), ink, "colouring words stores no ink");
        await page.locator("[data-glass-undo]").click();
        await expect.poll(painted).toEqual(marks);
      } finally {
        await inkWay('[data-ink-way="straight"]');
        await page.locator('[data-glass-tool="select"]').click();
        await removeFixtures(page, (await listed(page)).filter(mark => !before.has(mark.id)).map(mark => mark.id));
        await reload(page);
      }
    });

    await check("Eraser: Bite cuts a gap in the line it crosses, Whole stroke takes the line away, and undo brings each back", async () => {
      const before = new Set((await listed(page)).map(mark => mark.id));
      const stored = async () => (await listed(page)).filter(mark => mark.fields.kind === "ink" && !before.has(mark.id));
      try {
        const paragraph = rich.getByText(filler[20], { exact: true });
        await paragraph.scrollIntoViewIfNeeded();
        await page.locator('[data-glass-tool="ink"]').click();
        const rect = await paragraph.boundingBox(), y = rect.y + 12;
        await dragThrough(Array.from({ length: 21 }, (_, index) => [rect.x + 80 + index * 12, y]));
        await expect.poll(async () => (await stored()).length).toBe(1);
        const [whole] = await stored(), across = [[rect.x + 200, y - 30], [rect.x + 200, y], [rect.x + 200, y + 30]];

        await page.locator('[data-glass-tool="eraser"]').click();
        await inkWay('[data-ink-eraser="bite"]');
        await dragThrough(across);
        await expect.poll(async () => (await stored())[0]?.fields.parts.length).toBe(2);
        assert.equal((await stored())[0].id, whole.id, "the two halves are still one stroke");
        await page.locator("[data-glass-undo]").click();
        await expect.poll(async () => (await stored())[0]?.fields.parts).toEqual(whole.fields.parts);

        await inkWay('[data-ink-eraser="stroke"]');
        await dragThrough(across);
        await expect(page.locator(`.glass-ink [data-ink="${whole.id}"]`)).toHaveCount(0);
        await expect.poll(async () => (await stored()).length).toBe(0);
        await page.locator("[data-glass-undo]").click();
        await expect(page.locator(`.glass-ink [data-ink="${whole.id}"]`).first()).toBeVisible();
        assert.deepEqual((await stored())[0].fields.parts, whole.fields.parts);
        await inkWay('[data-ink-eraser="bite"]');
      } finally {
        await page.locator('[data-glass-tool="select"]').click();
        await removeFixtures(page, (await stored()).map(mark => mark.id));
        await reload(page);
      }
    });

    await check("Pen in hand: the wheel still scrolls the note, and To board takes the clicked stroke and nothing on a miss", async () => {
      const before = new Set((await listed(page)).map(mark => mark.id));
      const boards = async () => (await readdir(vault)).filter(name => name.endsWith(".canvas"));
      const sent = async () => (await Promise.all((await boards()).map(async name => parseCanvas(await readFile(path.join(vault, name), "utf8")).canvas.nodes)))
        .flat().map(node => cardLink(node)).filter(link => link?.kind === "ink").map(link => link.id);
      try {
        await scroller.evaluate(element => { element.scrollTop = 0; });
        await page.locator('[data-glass-tool="ink"]').click();
        await expect(page.locator("[data-ink-surface]")).toBeVisible();
        const view = await scroller.boundingBox();
        await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
        // Chromium opens a wheel gesture on its first event and scrolls on the next.
        await page.mouse.wheel(0, 300);
        await page.waitForTimeout(150);
        await page.mouse.wheel(0, 300);
        await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);

        const paragraph = rich.getByText(filler[20], { exact: true });
        // Already in view after the wheel, it could still lie under the tool menu.
        await paragraph.evaluate(element => element.scrollIntoView({ block: "center" }));
        const rect = await paragraph.boundingBox(), y = rect.y + 12;
        await dragThrough(Array.from({ length: 11 }, (_, index) => [rect.x + 80 + index * 12, y]));
        const drawn = async () => (await listed(page)).filter(mark => mark.fields.kind === "ink" && !before.has(mark.id));
        await expect.poll(async () => (await drawn()).length).toBe(1);
        const [stroke] = await drawn();
        await page.locator("[data-glass-send-ink]").click();
        await page.mouse.click(rect.x + 140, y + 60);
        await expect(page.locator(".glass-notice")).toHaveText("Click an ink stroke to send it to the board.");
        assert.deepEqual(await sent(), [], "a click beside the stroke sends nothing");
        await page.mouse.click(rect.x + 140, y);
        await expect.poll(sent).toEqual([stroke.id]);
        await page.locator("[data-glass-board-undo]").click();
        await expect.poll(sent).toEqual([]);
      } finally {
        await page.locator('[data-glass-tool="select"]').click();
        await removeFixtures(page, (await listed(page)).filter(mark => !before.has(mark.id)).map(mark => mark.id));
        await reload(page);
      }
    });

    await check("GS-30/GT-10 a real cutout has readable source text and themed chrome without altering the asset", async () => {
      const before = new Set((await listed(page)).map(mark => mark.id));
      try {
        const paragraph = rich.getByText(filler[18], { exact: true });
        await paragraph.scrollIntoViewIfNeeded();
        await useTool(page, '[data-glass-tool="cutout"]');
        const rect = await paragraph.boundingBox();
        assert.ok(rect);
        await page.mouse.move(rect.x + 80, rect.y + 2);
        await page.mouse.down();
        await page.mouse.move(rect.x + 300, rect.y + Math.min(rect.height - 2, 28), { steps: 5 });
        await page.mouse.up();
        await expect.poll(async () => (await listed(page)).filter(mark => mark.fields.kind === "cutout" && !before.has(mark.id)).length).toBe(1);
        const cutout = (await listed(page)).find(mark => mark.fields.kind === "cutout" && !before.has(mark.id));
        await expect(page.locator(`[data-magnet="${cutout.id}"] .glass-cutout-badge`),
          "a real page cutout renders its human default title").toHaveText("Page cutout");
        await expect(page.locator(`[data-magnet="${cutout.id}"]`)).toHaveAttribute("title", `Jump to source on line ${cutout.fields.source.line}`);
        assert.doesNotMatch(cutout.fields.name, /_(?:open|close)\b/u);
        const frame = page.locator(`[data-magnet="${cutout.id}"]`);
        async function appearance() {
          const image = frame.locator("img");
          await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
          return frame.evaluate(element => {
            const picture = element.querySelector("img"), style = getComputedStyle(element);
            return { asset: picture.getAttribute("src"), size: [picture.naturalWidth, picture.naturalHeight],
              frame: style.backgroundColor, badge: getComputedStyle(element.querySelector(".glass-cutout-badge")).backgroundColor };
          });
        }
        const light = await appearance();
        await setTheme(page, "omarchy-dark");
        const dark = await appearance();
        assert.deepEqual([dark.asset, dark.size], [light.asset, light.size], "theme does not replace or resize the captured bitmap");
        assert.equal(light.badge, light.frame);
        assert.equal(dark.badge, dark.frame);
        assert.notEqual(dark.frame, light.frame, "the frame follows the active theme");
        await setTheme(page, "light");
      } finally {
        await removeFixtures(page, (await listed(page)).filter(mark => !before.has(mark.id)).map(mark => mark.id));
        await reload(page);
      }
    });

    await check("G19/GS-08 at 720 px nothing on the glass scrolls the note sideways", async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720);
      await scroller.evaluate(element => { element.scrollTop = 0; });
      await expect(page.locator(`[data-bubble="${bubble.bubble.id}"].bubble-chip`)).toBeVisible();
      await page.waitForTimeout(300);
      const sideways = () => scroller.evaluate(element => ({ scroll: element.scrollWidth, client: element.clientWidth, left: element.scrollLeft }));
      let seen = await sideways();
      assert.ok(seen.scroll <= seen.client, `scrollWidth ${seen.scroll} > clientWidth ${seen.client}`);
      const far = await page.locator('.glass-note[data-magnet="s-far"]').evaluate(note => note.getBoundingClientRect().right);
      const edge = await scroller.evaluate(element => element.getBoundingClientRect().left + element.clientLeft + element.clientWidth);
      assert.ok(far <= edge + 0.5, `far sticky right ${far} > ${edge}`);
      await page.locator('.glass-card[data-card="c-ai"] [data-card-pill]').click();
      await page.waitForTimeout(300);
      seen = await sideways();
      await shoot(page, "g19-gs08-720-light");
      assert.equal(seen.left, 0, "opening a card scrolled the note sideways");
      assert.ok(seen.scroll <= seen.client, `scrollWidth ${seen.scroll} > clientWidth ${seen.client}`);
      const stored = (await listed(page)).find(magnet => magnet.id === "s-far")?.fields?.x;
      assert.equal(stored, 1100, "the saved spot is not rewritten");
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    });

    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}

// ---- Phase 2: a new edition of the note opens the check tray ------------------------------------------------
{
  const alpha = "Alpha paragraph about retrieval practice and spacing over days.";
  const gamma = "Gamma paragraph that will be deleted.";
  const first = `# Glass audit\n\n${alpha}\n\nBeta paragraph about interleaving related topics.\n\n${gamma}\n`;
  const second = `# Glass audit\n\nNew preface paragraph inserted by the edition.\n\nAlpha rewritten: retrieval practice now covers interleaving and spacing in three dimensions.\n\nBeta paragraph about interleaving related topics.\n\n![Badge](badge.png)\n`;
  const edition = async content => { await writeFile(file, content, "utf8"); await writeFile(path.join(home, "session.json"), JSON.stringify(session(content)), "utf8"); };
  await edition(first);
  {
    const { app, page } = await open();
    try {
      await page.evaluate(async note => {
        for (const magnet of (await window.desktop.glass({ note, action: "list" })).value?.magnets ?? [])
          await window.desktop.glass({ note, action: "delete", magnet: magnet.id });
      }, doc);
      await seed(page, "ed-alpha", { kind: "sticky", text: "Alpha note", color: "blue", x: 8, y: 12, w: 180, h: 120, anchor: block(alpha, 3) });
      await seed(page, "ed-gamma", { kind: "sticky", text: "Gamma note", color: "blue", x: 8, y: 12, w: 180, h: 120, anchor: block(gamma, 7) });
    } finally { await closeElectron(app); }
  }
  await edition(second);
  const spanishPlacement = "G06 Spanish placement and orphan trays preserve original context";
  if (!only || only.test(spanishPlacement)) {
    const { app, page, errors } = await open({ OMARKIE_LANGUAGE: "es" });
    try {
      await check(spanishPlacement, async () => {
        const spanish = createTranslator("es");
        const placement = page.locator(".glass-check");
        await expect(placement).toHaveAccessibleName("Revisar ubicación");
        const rows = placement.locator("[data-glass-check]");
        await expect(rows.first()).toBeVisible();
        await expect(placement.locator("header strong")).toHaveText(spanish("{{count}} marks need a look", { count: await rows.count() }));
        await expect(rows.first().locator(".glass-check-old small").first()).toHaveText("Anterior");
        await expect(rows.first().locator(".glass-check-new small").first()).toHaveText("Nuevo");
        await expect(rows.first().getByRole("button", { name: "Colocar aquí", exact: true })).toBeVisible();
        await expect(rows.first().getByRole("button", { name: spanish("Keep old spot"), exact: true })).toBeVisible();
        // Legacy block landmarks carry no quote, so which mark lands in which tray is the resolver's call; G06 checks the chrome and the context.
        const orphan = page.locator(".glass-orphans > [data-glass-orphan]").first();
        await expect(page.locator(".glass-orphans > strong")).toHaveText("Anclaje perdido");
        await expect(orphan).toContainText(/Alpha note|Gamma note/);
        await expect(orphan.getByRole("button", { name: "Conservar", exact: true })).toBeVisible();
        await expect(orphan.locator("button").last()).toHaveAccessibleName(spanish("Move orphan to trash"));
        const checked = placement.locator('[data-glass-check="ed-alpha"], [data-glass-check="ed-gamma"]').first();
        const checkedId = await checked.getAttribute("data-glass-check");
        await expect(checked.locator(".glass-check-old q")).toHaveText(checkedId === "ed-alpha" ? alpha : gamma);
        await expect(checked.locator(".glass-check-new q")).not.toHaveText("");
        assert.equal(await readFile(file, "utf8"), second);
        assert.deepEqual(errors, []);
      });
    } finally { await closeElectron(app); }
  }
  const holdCases = [
    "G10 the orphan tray stays off the layers rail",
    "GlassT07 at 720 px the placement tray collapses and expands without losing pending marks",
    "G02 a refused Place here keeps its row",
    "G02 an accepted Place here stores the new anchor and the row stays gone after reload",
    "G11 Keep preserves the orphan and moves focus on, not to the body",
  ];
  if (!only || holdCases.some(name => only.test(name))) {
    const { app, page, errors } = await open({ OMARKIE_TEST_GLASS_HOLD: "1" });
    try {
      await expect(page.locator(".glass-check")).toBeVisible({ timeout: 20_000 });
      const row = page.locator('[data-glass-check="ed-alpha"], [data-glass-orphan="ed-alpha"]');

      await check("G10 the orphan tray stays off the layers rail", async () => {
        await expect(page.locator("[data-glass-orphan]").first()).toBeVisible();
        const readBoxes = () => page.evaluate(() => {
          const rect = selector => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
          const scroller = document.querySelector(".document-editor:not([hidden]) .rich-scroller");
          return { orphans: rect(".glass-orphans"), rail: rect(".layers-rail"), pane: scroller.getBoundingClientRect().left };
        });
        await expect.poll(async () => {
          const b = await readBoxes();
          return !!b.orphans && b.orphans.left >= b.pane && (!b.rail || b.orphans.left >= b.rail.right || b.orphans.bottom <= b.rail.top || b.orphans.top >= b.rail.bottom);
        }).toBe(true);
        const boxes = await readBoxes();
        await shoot(page, "g10-orphans-light");
        assert.ok(boxes.orphans, "orphan tray missing");
        assert.ok(boxes.orphans.left >= boxes.pane, `orphan tray left ${boxes.orphans.left} < pane ${boxes.pane}`);
        if (boxes.rail) assert.ok(boxes.orphans.left >= boxes.rail.right || boxes.orphans.bottom <= boxes.rail.top || boxes.orphans.top >= boxes.rail.bottom, "orphan tray overlaps the rail");
      });

      await check("GlassT07 at 720 px the placement tray collapses and expands without losing pending marks", async () => {
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900));
        try {
          const tray = page.locator(".glass-check"), toggle = tray.locator("[data-glass-check-toggle]");
          const before = await tray.boundingBox(), pending = await tray.locator("[data-glass-check]").count();
          assert.ok(pending > 0);
          await expect(toggle, "placement tray exposes its collapse control").toBeVisible();
          await toggle.click();
          await expect(toggle).toHaveAttribute("aria-expanded", "false");
          await expect(tray.locator("ul")).toBeHidden();
          const collapsed = await tray.boundingBox();
          assert.ok(collapsed.height < before.height, "collapse recovers reading space");
          assert.equal(await tray.locator("[data-glass-check]").count(), pending, "pending marks remain available");
          await toggle.click();
          await expect(tray.locator("ul")).toBeVisible();
          await expect(toggle).toHaveAttribute("aria-expanded", "true");
        } finally { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900)); }
      });

      await check("G02 a refused Place here keeps its row", async () => {
        await expect(row.locator("[data-glass-place]")).toBeVisible();
        await app.evaluate(() => { globalThis.omarkieTestGlassHold = async request => { if (request?.action === "set" && request.fields?.anchor) throw new Error("refused by test"); }; });
        await row.locator("[data-glass-place]").click();
        await page.waitForTimeout(500);
        await expect(row).toHaveCount(1);
        await app.evaluate(() => { globalThis.omarkieTestGlassHold = undefined; });
      });

      await check("G02 an accepted Place here stores the new anchor and the row stays gone after reload", async () => {
        const place = row.locator("[data-glass-place]");
        await place.focus();
        await page.keyboard.press("Enter");
        await expect(row).toHaveCount(0);
        assert.notEqual(await active(page), "BODY", "Place here dropped focus to the body");
        await expect.poll(async () => (await listed(page)).find(magnet => magnet.id === "ed-alpha")?.fields?.anchor?.landmarks?.[0]?.block)
          .toBe("Alpha rewritten: retrieval practice now covers interleaving and spacing in three dimensions.");
        await reload(page);
        await page.waitForTimeout(800);
        await expect(page.locator('[data-glass-check="ed-alpha"], [data-glass-orphan="ed-alpha"]')).toHaveCount(0);
      });

      await check("G11 Keep preserves the orphan and moves focus on, not to the body", async () => {
        await seed(page, "ed-keep", { kind: "sticky", text: "Keep me", color: "blue", x: 8, y: 12, w: 180, h: 120,
          anchor: block("Zyxwvu 9876543210 completely vanished material.", 99) });
        await reload(page);
        const keep = page.locator("[data-glass-orphan] [data-glass-keep]").first();
        const orphan = await page.locator("[data-glass-orphan]").first().getAttribute("data-glass-orphan");
        await keep.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(`[data-glass-orphan="${orphan}"]`)).toBeVisible();
        await expect(page.locator(`[data-glass-orphan="${orphan}"] [data-glass-keep]`)).toHaveAttribute("aria-pressed", "true");
        assert.ok((await listed(page)).some(mark => mark.id === orphan), "kept orphan remains stored");
        assert.notEqual(await active(page), "BODY");
        await reload(page);
        await expect(page.locator(`[data-glass-orphan="${orphan}"] [data-glass-keep]`)).toHaveAttribute("aria-pressed", "true");
      });
      assert.equal(await readFile(file, "utf8"), second, "the note is never rewritten");
      assert.deepEqual(errors.filter(message => !/refused by test/.test(message)), []);
    } finally { await closeElectron(app); }
  }
}

const spanishCase = "GS-26 Spanish calculator and flow titles are fully readable inside expanded cards";
const spanishTools = "GS-05 Spanish Glass tray uses Spanish accessible tool names and tooltips";
const landmarkCase = "Glass023 Spanish marks and the pencil case remain in named landmarks at 660 px";
const spanishChrome = "G06 Spanish Glass palettes, sticky, trash, playback, X-ray and merge";
const spanishAxe = "G20 Spanish: picture labels have no nested interactivity or invalid ARIA";
if (!only || [spanishCase, spanishTools, landmarkCase, spanishChrome, spanishAxe].some(name => only.test(name))) {
  const { app, page, rich, errors } = await open({ OMARKIE_LANGUAGE: "es" });
  try {
    await check(spanishAxe, () => checkLabelAccessibility(page, rich));
    await check(spanishChrome, async () => {
      const spanish = createTranslator("es");
      const id = "spanish-xray", authored = "Page context", before = await readFile(file, "utf8");
      await seed(page, id, { kind: "sticky", text: authored, color: "yellow", x: 32, y: 16, w: 200, h: 110,
        anchor: block("New preface paragraph inserted by the edition.", 3) });
      try {
        await reload(page);
        const tray = page.locator(".glass-tray");
        await expect(tray).toHaveAccessibleName(spanish("Pencil case"));
        await useTool(page, toolSelector("sticky"));
        await expect(tray.locator('[data-glass-tool="sticky"]')).toHaveAttribute("title", "Nota adhesiva (N)");
        await expect(tray.locator('[data-glass-saved="saved"]')).toHaveText("Guardado");
        // "Desactivado" is the longest Off: the four grid sizes still show without scrolling sideways.
        await findTool(page, "[data-glass-grid]");
        expect(await toolList(page).evaluate(list => list.scrollWidth - list.clientWidth)).toBe(0);
        await expect(toolList(page).locator('[data-grid-size="24"]')).toBeInViewport({ ratio: 1 });
        await closeList(page);
        const trashButton = tray.locator("[data-glass-trash]");
        await expect(trashButton).toHaveAccessibleName(/^Papelera de Glass, \d+$/u);
        await expect(trashButton).toHaveAttribute("title", "Papelera de Glass");
        for (const [tool, label, selector, text] of [
          ['[data-glass-tool="sticker"]', "Stickers", "[data-sticker-custom]", "Custom image…"],
          ['[data-glass-tool="arrow"]', "Next arrow", "[data-arrow-style=straight]", "Straight arrow"],
          ['[data-glass-tool="eraser"]', "Ink colours and widths", "[data-ink-eraser=bite]", "Bite"],
        ]) {
          await tray.locator(tool).click();
          const palette = page.locator(".glass-palette");
          assert.notEqual(spanish(label), label);
          assert.notEqual(spanish(text), text);
          await expect(palette).toHaveAccessibleName(spanish(label));
          await expect(palette.locator(selector)).toHaveAccessibleName(spanish(text));
          if (label === "Stickers") {
            await expect(palette.locator(".glass-palette-hint")).toHaveText(spanish("Pick a sticker, then click a paragraph."));
            await palette.locator("[data-sticker-file]").setInputFiles({ name: "source.txt", mimeType: "text/plain", buffer: Buffer.from("Not an image.") });
            await expect(page.locator(".glass-notice")).toHaveText("Las imágenes para pegatinas deben ser PNG, JPEG, WebP o GIF.");
          }
          if (label === "Next arrow") await expect(palette.locator(selector)).toHaveAttribute("title", spanish("Straight arrow: a direct line between its two ends; drag its middle handle to add a corner"));
          if (text === "Bite") {
            await expect(palette.locator("[data-ink-eraser=stroke]")).toHaveAccessibleName(spanish("Whole stroke"));
            await expect(palette.locator(selector)).toHaveAttribute("title", spanish("Rub out part of a stroke"));
          }
          await tray.locator('[data-glass-tool="select"]').click();
        }
        const grid = await findTool(page, "[data-glass-grid]"), off = grid.locator("[data-grid-size=off]");
        for (const text of ["Grid", "Grid off", "Off"]) assert.notEqual(spanish(text), text);
        await expect(grid).toHaveAccessibleName(spanish("Grid"));
        await expect(off).toHaveAccessibleName(spanish("Grid off"));
        await expect(off).toHaveText(spanish("Off"));
        await closeList(page);
        const sticky = page.locator(`[data-magnet="${id}"]`);
        await expect(sticky.locator(".glass-note-text")).toHaveValue(authored);
        await expect(sticky).toHaveAccessibleName("Nota adhesiva, amarillo");
        const fold = sticky.getByRole("button", { name: "Plegar nota", exact: true });
        await expect(fold).toHaveAttribute("title", "Plegar nota");
        await fold.click();
        await sticky.getByRole("button", { name: spanish("Unfold note"), exact: true }).click();
        await sticky.click({ position: { x: 80, y: 8 } });
        const xray = page.locator(`[data-glass-xray-open="${id}"]`);
        await expect(xray).toHaveAccessibleName("Rayos X");
        await xray.click();
        const dialog = page.locator("[data-glass-xray]");
        await expect(dialog).toHaveAccessibleName(spanish("What the agent sees"));
        await expect(dialog.locator("header strong")).toHaveText(authored);
        await expect(dialog.getByRole("button", { name: "Cerrar rayos X" })).toBeVisible();
        await expect(dialog.getByRole("heading", { name: "Se envía al agente", exact: true })).toBeVisible();
        await expect(dialog.locator("[data-glass-xray-flags]")).toHaveText("No se encontraron identificadores.");
        await expect(dialog.locator("[data-glass-xray-payload] pre")).toContainText(authored);
        await expect(dialog.getByRole("heading", { name: "Contexto de la página", exact: true })).toBeVisible();
        await expect(dialog.locator("header span")).toContainText(/línea \d+/u);
        await page.keyboard.press("Escape");
        await sticky.locator("[data-glass-merge]").click();
        const merge = page.locator("[data-glass-merge-dialog]");
        await expect(merge).toHaveAccessibleName(spanish("Merge down preview"));
        await expect(merge.locator("header strong")).toHaveText("Nota adhesiva → recuadro destacado");
        await expect(merge.locator("header span")).toHaveText(/^Párrafo · línea \d+$/u);
        await expect(merge.locator(".glass-merge-counts")).toContainText("todo lo demás se conserva byte por byte.");
        await expect(merge.locator("[data-glass-merge-diff=preview]")).toContainText(authored);
        await expect(merge.getByRole("button", { name: "Aceptar", exact: true })).toBeVisible();
        await merge.getByRole("button", { name: "Cancelar", exact: true }).click();
        await sticky.getByRole("button", { name: "Mover nota a la papelera", exact: true }).click();
        await expect(sticky).toHaveCount(0);
        await trashButton.click();
        const trash = page.getByRole("dialog", { name: "Papelera de Glass", exact: true });
        await expect(trash.locator(`[data-glass-restore="${id}"]`).locator("..")).toContainText(authored);
        await trash.locator(`[data-glass-restore="${id}"]`).and(trash.getByRole("button", { name: spanish("Restore"), exact: true })).click();
        await expect(sticky.locator(".glass-note-text")).toHaveValue(authored);
        await useTool(page, "[data-glass-scrub-open]");
        const scrub = page.getByRole("dialog", { name: "Recorrido temporal", exact: true });
        await expect(scrub.locator("[data-glass-scrub-count]")).toHaveText(/^\d+ marcas · \d+ burbujas$/u);
        await expect(scrub.getByRole("slider")).toHaveAccessibleName(spanish("Glass history"));
        await expect(scrub.getByRole("button", { name: "Reproducir", exact: true })).toBeVisible();
        await scrub.getByRole("button", { name: spanish("Return to now"), exact: true }).click();
        await expect(tray).toBeVisible();
        assert.equal(await readFile(file, "utf8"), before);
        const arrowId = await arrow(page, "Alpha rewritten: retrieval practice now covers interleaving and spacing in three dimensions.", "Beta paragraph about interleaving related topics.");
        const arrowPath = page.locator(`[data-arrow-path="${arrowId}"]`);
        await expect(arrowPath).toHaveAccessibleName("Flecha");
        await arrowPath.focus();
        await page.keyboard.press("Enter");
        const tools = page.locator(`[data-arrow-tools="${arrowId}"]`);
        await expect(tools.getByRole("textbox", { name: "Etiqueta de la flecha" })).toBeVisible();
        await tools.getByRole("button", { name: "Eliminar flecha", exact: true }).click();
        await page.locator('[data-glass-tool="ink"]').click();
        await expect(page.locator("[data-ink-palette]")).toHaveAccessibleName("Colores y grosores de tinta");
        await page.keyboard.press("Escape");
      } finally { await removeFixtures(page, [id]); }
    });
    await check(spanishTools, async () => {
      const spanish = createTranslator("es");
      for (const [tool, label, title] of [
        ["select", "Select", "Select, move, resize"],
        ["image", "Image", "Image: drop, paste or choose a file"],
        ["label", "Label", "Label: pin a name on a picture"],
        ["memo", "Voice memo", "Voice memo: audio plus transcript on the Media layer"],
      ]) {
        const button = await findTool(page, toolSelector(tool));
        await expect(button).toBeVisible();
        await expect(button).toHaveAccessibleName(spanish(label));
        // Without a speech program the memo's words go on to say how to set voice up.
        expect((await button.getAttribute("title")).startsWith(spanish(title))).toBe(true);
        await closeList(page);
      }
    });
    await check(spanishCase, async () => {
      const titles = { calc: "Filtración glomerular", flow: "Estabilidad clínica" };
      for (const [kind, title] of Object.entries(titles)) {
        await seed(page, `spanish-${kind}`, { kind: "card", card: kind, title, folded: true,
          anchor: block("New preface paragraph inserted by the edition.", 3), citation: "Protocolo sintético §1",
          ...(kind === "calc" ? { formula: "weight", unit: "kg", precision: 2, inputs: [{ key: "weight", label: "Peso", unit: "kg", min: 0, max: 200 }] }
            : { flow: { question: "¿Repasar ahora?", choices: [{ label: "Sí", next: { result: "Repasar." } }, { label: "No", next: { result: "Descansar." } }] } }) });
      }
      await reload(page);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1520, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1520);
      for (const kind of Object.keys(titles)) {
        const title = page.locator(`[data-card="spanish-${kind}"] .glass-card-title`);
        await expect(title).toBeVisible();
        assert.equal(await title.evaluate(element => element.scrollWidth <= element.clientWidth), true, `${kind} Spanish title is not crowded out by its kind label`);
      }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 900));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720);
      for (const [kind, title] of Object.entries(titles)) {
        const card = page.locator(`[data-card="spanish-${kind}"]`), pill = card.locator("[data-card-pill]");
        await pill.scrollIntoViewIfNeeded();
        await pill.click();
        const heading = card.locator(".glass-card-heading");
        await expect(heading).toBeVisible();
        await expect(heading).toHaveText(title);
        const box = await heading.evaluate(element => {
          const rect = element.getBoundingClientRect(), panel = element.closest("[data-card-panel]").getBoundingClientRect();
          return { scroll: element.scrollWidth, client: element.clientWidth, top: rect.top, bottom: rect.bottom, panelTop: panel.top, panelBottom: panel.bottom };
        });
        assert.ok(box.scroll <= box.client, `${kind} title is clipped horizontally`);
        assert.ok(box.top >= box.panelTop && box.bottom <= box.panelBottom, `${kind} full title is inside the expanded panel`);
        await pill.click();
      }
    });
    await check(landmarkCase, async () => {
      const id = "landmark-flow", title = "Diagrama sintético accesible", choice = "Conservar contenido";
      await seed(page, id, { kind: "card", card: "flow", title, folded: true,
        anchor: block("New preface paragraph inserted by the edition.", 3), citation: "Protocolo sintético §1",
        flow: { question: "¿Qué permanece en la marca?", choices: [{ label: choice, next: { result: "Contenido conservado." } }] } });
      try {
        await reload(page);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(660, 500));
        await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([660, 500]);
        const card = page.locator(`[data-card="${id}"]`), tray = page.locator(".glass-tray");
        // Phase 2's edition leaves placement checks; at 660x500 their tray covers this short note, so fold it as a reader would.
        const checks = page.locator('.glass-check [data-glass-check-toggle][aria-expanded="true"]');
        if (await checks.count()) await checks.click();
        await card.locator("[data-card-pill]").scrollIntoViewIfNeeded();
        await card.locator("[data-card-pill]").click();
        await expect(card.locator(".glass-card-heading")).toHaveText(title);
        await expect(card.getByRole("button", { name: choice, exact: true })).toBeVisible();
        await expect(page.locator(".glass-layer")).toHaveRole("region");
        await expect(page.locator(".glass-layer")).toHaveAccessibleName(/\S/u);
        await expect(tray).toHaveRole("toolbar");
        const controls = page.getByRole("complementary").filter({ has: tray });
        await expect(controls).toHaveCount(1);
        await expect(controls).toHaveAccessibleName(/\S/u);
        await page.evaluate(axe.source);
        const violations = await page.evaluate(async () => {
          const report = await window.axe.run(document, { runOnly: { type: "rule", values: ["region", "landmark-unique", "aria-allowed-role"] } });
          return report.violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) }));
        });
        assert.deepEqual(violations, [], "real Glass content and its portalled pencil case belong to accessible named landmarks");
        assert.equal((await listed(page)).find(mark => mark.id === id)?.fields.title, title, "the marked content remains persisted");
        await expect(card.getByRole("button", { name: choice, exact: true })).toBeVisible();
        await shoot(page, "glass023-spanish-narrow-landmarks");
      } finally {
        await removeFixtures(page, [id]);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
      }
    });
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
assert.ok(selected > 0, `GLASS_UI_ONLY matched no regression cases: ${process.env.GLASS_UI_ONLY ?? "(all)"}`);

console.log(`glass-ui-regressions-desktop: ${Math.round((Date.now() - started) / 1000)} s, ${failures.length} failing`);
if (failures.length) { console.log(`failing: ${failures.join(" | ")}`); process.exit(1); }
console.log("glass-ui-regressions-desktop: ok");
