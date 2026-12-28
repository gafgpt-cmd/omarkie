// Every Glass toolbar tool, alone and paired with every mode toggle: real pointer and keys on the built app.
// Each case is the simplest action that leaves a visible trace, then Undo takes it back.
// Prints a pass/fail grid; TOOLBAR_COMBOS_REPORT=<file> also writes it as Markdown.
// One argument picks a part so each CI step stays short: tools, pairs-1 to pairs-4, study. None runs them all.
// Known product bugs owned elsewhere sit in `known`: they must still fail; an unexpected pass fails the run so the entry is dropped.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { expect as baseExpect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { closeView, openLayerMore, openView } from "./shell-views.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { closeList, expectSwitch, findTool, toolList, toolSelector, useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
const expect = baseExpect.configure({ timeout: 6_000 });
const t = createTranslator("en");
const parts = ["tools", "pairs-1", "pairs-2", "pairs-3", "pairs-4", "study"];
const part = process.argv[2];
if (part !== undefined && !parts.includes(part)) throw new Error(`unknown part ${part}; one of ${parts.join(", ")}`);
const runs = name => part === undefined || part === name;

function wav(seconds = 0.18, rate = 8_000) {
  const data = Buffer.alloc(seconds * rate, 128), header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString("base64");
}

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-toolbar-combos-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const vault = path.join(home, "vault"), doc = "combos.md", file = path.join(vault, doc);
const lines = {
  a: "Spaced retrieval improves retention across three clinical rotations.",
  b: "Kerma is the kinetic energy released per unit mass of tissue.",
  c: "Glomerular filtration rate is **120** mL per minute in healthy adults.",
};
const source = `# Toolbar combos

${lines.a}

${lines.b}

${lines.c}

| Drug | Dose |
| --- | --- |
| Ketamine | 1 mg/kg |
| Propofol | 2 mg/kg |

![Figure](figure.png)

<audio controls src="data:audio/wav;base64,${wav()}"></audio>

[00:00.000] Opening idea about retrieval.
`;
await mkdir(vault);
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, "figure.png"), await sharp({ create: { width: 320, height: 160, channels: 3, background: "#8ab3d7" } }).png().toBuffer());
const upload = path.join(home, "upload.png");
await writeFile(upload, await sharp({ create: { width: 80, height: 60, channels: 3, background: "#d78a8a" } }).png().toBuffer());
const session = { version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
  content: source, savedContent: source, diskHash: "0".repeat(64), lineEnding: "\n" }] };
await writeFile(path.join(home, "session.json"), JSON.stringify(session), "utf8");
// A hidden window draws no frames, so each click waits about two seconds for the toolbar to look stable; headless ozone shows nothing anyway.
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

// id -> why it is expected to fail today (owner + repro). Keep empty when every case passes.
const known = new Map([]);

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow();
// A missing control fails its case in seconds instead of the 30 s default, so one fault cannot eat the step budget.
page.setDefaultTimeout(8_000);
const problems = [];
page.on("pageerror", error => problems.push(`pageerror: ${error.message}`));
page.on("console", message => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
page.on("crash", () => console.log("renderer crashed"));
page.on("close", () => console.log("window closed"));
app.process().on("exit", (code, signal) => console.log(`app exited code=${code} signal=${signal}`));

const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const tray = page.locator("[data-glass-tray]");
const rail = page.getByRole("region", { name: t("Layers"), exact: true });
const glassOn = async () => (await page.locator(".glass-layer[data-glass='on']").count()) > 0;

async function learningOn() {
  if ((await rich.getAttribute("contenteditable")) === "false") return;
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true });
  if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
  await page.keyboard.press("Escape");
  await expect(rich).toHaveAttribute("contenteditable", "false");
}
async function glass(on) {
  if (await glassOn() === on) return;
  await page.locator("[data-view=draw]").click();
  await expect.poll(glassOn).toBe(on);
}
const box = async locator => {
  const rect = await locator.boundingBox({ timeout: 3_000 });
  if (!rect) throw new Error("target is not laid out");
  return rect;
};
// A preset that brings the glass back reflows the page: stroke where the passage rests, not where it was.
async function steadyBox(locator) {
  let last = await box(locator);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    const rect = await box(locator);
    if (rect.x === last.x && rect.y === last.y && rect.width === last.width && rect.height === last.height) return rect;
    last = rect;
  }
  return last;
}
const para = key => rich.locator("p[data-cid]", { hasText: lines[key].slice(0, 24) });
async function drag(from, to, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}
async function line(key, dy = 0.5, from = 0.15, to = 0.55) {
  const rect = await steadyBox(para(key));
  await drag({ x: rect.x + rect.width * from, y: rect.y + rect.height * dy }, { x: rect.x + rect.width * to, y: rect.y + rect.height * dy }, 10);
}
async function clickIn(locator, fx = 0.5, fy = 0.5) {
  const rect = await box(locator);
  await page.mouse.click(rect.x + rect.width * fx, rect.y + rect.height * fy);
}

// What the user can see on the glass, by kind.
const sig = () => page.evaluate(() => {
  const root = document.querySelector(".glass-layer");
  const count = selector => root ? root.querySelectorAll(selector).length : 0;
  return {
    note: count(".glass-note"), sticker: count(".glass-sticker"), image: count(".glass-image"), clip: count(".glass-clip"),
    page: count(".glass-extra-page"), cutout: count(".glass-cutout"), label: count(".glass-label"), card: document.querySelectorAll(".glass-card, [data-review-prompt]").length,
    timeline: count(".glass-timeline"), arrow: count("[data-arrow]"), bubble: count("[data-bubble]"),
    ink: new Set([...document.querySelectorAll(".glass-ink [data-ink], [data-ink-surface] [data-ink]")].map(node => node.getAttribute("data-ink"))).size,
  };
});
const total = value => Object.values(value).reduce((sum, item) => sum + item, 0);
const delta = (before, after) => Object.fromEntries(Object.keys(after).map(key => [key, after[key] - before[key]]).filter(([, value]) => value));
const journal = () => page.evaluate(async note => {
  const reply = await window.desktop.glass({ note, action: "history" });
  if (!reply?.ok) throw new Error(reply?.error ?? "the Glass history did not answer");
  return reply.value;
}, doc);
// Where Undo has to lead back to: the marks on the page and the steps the Glass journal holds.
const here = async () => ({ marks: await sig(), steps: (await journal()).undoDepth });
// A busy computer may hold a write or an Undo for many seconds; each wait ends as soon as the step lands.
const stored = { timeout: 20_000 };

async function settle() {
  for (let index = 0; index < 3; index++) await page.keyboard.press("Escape");
  if (await page.getByRole("dialog").count()) await page.getByRole("dialog").getByRole("button", { name: /^(Cancel|Close)/ }).first().click().catch(() => {});
  if (await tray.isVisible().catch(() => false)) {
    const select = tray.locator('[data-glass-tool="select"]');
    if (await select.getAttribute("aria-pressed") !== "true") await select.click();
  }
}
// The journal, not the page, says when to press again: a press still on its way looks like one that changed nothing you can
// see (the words of a sticky note), and a second press then takes back a mark this case never made.
async function undoTo(base) {
  const undo = tray.locator("[data-glass-undo]"), change = async () => JSON.stringify(delta(base.marks, await sig()));
  // A cutout shows before its write is stored.
  if (await change() !== "{}") await expect.poll(async () => (await journal()).undoDepth, { ...stored, message: "the action is stored as a step" }).toBeGreaterThan(base.steps);
  for (let now = await journal(); now.undoDepth > base.steps; now = await journal()) {
    await undo.click();
    await expect.poll(async () => (await journal()).redoDepth, { ...stored, message: "Undo takes one step back" }).toBe(now.redoDepth + 1);
    if (process.env.TOOLBAR_COMBOS_DEBUG) console.log("undo", await change());
  }
  await expect.poll(change, { ...stored, message: "Undo takes the action back" }).toBe("{}")
    .catch(async error => { throw new Error(`Undo takes the action back (change ${await change()})`, { cause: error }); });
}
// Not stuck: Escape and Select leave no palette, dialog or armed ink surface behind.
async function notStuck() {
  await settle();
  if (!await tray.isVisible().catch(() => false)) return;
  await expect(tray.locator('[data-glass-tool="select"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-glass-palette], [data-ink-palette]")).toHaveCount(0);
  await expect(toolList(page)).toHaveCount(0);
  await expect(page.locator("[data-ink-surface]")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function addImage() {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), useTool(page, '[data-glass-tool="image"]')]);
  await chooser.setFiles(upload);
}

// One simple action per tool: returns the kind that must grow.
// The surface mounts before it lies over the passage: wait until the stroke start is on it.
const inkReady = async key => {
  if (await expect(page.locator("[data-ink-surface]")).toHaveCount(1, { timeout: 2_000 }).then(() => false, () => true)) return;
  const rect = await steadyBox(para(key));
  const start = { x: rect.x + rect.width * 0.15, y: rect.y + rect.height * 0.5 };
  await expect.poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-ink-surface]") != null, start), { timeout: 2_000 }).toBe(true).catch(() => {});
};
const pick = name => useTool(page, toolSelector(name));
// A second press puts a tool down, so a case that already armed the pencil keeps it in hand.
const arm = async name => {
  const button = tray.locator(`[data-glass-tool="${name}"]`);
  if (await button.getAttribute("aria-pressed") !== "true") await button.click();
};
// Smart ink sits in the row of the Pen; Select goes back in hand, as after any other setting.
async function smartInk(way) {
  await arm("ink");
  const choice = page.locator(`[data-glass-magic="${way}"]`);
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await pick("select");
}
const tools = {
  sticky: async () => { await pick("sticky"); await clickIn(para("a"), 0.9); await page.keyboard.type("hi"); return "note"; },
  sticker: async () => { await pick("sticker"); await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click(); await clickIn(para("b"), 0.9); return "sticker"; },
  label: async () => {
    await pick("label");
    await clickIn(page.locator(".glass-image").first(), 0.4, 0.4);
    await page.keyboard.type("x");
    await page.keyboard.press("Enter");
    return "label";
  },
  // The stroke waits for the ink surface the tool mounts; a hidden or locked ink layer may never mount it.
  pen: async () => { await arm("ink"); await inkReady("a"); await line("a"); return "ink"; },
  highlighter: async () => { await arm("highlighter"); await inkReady("b"); await line("b"); return "ink"; },
  arrow: async () => { await pick("arrow"); const a = await box(para("a")), c = await box(para("c")); await drag({ x: a.x + 40, y: a.y + a.height / 2 }, { x: c.x + 60, y: c.y + c.height / 2 }); return "arrow"; },
  clip: async () => { await pick("clip"); await clickIn(para("b"), 0.92); return "clip"; },
  "extra-page": async () => { await pick("extra-page"); await clickIn(para("c"), 0.92); return "page"; },
  cutout: async () => { await pick("cutout"); const b = await box(para("b")); await drag({ x: b.x + 10, y: b.y + 2 }, { x: b.x + 160, y: b.y + b.height - 2 }); return "cutout"; },
  card: async () => {
    // A click arms the Card tool for a spot on the page; Enter opens the dialog beside the reader's passage.
    await tray.locator('[data-glass-tool="card"]').focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: t("New card") });
    // A locked or hidden Cards layer refuses at the button, before any typing.
    const locked = page.getByText(t("AI cards layer is locked.")).or(page.getByText(t("AI cards layer is hidden. Show it to add a card.")));
    await expect(dialog.or(locked).first()).toBeVisible();
    if (!await dialog.count()) return "card";
    await dialog.locator('[data-card-new-kind="prompt"]').click();
    await dialog.locator("[data-card-new-question]").fill("What is kerma?");
    await dialog.getByRole("textbox", { name: t("Answer") }).fill("Energy per unit mass");
    await dialog.locator("[data-card-new-submit]").click();
    // A refused save (a locked Cards layer) keeps the dialog open with an alert; Cancel leaves the page as it was.
    const refused = dialog.locator("[data-card-new-error]");
    await expect(dialog.or(refused)).toHaveCount(0).catch(async () => {
      await expect(refused).toBeVisible({ timeout: 1_000 });
      await expect(refused, "a locked Cards layer names only its own reason").toHaveText(t("AI cards layer is locked."));
      await dialog.getByRole("button", { name: t("Cancel"), exact: true }).click();
    });
    await expect(dialog).toHaveCount(0);
    // A new card opens with its title in edit; Escape keeps it untitled and gives the keys back.
    const naming = page.locator("[data-card-title-edit]:focus");
    if (await naming.count()) await page.keyboard.press("Escape");
    return "card";
  },
};
const toolNames = Object.keys(tools);

const results = [];
const only = process.env.TOOLBAR_COMBOS_ONLY ? new RegExp(process.env.TOOLBAR_COMBOS_ONLY) : null;
const shots = process.env.TOOLBAR_COMBOS_SHOTS;
async function check(group, id, run) {
  if (only && !only.test(`${group} ${id}`)) return;
  const started = Date.now(), before = problems.length, base = await here();
  let error;
  try {
    await run();
    if (problems.length > before) throw new Error(problems.slice(before).join(" | "));
  } catch (caught) { error = caught; }
  if (error && shots) await page.screenshot({ path: path.join(shots, `${group}-${id.replace(/[^a-z0-9]+/gi, "-")}.png`) }).catch(() => {});
  // A failed case takes back what it left on the glass, so the next case starts from the same page.
  if (error) { try { await settle(); await undoTo(base); } catch { /* the next case still runs */ } }
  const expected = known.get(id);
  const ok = expected ? !!error : !error;
  const detail = error ? String(error.message ?? error).split("\n").find(Boolean).slice(0, 240) : expected ? `unexpected pass; drop known entry (${expected})` : "";
  results.push({ group, id, ok, known: !!expected && !!error, ms: Date.now() - started, detail });
  console.log(`${ok ? (expected ? "XFAIL" : "PASS ") : "FAIL "} ${group.padEnd(6)} ${id}${detail ? `: ${detail}` : ""}`);
}

// Create, see it, undo it: the core of every tool case.
async function roundTrip(name, { allowRefuse = false } = {}) {
  // The picture a label pins to; a run of chosen cases may have skipped it. Added before the baseline, so Undo leaves it.
  if (name === "label" && !await page.locator(".glass-image").count()) { await addImage(); await expect(page.locator(".glass-image").first()).toBeVisible(); await settle(); }
  const base = await here();
  const kind = await tools[name]();
  // The mark lands after its write returns; Escape before then would drop a stroke still in flight.
  await expect.poll(async () => (await sig())[kind], { timeout: 3_000 }).toBeGreaterThan(base.marks[kind]).catch(() => {});
  await settle();
  const after = await sig();
  if (after[kind] <= base.marks[kind]) {
    if (allowRefuse && total(after) === total(base.marks)) return "refused";
    const where = kind === "ink" ? await page.evaluate(() => [...document.querySelectorAll("[data-ink]")].map(node => `${node.tagName}<${node.parentElement?.closest("[class]")?.className}`).slice(0, 4)) : [];
    throw new Error(`${name}: no new ${kind} (change ${JSON.stringify(delta(base.marks, after))}) ${where.join(" ")}`);
  }
  await undoTo(base);
  await notStuck();
  return "made";
}

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await expect(rich.getByRole("heading", { name: "Toolbar combos", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
  await learningOn();
  await glass(true);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0, null, { timeout: 30_000 });
  await expect(tray).toBeVisible();
  // Smart ink starts as Ask first; the single-tool rows run with it off and the "smart ink automatic" row pairs it with every tool.
  await smartInk("off");
  // The picture the label tool pins to: the image case makes it, every other part adds it here.
  if (!runs("tools")) {
    const before = (await sig()).image;
    await addImage();
    await expect.poll(async () => (await sig()).image).toBe(before + 1);
  }
  problems.length = 0;

  if (runs("tools")) {
    // 1. Inventory from the live DOM: every control in the tray, and every row in the lists of its families and of Page, has a case below.
    const covered = new Set(["select", "timeline", "sticky", "image", "label", "ink", "highlighter", "eraser", "sticker", "arrow", "clip", "extra-page",
      "cutout", "trace", "measure", "compare", "grid", "tiles", "ask-here", "ask", "study-up", "study-find", "scrub-open", "card", "labels-hide", "exam-toggle", "undo", "redo", "trash",
      "tile", "board", "voice", "memo", "lecture", "help", "gather", "media"]);
    await check("inv", "tray inventory", async () => {
      const names = controls => controls.evaluateAll(buttons => buttons.map(button => {
        if (button.dataset.glassTool) return button.dataset.glassTool;
        const key = Object.keys(button.dataset)[0] ?? "";
        return key.replace(/^glass(?=[A-Z])/, "").replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`).replace(/^-/, "");
      }));
      const openers = tray.locator("[data-glass-more], [data-glass-page]"), found = await names(tray.locator("button:not([data-glass-more], [data-glass-page])"));
      expect(await openers.count()).toBe(4);
      for (const opener of await openers.all()) {
        await opener.click();
        // The sizes of the grid are one row.
        found.push(...await names(toolList(page).locator('[role="menuitem"], [role="menuitemcheckbox"], [role="group"]')));
        await closeList(page);
      }
      const missing = found.filter(name => !covered.has(name));
      console.log(`tray: ${found.join(" ")}`);
      if (missing.length) throw new Error(`tray controls without a case: ${missing.join(", ")}`);
    });

    // The image every picture tool needs: chosen through the real file chooser.
    await check("tool", "image", async () => {
      const base = await here();
      await addImage();
      await expect.poll(async () => (await sig()).image).toBe(base.marks.image + 1);
      await undoTo(base);
      await expect.poll(async () => (await sig()).image).toBe(base.marks.image);
      await tray.locator("[data-glass-redo]").click();
      await expect.poll(async () => (await sig()).image).toBe(base.marks.image + 1);
      await notStuck();
    });

    // 2. Each tool alone.
    for (const name of toolNames) await check("tool", name, () => roundTrip(name).then(() => {}));
    await check("tool", "select", async () => {
      await pick("select");
      const base = await sig();
      await clickIn(para("a"));
      await page.waitForTimeout(150);
      if (total(await sig()) !== total(base)) throw new Error("a Select click made a mark");
      await notStuck();
    });
    await check("tool", "eraser", async () => {
      const base = await here();
      await tools.pen();
      await expect.poll(async () => (await sig()).ink).toBe(base.marks.ink + 1);
      await pick("eraser");
      const whole = page.locator('[data-ink-eraser="stroke"]');
      if (await whole.count()) await whole.click();
      await line("a", 0.5, 0.1, 0.6);
      await expect.poll(async () => (await sig()).ink, { message: "the eraser rubs the stroke out" }).toBe(base.marks.ink);
      await tray.locator("[data-glass-undo]").click();
      await expect.poll(async () => (await sig()).ink, { message: "Undo brings the erased stroke back" }).toBe(base.marks.ink + 1);
      await undoTo(base);
      await notStuck();
    });
    await check("tool", "media", async () => {
      // Media opens its menu with Timeline and attach; Escape closes it and gives focus back to the button.
      const button = tray.locator("[data-glass-media]");
      await button.click();
      const menu = page.locator("[data-glass-media-menu]");
      await expect(menu.locator('[data-glass-tool="timeline"]')).toBeVisible();
      await expect(menu.locator('[data-glass-tool="attach"]')).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();
      await notStuck();
    });
    await check("tool", "timeline", async () => {
      const base = await here();
      await tray.locator("[data-glass-media]").click();
      await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
      await expect.poll(async () => (await sig()).timeline).toBe(base.marks.timeline + 1);
      await undoTo(base);
      await notStuck();
    });
    await check("tool", "trace", async () => {
      await useTool(page, '[data-glass-tool="trace"]');
      await expect(page.locator('[data-glass-palette="trace"]')).toBeVisible();
      await notStuck();
    });
    await check("tool", "measure", async () => {
      await pick("measure");
      await expect(page.locator('[data-glass-palette="measure"]')).toBeVisible();
      await page.locator('[data-measure-mode="line"]').click();
      await expect(page.locator('[data-measure-mode="line"]')).toHaveAttribute("aria-pressed", "true");
      await notStuck();
    });
    await check("tool", "compare", async () => {
      await useTool(page, "[data-glass-compare]");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await notStuck();
    });
    await check("tool", "grid", async () => {
      await expect(await findTool(page, "[data-glass-grid]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(toolList(page)).toHaveCount(0);
      await expect(tray.locator("[data-glass-page]")).toBeFocused();
      await notStuck();
    });
    await check("tool", "tiles", async () => {
      await useTool(page, "[data-glass-tiles]");
      await expect(page.locator(".glass-tile").first()).toBeVisible();
      await findTool(page, toolSelector("tile"));
      await closeList(page);
      await useTool(page, "[data-glass-tiles]");
      await expect(page.locator(".glass-tile")).toHaveCount(0);
      await notStuck();
    });
    await check("tool", "smart ink (automatic + pen underline)", async () => {
      const base = await here();
      await smartInk("auto");
      await arm("ink");
      await inkReady("a");
      await line("a", 0.85);
      await expect(page.locator("[data-glass-gesture]")).toBeVisible();
      await smartInk("off");
      await undoTo(base);
      await notStuck();
    });
    await check("tool", "ask here", async () => {
      await page.mouse.move(...Object.values(await box(para("b"))).slice(0, 2).map(value => value + 20));
      await useTool(page, "[data-glass-ask-here]");
      await expect(page.locator("[data-glass-prompt], .glass-prompt, [role=dialog]").first()).toBeVisible();
      await notStuck();
    });
    await check("tool", "ask (no agent: setup hint + agent settings)", async () => {
      const ask = await findTool(page, "[data-glass-ask]"), preferences = page.getByRole("dialog", { name: t("Preferences"), exact: true });
      await expect(ask).toHaveAttribute("data-glass-ask-setup", "true");
      await ask.click();
      await expect(page.getByText(t("Connect an AI agent first: Ask opens its settings."))).toBeVisible();
      await expect(preferences.getByRole("group", { name: t("Local agent"), exact: true })).toBeInViewport();
      await preferences.getByRole("button", { name: t("Done"), exact: true }).click();
      await expect(preferences).toHaveCount(0);
      await notStuck();
    });
    await check("tool", "study it up", async () => {
      const base = await sig();
      const drafts = page.locator("[data-glass-draft]");
      const before = await drafts.count();
      await useTool(page, "[data-glass-study-up]");
      await expect(page.getByText(/Study it up added \d+ drafts/)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => drafts.count(), { timeout: 15_000 }).toBeGreaterThan(before);
      // One Undo takes the whole run back.
      await tray.locator("[data-glass-undo]").click();
      await expect.poll(() => drafts.count(), { timeout: 15_000 }).toBe(before);
      expect(total(await sig())).toBe(total(base));
      await notStuck();
    });
    await check("tool", "find online (asks first, Escape sends nothing)", async () => {
      const base = await sig();
      await useTool(page, "[data-glass-study-find]");
      await expect(page.locator("[data-study-find]")).toBeVisible({ timeout: 15_000 });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-study-find]")).toHaveCount(0);
      // Back to the arrow that was pressed to get here.
      await expect(tray.locator('[data-glass-more="ask"]')).toBeFocused();
      expect(total(await sig())).toBe(total(base));
      await notStuck();
    });
    await check("tool", "history scrub", async () => {
      await useTool(page, "[data-glass-scrub-open]");
      await expect(page.locator("[data-glass-scrub], .glass-scrub").first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-glass-scrub], .glass-scrub")).toHaveCount(0);
      await notStuck();
    });
    await check("tool", "hide labels", async () => {
      for (const on of [true, false]) {
        await useTool(page, "[data-labels-hide]");
        await expectSwitch(page, "[data-labels-hide]", on);
      }
      await notStuck();
    });
    await check("tool", "exam", async () => {
      await tray.locator("[data-exam-toggle]").click();
      await expect(page.locator("[data-exam-panel]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-exam-panel]")).toHaveCount(0);
      await notStuck();
    });
    await check("tool", "help", async () => {
      const help = tray.locator("[data-help]").first();
      await help.click();
      await expect(page.locator("[data-help-pop]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-help-pop]")).toHaveCount(0);
      await expect(help).toBeFocused();
      await notStuck();
    });
    await check("tool", "undo/redo", async () => {
      const base = await here();
      // A sticker is one history step; a sticky note with text is two (the note, then its words).
      await tools.sticker();
      await settle();
      await expect.poll(async () => (await sig()).sticker).toBe(base.marks.sticker + 1);
      await tray.locator("[data-glass-undo]").click();
      await expect.poll(async () => (await sig()).sticker, { message: "Undo removes the sticker" }).toBe(base.marks.sticker);
      await tray.locator("[data-glass-redo]").click();
      await expect.poll(async () => (await sig()).sticker, { message: "Redo brings it back" }).toBe(base.marks.sticker + 1);
      await undoTo(base);
      await notStuck();
    });
    await check("tool", "trash", async () => {
      const base = await sig();
      await tools.sticker();
      await settle();
      await expect.poll(async () => (await sig()).sticker).toBe(base.sticker + 1);
      // The delete button shows on the selected sticker only.
      await pick("select");
      const sticker = page.locator(".glass-sticker").last();
      await sticker.click();
      await sticker.locator("[data-sticker-delete]").click();
      await expect.poll(async () => (await sig()).sticker).toBe(base.sticker);
      await tray.locator("[data-glass-trash]").click();
      await expect(page.locator(".glass-trash")).toBeVisible();
      await expect(page.locator(".glass-trash")).toContainText(/star|sticker/i);
      await tray.locator("[data-glass-trash]").click();
      await notStuck();
    });
    await check("tool", "merge ink", async () => {
      const base = await here();
      await tools.pen();
      await settle();
      await arm("ink");
      await page.locator("[data-glass-merge-ink]").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await undoTo(base);
      await notStuck();
    });
  }

  // 3. Pairs: a mode toggle A, then tool B's simplest action. Four parts keep each CI step short.
  const layerRow = name => ({ pen: "ink", highlighter: "ink", card: "cards", label: "media", cutout: "media" })[name] ?? "notes";
  const layerButton = (row, verb) => rail.locator(`li.glass-layer-row[data-glass-layer-row="${row}"]`).getByRole("button", { name: new RegExp(`^${verb} `) });
  const toggles = {
    "pairs-1": {
      "smart ink automatic": { on: () => smartInk("auto"), off: () => smartInk("off") },
      "highlighter armed": { on: () => pick("highlighter"), off: () => pick("select") },
    },
    "pairs-2": { "layer hidden": { layer: "Hide", undo: "Show" }, "layer locked": { layer: "Lock", undo: "Unlock" } },
    "pairs-3": {
      "panel closed": { on: () => page.getByRole("button", { name: t("切换侧栏"), exact: true }).first().click(), off: () => page.getByRole("button", { name: t("切换侧栏"), exact: true }).first().click() },
      "fold on": { on: () => page.keyboard.press("Control+Shift+H"), off: () => page.keyboard.press("Control+Shift+H"), glassOff: true },
    },
    "pairs-4": {
      "preset clean": { on: () => page.keyboard.press("Control+Alt+1"), off: () => page.getByTestId("page-only-toggle").click(), glassOff: true },
      "preset study": { on: () => page.keyboard.press("Control+Alt+2"), off: () => page.keyboard.press("Control+Alt+3"), glassOff: true },
      "preset annotate": { on: () => page.keyboard.press("Control+Alt+3"), off: async () => {} },
    },
  };
  // A layer switch is a step of its own: it is stored before a case counts the steps it adds.
  const switchLayer = async button => {
    const { undoDepth } = await journal();
    await button.click();
    await expect.poll(async () => (await journal()).undoDepth, { ...stored, message: "the layer switch is stored as a step" }).toBe(undoDepth + 1);
  };
  // A layer row exists only while it holds a mark: one fixture per layer, away from where the tools click.
  if (runs("pairs-2")) {
    await pick("sticker");
    await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
    await clickIn(rich.getByRole("heading", { name: "Toolbar combos", exact: true }), 0.97);
    const cell = await box(rich.getByRole("cell", { name: "Ketamine", exact: true }));
    await tray.locator('[data-glass-tool="ink"]').click();
    await drag({ x: cell.x + 10, y: cell.y + cell.height / 2 }, { x: cell.x + cell.width - 10, y: cell.y + cell.height / 2 });
    await settle();
    await tools.card();
    await settle();
    for (const row of ["ink", "notes", "media", "cards"]) await expect(rail.locator(`li.glass-layer-row[data-glass-layer-row="${row}"]`)).toBeVisible();
  }
  for (const [group, entries] of Object.entries(toggles)) {
    if (!runs(group)) continue;
    for (const [toggleName, toggle] of Object.entries(entries)) {
      for (const name of toolNames) {
        await check("pair", `${toggleName} + ${name}`, async () => {
          if (toggle.layer) {
            const row = layerRow(name);
            const count = () => rail.locator(`li.glass-layer-row[data-glass-layer-row="${row}"] small`).textContent().then(text => Number(text) || 0);
            const marks = await count();
            if (toggle.layer === "Lock") await openLayerMore(rail.locator(`li.glass-layer-row[data-glass-layer-row="${row}"]`));
            await switchLayer(layerButton(row, toggle.layer));
            try {
              // A hidden or locked layer may refuse the mark; it must never take one the page does not show.
              if (await roundTrip(name, { allowRefuse: true }) === "refused") expect(await count(), "no invisible mark on the layer").toBe(marks);
              // Adding to a hidden layer shows it again, and the Undo ending the round trip hides it with the mark. A label needs a picture to pin to, so with Media hidden it lands elsewhere.
              else if (toggle.layer === "Hide" && name !== "label") await expect(layerButton(row, "Show")).toBeVisible();
            } finally {
              const back = layerButton(row, toggle.undo);
              if (toggle.layer === "Lock" || await back.count()) await switchLayer(back);
            }
            return;
          }
          const held = total(await sig());
          await toggle.on();
          try {
            if (toggle.glassOff) {
              await expect(tray, "the pencil case steps aside while this mode hides the glass").toBeHidden();
              await toggle.off();
              await expect(tray).toBeVisible();
              await expect.poll(async () => total(await sig()), { message: "the marks come back with the glass" }).toBe(held);
              await roundTrip(name);
            } else await roundTrip(name);
          } finally {
            if (!toggle.glassOff) await toggle.off();
          }
          await glass(true);
        });
      }
    }
  }

  // Solo on another layer hides Cards too: Add card refuses with the solo reason, never saves a card nobody sees.
  if (runs("pairs-2")) await check("pair", "other layer solo + card", async () => {
    const cards = () => rail.locator('li.glass-layer-row[data-glass-layer-row="cards"] small').textContent().then(text => Number(text) || 0);
    const marks = await cards();
    const inkEye = rail.locator('li.glass-layer-row[data-glass-layer-row="ink"] .glass-layer-eye');
    await inkEye.click({ modifiers: ["Alt"] });
    try {
      await expect(inkEye).toHaveAttribute("data-solo", "true");
      await tray.locator('[data-glass-tool="card"]').focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(t("Another layer is shown alone. Alt-click its eye to show AI cards."))).toBeVisible();
      await expect(page.getByRole("dialog", { name: t("New card") })).toHaveCount(0);
      expect(await cards(), "no invisible card on the Cards layer").toBe(marks);
    } finally { await inkEye.click({ modifiers: ["Alt"] }); }
  });

  // 4. Study flows end to end: a card, a quiz, Mimic exam, Quick review, Test me, Exam, Fold.
  if (runs("study")) {
    const cards = page.getByRole("complementary", { name: t("学习卡片"), exact: true });
    const save = cards.getByRole("button", { name: t("保存选中卡片"), exact: true });
    const kept = cards.locator("[data-card-remove]");
    // Escape closes the panel, so every case opens it again; a case left in the draft form cancels it.
    // Mimic exam runs before Generate questions: both draft from the same sentences and the panel skips duplicates.
    const openCards = async () => {
      if (await cards.isVisible()) {
        if (await save.isVisible()) await cards.getByRole("button", { name: t("取消"), exact: true }).click();
        return;
      }
      await openView(page, "study");
      await page.locator("[data-open-cards]").click();
      await expect(cards).toBeVisible();
    };
    await check("study", "New card", async () => {
      await openCards();
      await cards.locator("[data-new-card]").click();
      await cards.getByRole("textbox", { name: t("问题"), exact: true }).fill("What is kerma?");
      await cards.getByRole("textbox", { name: t("答案"), exact: true }).fill("Energy per unit mass");
      await save.click();
      await expect(kept).toHaveCount(1);
      await expect(cards).toContainText("What is kerma?");
    });
    await check("study", "Mimic exam", async () => {
      await openCards();
      const before = await kept.count();
      const ids = await kept.evaluateAll(buttons => buttons.map(button => button.dataset.cardRemove));
      await cards.locator("[data-mimic-exam]").click();
      await cards.locator(".mimic-exam-form textarea").fill("1. What is kerma?\nA) Energy per unit mass\nB) A unit of time\n2. What is the normal GFR?\nA) 120 mL per minute\nB) 12 mL per minute");
      await cards.getByRole("button", { name: t("Build mimic exam"), exact: true }).click();
      await expect(save).toBeVisible();
      await save.click();
      await expect.poll(() => kept.count(), { message: "the mimic exam lands in the deck" }).toBeGreaterThan(before);
      // Delete takes them back; Generate questions skips sentences a kept card already covers.
      const added = (await kept.evaluateAll(buttons => buttons.map(button => button.dataset.cardRemove))).filter(id => !ids.includes(id));
      for (const id of added) {
        const button = cards.locator(`[data-card-remove="${id}"]`);
        await expect(button).toBeEnabled();
        await button.dispatchEvent("click");
        await expect(button).toHaveCount(0);
      }
      await expect.poll(() => kept.count(), { message: "Delete takes the mimic cards back" }).toBe(before);
    });
    await check("study", "Generate questions (quiz)", async () => {
      await openCards();
      const before = await kept.count();
      await cards.locator("[data-generate-questions]").click();
      await expect(save).toBeVisible();
      await save.click();
      await expect.poll(() => kept.count(), { message: "the quiz questions land in the deck" }).toBeGreaterThan(before);
    });
    await check("study", "Make cards from highlights and notes", async () => {
      await openCards();
      await cards.getByRole("button", { name: t("从高亮和笔记生成卡片"), exact: true }).click();
      // No highlights on this page: the panel says so instead of drafting.
      await expect(save.or(cards.getByRole("status")).first()).toBeVisible();
      await cards.getByRole("button", { name: t("取消"), exact: true }).click();
      await expect(cards.locator("[data-new-card]")).toBeVisible();
    });
    await check("study", "Quick review", async () => {
      await openCards();
      const quick = cards.getByRole("button", { name: t("Quick review"), exact: true });
      await quick.click();
      await expect(cards.locator("[data-quick-review-item]").first()).toBeVisible();
      await quick.click();
      await expect(cards.locator("[data-quick-review-item]")).toHaveCount(0);
    });
    await check("study", "Test me", async () => {
      await openCards();
      const study = page.getByRole("complementary", { name: t("考考我"), exact: true });
      await cards.getByRole("button", { name: t("考考我"), exact: true }).click();
      await expect(study).toBeVisible();
      await study.getByRole("button", { name: t("Show answer"), exact: true }).click();
      await study.getByRole("button", { name: /^3 · / }).click();
      await study.getByRole("button", { name: t("Back to cards"), exact: true }).click();
      await expect(cards).toBeVisible();
    });
    // A Glass review prompt keeps its own schedule on the page: it is in neither the Study cards deck nor the Review total.
    await check("study", "Glass Card review prompt reviews on the page", async () => {
      await glass(true);
      await tools.card();
      const prompt = page.locator("[data-review-prompt]").last();
      await expect(prompt.locator(".glass-prompt-question")).toHaveText("What is kerma?");
      // The fixture image sits over the prompt's left edge, so the keyboard opens the answer.
      await prompt.locator(".glass-card-ask").focus();
      await page.keyboard.press("Enter");
      await expect(prompt.locator(".glass-card-ask[aria-expanded=\"true\"]"), "the answer opens").toHaveCount(1);
    });
    await check("study", "Exam end to end", async () => {
      await settle();
      await glass(true);
      await tray.locator("[data-exam-toggle]").click();
      const exam = page.locator("[data-exam-panel]");
      await expect(exam).toBeVisible();
      const all = exam.locator("[data-exam-show-all]");
      if (await all.count()) await all.click();
      await exam.focus();
      await expect(page.locator("button.glass-exam-blank").first()).toBeVisible();
      await page.keyboard.press("Space");
      await expect(exam.locator("[data-exam-answer]")).toBeVisible();
      await page.keyboard.press("3");
      await page.keyboard.press("Escape");
      await expect(page.locator(".glass-exam-blank")).toHaveCount(0);
      await notStuck();
    });
    await check("study", "Fold on and off", async () => {
      const fold = page.locator(".fold-toggle");
      await openView(page, "study");
      await fold.click();
      await expect(fold).toHaveAttribute("aria-pressed", "true");
      await fold.click();
      await expect(fold).toHaveAttribute("aria-pressed", "false");
      await closeView(page, "study");
      // By key, Glass was on when Fold opened, so Fold must hand it back when it closes.
      await glass(true);
      await page.keyboard.press("Control+Shift+H");
      await expect(tray).toBeHidden();
      await page.keyboard.press("Control+Shift+H");
      await expect(tray).toBeVisible();
      await glass(true);
      await notStuck();
    });
  }
} finally {
  await closeElectron(app).catch(() => {});
}

const failed = results.filter(result => !result.ok), xfail = results.filter(result => result.known);
const grid = ["| group | case | result | ms | detail |", "| --- | --- | --- | --- | --- |",
  ...results.map(result => `| ${result.group} | ${result.id} | ${result.ok ? (result.known ? "known" : "pass") : "FAIL"} | ${result.ms} | ${result.detail.replace(/\|/g, "\\|")} |`)].join("\n");
if (process.env.TOOLBAR_COMBOS_REPORT) await writeFile(process.env.TOOLBAR_COMBOS_REPORT, `${grid}\n`, "utf8");
console.log(`\n${results.length} cases: ${results.length - failed.length - xfail.length} pass, ${xfail.length} known, ${failed.length} fail`);
if (failed.length) {
  for (const result of failed) console.log(`FAIL ${result.group} ${result.id}: ${result.detail}`);
  process.exit(1);
}
console.log("PASS: every Glass tool alone, paired with every mode toggle, and the study flows");
