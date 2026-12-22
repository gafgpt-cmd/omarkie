// Seeded monkey against the built app, or the installed one through OMARKIE_EXECUTABLE (as desktop.mjs).
// fast-check draws the actions and Playwright plays them; a failure shrinks to fewer, simpler steps.
// Per mode, one fresh app: an editing episode on oracle.md, then chaos (clicks, keys, scrolls, Shift+wheel,
// mode toggles, Learning pressed 2-4 times fast, fast tab closes).
// Fails on: an uncaught renderer or main error, a console error, a crashed renderer or closed window,
// an empty React root, a busy marker older than MONKEY_BUSY_MS (15000), or a broken oracle:
// after quiet + save the file on disk equals the editor text, and Ctrl+Z all the way returns the original.
// MONKEY_SEED (random, always printed) and MONKEY_PATH (printed on failure) replay a run exactly.
// MONKEY_SECONDS per mode (25, 0 = none): chaos stops there, so a run is time-bounded; the cut only drops the tail,
// so a replay with MONKEY_SECONDS=0 replays every step a failure ran.
// MONKEY_STEPS chaos steps (100), MONKEY_EDITS oracle edits (30), MONKEY_MODES (all), MONKEY_SHRINK_SECONDS (120).
// A failure also saves every step it ran, the exact typed text included, with its replay to
// OMARKIE_QA_DIR/monkey or test-results/monkey; CI uploads that folder and files an issue from it (scripts/monkey-report.mjs).
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { detectInstalledAgents } from "../electron/tutor-agents.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, packagedScreenshotArguments } from "./desktop-window.mjs";

if (process.platform === "win32") process.exit(0);

const MODES = { rich: [], source: ["Control+/"], focus: ["F8"], learning: ["Control+Shift+Y"] };
const integer = (name, fallback) => {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^-?\d+$/.test(raw)) throw new Error(`${name} must be an integer, got ${raw}`);
  return Number(raw);
};
const seed = integer("MONKEY_SEED", randomInt(2 ** 31));
const steps = integer("MONKEY_STEPS", 100);
const seconds = integer("MONKEY_SECONDS", 25);
const edits = integer("MONKEY_EDITS", 30);
const shrinkSeconds = integer("MONKEY_SHRINK_SECONDS", 120);
const busyCap = integer("MONKEY_BUSY_MS", 15_000);
const replayPath = process.env.MONKEY_PATH?.trim() ?? "";
const modes = (process.env.MONKEY_MODES?.trim() || Object.keys(MODES).join(",")).split(",").map(mode => mode.trim()).filter(Boolean);
for (const mode of modes) if (!Object.hasOwn(MODES, mode)) throw new Error(`unknown mode ${mode}; modes: ${Object.keys(MODES).join(", ")}`);
if (replayPath && modes.length !== 1) throw new Error("MONKEY_PATH replays one mode: set MONKEY_MODES to it");
const replay = (mode, failurePath) => [`MONKEY_SEED=${seed}`, ...(failurePath ? [`MONKEY_PATH=${failurePath}`] : []), `MONKEY_MODES=${mode}`,
  `MONKEY_STEPS=${steps}`, `MONKEY_EDITS=${edits}`, "MONKEY_SECONDS=0", ...(process.env.OMARKIE_EXECUTABLE ? [`OMARKIE_EXECUTABLE=${process.env.OMARKIE_EXECUTABLE}`] : []),
  "node tests/monkey-desktop.mjs"].join(" ");
const crashDir = process.env.OMARKIE_QA_DIR ? path.resolve(process.env.OMARKIE_QA_DIR, "monkey") : fileURLToPath(new URL("../test-results/monkey/", import.meta.url));
console.log(`monkey seed=${seed} modes=${modes.join(",")} edits=${edits} steps=${steps} seconds=${seconds}; replay: ${replay(modes.join(","), replayPath)}`);

// Each mode draws from its own seed, so replaying one mode alone repeats its exact actions.
const modeSeed = mode => [...mode].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), seed ^ 2166136261) | 0;
// fast-check leans toward edge values; positions and picks spread evenly instead.
const unit = fc.noBias(fc.integer({ min: 0, max: 9_999 })).map(value => value / 10_000);
const wheel = fc.noBias(fc.integer({ min: -1500, max: 1500 }));
const markdown = fc.string({ unit: fc.constantFrom(..."abc xyz#*-_[]()`>|=$1"), minLength: 1, maxLength: 12 });
const pastes = ["**bold** and `code`", "- item\n- item two", "| a | b |\n| --- | --- |\n| 1 | 2 |", "# Heading\n\ntext", "> quote\n\n1. one\n2. two", "[link](https://example.com) $x^2$"];
const learningBurst = fc.record({ kind: fc.constant("learning-burst"), presses: fc.integer({ min: 2, max: 4 }) });
// Editing: typing, Markdown characters, Enter in lists and tables, paste, undo/redo and the source/rich switch.
const edit = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant("type"), text: markdown }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("edit-key"), key: fc.constantFrom("Enter", "Enter", "Backspace", "Delete", "Tab", "Shift+Tab") }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("edit-key"), key: fc.constantFrom("ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End",
    "Control+Home", "Control+End", "Shift+ArrowLeft", "Shift+ArrowRight", "Shift+ArrowDown", "Shift+End") }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("caret"), x: unit, y: unit }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("paste"), text: fc.constantFrom(...pastes) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("edit-key"), key: fc.constantFrom("Control+z", "Control+z", "Control+Shift+z") }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("edit-key"), key: fc.constantFrom("Control+b", "Control+i", "Escape") }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("toggle"), key: fc.constant("Control+/") }) },
  { weight: 1, arbitrary: learningBurst },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("editor-wheel"), x: unit, y: unit, dy: wheel }) },
);
// Ctrl+W closes the window and Ctrl+Q quits: the lifecycle suites own those, so the monkey never presses them.
const keys = ["Enter", "Backspace", "Delete", "Tab", "Shift+Tab", "Escape", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Home", "End", "PageDown", "PageUp", "Control+z", "Control+Shift+z", "Control+a", "Control+b", "Control+i", "Control+f",
  "Control+k", "Control+e", "Control+l", "Control+=", "Control+-", "Control+0", "Control+PageDown", "Control+PageUp", "F9", "g"];
const chaos = fc.oneof(
  { weight: 8, arbitrary: edit },
  { weight: 6, arbitrary: fc.record({ kind: fc.constant("click"), pick: unit }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("point"), x: unit, y: unit }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("key"), key: fc.constantFrom(...keys) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("scroll"), x: unit, y: unit, dy: wheel }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("shift-wheel"), x: unit, y: unit, dy: wheel }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("toggle"), key: fc.constantFrom("Control+/", "F8", "Control+Shift+Y", "Control+Shift+L") }) },
  { weight: 2, arbitrary: learningBurst },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("close-tabs"), count: fc.integer({ min: 1, max: 3 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("reopen"), count: fc.integer({ min: 1, max: 3 }) }) },
);
// Exactly `count` actions per run, while shrinking may drop some. fast-check shrinks an array by dropping its head,
// so a plan runs last element first: the first cut removes the steps after the failure.
class Plan extends fc.Arbitrary {
  constructor(action, count) { super(); this.fixed = fc.array(action, { minLength: count, maxLength: count }); this.loose = fc.array(action, { maxLength: count }); }
  generate(random, bias) { return this.fixed.generate(random, bias); }
  canShrinkWithoutContext(value) { return this.loose.canShrinkWithoutContext(value); }
  shrink(value, context) { return this.loose.shrink(value, context); }
}
const input = fc.noBias(fc.record({ edits: new Plan(edit, edits), chaos: new Plan(chaos, steps) }));

const roots = [];
process.once("exit", () => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const ORACLE = "# Oracle\n\nIntro with **bold**, *italic* and `code`.\n\n- first item\n- second item\n  - nested item\n\n1. one\n2. two\n\n| Term | Meaning |\n| --- | --- |\n| lever | force trade |\n\n> A quote line.\n\nLast paragraph.\n";
const notes = {
  "alpha.md": "# Alpha\n\nSpaced retrieval improves retention across three study weeks.\n\n- [ ] First task\n- [x] Done task\n\n> A quote with **bold** and *italic*.\n\nSee [[beta]].\n",
  "beta.md": "# Beta\n\n| Term | Meaning |\n| --- | --- |\n| lever | force trade |\n\n```js\nconst x = 1;\n```\n\n## Section\n\nText under a section.\n",
  "gamma.md": `# Gamma\n\n${Array.from({ length: 60 }, (_, index) => `Line ${index + 1} of a long note to scroll through.`).join("\n\n")}\n`,
  "delta.md": "# Delta\n\n1. One\n2. Two\n   - Nested\n\nInline `code`, $x^2$ math and a [link](https://example.com).\n",
};

async function freshHome() {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-monkey-"));
  roots.push(home);
  const vault = path.join(home, "vault");
  await mkdir(vault);
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(vault, name);
    await writeFile(file, content, "utf8");
    documents.push({ id: name.replace(".md", ""), path: file, name, content, savedContent: content, diskHash: "0".repeat(64), lineEnding: "\n" });
  }
  const oracle = path.join(vault, "oracle.md");
  await writeFile(oracle, ORACLE, "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: documents[0].id, folder: vault, documents }), "utf8");
  // HOME points into the scratch dir so the Tutor finds no local agent CLI to start; the PATH keeps none either.
  const env = await isolatedEnvironment({ ...process.env, HOME: home, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
    OMARKIE_TUTOR_STUB: "Monkey tutor reply." });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE; delete env.npm_config_prefix; delete env.NPM_CONFIG_PREFIX;
  const dirs = (env.PATH ?? "").split(":");
  const clean = await Promise.all(dirs.map(async dir => !dir || !(await detectInstalledAgents({ env: { PATH: dir } })).length));
  env.PATH = dirs.filter((_, index) => clean[index]).join(":");
  const left = await detectInstalledAgents({ env });
  if (left.length) throw new Error(`monkey: agent CLIs still reachable: ${left.map(agent => agent.path).join(", ")}`);
  return { env, oracle };
}

// Dialogs answer cancel, shell, trash and relaunch calls do nothing, remote requests fail;
// uncaught main errors and gone renderers are recorded for the checks.
async function stubMain(app) {
  await app.evaluate(({ app, dialog, shell, session, net }) => {
    const errors = globalThis.monkeyMainErrors = [];
    const cancel = name => (...args) => {
      const options = args.find(arg => arg && typeof arg === "object" && !arg.webContents) ?? {};
      if (name.startsWith("showMessageBox")) {
        const response = options.cancelId ?? Math.max(0, (options.buttons?.length ?? 1) - 1);
        return name.endsWith("Sync") ? response : Promise.resolve({ response, checkboxChecked: false });
      }
      return name.endsWith("Sync") ? undefined : Promise.resolve({ canceled: true, filePaths: [], filePath: undefined });
    };
    for (const name of ["showOpenDialog", "showOpenDialogSync", "showSaveDialog", "showSaveDialogSync", "showMessageBox", "showMessageBoxSync"]) dialog[name] = cancel(name);
    dialog.showErrorBox = (title, content) => { errors.push(`showErrorBox: ${title}: ${content}`); };
    shell.openExternal = async () => {}; shell.openPath = async () => ""; shell.showItemInFolder = () => {}; shell.trashItem = async () => {};
    app.relaunch = () => {};
    process.on("uncaughtException", error => errors.push(`main uncaughtException: ${error?.stack ?? error}`));
    process.on("unhandledRejection", error => errors.push(`main unhandledRejection: ${error?.stack ?? error}`));
    app.on("render-process-gone", (_, __, details) => errors.push(`render-process-gone: ${details.reason}`));
    app.on("child-process-gone", (_, details) => { if (details.type === "GPU" && details.reason !== "clean-exit") errors.push(`gpu-process-gone: ${details.reason}`); });
    const local = url => !/^(https?|wss?):/.test(url) || /^(https?|wss?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);
    const guard = fetch => (input, init) => local(String(input?.url ?? input)) ? fetch(input, init) : Promise.reject(new TypeError("monkey: network blocked"));
    globalThis.fetch = guard(globalThis.fetch.bind(globalThis)); net.fetch = guard(net.fetch.bind(net));
    session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => callback({ cancel: !local(details.url) }));
  });
}

// Visible, hit-testable controls; quitting, closing or printing ones are left to the lifecycle and export suites.
const SKIP = /^(quit|close window|new window|print|exit|退出|关闭窗口|新建窗口|打印)/i;
function controls([skip, pick]) {
  const found = [];
  for (const node of document.querySelectorAll("button, a[href], [role=button], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=tab], [role=switch], [role=checkbox], [role=radio], summary, select, input[type=checkbox], input[type=radio]")) {
    if (node.closest("[inert]") || node.disabled) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || !node.checkVisibility({ checkVisibilityCSS: true })) continue;
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit && !node.contains(hit)) continue;
    const name = (node.getAttribute("aria-label") || node.textContent || node.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (new RegExp(skip, "i").test(name)) continue;
    found.push({ x, y, name });
  }
  return found.length ? found[Math.floor(pick * found.length)] : null;
}

// Busy markers seen now, with how long each has been busy; one that clears starts over when it comes back.
function busyCheck(cap) {
  const now = performance.now(), seen = window.monkeyBusy ??= new Map(), stale = [];
  const busy = new Set([...document.querySelectorAll("[aria-busy=true], [data-busy], [data-pending], .board-spin, main[inert]")].filter(node => node.checkVisibility()));
  for (const node of seen.keys()) if (!busy.has(node)) seen.delete(node);
  for (const node of busy) {
    if (!seen.has(node)) seen.set(node, now);
    if (now - seen.get(node) > cap) stale.push(`${node.tagName.toLowerCase()}.${[...node.classList].join(".")} busy ${Math.round(now - seen.get(node))} ms`);
  }
  const root = document.getElementById("root");
  return { stale, blank: !root || root.childElementCount === 0 };
}

// The editable surface on screen: CodeMirror in source mode, the rich document otherwise.
// The page's CSP forbids eval, so each page function repeats this lookup instead of rebuilding it from a string.
const EDITABLE = ".document-editor:not([hidden]) [contenteditable=true]";
const sourceShown = () => Boolean(document.querySelector(".document-editor:not([hidden]) .source-surface .cm-content")?.checkVisibility());
const sourceText = () => {
  const node = document.querySelector(".document-editor:not([hidden]) .source-surface .cm-content");
  return node?.checkVisibility() ? node.cmTile.root.view.state.doc.toString() : null;
};
// Cheap signature of what the editor shows, for the undo loop.
const shown = () => {
  const node = document.querySelector(".document-editor:not([hidden]) .source-surface .cm-content");
  if (node?.checkVisibility()) return node.cmTile.root.view.state.doc.toString();
  return document.querySelector(".document-editor:not([hidden]) .rich-document")?.innerText ?? "";
};
const focusEditor = page => page.evaluate(selector => {
  const node = [...document.querySelectorAll(selector)].find(candidate => candidate.checkVisibility());
  if (node && !node.contains(document.activeElement)) node.focus();
}, EDITABLE);

const within = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} did not answer in ${ms} ms`)), ms))]);

// The document's Markdown as the editor holds it; in rich mode the source view is opened to read it, then closed.
// A view over the note (Learning's explode view, a panel) takes Control+/ first: Escape closes it, then the switch is retried.
const richShown = () => Boolean(document.querySelector(".document-editor:not([hidden]) .rich-document")?.checkVisibility());
async function switchTo(page, shownCheck, what) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await page.keyboard.press("Escape");
    // A slow switch from the last press may land late: pressing again would toggle it back.
    if (await page.evaluate(shownCheck)) return;
    await focusEditor(page);
    await page.keyboard.press("Control+/");
    if (await page.waitForFunction(shownCheck, null, { timeout: 10_000 }).then(() => true, () => false)) return;
  }
  throw new Error(`the ${what} view did not open to read the editor text`);
}
// The explode view keeps undo and the source switch off the note behind it, so the oracle closes it as a reader would.
// Focus goes to the view first: an Esc typed in a text field elsewhere belongs to that field.
async function closeExplode(page) {
  if (!await page.evaluate(() => { const view = document.querySelector(".explode-view"); view?.focus(); return Boolean(view); })) return;
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".explode-view"), null, { timeout: 5_000 })
    .catch(() => { throw new Error("Esc did not close the explode view"); });
}
async function editorText(page) {
  // CodeMirror loads on demand: a note just opened may show neither surface yet.
  await page.waitForFunction(() => Boolean(document.querySelector(".document-editor:not([hidden]) .source-surface .cm-content")?.checkVisibility()
    || document.querySelector(".document-editor:not([hidden]) .rich-document")?.checkVisibility()), null, { timeout: 15_000 });
  await closeExplode(page);
  const text = await page.evaluate(sourceText);
  if (text !== null) return text;
  await switchTo(page, sourceShown, "source");
  const read = await page.evaluate(sourceText);
  await switchTo(page, richShown, "rich");
  return read;
}

async function perform({ app, page }, step) {
  const { width, height } = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const at = (x, y) => [Math.floor(x * width), Math.floor(y * height)];
  const inEditor = async (x, y) => {
    const box = await page.evaluate(selector => {
      const rect = [...document.querySelectorAll(selector)].find(candidate => candidate.checkVisibility())?.getBoundingClientRect();
      if (!rect) return null;
      const left = Math.max(rect.left, 0), top = Math.max(rect.top, 0), right = Math.min(rect.right, innerWidth), bottom = Math.min(rect.bottom, innerHeight);
      return right - left > 4 && bottom - top > 4 ? { left, top, width: right - left, height: bottom - top } : null;
    }, EDITABLE);
    return box && [Math.floor(box.left + 2 + x * (box.width - 4)), Math.floor(box.top + 2 + y * (box.height - 4))];
  };
  switch (step.kind) {
    case "type": await focusEditor(page); await page.keyboard.type(step.text); return `type ${JSON.stringify(step.text)}`;
    case "edit-key": await focusEditor(page); await page.keyboard.press(step.key); return `press ${step.key} in the editor`;
    case "paste":
      await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), step.text);
      await focusEditor(page); await page.keyboard.press("Control+v");
      return `paste ${JSON.stringify(step.text)}`;
    case "caret": {
      const point = await inEditor(step.x, step.y);
      if (point) await page.mouse.click(...point);
      return point ? `click in the editor at ${point}` : "click in the editor (none on screen)";
    }
    case "editor-wheel": {
      const point = await inEditor(step.x, step.y) ?? at(step.x, step.y);
      await page.mouse.move(...point);
      await page.keyboard.down("Shift");
      try { await page.mouse.wheel(0, step.dy); } finally { await page.keyboard.up("Shift"); }
      return `Shift+wheel ${step.dy} on the editor at ${point}`;
    }
    case "click": {
      const target = await page.evaluate(controls, [SKIP.source, step.pick]);
      if (target) await page.mouse.click(target.x, target.y);
      return target ? `click ${JSON.stringify(target.name)}` : "click (no control)";
    }
    case "point": await page.mouse.click(...at(step.x, step.y)); return `click at ${at(step.x, step.y)}`;
    case "key": await page.keyboard.press(step.key); return `press ${step.key}`;
    case "scroll": await page.mouse.move(...at(step.x, step.y)); await page.mouse.wheel(0, step.dy); return `wheel ${step.dy} at ${at(step.x, step.y)}`;
    case "shift-wheel":
      await page.mouse.move(...at(step.x, step.y));
      await page.keyboard.down("Shift");
      try { await page.mouse.wheel(0, step.dy); } finally { await page.keyboard.up("Shift"); }
      return `Shift+wheel ${step.dy} at ${at(step.x, step.y)}`;
    case "toggle": await page.keyboard.press(step.key); return `toggle ${step.key}`;
    case "learning-burst": {
      const toggle = page.locator("[data-testid=learning-mode-toggle]").first();
      const box = await toggle.isVisible() ? await toggle.boundingBox() : null;
      for (let press = 0; press < step.presses; press++) {
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        else await page.keyboard.press("Control+Shift+Y");
      }
      return `Learning x${step.presses} fast (${box ? "button" : "Control+Shift+Y"})`;
    }
    case "close-tabs": {
      const boxes = await page.evaluate(count => [...document.querySelectorAll(".file-close")].filter(node => node.checkVisibility() && !node.closest("[inert]"))
        .slice(0, count).map(node => { const rect = node.getBoundingClientRect(); return [rect.left + rect.width / 2, rect.top + rect.height / 2]; }), step.count);
      for (const [x, y] of boxes) await page.mouse.click(x, y);
      return `close ${boxes.length} tab(s) fast`;
    }
    case "reopen": for (let press = 0; press < step.count; press++) await page.keyboard.press("Control+Shift+T"); return `reopen x${step.count}`;
  }
  throw new Error(`unknown monkey action ${step.kind}`);
}

const snapshot = app => app.evaluate(() => globalThis.omarkieReadiness.snapshot());
// Saves, waits for the app to go quiet (not dirty, no new save failure), then the file must equal the editor text.
async function savedMatches(app, page, file) {
  const start = await snapshot(app), deadline = Date.now() + 20_000;
  await focusEditor(page);
  await page.keyboard.press("Control+s");
  let state = start, text, disk;
  for (;;) {
    if (state.saveFailures > start.saveFailures) return { problem: `save failed: ${state.lastSaveError}` };
    if (!state.dirty) {
      text = await editorText(page);
      disk = await readFile(file, "utf8");
      if (disk === text) return { text };
    }
    if (Date.now() >= deadline) return { problem: `after quiet + save, the file on disk differs from the editor text\n    editor ${JSON.stringify(text ?? "(still dirty)")}\n    disk   ${JSON.stringify(disk ?? await readFile(file, "utf8"))}` };
    state = await app.evaluate((_, [version, ms]) => globalThis.omarkieReadiness.changed(version, ms), [state.version, Math.min(1000, deadline - Date.now())]);
  }
}

// Ctrl+Z until the editor stops changing; the cap only ends a loop that never settles.
async function undoAll(page) {
  await closeExplode(page);
  let last = await page.evaluate(shown), still = 0, presses = 0;
  for (const cap = 60 + edits * 20; presses < cap && still < 8; presses++) {
    await focusEditor(page);
    await page.keyboard.press("Control+z");
    const now = await page.evaluate(shown);
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return presses;
}

const failures = new Map();
const key = value => JSON.stringify(value);

async function trial(mode, value) {
  const until = seconds > 0 ? Date.now() + seconds * 1000 : Infinity;
  const { env, oracle } = await freshHome();
  const packaged = process.env.OMARKIE_EXECUTABLE;
  const args = [...(packaged ? [...(process.env.OMARKIE_APP ? [process.env.OMARKIE_APP] : []), ...packagedScreenshotArguments] : [process.cwd(), ...headlessArguments]),
    ...(process.env.OMARKIE_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])];
  const app = await electron.launch({ ...(packaged ? { executablePath: packaged } : {}), args, env, timeout: 60_000 });
  const problems = [], log = [];
  const watch = page => {
    page.on("pageerror", error => problems.push(`renderer uncaught: ${error.stack ?? error.message}`));
    // A request the monkey's own network block cancels logs this; it is the stub, not the app.
    page.on("console", message => { if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) problems.push(`console.error: ${message.text()}`); });
    page.on("crash", () => problems.push("renderer crashed"));
    page.on("dialog", dialog => dialog.dismiss().catch(() => {}));
  };
  app.on("window", watch);
  let closing = false, page;
  const checks = async () => {
    const { stale, blank } = await within(page.evaluate(busyCheck, busyCap), 15_000, "the renderer");
    if (blank) problems.push("blank UI: the React root is empty");
    for (const entry of stale) problems.push(`busy past ${busyCap} ms: ${entry}`);
    problems.push(...await within(app.evaluate(() => globalThis.monkeyMainErrors.splice(0)), 15_000, "the main process"));
  };
  const act = async (label, run) => {
    try {
      log.push(`${log.length + 1}: ${await within(run(), 30_000, label)}`);
      await checks();
    } catch (error) {
      log.push(`${log.length + 1}: ${label}`);
      problems.push(page.isClosed() ? "main window closed" : `${label} failed: ${error.message}`);
    }
  };
  try {
    page = await app.firstWindow();
    watch(page);
    page.on("close", () => { if (!closing) problems.push("main window closed"); });
    await stubMain(app);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
    for (const press of MODES[mode]) await page.keyboard.press(press);
    await act("open oracle.md", async () => {
      await app.evaluate(({ app }, file) => app.emit("open-file", { preventDefault() {} }, file), oracle);
      await page.waitForFunction(() => document.title.startsWith("oracle.md"), null, { timeout: 15_000 });
      const start = await editorText(page);
      if (start !== ORACLE) problems.push(`oracle.md opened as ${JSON.stringify(start)}`);
      return "open oracle.md";
    });
    // Plans run last element first (see Plan).
    for (const step of value.edits.toReversed()) {
      if (problems.length) break;
      await act(`edit ${key(step)}`, () => perform({ app, page }, step));
    }
    if (!problems.length) await act("oracle: save", async () => {
      const { problem } = await savedMatches(app, page, oracle);
      if (problem) problems.push(problem);
      return "save: disk equals the editor";
    });
    if (!problems.length) await act("oracle: undo all", async () => {
      const presses = await undoAll(page);
      const text = await editorText(page);
      if (text !== ORACLE) problems.push(`Ctrl+Z x${presses} did not return the original\n    editor   ${JSON.stringify(text)}\n    original ${JSON.stringify(ORACLE)}`);
      else {
        const { problem } = await savedMatches(app, page, oracle);
        if (problem) problems.push(problem);
      }
      return `Ctrl+Z x${presses}, then compare with the original`;
    });
    for (const [index, step] of value.chaos.toReversed().entries()) {
      if (problems.length) break;
      if (Date.now() >= until) { console.log(`monkey ${mode}: ${seconds} s box reached after ${index} of ${value.chaos.length} chaos steps`); break; }
      await act(`step ${key(step)}`, () => perform({ app, page }, step));
    }
  } finally {
    closing = true;
    // Unsaved edits make quitting ask first, and the dialog stub answers cancel: a close that hangs is killed.
    await within(closeElectron(app), 15_000, "closing").catch(() => app.process().kill("SIGKILL"));
  }
  if (problems.length) {
    failures.set(key(value), { problems: [...new Set(problems)], log });
    throw new Error(problems[0]);
  }
}

async function run(mode) {
  let shrinkUntil = Infinity, runs = 0;
  const property = fc.asyncProperty(input, async value => {
    // Shrinking relaunches the app per try; past the time box, every further try counts as passing.
    // Once a shrunk MONKEY_PATH passes, fast-check goes on to every sibling of it: a replay is only its own steps.
    if (runs++ && (replayPath || Date.now() > shrinkUntil)) return true;
    try { await trial(mode, value); }
    catch (error) {
      if (shrinkUntil === Infinity) shrinkUntil = Date.now() + shrinkSeconds * 1000;
      throw error;
    }
  });
  const result = await fc.check(property, { seed: modeSeed(mode), numRuns: 1, ...(replayPath ? { path: replayPath, endOnFailure: true } : {}) });
  const name = `monkey ${mode}`;
  if (!result.failed) { console.log(`PASS: ${name}`); return true; }
  const found = failures.get(key(result.counterexample?.[0])) ?? { problems: [result.errorInstance?.message ?? "property failed"], log: [] };
  const command = replay(mode, result.counterexamplePath);
  const error = new assert.AssertionError({ message: found.problems[0] });
  console.error(`${name} failed:\n  ${found.problems.join("\n  ")}\nsteps (after ${result.numShrinks} shrink(s)):\n  ${found.log.slice(-25).join("\n  ")}\nseed ${seed}, path ${result.counterexamplePath}\nreplay: ${command}`);
  console.log(`FAIL: ${name}`);
  console.log(`OMARKIE_REGRESSION_ERROR ${JSON.stringify({ case: name, name: error.name, code: error.code, assertion: true, message: error.message, stack: error.stack })}`);
  // A fixed bug keeps this replay as a regression case in tests/regression-manifest.json.
  const regressionCase = { runner: "desktop", file: "tests/monkey-desktop.mjs", name, build: "renderer",
    env: { MONKEY_SEED: String(seed), MONKEY_PATH: result.counterexamplePath, MONKEY_MODES: mode, MONKEY_STEPS: String(steps), MONKEY_EDITS: String(edits), MONKEY_SECONDS: "0" },
    pass: `PASS: ${name}`, fail: `FAIL: ${name}`, assertion: found.problems[0].split("\n")[0].slice(0, 120) };
  console.error(`regression case: ${JSON.stringify(regressionCase)}`);
  const file = path.join(crashDir, `${mode}-${seed}.json`);
  await mkdir(crashDir, { recursive: true });
  await writeFile(file, `${JSON.stringify({ case: name, mode, seed, path: result.counterexamplePath, shrinks: result.numShrinks, replay: command,
    problems: found.problems, steps: found.log, regressionCase }, null, 2)}\n`, "utf8");
  console.error(`${name}: all ${found.log.length} steps and the typed text saved to ${file}`);
  return false;
}

let failed = 0;
for (const mode of modes) if (!await run(mode)) failed++;
if (failed) {
  console.error(`monkey: ${failed} of ${modes.length} mode(s) failed; seed ${seed}`);
  process.exit(1);
}
console.log(`PASS monkey seed ${seed}: ${modes.length} mode(s)`);
