// Highlight colours in Learning mode: a preset is one click (or one number key) away, a custom colour comes from the picker,
// undo and redo bring the colour back, and both the marks and the recent swatches survive a restart.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { highlightPresets } from "../shared/highlight-colours.mjs";
import { highlightFill } from "../src/highlight-style.ts";
import { builtInThemes } from "../src/themes.ts";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-highlight-colours-"));
const vault = path.join(home, "vault"), file = path.join(vault, "colours.md");
const first = "Recall the answer before looking it up.";
const second = "Leave a day before your next review.";
const third = "A good question asks for one idea, not a list.";
const text = `# Colours\n\n${first}\n\n${second}\n\n${third}\n`;
await mkdir(vault);
await writeFile(file, text, "utf8");
const record = { id: "fixture", path: file, name: "colours.md", content: text, savedContent: text, diskHash: createHash("sha256").update(text).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const journal = path.join(vault, ".omarkie", "store.jsonl");
const CUSTOM = "#12ab9f";

async function session(steps) {
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  try {
    const page = await app.firstWindow(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    const sheets = page.getByRole("region", { name: "Layers", exact: true });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
    await expect(rich.getByRole("heading", { name: "Colours", exact: true })).toBeVisible();
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    // A restart may bring Learning mode back on by itself; turn it on only when it is off.
    if (process.platform === "linux") {
      await page.getByRole("button", { name: "Display", exact: true }).click();
      const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
      if (await item.getAttribute("aria-checked") === "true") await page.keyboard.press("Escape");
      else await item.click();
    } else {
      const toggle = page.getByRole("button", { name: "Learning mode", exact: true });
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
    }
    await expect(sheets).toBeVisible();
    await steps({ app, page, rich, sheets });
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
}
// A computed CSS colour as [r, g, b] in 0-255 and alpha in 0-1: rgb()/rgba() or color(srgb …).
function colour(value) {
  const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(value);
  if (srgb) return [...srgb.slice(1, 4).map(part => Number(part) * 255), srgb[4] === undefined ? 1 : Number(srgb[4])];
  const legacy = /^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:[,/] ?([\d.]+))?\)$/.exec(value);
  assert.ok(legacy, `unparsed colour ${value}`);
  return [...legacy.slice(1, 4).map(Number), legacy[4] === undefined ? 1 : Number(legacy[4])];
}
const channel = value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const painted = (page, name) => page.evaluate(name => [...(CSS.highlights.get(name) ?? [])].map(range => range.toString()), name);
const journalColours = async () => (await readFile(journal, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line))
  .flatMap(row => [row, row.item, row.entry].filter(Boolean)).filter(entry => entry.type === "mark").map(entry => entry.colour);

await session(async ({ page, rich, sheets }) => {
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  const select = async words => {
    await rich.getByText(words, { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible();
  };
  // Eight presets in the selection bar; the picker's code is not loaded until it opens.
  await select(first);
  const swatches = actions.getByRole("group", { name: "Highlight", exact: true });
  await expect(swatches.getByRole("button", { name: /^Highlight: / })).toHaveCount(8);
  assert.equal(await page.locator(".react-colorful").count(), 0);
  // Yellow in one click.
  await swatches.getByRole("button", { name: "Highlight: yellow", exact: true }).click();
  await expect.poll(() => painted(page, "study-yellow")).toEqual([first]);
  // Green by its number key.
  await select(second);
  await page.keyboard.press("4");
  await expect.poll(() => painted(page, "study-green")).toEqual([second]);
  // A custom colour: open the picker, type a hex, apply.
  await select(third);
  await actions.getByRole("button", { name: "Custom highlight colour", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Custom highlight colour", exact: true });
  await expect(picker.locator(".react-colorful")).toBeVisible();
  const hex = picker.getByRole("textbox");
  await hex.fill("12AB9Z");
  await expect(picker.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
  await hex.fill("12AB9F");
  await picker.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => painted(page, "study-c12ab9f")).toEqual([third]);
  const fill = await page.evaluate(() => [...document.querySelectorAll("style[data-highlight-colours]")].flatMap(style => [...style.sheet.cssRules].map(rule => rule.cssText)).find(rule => rule.includes("study-c12ab9f")));
  assert.match(fill, /#12ab9f/i);
  await expect.poll(journalColours).toEqual(["yellow", "green", CUSTOM]);
  // Undo takes the custom mark away; redo brings it back in the same colour.
  await sheets.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => painted(page, "study-c12ab9f")).toEqual([]);
  await sheets.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => painted(page, "study-c12ab9f")).toEqual([third]);
  assert.deepEqual(await painted(page, "study-yellow"), [first]);
  assert.deepEqual(await painted(page, "study-green"), [second]);
});

// Preferences keep the recent swatch; the journal keeps the marks' colours.
const preferencesFile = async () => {
  for (const entry of await readdir(home, { recursive: true })) if (path.basename(entry) === "preferences.json") return path.join(home, entry);
  throw new Error("no preferences.json");
};
assert.deepEqual(JSON.parse(await readFile(await preferencesFile(), "utf8")).highlightSwatches, [CUSTOM]);

await session(async ({ page, rich }) => {
  await expect.poll(() => painted(page, "study-c12ab9f")).toEqual([third]);
  assert.deepEqual(await painted(page, "study-yellow"), [first]);
  assert.deepEqual(await painted(page, "study-green"), [second]);
  // The recent swatch is one click away in the picker after a restart.
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  await rich.getByText(first, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  await actions.getByRole("button", { name: "Custom highlight colour", exact: true }).click();
  const recent = page.getByRole("group", { name: "Recent colours", exact: true });
  await expect(recent.getByRole("button", { name: `Highlight: ${CUSTOM}`, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // Every built-in theme, switched the way another window switches it: each preset fill as the page computes it
  // keeps the ink at WCAG AA (4.5:1) and still shows on the paper.
  const fills = highlightPresets.map(preset => highlightFill(preset.id));
  const measured = [];
  for (const theme of builtInThemes) {
    await page.evaluate(id => dispatchEvent(new StorageEvent("storage", { key: "omarkie-theme", newValue: id })), theme.id);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme.id);
    measured.push({ id: theme.id, ...await page.evaluate(fills => {
      const sheet = document.createElement("div");
      sheet.style.cssText = "position:fixed;background:var(--paper);color:var(--ink)";
      document.body.append(sheet);
      const probes = fills.map(fill => { const probe = sheet.appendChild(document.createElement("span")); probe.style.background = fill; return probe; });
      const result = { dark: document.documentElement.dataset.appearance === "dark", paper: getComputedStyle(sheet).backgroundColor, ink: getComputedStyle(sheet).color, fills: probes.map(probe => getComputedStyle(probe).backgroundColor) };
      sheet.remove();
      return result;
    }, fills) });
  }
  assert.ok(measured.filter(item => item.dark).length >= 3 && measured.filter(item => !item.dark).length >= 3, `themes: ${measured.map(item => item.id)}`);
  for (const item of measured) {
    const paper = colour(item.paper), ink = colour(item.ink);
    assert.equal(paper[3], 1, `${item.id}: opaque paper ${item.paper}`);
    item.fills.forEach((computed, index) => {
      const [r, g, b, alpha] = colour(computed), fill = [r, g, b].map((value, at) => value * alpha + paper[at] * (1 - alpha));
      const label = `${highlightPresets[index].id} on ${item.id} (${computed})`;
      assert.ok(alpha > 0, `${label}: painted`);
      assert.ok(contrast(ink, fill) >= 4.5, `${label}: text contrast ${contrast(ink, fill).toFixed(2)}`);
      // Shows on the page: lighter or darker, or clearly another colour (yellow on cream differs in blue, not in light).
      const distance = Math.hypot(...fill.map((value, at) => value - paper[at]));
      assert.ok(contrast(fill, paper) >= 1.15 || distance >= 40, `${label}: the mark shows on the page (${distance.toFixed(0)})`);
    });
  }
});
console.log("highlight colours: presets, custom picker, undo/redo and restart keep colours");
