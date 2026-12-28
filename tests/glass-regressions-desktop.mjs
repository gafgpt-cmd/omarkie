import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import sharp from "sharp";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { decode } from "@toon-format/toon";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { flip } from "./display-switch.mjs";
import { lockDirectory, unlockDirectory } from "./readonly-dir.mjs";
import { closeView, openView } from "./shell-views.mjs";
import { findTool, useTool } from "./glass-tray.mjs";

// Real-app regressions for Glass fixes that node tests could not reach: element halo on tables,
// portrait light copies, sticker turns, stored boards, the Glass switch of a vault whose store
// lives in app data, and the cache isolation of the desktop harness itself.
if (process.platform === "win32") process.exit(0);

// The real user cache is only ever listed, never written.
const realCache = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "omarkie");
async function cacheEntries() {
  const names = await readdir(realCache).catch(() => []);
  const entries = new Map();
  for (const name of names) {
    const info = await stat(path.join(realCache, name)).catch(() => null);
    if (info) entries.set(name, info.mtimeMs);
  }
  return entries;
}
const cacheBefore = await cacheEntries();

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-regressions-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const vault = path.join(home, "vault"), doc = "tables.md", file = path.join(vault, doc), otherDoc = "other.md";
const heading = "Glass regressions", otherHeading = "Second note";
const first = "First paragraph keeps a sticker close while the rotate handle is dragged around it.";
const second = "Second paragraph receives the tall photo that needs a light copy.";
const source = `# ${heading}

${first}

${second}

> | a | b |
> | - | - |
> | one | two |

| x | y |
| - | - |
| 1 |
| 2 | 3 |

Closing paragraph.
`;
const otherSource = `# ${otherHeading}\n\nNothing is drawn on this note.\n`;
const lockedVault = path.join(home, "locked-vault"), lockedDoc = "locked.md", lockedHeading = "Locked folder";
const lockedSource = `# ${lockedHeading}\n\nThis folder starts read-only, so its glass store lives in app data.\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, otherDoc), otherSource, "utf8");
// Two short silent clips with no stamped lines under them: a Timeline must ask which one and offer to transcribe it.
function wav(seconds = 0.18, rate = 8_000) {
  const data = Buffer.alloc(seconds * rate, 128), header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString("base64");
}
const lectureDoc = "lecture.md", lectureHeading = "Two clips";
const lectureSource = `# ${lectureHeading}\n\n<audio controls src="data:audio/wav;base64,${wav()}"></audio>\n\nBetween the clips.\n\n<audio controls src="data:audio/wav;base64,${wav(0.3)}"></audio>\n\nAfter the clips.\n`;
await writeFile(path.join(vault, lectureDoc), lectureSource, "utf8");
await mkdir(lockedVault);
await writeFile(path.join(lockedVault, lockedDoc), lockedSource, "utf8");
const tall = await sharp({ create: { width: 4000, height: 6000, channels: 3, background: "#7fb2d6" } })
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="6000"><circle cx="2000" cy="1500" r="900" fill="#fff6d8"/><path d="M0 4200 L1400 3000 L4000 4400 L4000 6000 L0 6000Z" fill="#27475c"/></svg>`) }])
  .jpeg({ quality: 80 }).toBuffer();

function record(folder, name, content, id) {
  return { id, path: path.join(folder, name), name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" };
}
async function seedSession(folder, documents) {
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: documents[0].id, folder, documents }), "utf8");
}
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(folder, ...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], { cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 120_000 });
  return decode(stdout);
}
async function launchApp() {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 120_000 });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { app, page, errors };
}
const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const glassOf = page => page.locator(".glass-layer[data-glass='on']");
async function ready(page, title) {
  await expect(richOf(page).getByRole("heading", { name: title, exact: true })).toBeVisible({ timeout: 120_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 120_000 });
}
async function learning(page, on) {
  if (process.platform !== "linux") {
    const button = page.getByRole("button", { name: "Layers" });
    if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
    await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
    return;
  }
  if (!on) await closeView(page, "draw"); // drawing keeps the page read-only
  await flip(page, "Layers", on, async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
}
async function glassMenu(page, on) {
  if (process.platform !== "linux") {
    if (((await glassOf(page).count()) > 0) !== on) await richOf(page).click({ position: { x: 4, y: 4 } }), await page.keyboard.press("g");
    await expect(glassOf(page)).toHaveCount(on ? 1 : 0);
    return;
  }
  await flip(page, "Draw", on, async () => ((await glassOf(page).count()) > 0) === on);
}
async function resize(app, page, width) {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
}
async function blockBox(page, text) {
  const box = await page.locator(".document-editor:not([hidden]) .rich-document > [data-cid]", { hasText: text }).first().boundingBox();
  assert.ok(box, `paragraph is on screen: ${text}`);
  return box;
}

// Each behaviour is one case: a failing case is reported and the next ones still run, so one run shows every regression.
const failures = [];
const only = process.env.REGRESSION_ONLY ? new RegExp(process.env.REGRESSION_ONLY) : null;
let selected = 0;
async function check(name, run) {
  if (only && !only.test(name)) return;
  selected += 1;
  try {
    await run();
    console.log(`ok: ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`OMARKIE_REGRESSION_ERROR ${JSON.stringify({ case: name, name: error.name, code: error.code, assertion: error.code === "ERR_ASSERTION" || Boolean(error.matcherResult), message: error.message, stack: error.stack })}`);
    console.error(`FAIL: ${name}\n${error.stack ?? error}`);
    await page.mouse.up().catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
  }
}

// Launch 1: a writable vault with two notes.
await seedSession(vault, [record(vault, doc, source, "tables"), record(vault, otherDoc, otherSource, "other")]);
let { app, page, errors } = await launchApp();
try {
  await resize(app, page, 1440);
  await ready(page, heading);
  await learning(page, true);
  await glassMenu(page, true);
  await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
  await check("glass storage: switching on a fresh writable vault does not create .omarkie", async () => {
    await page.evaluate(async note => {
      for (const action of ["list", "layers", "study-state", "reading-state", "swap-state"])
        await window.desktop.glass({ action, note });
    }, doc);
    await glassMenu(page, false);
    await glassMenu(page, true);
    await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    await assert.rejects(stat(path.join(vault, ".omarkie")), error => error.code === "ENOENT",
      ".omarkie absent after opening, switching, and reading Glass");
  });
  // The host's news and its answer to a press can arrive in either order: "off", sent before the press, may come after the answer.
  await check("Draw: older news that arrives after the answer to a press does not turn Draw off", async () => {
    const draw = page.locator('[data-view="draw"]'), heard = () => page.evaluate(() => window.glassNews);
    const held = () => app.evaluate(() => globalThis.heldGlassNews.map(([event]) => event.visible));
    await learning(page, false);
    await expect(draw).toHaveAttribute("aria-pressed", "false");
    await page.evaluate(() => { window.glassNews = 0; window.desktop.onGlass(() => { window.glassNews += 1; }); });
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents, send = contents.send;
      globalThis.heldGlassNews = [];
      contents.send = (name, ...rest) => { if (name === "glass:event") globalThis.heldGlassNews.push(rest); else send.call(contents, name, ...rest); };
      globalThis.tellGlassNews = () => { contents.send = send; for (const rest of globalThis.heldGlassNews) contents.send("glass:event", ...rest); };
    });
    await draw.click();
    await draw.click();
    await expect(draw).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await held()).at(-1)).toBe(false);
    await draw.click();
    await expect.poll(() => page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value.visible)).toBe(true);
    await expect.poll(async () => (await held()).at(-1), "the switch is saved and answered").toBe(true);
    const before = await heard(), told = (await held()).length;
    await app.evaluate(() => globalThis.tellGlassNews());
    await expect.poll(async () => await heard() - before).toBeGreaterThanOrEqual(told);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(draw).toHaveAttribute("aria-pressed", "true");
    await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    await learning(page, true);
    await glassMenu(page, true);
  });
  await expect(page.locator(".element-halo")).toHaveAttribute("data-element-halo", "on");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const rich = richOf(page), pencil = page.locator(".glass-tray"), assetRoot = path.join(vault, ".omarkie", "assets");

  // 1. Element halo on tables: the hovered cell is the element the model names, inside a quote and after a ragged row.
  const hoverBox = page.locator(".element-halo-box").first();
  const noteText = await readFile(file, "utf8");
  async function hoveredCell(text) {
    const cell = rich.locator("td", { hasText: new RegExp(`^\\s*${text}\\s*$`) });
    await expect(cell).toHaveCount(1);
    await cell.scrollIntoViewIfNeeded();
    const box = await cell.boundingBox();
    assert.ok(box, `cell ${text} is on screen`);
    await page.mouse.move(box.x + box.width / 2, Math.max(2, box.y - 30));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await expect(hoverBox).toBeVisible();
    await expect(hoverBox).toHaveAttribute("data-element-kind", "table-cell");
    await expect.poll(async () => {
      const [now, halo] = await Promise.all([cell.boundingBox(), hoverBox.boundingBox()]);
      if (!now || !halo) return "missing";
      const delta = Math.max(Math.abs(now.x - halo.x), Math.abs(now.y - halo.y), Math.abs(now.width - halo.width), Math.abs(now.height - halo.height));
      return delta <= 2 ? "aligned" : JSON.stringify([now, halo]);
    }, { message: `the halo boxes cell ${text}` }).toBe("aligned");
    const id = await hoverBox.getAttribute("data-element-hover");
    assert.ok(id, `cell ${text} has an element under the halo`);
    const shown = (await axi(vault, "element", "show", id, "--note", doc, "--vault", vault, "--full")).element;
    return { id, kind: shown.kind, source: noteText.slice(shown.box.from, shown.box.to).trim() };
  }
  await check("element halo: cell of a table inside a quote", async () => {
    const quoted = await hoveredCell("one");
    assert.deepEqual({ kind: quoted.kind, source: quoted.source }, { kind: "table-cell", source: "one" },
      `hovering "one" in a quoted table targets the bytes of "one" (${JSON.stringify(quoted)})`);
  });
  await check("element halo: cell after a ragged table row", async () => {
    const ragged = await hoveredCell("2");
    assert.deepEqual({ kind: ragged.kind, source: ragged.source }, { kind: "table-cell", source: "2" },
      `hovering "2" after a ragged row targets the bytes of "2" (${JSON.stringify(ragged)})`);
  });
  await page.mouse.move(700, 40);

  // 3. Sticker rotate: the stored angle is the dragged one, not a fixed quarter turn.
  await check("sticker rotate: the stored turn is the dragged one", async () => {
    await pencil.getByRole("button", { name: "Sticker", exact: true }).click();
    const palette = page.locator('[data-glass-palette="sticker"]');
    await expect(palette).toBeVisible();
    await palette.locator('[data-sticker="star"]').click();
    const firstBox = await blockBox(page, first);
    await page.mouse.click(firstBox.x + 420, firstBox.y + 10);
    const star = page.locator('.glass-sticker[data-sticker="star"]');
    await expect(star).toHaveCount(1);
    await page.keyboard.press("Escape");
    const starId = await star.getAttribute("data-magnet");
    const rotation = async () => (await axi(vault, "glass", "show", "--note", doc, "--magnet", starId, "--vault", vault)).magnet?.fields?.rotate;
    await expect.poll(rotation, { timeout: 90_000 }).toBe(0);
    await pencil.getByRole("button", { name: "Select", exact: true }).click();
    await star.click();
    await expect(star).toHaveAttribute("data-selected", "true");
    const turn = star.locator("[data-sticker-rotate]");
    await turn.hover();
    const geometry = await star.evaluate(node => {
      const paper = node.querySelector(".glass-sticker-paper").getBoundingClientRect(), handle = node.querySelector("[data-sticker-rotate]").getBoundingClientRect();
      return { center: { x: paper.left + paper.width / 2, y: paper.top + paper.height / 2 }, grab: { x: Math.round(handle.left + handle.width / 2), y: Math.round(handle.top + handle.height / 2) } };
    });
    const degrees = (point, center) => Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI;
    const grabAngle = degrees(geometry.grab, geometry.center), wanted = 35, reach = 110;
    const release = { x: Math.round(geometry.center.x + reach * Math.cos((grabAngle + wanted) * Math.PI / 180)), y: Math.round(geometry.center.y + reach * Math.sin((grabAngle + wanted) * Math.PI / 180)) };
    const dragged = degrees(release, geometry.center) - grabAngle;
    assert.ok(Math.abs(dragged - wanted) < 2 && Math.abs(release.y - geometry.center.y) > 30, `the release point is ${wanted} degrees round and off the horizontal axis (${JSON.stringify({ geometry, release })})`);
    await page.mouse.move(geometry.grab.x, geometry.grab.y);
    await page.mouse.down();
    await expect(star).toHaveAttribute("data-turning", "true");
    await page.mouse.move(release.x, release.y, { steps: 10 });
    await page.mouse.up();
    await expect.poll(rotation, { timeout: 90_000 }).not.toBe(0);
    await expect(pencil.locator("[data-glass-saved]")).toHaveText("Saved", { timeout: 90_000 });
    const stored = await rotation();
    assert.ok(Math.abs(stored - dragged) <= 3, `the stored turn follows the hand: stored ${stored}, dragged ${dragged.toFixed(1)}`);
  });
  await page.keyboard.press("Escape");

  // 2. Image light copy: a 4000x6000 photo gets a portrait 1067x1600 copy on disk.
  await check("image light copy: a portrait photo keeps its shape", async () => {
    const drop = await blockBox(page, second);
    await page.evaluate(async ({ point, bytes, name }) => {
      const binary = atob(bytes);
      const data = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) data[index] = binary.charCodeAt(index);
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], name, { type: "image/jpeg" }));
      const scroller = document.querySelector(".rich-scroller");
      scroller.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: transfer }));
      scroller.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: transfer }));
    }, { point: { x: drop.x + 24, y: drop.y + 12 }, bytes: tall.toString("base64"), name: "Tall harbour.jpg" });
    await expect(page.locator(".glass-image")).toHaveCount(1, { timeout: 120_000 });
    const listed = async () => {
      const value = await axi(vault, "glass", "list", "--note", doc, "--vault", vault);
      const picture = value.magnets.find(magnet => magnet.fields.kind === "image")?.fields;
      return { picture, directory: value.journal ? path.join(assetRoot, path.basename(value.journal, ".jsonl")) : null };
    };
    await expect.poll(async () => { const { picture, directory } = await listed(); return Boolean(picture?.display && directory); }, { timeout: 240_000 }).toBe(true);
    const { picture, directory } = await listed();
    const originalSize = await sharp(path.join(directory, picture.asset)).metadata();
    assert.deepEqual([originalSize.width, originalSize.height], [4000, 6000], "the original keeps its pixels");
    const copySize = await sharp(path.join(directory, picture.display)).metadata();
    assert.deepEqual([copySize.width, copySize.height], [1067, 1600], "the light copy keeps the portrait shape");
  });

  // 4. Open-board request: a stored board opens from another note.
  await check("open-board request: a stored board opens from another note", async () => {
    // Builds before boards were on by default gate them behind a preference; the fail-first proof runs one.
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog", { name: "Preferences", exact: true })).toBeVisible();
    const enableBoards = page.getByRole("checkbox", { name: "Enable boards (Excalidraw)", exact: true });
    if (await enableBoards.count()) await enableBoards.check();
    await page.getByRole("button", { name: "Close Preferences", exact: true }).click();
    await expect(await findTool(page, "[data-glass-board]")).toBeVisible();
    await useTool(page, "[data-glass-board]");
    const backdrop = page.locator(".board-backdrop");
    await expect(backdrop).toBeVisible();
    await expect(page.locator(".excalidraw__canvas.interactive").first()).toBeVisible({ timeout: 120_000 });
    const boardDir = path.join(assetRoot, "boards");
    await expect.poll(async () => (await readdir(boardDir).catch(() => [])).filter(name => name.endsWith(".excalidraw.json")).length, { timeout: 90_000 }).toBe(1);
    await page.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(backdrop).toHaveCount(0);
    const boardMagnet = async () => (await axi(vault, "glass", "list", "--note", doc, "--vault", vault)).magnets.find(magnet => magnet.fields.kind === "board");
    await expect.poll(async () => (await boardMagnet())?.id ?? null, { timeout: 90_000 }).toBeTruthy();
    const board = await boardMagnet();
    await openView(page, "files");
    await page.getByRole("navigation", { name: "Files", exact: true }).getByRole("button", { name: otherDoc, exact: true }).click();
    await ready(page, otherHeading);
    const opened = await axi(vault, "board", "open", "--note", doc, "--magnet", board.id, "--vault", vault);
    assert.equal(opened.opened, true, "the running app took the open-board request");
    await ready(page, heading);
    await expect(backdrop, "the stored board opens instead of 'Board not found in this note.'").toBeVisible({ timeout: 90_000 });
    await expect(page.locator(".excalidraw__canvas.interactive").first()).toBeVisible({ timeout: 120_000 });
    assert.equal(await page.getByText("Board not found in this note.").count(), 0);
    await page.getByRole("button", { name: "Close board", exact: true }).click();
  });

  // 5. Board picture: a board whose scene file is gone opens from the scene embedded in its saved picture.
  await check("board picture: a board with only its picture left opens from it", async () => {
    const backdrop = page.locator(".board-backdrop"), canvas = page.locator(".excalidraw__canvas.interactive").first();
    const boardDir = path.join(assetRoot, "boards");
    const pictures = async () => (await readdir(boardDir).catch(() => [])).filter(name => name.endsWith(".excalidraw.svg"));
    // Sketch opens the board at once when the note has none, else its picker.
    const open = async () => {
      await useTool(page, "[data-glass-board]");
      const picker = page.locator("[data-board-open]").first();
      await expect(canvas.or(picker)).toBeVisible({ timeout: 120_000 });
      if (await picker.isVisible()) await picker.click();
      await expect(canvas).toBeVisible({ timeout: 120_000 });
    };
    const draw = async at => {
      const box = await canvas.boundingBox();
      await canvas.click();
      await page.keyboard.press("r");
      await expect(backdrop.getByTestId("toolbar-rectangle")).toBeChecked();
      await page.mouse.move(box.x + box.width * at, box.y + box.height * at);
      await page.mouse.down(); await page.mouse.move(box.x + box.width * (at + 0.1), box.y + box.height * (at + 0.1), { steps: 12 }); await page.mouse.up();
      await expect(backdrop.locator(".board-status")).toHaveText("Saved locally", { timeout: 30_000 });
    };
    await open();
    await draw(0.3);
    await page.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(backdrop).toHaveCount(0);
    await expect.poll(async () => (await pictures()).length, { timeout: 90_000, message: "closing a drawn board saves its picture" }).toBe(1);
    const scene = path.join(boardDir, (await pictures())[0].replace(/\.excalidraw\.svg$/, ".excalidraw.json"));
    await rename(scene, `${scene}.moved`);
    await open();
    await expect(backdrop.locator(".board-status")).toHaveText("Saved locally");
    assert.equal(await backdrop.getByRole("alert").count(), 0, "the picture opens without a damaged-board warning");
    // A second shape saved on top keeps the first: the scene really came back from the picture.
    await draw(0.55);
    await page.getByRole("button", { name: "Close board", exact: true }).click();
    await expect(backdrop).toHaveCount(0);
    const rectangles = async () => JSON.parse(await readFile(scene, "utf8").catch(() => "{}")).elements?.filter(element => element.type === "rectangle" && !element.isDeleted).length ?? 0;
    await expect.poll(rectangles, { timeout: 90_000, message: "the shape drawn before the scene file went is still on the board" }).toBe(2);
  });

  // Timeline: two clips on the page ask which one; a clip with no transcript offers speech, which says how to set it up.
  await check("timeline: two clips ask which one and an untranscribed clip explains the speech setup", async () => {
    const files = page.getByRole("navigation", { name: "Files", exact: true });
    if (!(await files.isVisible().catch(() => false))) await openView(page, "files");
    await files.getByRole("button", { name: lectureDoc, exact: true }).click();
    await ready(page, lectureHeading);
    const choice = page.locator("[data-glass-media-choice]");
    await page.locator("[data-glass-media]").click();
    await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
    await expect(choice).toBeVisible();
    await expect(choice.locator("[data-glass-media-option]")).toHaveCount(3);
    await choice.press("Escape");
    await expect(choice).toHaveCount(0);
    await expect(page.locator(".glass-timeline")).toHaveCount(0);
    await page.locator("[data-glass-media]").click();
    await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
    await choice.locator('[data-glass-media-option="1"]').click();
    await expect(choice).toHaveCount(0);
    const timeline = page.locator(".glass-timeline");
    await expect(timeline).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => document.querySelector(".glass-timeline audio")?.duration ?? 0)).toBeGreaterThan(0.29);
    const transcribe = timeline.locator("[data-glass-transcribe]");
    await expect(transcribe).toHaveAttribute("aria-disabled", "true");
    const hint = await transcribe.getAttribute("title");
    assert.ok(hint, "the Transcribe button says what speech needs");
    // aria-disabled keeps the button focusable and clickable, so its click explains the setup instead of doing nothing.
    await transcribe.click({ force: true });
    await expect(page.locator(".glass-notice")).toHaveText(hint);
    await timeline.locator("[data-glass-pin-here]").click();
    await expect(page.locator("[data-glass-timestamp]")).toHaveCount(1, { timeout: 20_000 });
  });

  // 6. Cache isolation: the glass index of this vault lands under the isolated home, never in the user's cache.
  await check("cache isolation: the suite leaves the real user cache alone", async () => {
    const settingsPath = path.join(vault, ".omarkie", "settings.json");
    if (!await stat(settingsPath).catch(() => null)) {
      await axi(vault, "glass", "add", "--note", doc, "--vault", vault, "--text", "cache check");
    }
    const vaultId = JSON.parse(await readFile(settingsPath, "utf8")).vaultId;
    assert.match(vaultId, /^[0-9a-f-]{36}$/);
    await axi(vault, "find", "harbour", "--vault", vault).catch(() => null);
    const cacheAfter = await cacheEntries();
    // Vault ids are minted per run, so an entry with this id can only come from this launch; other apps may use the cache meanwhile.
    const leaked = [...cacheAfter].filter(([name, mtime]) => name === vaultId && cacheBefore.get(name) !== mtime).map(([name]) => name);
    assert.deepEqual(leaked, [], `the suite wrote its glass index into the real user cache ${realCache}`);
    assert.equal(await app.evaluate(({ app }) => app.getPath("cache")), path.join(home, "cache"), "the app resolves its cache under the isolated home");
    await expect.poll(async () => (await stat(path.join(home, "cache", "omarkie", vaultId, "index.db")).catch(() => null))?.isFile() ?? false,
      { timeout: 90_000, message: "the glass index lives under the isolated home" }).toBe(true);
  });
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app).catch(() => {});
}

// Launch 2: a vault on a read-only folder keeps its glass store, and so its switch, in app data.
await seedSession(lockedVault, [record(lockedVault, lockedDoc, lockedSource, "locked")]);
await lockDirectory(lockedVault);
try {
  ({ app, page, errors } = await launchApp());
  try {
    await resize(app, page, 1440);
    await ready(page, lockedHeading);
    await learning(page, true);
    const lockedText = "This folder starts read-only, so its glass store lives in app data.";
    const storedSwitch = async () => {
      const registry = JSON.parse(await readFile(path.join(home, "glass-vaults", "roots.json"), "utf8").catch(error => {
        if (error.code === "ENOENT") return "{}";
        throw error;
      }));
      const id = registry[await realpath(lockedVault)]?.vaultId;
      if (!id) return [];
      const value = await readFile(path.join(home, "glass-vaults", id, "glass", "vault.json"), "utf8").catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      return value ? [JSON.parse(value).visible] : [];
    };

    // 7. A fresh read-only folder, no glass write yet: the menu switch turns Glass on and saves it in app data.
    await check("glass switch: a fresh read-only folder can turn Glass on", async () => {
      assert.deepEqual(await storedSwitch(), [], "no switch is stored before the menu is used");
      await glassMenu(page, true);
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
      await expect.poll(storedSwitch, { timeout: 90_000, message: "the switch is stored in app data" }).toEqual([true]);
      await expect.poll(() => page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible)).toBe(true);
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
      assert.deepEqual(await readdir(lockedVault), [lockedDoc], "the read-only folder holds no glass store");
    });

    await check("glass storage: switching a fresh read-only vault does not initialize Glass", async () => {
      await glassMenu(page, true);
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
      await page.evaluate(async note => {
        for (const action of ["list", "layers", "study-state", "reading-state", "swap-state"])
          await window.desktop.glass({ action, note });
      }, lockedDoc);
      const status = await page.evaluate(async () => (await window.desktop.glass({ action: "status" })).value);
      assert.equal(status.initialized, false, "switching on the read-only vault must not initialize Glass storage");
      assert.deepEqual(await readdir(lockedVault), [lockedDoc], "the read-only folder holds no glass store");
    });

    // 5. The folder becomes writable and a file lands in it: the watcher reports the stored switch, still on.
    await check("glass switch: a store in app data keeps the overlay on", async () => {
      if ((await storedSwitch()).join() !== "true") {
        // Without the case above the store only exists after a first glass write, here an agent's sticker.
        const sticker = await axi(lockedVault, "glass", "add", "--note", lockedDoc, "--kind", "sticker", "--sticker", "star", "--near", lockedText, "--vault", lockedVault);
        assert.ok(sticker.magnet?.id, "the running app stored a sticker for the read-only folder");
        await expect.poll(async () => Object.keys(JSON.parse(await readFile(path.join(home, "glass-vaults", "roots.json"), "utf8").catch(() => "{}"))),
          { timeout: 120_000, message: "the read-only folder gets a glass store in app data" }).toContain(await realpath(lockedVault));
        await glassMenu(page, true);
      }
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
      await expect.poll(storedSwitch, { timeout: 90_000 }).toEqual([true]);
      assert.deepEqual(await readdir(lockedVault), [lockedDoc], "the read-only folder holds no glass store");
      await page.evaluate(() => { window.__glassSwitch = []; window.desktop.onGlass(event => window.__glassSwitch.push(event?.visible ?? event)); });
      await unlockDirectory(lockedVault);
      await writeFile(path.join(lockedVault, "arrived.md"), "# Arrived\n", "utf8");
      await expect.poll(() => page.evaluate(() => window.__glassSwitch.length), { timeout: 90_000, message: "the folder watcher reports the Glass switch" }).toBeGreaterThan(0);
      assert.deepEqual([...new Set(await page.evaluate(() => window.__glassSwitch))], [true], "the watcher reads the switch from app data");
      await expect(glassOf(page)).toHaveCount(1);
      await expect(glassOf(page)).toHaveAttribute("data-glass", "on");
    });
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app).catch(() => {});
  }
} finally {
  await unlockDirectory(lockedVault).catch(() => {});
}
assert.ok(selected > 0, `REGRESSION_ONLY matched no cases: ${process.env.REGRESSION_ONLY ?? "(all)"}`);
assert.deepEqual(failures, [], "every Glass regression holds");
console.log("glass-regressions-desktop: ok");
