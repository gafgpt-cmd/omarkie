import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { findTool } from "./glass-tray.mjs";

// L6: the globe shows the search words first; Cancel sends nothing; Search adds credited video and picture drafts;
// one Undo removes them all and the note never changes.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-find-")));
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
// Offline stand-ins: a fake yt-dlp that logs every search, and a picture fixture read only after consent.
const log = path.join(home, "calls.log"), bin = path.join(home, "fake-ytdlp.mjs"), pictures = path.join(home, "pictures.json");
await writeFile(bin, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, process.argv.at(-1) + "\\n");
console.log(JSON.stringify({ id: "abcDEF12345", title: "Sepsis explained", channel: "Med School", upload_date: "20240105" }));
`, "utf8");
await chmod(bin, 0o755);
await writeFile(pictures, JSON.stringify([{ title: "Septic shock diagram", sourceUrl: "https://commons.wikimedia.org/wiki/File:S.png", sourceLabel: "Wikimedia Commons",
  width: 800, height: 600, licence: { code: "by-sa", version: "4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", attribution: "A" } }]), "utf8");
const calls = async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_YTDLP: bin, OMARKIE_SWAP_SEARCH: pictures });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const glass = (request) => page.evaluate(request => window.desktop.glass({ note: "sepsis.md", ...request }), request);
const drafts = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted && magnet.fields?.proposed);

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

  const globe = page.locator("[data-glass-study-find]"), dialog = page.locator("[data-study-find]");
  const queries = dialog.locator("[data-study-find-queries] li"), go = page.locator("[data-study-find-go]"), cancel = page.locator("[data-study-find-cancel]");
  const row = await findTool(page, "[data-glass-study-find]");
  await expect(row).toHaveAccessibleName("Find videos and pictures online");
  await expect(row).toHaveAttribute("title", /nothing leaves this computer until you say yes/);

  // Pointer: the globe shows only the search words; Cancel sends nothing and adds nothing.
  await row.click();
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(queries).toHaveText(["Sepsis Recognition", "Sepsis Treatment"]);
  await expect(go).toHaveAttribute("title", /One Undo removes them/);
  await expect(cancel).toHaveAttribute("title", "Close without going online");
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  assert.deepEqual(await calls(), [], "Cancel never goes online");
  assert.equal((await drafts()).length, 0);

  // Search: one video and one picture per topic, each a draft with its source chip.
  await globe.click();
  await go.click();
  await expect(page.getByText("Found 4 videos and pictures as drafts, each with its source.")).toBeVisible({ timeout: 15_000 });
  assert.deepEqual(await calls(), ["ytsearch2:Sepsis Recognition", "ytsearch2:Sepsis Treatment"]);
  const found = await drafts();
  assert.equal(found.length, 4);
  assert.equal(new Set(found.map(magnet => magnet.fields.run)).size, 1, "one run");
  assert.ok(found.every(magnet => magnet.fields.kind === "link" && /^https:\/\//.test(magnet.fields.credit?.url ?? "")));
  assert.equal(found.filter(magnet => magnet.fields.credit.licence === "CC BY-SA 4.0").length, 2);
  await expect(page.locator("[data-draft-credit]")).toHaveCount(4);

  // One Undo removes every find; the note never changed.
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);

  // Keyboard: Enter opens the dialog, Escape closes it without going online, Enter on Search runs it.
  await globe.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  assert.equal((await calls()).length, 2, "Escape never goes online");
  await globe.focus();
  await page.keyboard.press("Enter");
  await go.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(4);
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("study up find desktop: ok");
