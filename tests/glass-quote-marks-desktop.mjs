import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// L2: an agent's highlight, cover and link sit on the exact words they quote; the reader reveals, follows and removes them.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-quotes-")));
const vault = path.join(home, "vault"), doc = "practice.md", file = path.join(vault, doc);
const first = "Recall the answer before looking it up.";
const second = "Leave a day before your next review.";
const source = `# Retrieval practice\n\n${first}\n\n${second}\n`;
const anchorOf = (block, line) => ({ version: 1, landmarks: [{ kind: "block", block, headings: ["Retrieval practice"], line }] });
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const axi = async (...args) => decode((await promisify(execFile)(electron, [entry, ...args, "--vault", vault], { cwd: vault,
  env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 })).stdout);

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const glass = (request) => page.evaluate(request => window.desktop.glass({ note: "practice.md", ...request }), request);
const stored = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted);
async function ready() {
  await expect(rich.getByRole("heading", { name: "Retrieval practice", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const button = page.getByRole("button", { name: "Learning mode", exact: true });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
}
// Where the words really are on screen, read from the editor's own text.
const wordsBox = words => page.evaluate(words => {
  const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(words);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at); range.setEnd(node, at + words.length);
    const rect = range.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }
  return null;
}, words);
const near = (box, words) => {
  assert.ok(box && words, "both boxes exist");
  for (const key of ["x", "y", "width"]) assert.ok(Math.abs(box[key] - words[key]) <= 3, `${key}: mark ${box[key]} vs words ${words[key]}`);
};

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await ready();
  const add = (id, kind, quote, block, line, extra = {}) => glass({ action: "add", magnet: id, kind, fields: { anchor: anchorOf(block, line), quote, ...extra } });
  for (const result of [
    await add("h-start", "highlight", "Recall the answer", first, 3, { color: "blue" }),
    await add("h-end", "highlight", "next review", second, 5),
    await add("c-mid", "cover", "a day", second, 5),
    await add("l-vid", "link", "looking it up", first, 3, { url: "https://youtu.be/abc123", title: "Retrieval talk" }),
  ]) assert.equal(result.ok, true, result.error);
  await page.reload();
  await ready();

  // Highlights sit on the quoted words, at the start of one paragraph and the end of another.
  const mark = id => page.locator(`[data-magnet="${id}"]`);
  await expect(mark("h-start").locator(".glass-quote-box").first()).toBeVisible();
  near(await mark("h-start").locator(".glass-quote-box").first().boundingBox(), await wordsBox("Recall the answer"));
  near(await mark("h-end").locator(".glass-quote-box").first().boundingBox(), await wordsBox("next review"));
  await expect(mark("h-start")).toHaveAttribute("data-colour", "blue");
  await expect(mark("h-end")).toHaveAttribute("data-colour", "yellow");

  // Cover: hides the words; a click reveals, Enter covers again; the journal follows.
  const cover = mark("c-mid").locator("button.glass-quote-box");
  near(await cover.boundingBox(), await wordsBox("a day"));
  await expect(cover).toHaveAttribute("title", "Reveal the covered words");
  await cover.click();
  await expect(mark("c-mid")).toHaveAttribute("data-revealed", "true");
  await expect.poll(async () => (await stored()).find(magnet => magnet.id === "c-mid")?.fields.revealed).toBe(true);
  await cover.focus();
  await page.keyboard.press("Enter");
  await expect(mark("c-mid")).not.toHaveAttribute("data-revealed", "true");
  await expect.poll(async () => (await stored()).find(magnet => magnet.id === "c-mid")?.fields.revealed).toBe(false);

  // Link: underline on the words and a play chip that opens the video.
  const chip = page.locator('[data-quote-link="l-vid"]');
  await expect(chip).toHaveAttribute("href", "https://youtu.be/abc123");
  await expect(chip).toHaveAttribute("target", "_blank");
  assert.match(await chip.getAttribute("title"), /Play video: Retrieval talk/);
  const underline = await mark("l-vid").locator(".glass-quote-box").first().boundingBox();
  near(underline, await wordsBox("looking it up"));

  // Every control carries a tooltip.
  for (const control of await page.locator(".glass-quote-marks button, .glass-quote-marks a").all())
    assert.ok(await control.getAttribute("title"), "every quote-mark control has a tooltip");

  // Remove with the pointer, Undo brings it back; the base note never changes.
  await page.locator('[data-quote-remove="h-end"]').click();
  await expect(mark("h-end")).toHaveCount(0);
  await expect.poll(async () => (await stored()).some(magnet => magnet.id === "h-end")).toBe(false);
  await page.locator("[data-glass-undo]").click();
  await expect(mark("h-end")).toHaveCount(1);
  assert.equal(await readFile(file, "utf8"), source);

  // A draft quote mark gets the dashed frame around its words.
  assert.equal((await add("h-draft", "highlight", "before your", second, 5, { proposed: true, by: "ai" })).ok, true);
  await page.reload();
  await ready();
  await expect(page.locator('[data-glass-draft="h-draft"]')).toBeVisible();

  // The agent verbs through the live app: a cover from the CLI, then a canvas run of card, card, arrow and group, undone as one.
  await axi("glass", "add", "--note", doc, "--kind", "cover", "--near", "your next", "--magnet", "c-cli");
  await expect(mark("c-cli").locator("button.glass-quote-box")).toBeVisible();
  near(await mark("c-cli").locator("button.glass-quote-box").boundingBox(), await wordsBox("your next"));
  const one = await axi("canvas", "card", "add", "--note", doc, "--text", "Recall", "--id", "recall", "--run", "run-canvas1");
  assert.equal(one.card, "recall");
  await axi("canvas", "card", "add", "--note", doc, "--file", `${doc}#Retrieval practice`, "--id", "source", "--run", "run-canvas1");
  assert.ok((await axi("canvas", "edge", "add", "--note", doc, "--from", "recall", "--to", "source", "--label", "from", "--run", "run-canvas1")).edge);
  const group = await axi("canvas", "group", "add", "--note", doc, "--nodes", "recall,source", "--label", "Plan", "--run", "run-canvas1");
  const board = path.join(vault, group.board);
  const canvas = JSON.parse(await readFile(board, "utf8"));
  assert.deepEqual(canvas.nodes.map(node => node.type).sort(), ["file", "group", "text"]);
  assert.equal(canvas.edges.length, 1);
  assert.equal((await glass({ action: "undo" })).ok, true);
  assert.equal(JSON.parse(await readFile(board, "utf8")).nodes.length, 0);
  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("glass quote marks desktop: ok");
