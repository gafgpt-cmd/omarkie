import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import sharp from "sharp";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { appReady, readinessReport } from "./app-readiness.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { resize, rich } from "./fold-desktop.mjs";
import { useTool } from "./glass-tray.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-glass-proof-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

// Shared driver for the Glass battery (glass-rules-desktop, glass-proof-desktop): one vault of synthetic
// notes per language, an offline launch, and the user-level steps for each Glass action kind.

// A failed gate is a result, not a crash: every gate runs, each failure is printed, the run exits 1.
export function gates(suite) {
  const failures = [];
  return {
    failures,
    value(gate, subject, name, value, unit = "") { console.log(`${suite}: ${gate} ${subject} ${name}=${value}${unit}`); },
    async check(gate, subject, run) {
      try { await run(); console.log(`${suite}: ${gate} ${subject} PASS`); return true; }
      catch (error) {
        const reason = stripVTControlCharacters(String(error?.message ?? error)).split("\n").map(line => line.trim()).filter(Boolean).slice(0, 3).join(" | ");
        failures.push({ gate, subject, reason });
        console.log(`${suite}: ${gate} ${subject} FAIL ${reason}`);
        return false;
      }
    },
    finish() {
      if (!failures.length) { console.log(`${suite}: ok`); return; }
      console.log(`${suite}: ${failures.length} gate failure(s)`);
      for (const { gate, subject, reason } of failures) console.log(`${suite}: FAILED ${gate} ${subject}: ${reason}`);
      process.exitCode = 1;
    },
  };
}

// Offline first: Chromium is pointed at a proxy that is only a local sink. Every http, https or ws
// connection the app tries lands here, is written down and is cut, so nothing leaves the machine.
export async function networkSink() {
  const attempts = [];
  const server = net.createServer(socket => {
    const attempt = { line: "(connection opened, nothing sent)" };
    attempts.push(attempt);
    socket.on("error", () => {});
    socket.once("data", chunk => { attempt.line = String(chunk).split("\r\n")[0].slice(0, 200); socket.destroy(); });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address();
  return {
    attempts,
    lines: () => attempts.map(attempt => attempt.line),
    args: [`--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>"],
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

// Synthetic notes, one per language: three sections, six paragraphs (c is two sentences), and a second note
// whose section a card embeds.
export const corpus = {
  en: { note: "ward.md", other: "reference.md", title: "Ward guide", heads: ["Assessment", "Treatment", "Pitfalls"],
    a: "Assess perfusion and congestion within the first hour.", b: "Weigh the patient every morning before breakfast.",
    c1: "Intravenous furosemide 40 mg is the starting dose.", c2: "Double it for a patient already on diuretics.",
    d: "Add a thiazide if the response is poor after 6 hours.", e: "Do not give fluids for low blood pressure with congestion.",
    f: "Do not stop beta blockers abruptly unless there is shock.",
    sticky: "Weigh first", merge: "Recheck potassium", clip: "# Shock\n\nHold the beta blocker.", question: "Why six hours?",
    card: "Loop doses", link: "[[reference#Loop diuretics]]", label: "Apex",
    reference: "# Doses\n\n## Loop diuretics\n\nFurosemide 40 mg equals bumetanide 1 mg.\n" },
  es: { note: "planta.md", other: "referencia.md", title: "Guía de planta", heads: ["Valoración", "Tratamiento", "Errores frecuentes"],
    a: "Evalúa la perfusión y la congestión durante la primera hora.", b: "Pesa al paciente cada mañana antes del desayuno.",
    c1: "La furosemida intravenosa de 40 mg es la dosis inicial.", c2: "Duplícala si el paciente ya toma diuréticos.",
    d: "Añade una tiazida si la respuesta es escasa tras 6 horas.", e: "No administres líquidos por hipotensión si hay congestión.",
    f: "No suspendas los betabloqueantes de golpe salvo que haya choque.",
    sticky: "Pesar primero", merge: "Revisar el potasio", clip: "# Choque\n\nSuspende el betabloqueante.", question: "¿Por qué seis horas?",
    card: "Dosis de asa", link: "[[referencia#Diuréticos de asa]]", label: "Ápex",
    reference: "# Dosis\n\n## Diuréticos de asa\n\nFurosemida 40 mg equivale a bumetanida 1 mg.\n" },
};
export const source = n => `# ${n.title}\n\n## ${n.heads[0]}\n\n${n.a}\n\n${n.b}\n\n## ${n.heads[1]}\n\n${n.c1} ${n.c2}\n\n${n.d}\n\n## ${n.heads[2]}\n\n${n.e}\n\n${n.f}\n`;

// The first line of every block and the scroll position: what the reader's eye is on.
export const readingLines = page => page.evaluate(() => {
  const scroller = document.querySelector(".document-editor:not([hidden]) .rich-scroller") ?? document.querySelector(".rich-scroller");
  return [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document > [data-cid]")].flatMap(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const first = range.getClientRects()[0] ?? node.getBoundingClientRect(), box = node.getBoundingClientRect();
    return [first.left, first.top, box.left, box.top, box.width, box.height];
  }).concat(scroller?.scrollTop ?? 0);
});

// A keyboard-only segment: the test's mouse is unplugged and the page counts every real pointer press,
// wheel or pointer click (a click with detail 0 is a keyboard activation). Any of them fails the segment.
export async function keyboardOnly(page, label, run) {
  await page.evaluate(() => {
    const log = window.__pointerInput = [];
    for (const type of ["pointerdown", "mousedown", "touchstart", "wheel", "click", "contextmenu"]) {
      window.addEventListener(type, event => { if (window.__pointerInput === log && event.isTrusted && (type !== "click" || event.detail > 0)) log.push(type); }, true);
    }
  });
  const mouse = page.mouse, saved = {};
  for (const key of ["click", "dblclick", "down", "up", "move", "wheel"]) {
    saved[key] = mouse[key];
    mouse[key] = () => { throw new Error(`the mouse was used inside the keyboard-only segment "${label}"`); };
  }
  try { await run(); } finally { Object.assign(mouse, saved); }
  const used = await page.evaluate(() => { const log = window.__pointerInput; window.__pointerInput = null; return log; });
  assert.ok(Array.isArray(used) && used.length === 0, `no pointer input inside the keyboard-only segment "${label}": ${JSON.stringify(used)}`);
}

// Running animations that move something (transform, translate, scale, rotate), sampled every frame.
export const watchMotion = page => page.evaluate(() => {
  const seen = window.__motion = new Set(), moving = ["transform", "translate", "scale", "rotate"];
  const tick = () => {
    if (window.__motion !== seen) return;
    for (const animation of document.getAnimations()) {
      if (animation.playState !== "running") continue;
      const properties = (animation.effect?.getKeyframes?.() ?? []).flatMap(frame => Object.keys(frame));
      if (!properties.some(property => moving.includes(property))) continue;
      const target = animation.effect?.target;
      seen.add(`${animation.animationName ?? animation.transitionProperty}@${target?.getAttribute?.("class") ?? target?.nodeName ?? "?"}`);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
export const motionSeen = page => page.evaluate(() => { const list = [...(window.__motion ?? [])]; window.__motion?.clear(); return list; });

// Mean relative luminance (WCAG) of a screenshot region: the palette the reader actually sees.
export async function luminance(page, clip) {
  const { data, info } = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const linear = value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  let sum = 0;
  for (let at = 0; at < data.length; at += info.channels) sum += 0.2126 * linear(data[at]) + 0.7152 * linear(data[at + 1]) + 0.0722 * linear(data[at + 2]);
  return sum / (data.length / info.channels);
}

export async function makeHome(language, notes) {
  const home = await realpath(await mkdtemp(path.join(scratch, `omarkie-glass-battery-${language}-`))), folder = path.join(home, "vault");
  await mkdir(folder, { recursive: true });
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(folder, name);
    await writeFile(file, content, "utf8");
    documents.push({ id: name, path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
  }
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: documents[0].id, folder, documents }), "utf8");
  return { home, folder };
}

// Launches the built app on `home` (a second launch on the same home is the close-and-reopen).
export async function launchApp({ language, home, folder, sink, video, reducedMotion = false }) {
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments, ...(sink?.args ?? [])], env,
    ...(video ? { recordVideo: { dir: video, size: { width: 1440, height: 900 } } } : {}) });
  let page;
  try {
    const requests = [], errors = [], t = createTranslator(language);
    // The page's own view of the same rule: a request the app itself cancels never reaches the sink.
    app.context().on("request", request => { if (/^(https?|wss?):/i.test(request.url())) requests.push(request.url()); });
    // Main-process sockets that bypass Chromium (plain Node). Pipes to the local bridge are not network.
    await app.evaluate(() => {
      const net = process.getBuiltinModule("node:net"), log = globalThis.__batterySockets = [], connect = net.Socket.prototype.connect;
      net.Socket.prototype.connect = function (...args) {
        const first = Array.isArray(args[0]) ? args[0][0] : args[0];
        const options = first && typeof first === "object" ? first : typeof first === "number" || /^\d+$/.test(String(first)) ? { port: first, host: typeof args[1] === "string" ? args[1] : "localhost" } : { path: first };
        if (options.path === undefined) log.push(`${options.host ?? "localhost"}:${options.port}`);
        return connect.apply(this, args);
      };
    });
    page = await app.firstWindow();
    if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await resize(app, page, 1440);
    await appReady(app, page);
    return { app, page, t, env, errors, requests, home, folder, language, sockets: () => app.evaluate(() => globalThis.__batterySockets ?? null) };
  } catch (error) {
    if (page) error.message += `\n${JSON.stringify(await readinessReport(app, page))}`;
    await closeElectron(app).catch(() => {});
    throw error;
  }
}

// Proves the sink is on the path: a request from a clean session (no app filter in front) must land in it.
export async function sinkControl(run, sink) {
  const before = sink.attempts.length;
  await run.app.evaluate(async ({ session }) => {
    await session.fromPartition("glass-battery-control").fetch("http://glass-battery.invalid/control").catch(() => {});
  });
  await expect.poll(() => sink.attempts.length, { timeout: 10_000 }).toBeGreaterThan(before);
  const seen = sink.attempts.splice(before).map(attempt => attempt.line);
  assert.ok(seen.some(line => line.includes("glass-battery.invalid")), `the control request reached the sink (${seen.join("; ")})`);
}

// Every file outside .omarkie with its bytes and its timestamp (glass-storage.md: "Notes, attachments,
// .obsidian/ and their timestamps stay untouched").
export async function vaultState(folder) {
  const files = {};
  async function walk(current) {
    for (const entry of (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (path.relative(folder, full) !== ".omarkie") await walk(full); }
      else files[path.relative(folder, full)] = `${createHash("sha256").update(await readFile(full)).digest("hex")} mtime ${(await stat(full)).mtimeMs}`;
    }
  }
  await walk(folder);
  return files;
}
export const sha = async file => createHash("sha256").update(await readFile(file)).digest("hex");

async function learningByMenu(page, t) {
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true });
  if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
  else await page.keyboard.press("Escape");
  await expect(rich(page)).toHaveAttribute("contenteditable", "false");
}
export const glassLayer = page => page.locator('.document-editor:not([hidden]) .glass-layer[data-glass="on"], .glass-layer[data-glass="on"]').first();
export async function glassOn(page, t) {
  await learningByMenu(page, t);
  await rich(page).click({ position: { x: 4, y: 4 } });
  await openGlassFromSaved(page);
  await expect(glassLayer(page)).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
}
// The pencil case says "Saved" once the journal holds the change: the moment to hash the vault.
export async function glassSaved(page) {
  await expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved", { timeout: 15_000 });
}
export const paragraph = (page, text) => rich(page).locator("> [data-cid]").filter({ hasText: text }).first();
export async function blockBox(page, text) {
  const node = paragraph(page, text);
  await node.scrollIntoViewIfNeeded();
  const box = await node.boundingBox();
  assert.ok(box, `the paragraph "${text.slice(0, 24)}…" is on the page`);
  return box;
}
export const blur = page => page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });

// Tab until `target` holds focus: a control the keyboard cannot reach fails here. From the page body, Tab
// steps the element halo and Enter puts focus on the halo's pill: the way into the tab order from the page.
export async function tabTo(page, target, { back = false, limit = 150 } = {}) {
  const path = [];
  for (let presses = 0; presses <= limit; presses++) {
    if (await target.count() && await target.evaluate(node => node === document.activeElement)) return presses;
    const at = await page.evaluate(() => { const node = document.activeElement; return node === document.body ? "body" : node?.getAttribute("aria-label") || node?.textContent?.trim().slice(0, 24) || node?.tagName; });
    path.push(at);
    const rove = await target.count() && await target.evaluate(node => {
      const tray = node.closest("[data-glass-tray]");
      return !!tray?.contains(document.activeElement) && !node.matches(":disabled");
    });
    await page.keyboard.press(rove ? back ? "ArrowLeft" : "ArrowRight" : back ? "Shift+Tab" : "Tab");
    if (at === "body") await page.keyboard.press("Enter");
  }
  const stops = path.filter((stop, index) => stop !== path[index - 1]);
  throw new Error(`Tab never reaches ${target}; focus went: ${stops.slice(0, 40).join(" > ")}${stops.length > 40 ? " …" : ""}`);
}

// ---- Action kinds, each the way a user does it ----

export const highlightTexts = (page, colour) => page.evaluate(colour =>
  [...(CSS.highlights.get(`study-${colour}`) ?? [])].map(range => range.toString()), colour);
export const selectionActions = (page, t) => page.getByRole("group", { name: t("选区操作"), exact: true });
export async function highlight(page, t, text, colour, { keyboard = false } = {}) {
  await paragraph(page, text).scrollIntoViewIfNeeded();
  await rich(page).getByText(text, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  const button = selectionActions(page, t).getByRole("button", { name: t("Highlight: {{colour}}", { colour: t(colour) }), exact: true });
  await expect(button).toBeVisible();
  if (keyboard) { await tabTo(page, button); await page.keyboard.press("Enter"); }
  else await button.click();
  await expect.poll(() => highlightTexts(page, colour)).toContain(text);
}

// `x` is the offset from the paragraph's left edge; by default the note lands near its right end.
export async function sticky(page, text, words, { x } = {}) {
  const before = await page.locator(".glass-note").evaluateAll(nodes => nodes.map(node => node.dataset.magnet));
  const box = await blockBox(page, text);
  await useTool(page, '[data-glass-tool="sticky"]');
  await page.mouse.click(box.x + (x ?? box.width - 200), box.y + 10);
  const note = page.locator(".glass-note[data-editing]");
  await expect(note.locator(".glass-note-text")).toBeFocused();
  await page.keyboard.type(words);
  await page.keyboard.press("Escape");
  const id = (await page.locator(".glass-note").evaluateAll(nodes => nodes.map(node => node.dataset.magnet))).find(id => !before.includes(id));
  assert.ok(id, "the sticky note is on the page");
  await glassSaved(page);
  return id;
}

export async function placeSticker(page, text, kind, { x } = {}) {
  // Earlier runs on the same note may hold a sticker of this kind: the new one is the id that was not there.
  const kept = await page.locator(".glass-sticker").evaluateAll(nodes => nodes.map(node => node.dataset.magnet));
  // The tool stays on after a sticker lands, and a second press switches it off.
  // An Escape just before may still be putting the tool down, so the palette on screen decides, not the button.
  const choice = page.locator(`[data-glass-palette="sticker"] [data-sticker="${kind}"]`);
  await expect(async () => {
    if (!await choice.isVisible()) await page.locator('[data-glass-tool="sticker"]').click();
    await expect(choice).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await choice.click();
  // The open palette lies over the foot of the page: the paragraph scrolls clear of it, then the click waits for the armed surface.
  await paragraph(page, text).evaluate(node => node.scrollIntoView({ block: "center" }));
  const clear = await blockBox(page, text), spot = { x: clear.x + (x ?? clear.width - 60), y: clear.y + 8 };
  await expect.poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-glass-surface][data-placement="sticker"]') != null, spot)).toBe(true);
  await page.mouse.click(spot.x, spot.y);
  const fresh = () => page.locator(`.glass-sticker[data-sticker="${kind}"]`).evaluateAll((nodes, kept) => nodes.map(node => node.dataset.magnet).filter(id => !kept.includes(id)), kept);
  await expect.poll(fresh).toHaveLength(1);
  const [id] = await fresh();
  await glassSaved(page);
  return id;
}

// A zigzag is no smart-ink gesture (circle, underline, arrow), so it stays the stroke that was drawn.
export async function inkStroke(page, text, tool, { zigzag = true } = {}) {
  const box = await blockBox(page, text);
  await blur(page);
  await page.keyboard.press(tool === "pen" ? "p" : "h");
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", tool);
  const before = await page.locator(".glass-ink path[data-ink]").evaluateAll(nodes => nodes.map(node => node.dataset.ink));
  const points = Array.from({ length: 7 }, (_, index) => [40 + index * 30, zigzag ? (index % 2 ? box.height - 4 : 4) : box.height / 2]);
  await page.mouse.move(box.x + points[0][0], box.y + points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(box.x + x, box.y + y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await page.locator(".glass-ink path[data-ink]").evaluateAll(nodes => nodes.map(node => node.dataset.ink))).filter(id => !before.includes(id)).length).toBeGreaterThan(0);
  const id = (await page.locator(".glass-ink path[data-ink]").evaluateAll(nodes => nodes.map(node => node.dataset.ink))).find(id => !before.includes(id));
  await page.keyboard.press("Escape");
  await glassSaved(page);
  return id;
}

export async function arrow(page, from, to) {
  const before = await page.locator(".glass-arrow[data-arrow]").evaluateAll(nodes => nodes.map(node => node.dataset.arrow));
  const start = await blockBox(page, from), end = await blockBox(page, to);
  await page.locator('[data-glass-tool="arrow"]').click();
  await page.mouse.move(start.x + 30, start.y + 8);
  await page.mouse.down();
  await page.mouse.move(end.x + 30, end.y + 8, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator(".glass-arrow[data-arrow]")).toHaveCount(before.length + 1);
  const id = (await page.locator(".glass-arrow[data-arrow]").evaluateAll(nodes => nodes.map(node => node.dataset.arrow))).find(id => !before.includes(id));
  await page.keyboard.press("Escape");
  await glassSaved(page);
  return id;
}

export async function bubble(page, t, text, question) {
  await paragraph(page, text).scrollIntoViewIfNeeded();
  await rich(page).getByText(text, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  await selectionActions(page, t).getByRole("button", { name: t("Comment"), exact: true }).click();
  const panel = page.locator("[data-bubble-panel]");
  await expect(panel.locator(".bubble-question textarea")).toBeFocused();
  await page.keyboard.type(question);
  await panel.locator("[data-bubble-send]").click();
  await expect(panel.locator('.bubble-thread li[data-bubble-role="you"]')).toHaveText(question);
  const id = await panel.getAttribute("data-bubble-panel");
  await panel.getByRole("button", { name: t("Close comment"), exact: true }).click();
  await expect(panel).toHaveCount(0);
  await glassSaved(page);
  return id;
}

export async function clip(page, text, words) {
  const before = await page.locator(".glass-clip").evaluateAll(nodes => nodes.map(node => node.dataset.magnet));
  const box = await blockBox(page, text);
  await useTool(page, '[data-glass-tool="clip"]');
  await page.mouse.click(box.x + 40, box.y + 10);
  await expect(page.locator(".glass-clip")).toHaveCount(before.length + 1);
  const id = (await page.locator(".glass-clip").evaluateAll(nodes => nodes.map(node => node.dataset.magnet))).find(id => !before.includes(id));
  const sheet = page.locator(`.glass-clip[data-magnet="${id}"]`);
  await sheet.locator("[data-sheet-text]").fill(words);
  await sheet.locator("[data-clip-fold]").click();
  await expect(page.locator(`.glass-clip[data-magnet="${id}"][data-folded]`)).toBeVisible();
  await glassSaved(page);
  return id;
}

// Fills the "New card" dialog by keyboard: Enter on the Card tool puts the card beside the reader's passage,
// the body goes in the first field, and the title is typed on the new card itself.
export async function card(page, t, kind, title, body, { keyboard = false } = {}) {
  const before = await page.locator(".glass-card").evaluateAll(nodes => nodes.map(node => node.dataset.card));
  const tool = page.locator('[data-glass-tool="card"]');
  if (keyboard) await tabTo(page, tool); else await tool.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog").filter({ has: page.locator("[data-card-new]") });
  await expect(dialog).toBeVisible();
  const pick = dialog.locator(`[data-card-new-kind="${kind}"]`);
  if (keyboard) { await tabTo(page, pick); await page.keyboard.press("Enter"); } else await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  if (kind === "static") {
    const advanced = dialog.locator(".glass-card-link-raw summary");
    if (keyboard) { await tabTo(page, advanced); await page.keyboard.press("Enter"); } else await advanced.click();
  }
  const field = dialog.locator(kind === "static" ? "[data-card-new-link]" : "[data-card-new] textarea, [data-card-new] input:not([type=hidden])").first();
  if (keyboard) await tabTo(page, field); else await field.focus();
  await page.keyboard.type(body);
  if (keyboard) { await tabTo(page, dialog.locator("[data-card-new-submit]")); await page.keyboard.press("Enter"); }
  else await dialog.locator("[data-card-new-submit]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.locator(".glass-card").count()).toBe(before.length + 1);
  const id = (await page.locator(".glass-card").evaluateAll(nodes => nodes.map(node => node.dataset.card))).find(id => !before.includes(id));
  await expect(page.locator(`.glass-card[data-card="${id}"] [data-card-title-edit]`)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await glassSaved(page);
  return id;
}

// One opaque pixel, written to the test home: the picture a user would pick in the Image tool's file dialog.
const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
export async function picture(page, home) {
  const file = path.join(home, "apex.png");
  await writeFile(file, dot);
  await page.locator("[data-glass-file]").setInputFiles(file);
  const frame = page.locator(".glass-image");
  await expect(frame).toHaveCount(1, { timeout: 20_000 });
  await expect(frame.locator("[data-glass-image-body]")).toBeVisible({ timeout: 20_000 });
  const id = await frame.getAttribute("data-magnet");
  await glassSaved(page);
  return id;
}
export async function label(page, name) {
  const body = page.locator(".glass-image [data-glass-image-body]").first();
  await body.scrollIntoViewIfNeeded();
  const box = await body.boundingBox();
  await useTool(page, '[data-glass-tool="label"]');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("[data-label-input]")).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  const pin = page.locator("[data-label]");
  await expect(pin).toHaveCount(1);
  const id = await pin.getAttribute("data-label");
  await page.keyboard.press("Escape");
  await glassSaved(page);
  return id;
}

// Two frames, then every finite animation done (endless ones, a caret or a spinner, are not waited for).
export const calm = page => page.evaluate(async () => {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const finite = document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0));
  await Promise.race([Promise.allSettled(finite.map(animation => animation.finished)), new Promise(resolve => setTimeout(resolve, 2_000))]);
  await new Promise(resolve => requestAnimationFrame(resolve));
});

export const layersRail = (page, t) => page.getByRole("region", { name: t("Layers"), exact: true });
export const layerEye = (page, t, layer, visible) => layersRail(page, t).getByRole("button",
  { name: t(visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: t(layer) }), exact: true });

// Trash and its undo (glass-storage.md: "`op: delete` is a tombstone with `op: restore` as its undo").
export async function openTrash(page, { keyboard = false } = {}) {
  const trash = page.locator("[data-glass-trash]");
  if (await page.locator(".glass-trash").count()) return;
  if (keyboard) { await tabTo(page, trash); await page.keyboard.press("Enter"); } else await trash.click();
  await expect(page.locator(".glass-trash")).toBeVisible();
}
export async function restore(page, id, { keyboard = false } = {}) {
  await openTrash(page, { keyboard });
  const undo = page.locator(`.glass-trash [data-glass-restore="${id}"]`);
  await expect(undo).toHaveCount(1);
  if (keyboard) { await tabTo(page, undo); await page.keyboard.press("Enter"); } else await undo.click();
  await expect(undo).toHaveCount(0);
  await page.keyboard.press("Escape");
}
