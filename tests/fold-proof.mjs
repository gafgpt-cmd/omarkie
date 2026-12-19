import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { resize } from "./fold-desktop.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-fold-proof-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

// §9.6 "Proof": every moment recorded in light + dark, ES + EN, with a keyboard-only path and a reduced-motion variant.
// Usage:
//   await recordMoment("corte", variant, { notes: { "ward.md": text } }, async ({ app, page, t, home, folder, variant, keyboardOnly }) => {
//     await learning(page, t); await openFold(page, t);            // drive starts at the plain editor
//     await assertVariant(page, variant);                          // dark really dark, ES really Spanish
//     await keyboardOnly(async () => { /* page.keyboard only */ }); // any pointer use in here fails the run
//     /* a segment the spec gives to the pen or the pointer runs out here */
//   });
export const variants = [
  { id: "en-light", language: "en", theme: "omarchy-light", reducedMotion: false },
  { id: "es-dark", language: "es", theme: "omarchy-dark", reducedMotion: false },
  { id: "en-dark-reduced", language: "en", theme: "omarchy-dark", reducedMotion: true },
  { id: "es-light-reduced", language: "es", theme: "omarchy-light", reducedMotion: true },
];
const WIDTH = 1440, HEIGHT = 900;
// A 1440x900 WebM of a driven moment is hundreds of kilobytes; an empty or one-frame container is a few.
const TRIVIAL_VIDEO_BYTES = 30_000;
const output = () => path.resolve(process.env.OMARKIE_QA_DIR || "test-results", "fold-proof");

// Pointer input the page sees while a keyboard-only segment runs. A click made by Enter or Space carries no pointer type.
const TRAPPED = ["pointerdown", "pointermove", "mousedown", "mousemove", "touchstart", "wheel", "dragstart", "dblclick", "click"];
function installTrap(types) {
  if (window.__foldProofPointer) return;
  const state = window.__foldProofPointer = { armed: false, seen: [] };
  for (const type of types) window.addEventListener(type, event => {
    if (!state.armed || (type === "click" && !event.pointerType)) return;
    // The display's resting pointer: a window mapped under it gets a move with no movement and no button. Not input.
    if (type.endsWith("move") && !event.movementX && !event.movementY && !event.buttons) return;
    state.seen.push(`${type}${event.pointerType ? `:${event.pointerType}` : ""}`);
  }, { capture: true, passive: true });
}
const POINTER_API = { mouse: ["move", "down", "up", "click", "dblclick", "wheel"], touchscreen: ["tap"] };

// Returns `guard`: `await guard(async () => { ... })` runs the part with every pointer path closed. Playwright's mouse and
// touchscreen throw at the call; pointer events reaching the page any other way (locator.click, hover, a dispatched
// PointerEvent) fail the part when it ends. Reach controls with page.keyboard, not locator.focus(), to keep the proof honest.
function keyboardOnly(page) {
  return async function guard(part) {
    await page.evaluate(installTrap, TRAPPED);
    await page.evaluate(() => { window.__foldProofPointer.seen = []; window.__foldProofPointer.armed = true; });
    for (const [device, methods] of Object.entries(POINTER_API)) for (const method of methods)
      page[device][method] = () => { throw new Error(`keyboard-only segment used page.${device}.${method}()`); };
    let seen, failed = true, result;
    try {
      result = await part();
      failed = false;
    } finally {
      for (const [device, methods] of Object.entries(POINTER_API)) for (const method of methods) delete page[device][method];
      seen = await page.evaluate(() => { const state = window.__foldProofPointer; if (!state) return ["page reloaded: trap lost"]; state.armed = false; return state.seen; })
        .catch(error => { if (failed) return []; throw error; });
    }
    // Keyboard-only: a segment proven by keys saw no pointer input at all.
    assert.deepEqual(seen, [], `keyboard-only segment received pointer input: ${[...new Set(seen)].join(", ")}`);
    return result;
  };
}

// Computed `--paper` / `--ink` of the page, each resolved to sRGB with its relative luminance (WCAG).
function paletteOf(page) {
  return page.evaluate(() => {
    const root = document.documentElement, style = getComputedStyle(root);
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const resolve = value => {
      probe.clearRect(0, 0, 1, 1); probe.fillStyle = "#000"; probe.fillStyle = value; probe.fillRect(0, 0, 1, 1);
      const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
      const linear = channel => { const c = channel / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      return { rgb: [r, g, b], luminance: 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) };
    };
    const paper = style.getPropertyValue("--paper").trim(), ink = style.getPropertyValue("--ink").trim();
    // What the reader actually sees: the first painted background under the fold (or the shell), and its text colour.
    let surface = document.querySelector(".fold-view") ?? document.querySelector(".app-shell") ?? document.body, text = getComputedStyle(surface).color;
    while (surface && /rgba?\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement;
    const background = getComputedStyle(surface ?? root).backgroundColor;
    return {
      paper, ink, theme: root.dataset.theme, appearance: root.dataset.appearance,
      paperRgb: resolve(paper).rgb, inkRgb: resolve(ink).rgb, paperLuminance: resolve(paper).luminance, inkLuminance: resolve(ink).luminance,
      surfaceLuminance: resolve(background).luminance, textLuminance: resolve(text).luminance,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    };
  });
}

// Catalog labels (shared/locales/<language>.json) of the level slider: the variant's language is on screen.
const LEVEL_LABEL = { en: "Fold level", es: "Nivel de pliegue" };
// With the fold open: the variant is what was rendered, not only what was requested.
export async function assertVariant(page, variant) {
  const palette = await paletteOf(page), dark = variant.theme.endsWith("dark");
  // Theme-true: the requested theme is the one applied.
  assert.equal(palette.theme, variant.theme, `theme applied: ${JSON.stringify(palette)}`);
  // Dark is dark paper under light ink, light the reverse (design §2 States: tokens only, --paper / --ink).
  if (dark) assert.ok(palette.paperLuminance < 0.1 && palette.inkLuminance > palette.paperLuminance + 0.3, `dark palette: ${JSON.stringify(palette)}`);
  else assert.ok(palette.paperLuminance > 0.8 && palette.inkLuminance < palette.paperLuminance - 0.6, `light palette: ${JSON.stringify(palette)}`);
  // The fold paints with those tokens: its surface is the paper, its text the ink.
  assert.ok(Math.abs(palette.surfaceLuminance - palette.paperLuminance) < 0.03, `fold surface is --paper: ${JSON.stringify(palette)}`);
  assert.ok(dark ? palette.textLuminance > palette.surfaceLuminance + 0.3 : palette.textLuminance < palette.surfaceLuminance - 0.6, `fold text contrasts as --ink: ${JSON.stringify(palette)}`);
  // Reduced motion is the emulated preference the page reads.
  assert.equal(palette.reducedMotion, variant.reducedMotion, "prefers-reduced-motion as requested");
  // Language-true: the slider carries the catalog's label for this language and not the other one.
  await expect(page.getByRole("slider", { name: LEVEL_LABEL[variant.language], exact: true })).toBeVisible();
  const other = variant.language === "es" ? "en" : "es";
  await expect(page.getByRole("slider", { name: LEVEL_LABEL[other], exact: true })).toHaveCount(0);
  return palette;
}

// Animations that start while `action` runs: `glides` move something (a transform keyframe), `fades` only change opacity.
// Animations already running are left out, so a glide still finishing from the step before is not counted.
export async function motionDuring(page, action, { quiet = 250 } = {}) {
  await page.evaluate(() => {
    const before = new Set(document.getAnimations()), seen = new Map();
    const state = window.__foldProofMotion = { seen, timer: 0 };
    const sample = () => {
      for (const animation of document.getAnimations()) {
        if (before.has(animation) || seen.has(animation)) continue;
        const frames = animation.effect?.getKeyframes?.() ?? [], target = animation.effect?.target;
        const moves = frames.some(frame => ["transform", "translate", "scale", "rotate"].some(key => frame[key] && frame[key] !== "none"));
        seen.set(animation, { moves, duration: Number(animation.effect?.getTiming().duration) || 0, target: target?.className?.baseVal ?? target?.className ?? "" });
      }
      state.timer = setTimeout(sample, 4);
    };
    sample();
  });
  await action();
  await page.waitForTimeout(quiet);
  return page.evaluate(() => {
    const state = window.__foldProofMotion;
    clearTimeout(state.timer);
    const all = [...state.seen.values()], glides = all.filter(item => item.moves), fades = all.filter(item => !item.moves);
    return {
      glides: glides.length, fades: fades.length, glideMs: Math.max(0, ...glides.map(item => item.duration)),
      glideTargets: [...new Set(glides.map(item => String(item.target).split(" ")[0]))], fadeTargets: [...new Set(fades.map(item => String(item.target).split(" ")[0]))],
    };
  });
}

// Every unit and word box of the fold in CSS px (one decimal), so a lens, a divider or a reveal can prove nothing moved.
export const layoutOf = page => page.evaluate(() => ({
  height: document.querySelector(".fold-scroller").scrollHeight,
  boxes: [...document.querySelectorAll(".fold-scroller .fold-unit, .fold-scroller .fold-w")].map(element => {
    const box = element.getBoundingClientRect();
    return [box.x, box.y, box.width, box.height].map(value => Math.round(value * 10) / 10).join(",");
  }),
}));

// Keyboard path to a fold line: arrows move line focus (design §2 Keys), from wherever focus is in the fold.
export async function arrowToLine(page, line) {
  const current = () => page.evaluate(() => { const unit = document.activeElement?.closest?.(".fold-unit"); return unit ? Number(unit.dataset.line) : null; });
  let at = await current();
  for (let presses = 0; at !== line && presses < 80; presses++) {
    await page.keyboard.press(at === null || at < line ? "ArrowDown" : "ArrowUp");
    const next = await current();
    if (next === at && at !== null) break;
    at = next;
  }
  // Keyboard reach: the arrows land on the line itself.
  assert.equal(at, line, `arrow keys reach the fold line at source line ${line}`);
}

export async function recordMoment(moment, variant, { notes, activeId, env = {}, prepare }, drive) {
  const started = Date.now(), dir = output();
  await mkdir(dir, { recursive: true });
  const home = await realpath(await mkdtemp(path.join(scratch, `omarkie-proof-${moment}-${variant.id}-`))), folder = path.join(home, "vault");
  await mkdir(folder, { recursive: true });
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(folder, name);
    await writeFile(file, content, "utf8");
    documents.push({ id: name, path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
  }
  assert.ok(!activeId || documents.some(document => document.id === activeId), `activeId ${activeId} is one of the notes`);
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: activeId ?? documents[0].id, folder, documents }), "utf8");
  await prepare?.({ home, folder });
  const environment = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: variant.language, ...env });
  delete environment.OMARKIE_DEV_URL; delete environment.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env: environment, recordVideo: { dir, size: { width: WIDTH, height: HEIGHT } } });
  const pageErrors = [];
  let page, failure;
  try {
    page = await app.firstWindow();
    page.on("pageerror", error => pageErrors.push(error.message));
    await resize(app, page, WIDTH);
    if (variant.reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
    // The theme is a stored preference of the renderer profile: written once the app has stored its own default
    // (a write before that is overwritten), then the page loads with it from its first paint.
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await page.evaluate(theme => { localStorage.setItem("omarkie-theme", theme); localStorage.setItem("omarkie-theme-chosen", "true"); }, variant.theme);
    await page.reload();
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(variant.theme);
    await drive({ app, page, home, folder, variant, t: createTranslator(variant.language), keyboardOnly: keyboardOnly(page) });
  } catch (error) { failure = error; }
  finally { await closeElectron(app).catch(error => { failure ??= error; }); }
  // The recording is finalised when the app closes; it is kept under the moment's name even when the drive failed.
  const video = path.join(dir, `${moment}-${variant.id}.webm`);
  let bytes = 0;
  const recorded = await page?.video()?.path().catch(() => null);
  if (recorded) { await rename(recorded, video); bytes = (await stat(video)).size; }
  if (failure) { failure.message = `${moment} ${variant.id}: ${failure.message}${recorded ? `\nrecording: ${video}` : ""}`; throw failure; }
  // Proof: the moment has a recording, and it is a film, not an empty container.
  assert.ok(recorded, `${moment} ${variant.id}: no video was recorded`);
  assert.ok(bytes > TRIVIAL_VIDEO_BYTES, `${moment} ${variant.id}: recording is only ${bytes} bytes (${video})`);
  // No page error during the moment.
  assert.deepEqual(pageErrors, [], `${moment} ${variant.id}: page errors`);
  return { video, bytes, pageErrors, ms: Date.now() - started };
}

// Author words of the fold page, one row per word: where it is, whether the reader sees it, and how it is painted.
// `tint` is the alpha of the word's own background (0 = none); `i` counts the author words of its line.
export const wordsOf = page => page.evaluate(() => {
  const alpha = colour => {
    const slash = /\/\s*([\d.]+)\s*\)$/.exec(colour), legacy = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(colour);
    return slash ? Number(slash[1]) : legacy ? Number(legacy[1]) : colour === "transparent" ? 0 : 1;
  };
  return [...document.querySelectorAll(".fold-scroller .fold-unit[data-line]")].flatMap(unit =>
    [...unit.querySelectorAll(".fold-w:not(.fold-added)")].map((word, i) => {
      const box = word.getBoundingClientRect(), style = getComputedStyle(word);
      return {
        line: Number(unit.dataset.line), i, text: word.textContent, mark: word.dataset.mark ?? "",
        shown: word.getClientRects().length > 0 && style.visibility !== "hidden",
        tint: alpha(style.backgroundColor), underline: style.textDecorationLine.includes("underline"),
        left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      };
    }));
});
// The words the reader sees on one line, in reading order.
export const shownOn = (words, line) => words.filter(word => word.line === line && word.shown).map(word => word.text);
// True when `part` reads in order inside `whole` (words may be skipped, never reordered or invented).
export function subsequence(part, whole) {
  let at = 0;
  for (const token of part) { at = whole.indexOf(token, at) + 1; if (!at) return false; }
  return true;
}

// Runs every moment in every variant, one app at a time. A moment's `drive` gets the recordMoment arguments plus
// `check(rule, fn)` (a failed rule is recorded and the moment goes on, so one failure does not hide the others)
// and `measure(name, value, unit)`. Prints one line per measurement and per moment x variant; exits non-zero on any failure.
export async function runProof(suite, moments) {
  const failures = [], started = Date.now();
  // Debugging aid only: a filtered run never reports `ok`.
  const only = process.env.OMARKIE_PROOF_ONLY;
  for (const moment of moments) for (const variant of variants) {
    if (only && !`${moment.id}/${variant.id}`.includes(only)) continue;
    const subject = `${moment.id} ${variant.id}`, before = failures.length;
    const check = async (rule, fn) => {
      try { return await fn(); }
      catch (error) { failures.push(`${subject}: ${rule}: ${String(error.message).split("\n").slice(0, 6).join(" | ").slice(0, 700)}`); }
    };
    const measure = (name, value, unit = "") => console.log(`${suite}: ${moment.id} ${variant.id} ${name}=${value}${unit}`);
    let film;
    try {
      film = await recordMoment(moment.id, variant, moment.stage(variant), context => moment.drive({ ...context, check, measure }));
    } catch (error) { failures.push(`${subject}: ${String(error.message).split("\n").slice(0, 8).join(" | ").slice(0, 900)}`); }
    const video = path.join(output(), `${moment.id}-${variant.id}.webm`);
    const bytes = film?.bytes ?? await stat(video).then(file => file.size, () => 0);
    console.log(`${suite}: proof ${moment.id}/${variant.id} video=${video}`);
    console.log(`${suite}: proof ${moment.id}/${variant.id} video_bytes=${bytes}B`);
    if (film) console.log(`${suite}: proof ${moment.id}/${variant.id} wall=${film.ms}ms`);
    console.log(`${suite}: proof ${moment.id}/${variant.id} result=${failures.length === before ? "pass" : "fail"}`);
  }
  console.log(`${suite}: proof suite wall=${Math.round((Date.now() - started) / 1000)}s`);
  if (failures.length) {
    for (const failure of failures) console.error(`${suite}: FAIL ${failure}`);
    console.error(`${suite}: ${failures.length} failed`);
    process.exit(1);
  }
  if (only) { console.error(`${suite}: incomplete, OMARKIE_PROOF_ONLY=${only} ran a part of the proof`); process.exit(1); }
  console.log(`${suite}: ok`);
}

// Keyboard reach: Tab until focus is on the control `match` describes ({ label, text, role } of the focused element).
export async function tabTo(page, match, what, limit = 40) {
  for (let presses = 0; presses < limit; presses++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const element = document.activeElement;
      return { label: element?.getAttribute("aria-label") ?? "", text: (element?.textContent ?? "").trim(), role: element?.getAttribute("role") ?? element?.tagName.toLowerCase() ?? "" };
    });
    if (match(at)) return at;
  }
  assert.fail(`Tab never reached ${what} in ${limit} presses`);
}
