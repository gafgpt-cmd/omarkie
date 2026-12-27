// Hostile Markdown never freezes the window: each large pathological input opens like a person would
// (file argument), the window keeps answering while it loads, and a keystroke lands within 2 s.
// Notes that would freeze a view open as plain source with a notice; the person can still ask for the rich view.
// A busy computer then opens a harmless large note in the view a quiet one gives it, and a hostile note just as responsively.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { inputs } from "./markdown-pathological-inputs.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-markdown-guard-"));
const latencyMs = 2000;
const editor = ".document-editor:not([hidden])";
// The small inputs (a NUL byte, a few lines) never reach the probe; every other one does.
const hostile = Object.keys(inputs).filter(name => inputs[name].length > 8_000);
const wordy = Array.from({ length: 2_000 }, (_, index) => `word${index}`).join(" ");
const notes = {
  ...Object.fromEntries(hostile.map(name => [name, inputs[name]])),
  // Nested a little too deep to render safely, small enough that the rich view still opens on request.
  "guarded but renderable": `${wordy} ${"*".repeat(400)}deep${"*".repeat(400)}\n`,
  "ordinary long paragraph": `# Long\n\n${wordy}\n`,
};
const paragraph = length => Array.from({ length }, (_, index) => `word${index}`).join(" ");
const busyNotes = {
  // The window itself once read this one, in the rich view's model and again on every keystroke.
  "repeated embeds": "![[](".repeat(50_000),
  // No paragraph here is large enough to be refused alone.
  "many hostile paragraphs": `${"![> ".repeat(1_975)}\n\n`.repeat(120),
  "large harmless paragraph": `# Study notes\n\n${paragraph(7_000)}\n`,
  // Over the rich view's size limit: source on every computer, without the freeze notice.
  "oversized harmless paragraph": `# Study notes\n\n${paragraph(38_000)}\n`,
};
const all = { ...notes, ...busyNotes };
const only = process.env.OMARKIE_GUARD_INPUTS?.split(",");

let app, page, errors;
async function launch(profile) {
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: path.join(directory, profile), OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [root, ...headlessArguments], env }); page = await app.firstWindow(); errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await fullSize(app, page);
}
await launch("profile");

// The window runs four times slower, and the worker that judges large notes sees every read take a hundred times as long.
// The page's script policy lets no worker import a blob, so the clock goes into the worker's own source.
async function slowDown() {
  await page.evaluate(() => {
    const Real = window.Blob;
    window.Blob = class extends Real {
      constructor(parts = [], options) {
        const worker = parts.some(part => typeof part === "string" && part.includes("revokeObjectURL"));
        if (worker) window.slowedJudge = true;
        super(worker ? ["{ const now = performance.now.bind(performance); performance.now = () => now() * 100; }", ...parts] : parts, options);
      }
    };
  });
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

// Opened from the file manager while the app runs: the desktop shell hands the path to the open window.
async function open(name) {
  const file = path.join(directory, `${Object.keys(all).indexOf(name)}-${name.replace(/\W+/g, "-")}.md`);
  await writeFile(file, all[name]);
  const before = await page.locator(".document-editor").count();
  await app.evaluate(({ app }, argv) => app.emit("second-instance", {}, argv, process.cwd()), [process.execPath, root, file]);
  return before;
}

// Round trips to the page while the note opens: a frozen renderer shows up as one long gap. A freeze can also start just
// after the look that finds the editor, so the first click, which waits it out, counts too.
async function longestStall(before) {
  let worst = 0;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const started = Date.now();
    const done = await page.evaluate(([scope, before]) => {
      const all = document.querySelectorAll(".document-editor");
      return all.length > before && !all[all.length - 1].hidden && !!document.querySelector(`${scope} .cm-content, ${scope} .rich-document > *`);
    }, [editor, before]);
    worst = Math.max(worst, Date.now() - started);
    if (done) {
      const clicked = Date.now();
      await page.locator(`${editor} .cm-content:visible, ${editor} .rich-document:visible`).first().click({ position: { x: 5, y: 5 } });
      return Math.max(worst, Date.now() - clicked);
    }
    await page.waitForTimeout(50);
  }
  throw new Error("editor did not open");
}

async function typingLatency() {
  const started = Date.now();
  await page.keyboard.press("Z");
  await page.waitForFunction(scope => document.querySelector(`${scope} .cm-content:not([hidden]), ${scope} .rich-scroller:not([hidden]) .rich-document`)?.textContent.includes("Z"), editor, { polling: 20, timeout: 60_000 });
  return Date.now() - started;
}

const results = {};
try {
  for (const name of Object.keys(notes).filter(name => !only || only.includes(name))) {
    const before = await open(name), failures = errors.length;
    const stall = await longestStall(before);
    const banner = page.locator(`${editor} .markdown-guard-banner`);
    if (name === "ordinary long paragraph") {
      await expect(page.locator(`${editor} .rich-document`)).toContainText("word1999");
      assert.equal(await banner.count(), 0, "an ordinary long paragraph opens in the rich view");
    }
    if (name === "emph openers then closers" || name === "guarded but renderable") {
      await expect(banner).toContainText("could freeze the editor, so it opens as plain text");
      await expect(page.locator(`${editor} .cm-content`)).toBeVisible();
      assert.equal(await page.locator(`${editor} .cm-content [class^="ͼ"]`).count(), 0, "guarded source view has no highlighting");
    }
    const guarded = await banner.isVisible(), typed = await typingLatency();
    if (name === "guarded but renderable") {
      await banner.getByRole("button", { name: "Try rich view anyway" }).click();
      await expect(banner).toHaveCount(0);
      await expect(page.locator(`${editor} .rich-scroller`)).toBeVisible();
      await expect(page.locator(`${editor} .rich-document`)).toContainText("deep");
    }
    results[name] = { guarded, stall, typed };
    console.log(JSON.stringify({ name, guarded, stall, typed }));
    assert.ok(stall < latencyMs, `${name}: window stalled ${stall} ms while opening`);
    assert.ok(typed < latencyMs, `${name}: keystroke took ${typed} ms`);
    assert.deepEqual(errors.slice(failures), [], `${name}: renderer errors`);
  }
  if (!only) {
    // A clean note another app rewrites with hostile Markdown reloads from disk into the guarded plain source.
    const file = path.join(directory, "reloaded.md"), banner = page.locator(`${editor} .markdown-guard-banner`);
    await writeFile(file, "# Reloaded\n\nA short note.\n");
    const before = await page.locator(".document-editor").count(), failures = errors.length;
    await app.evaluate(({ app }, argv) => app.emit("second-instance", {}, argv, process.cwd()), [process.execPath, root, file]);
    await longestStall(before);
    await expect(page.locator(`${editor} .rich-document`)).toContainText("A short note.");
    assert.equal(await banner.count(), 0, "a short note opens in the rich view");
    // A large but harmless rewrite reloads straight into the rich view: the notice never shows, not even briefly.
    await page.evaluate(scope => {
      window.guardBannerSeen = false;
      new MutationObserver(() => { if (document.querySelector(`${scope} .markdown-guard-banner`)) window.guardBannerSeen = true; }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    }, editor);
    await writeFile(file, `# Reloaded\n\n${wordy} cleanreload\n`);
    await expect(page.locator(`${editor} .rich-document`)).toContainText("cleanreload", { timeout: 15_000 });
    await expect(page.locator(`${editor} .rich-scroller`)).toBeVisible();
    assert.equal(await page.evaluate(() => window.guardBannerSeen), false, "a large harmless reload never shows the freeze notice");
    // Keys pressed while the incoming text is being judged never land on the text it replaces.
    await page.locator(`${editor} .rich-document`).click({ position: { x: 5, y: 5 } });
    const locked = page.evaluate(scope => new Promise(resolve => {
      const check = () => document.querySelector(`${scope} .rich-document`)?.getAttribute("aria-readonly") === "true" && resolve(true);
      new MutationObserver(check).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-readonly"] });
      setTimeout(() => resolve(false), 15_000);
    }), editor);
    await writeFile(file, inputs["emph openers then closers"]);
    assert.equal(await locked, true, "the editor locks while a reload is judged");
    await page.keyboard.type("QQQ");
    await expect(banner).toContainText("could freeze the editor, so it opens as plain text", { timeout: 15_000 });
    await expect(page.locator(`${editor} .cm-content`)).toBeVisible();
    assert.equal(await page.locator(`${editor} .cm-content`).evaluate(content => content.textContent.includes("QQQ") || content.textContent.includes("cleanreload")), false, "keys pressed during the reload were dropped and the disk text replaced the old one");
    assert.equal(await page.locator(`${editor} .cm-content [class^="ͼ"]`).count(), 0, "reloaded guarded source view has no highlighting");
    const typed = await typingLatency();
    console.log(JSON.stringify({ name: "reloaded from disk", typed }));
    assert.ok(typed < latencyMs, `reloaded from disk: keystroke took ${typed} ms`);
    assert.deepEqual(errors.slice(failures), [], "reloaded from disk: renderer errors");
  }
  const busy = Object.keys(busyNotes).filter(name => !only || only.includes(name));
  if (busy.length) { await app.close(); await launch("busy-profile"); await slowDown(); }
  for (const name of busy) {
    const stall = await longestStall(await open(name)), typed = await typingLatency();
    const banner = page.locator(`${editor} .markdown-guard-banner`), guarded = await banner.isVisible(), rich = await page.locator(`${editor} .rich-scroller`).isVisible();
    results[name] = { guarded, stall, typed };
    console.log(JSON.stringify({ name: `busy computer: ${name}`, guarded, rich, stall, typed }));
    assert.deepEqual({ guarded, rich }, { guarded: ["repeated embeds", "many hostile paragraphs"].includes(name), rich: name === "large harmless paragraph" }, `busy computer: ${name}: the view a quiet computer gives`);
    assert.ok(stall < latencyMs, `busy computer: ${name}: window stalled ${stall} ms while opening`);
    assert.ok(typed < latencyMs, `busy computer: ${name}: keystroke took ${typed} ms`);
    assert.deepEqual(errors, [], `busy computer: ${name}: renderer errors`);
    assert.equal(await page.evaluate(() => window.slowedJudge), true, "the slow clock reached the worker that judges large notes");
  }
} catch (error) {
  await page.screenshot({ path: path.join(directory, "failure.png") });
  console.error("screenshot:", path.join(directory, "failure.png"));
  throw error;
} finally { await app.close(); }
assert.ok(Object.keys(results).length > 0, "no notes matched OMARKIE_GUARD_INPUTS");
console.log("PASS: every hostile note opened responsively");
