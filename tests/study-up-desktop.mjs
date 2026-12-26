import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { findTool } from "./glass-tray.mjs";

// L3: no network, no agent. "Study it up" turns the note's own words into drafts; one Undo takes the run back.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-up-")));
const vault = path.join(home, "vault"), doc = "sepsis.md", file = path.join(vault, doc);
const source = `# Sepsis

## Recognition

**Sepsis** is organ dysfunction caused by a dysregulated host response to infection. Screen with qSOFA at the bedside.

## Treatment

Give 30 mL/kg of crystalloid within the first 3 hours for hypotension or high lactate.

Start a vasopressor when **MAP** stays below 65 mmHg after fluids; norepinephrine is first line.
`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: hash(source), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const glass = (request) => page.evaluate(request => window.desktop.glass({ note: "sepsis.md", ...request }), request);
const drafts = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted && magnet.fields?.proposed);
const button = page.locator("[data-glass-study-up]");

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich.getByRole("heading", { name: "Sepsis", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const toggle = page.getByRole("button", { name: "Layers", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  const row = await findTool(page, "[data-glass-study-up]");
  await expect(row).toHaveAttribute("title", /works offline/);
  await expect(row).toHaveAccessibleName("Study it up");

  // Pointer: one click, every kind of piece lands as a local draft.
  await row.click();
  await expect(page.getByText(/Study it up added \d+ drafts/)).toBeVisible({ timeout: 15_000 });
  const marks = await drafts();
  const kinds = new Set(marks.map(magnet => magnet.kind === "card" ? magnet.fields.card : magnet.kind));
  for (const kind of ["prompt", "fold", "highlight", "sticky"]) assert.ok(kinds.has(kind), `${kind} draft present: ${[...kinds]}`);
  assert.ok(marks.every(magnet => magnet.fields.by === "local" && magnet.fields.run === marks[0].fields.run));
  assert.ok(marks.some(magnet => /Not defined in this note: qSOFA/.test(String(magnet.fields.text))), "gap sticky for qSOFA");
  await expect(page.locator("[data-glass-draft]").first()).toBeVisible({ timeout: 15_000 });

  // No draft note covers another, or the paragraph it was drafted from: on arrival and after a resize. With room
  // beside the column no paragraph is covered at all.
  const ids = marks.filter(magnet => magnet.kind === "sticky").map(magnet => magnet.id);
  assert.ok(ids.length > 1, "neighbouring paragraphs each bring a draft note");
  const cites = marks.filter(magnet => magnet.kind === "sticky").map(magnet => /MAP/.test(magnet.fields.text) && !/Outline/.test(magnet.fields.text) ? "vasopressor" : "organ dysfunction");
  const covered = wide => page.evaluate(({ ids, cites, wide }) => {
    const meets = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const notes = ids.map(id => document.querySelector(`.glass-note[data-magnet="${id}"]`)?.getBoundingClientRect());
    const lines = [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document p")];
    const rects = line => { const range = document.createRange(); range.selectNodeContents(line); return [...range.getClientRects()]; };
    return { drawn: notes.filter(Boolean).length,
      notes: notes.flatMap((a, i) => notes.slice(i + 1).filter(b => a && b && meets(a, b))).length,
      buttons: ids.filter((id, i) => {
        const bar = document.querySelector(`[data-glass-draft="${id}"] .glass-draft-bar`)?.getBoundingClientRect();
        return bar && notes.some((note, j) => j !== i && note && meets(bar, note));
      }).length,
      text: notes.filter((a, i) => a && lines.filter(line => wide || line.textContent.includes(cites[i])).flatMap(rects).some(line => meets(a, line))).length };
  }, { ids, cites, wide });
  for (const [width, height] of [[1440, 900], [900, 900], [1440, 900]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await expect.poll(() => covered(width > 1000), { message: `draft notes at ${width}`, timeout: 15_000 }).toEqual({ drawn: ids.length, notes: 0, buttons: 0, text: 0 });
  }

  // The app hears a resize in the window's next frame, which a window in the background draws up to a second late:
  // wait for that frame, then go on once nothing has moved for 300 ms.
  const layoutRests = () => page.evaluate(() => new Promise(resolve => { requestAnimationFrame(resolve); setTimeout(resolve, 1200); }).then(() => new Promise(resolve => {
    const boxes = () => [...document.querySelectorAll(".glass-layer, .glass-note, .glass-draft, .glass-draft-bar, [data-glass-tray], .statusbar, .quick-actions")]
      .map(node => { const box = node.getBoundingClientRect(); return [box.x, box.y, box.width, box.height].map(Math.round).join(); }).join(";");
    let last = boxes(), since = performance.now();
    const tick = () => {
      const now = boxes();
      if (now !== last) { last = now; since = performance.now(); }
      if (performance.now() - since >= 300) resolve(); else setTimeout(tick, 50);
    };
    tick();
  })));
  // No draft frame or button runs off the page, with the left column and Tutor open or closed.
  const clipped = () => page.evaluate(() => {
    const layer = document.querySelector(".glass-layer").getBoundingClientRect();
    return [...document.querySelectorAll(".glass-draft, .glass-draft-bar")].map(piece => piece.getBoundingClientRect())
      .filter(box => box.width && (box.left < layer.left - 1 || box.right > Math.min(layer.right, innerWidth) + 1)).map(box => `${Math.round(box.left)}-${Math.round(box.right)}`);
  });
  const tutor = page.locator("[data-view=tutor]");
  const columnShown = () => page.evaluate(() => document.querySelector(".glass-layer").getBoundingClientRect().left > 100);
  for (const tutorOpen of [false, true]) {
    if ((await tutor.getAttribute("aria-pressed")) !== String(tutorOpen)) await tutor.click();
    for (const column of [true, false]) for (const width of [900, 720]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, 900]);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await layoutRests();
      if ((await columnShown()) !== column) await page.keyboard.press("Control+Shift+L");
      await expect.poll(columnShown, { message: `left column at ${width}` }).toBe(column);
      await expect.poll(clipped, { message: `drafts at ${width}, column ${column}, tutor ${tutorOpen}`, timeout: 15_000 }).toEqual([]);
    }
  }
  // The Draw bar covers neither the character count nor the corner buttons, every one of its own buttons can be
  // clicked, and its palettes sit over the page.
  const covering = () => page.evaluate(() => {
    const meets = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const bar = document.querySelector("[data-glass-tray]"), box = bar.getBoundingClientRect();
    const covered = [...document.querySelectorAll(".statusbar button, .quick-actions button")]
      .filter(button => button.getBoundingClientRect().width && meets(box, button.getBoundingClientRect())).map(button => button.getAttribute("aria-label"));
    const unreachable = [...bar.querySelectorAll("button")].filter(button => {
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
      const spot = button.getBoundingClientRect();
      return spot.width && !button.contains(document.elementFromPoint(spot.x + spot.width / 2, spot.y + spot.height / 2));
    }).map(button => button.getAttribute("aria-label"));
    const palette = document.querySelector(".glass-palette")?.getBoundingClientRect();
    return { covered, unreachable, palette: !palette ? "none" : meets(palette, box) ? "over the bar" : "clear" };
  });
  await page.locator('[data-glass-tool="sticker"]').click();
  for (const tutorOpen of [false, true]) {
    if ((await tutor.getAttribute("aria-pressed")) !== String(tutorOpen)) await tutor.click();
    for (const column of [true, false]) for (const width of [720, 900, 1140, 1280, 1440]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, 900]);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await layoutRests();
      if ((await columnShown()) !== column) await page.keyboard.press("Control+Shift+L");
      await expect.poll(columnShown, { message: `left column at ${width}` }).toBe(column);
      await expect.poll(covering, { message: `Draw bar at ${width}, column ${column}, tutor ${tutorOpen}`, timeout: 10_000 })
        .toEqual({ covered: [], unreachable: [], palette: "clear" });
    }
  }
  await page.locator('[data-glass-tool="select"]').click();
  if ((await tutor.getAttribute("aria-pressed")) === "true") await tutor.click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));

  // One Undo takes the whole run back; the note on disk never changed.
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));

  // Keyboard: focus and Enter does the same.
  await button.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(marks.length);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("study up desktop: ok");
