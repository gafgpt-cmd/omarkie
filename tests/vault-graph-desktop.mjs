// Intent: the note graph covers every note in the vault, with zoom, a filter and a view around the open note.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { menuCommand } from "./menu-command.mjs";

const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "vault-graph-"))), vault = path.join(root, "vault"), profile = path.join(root, "profile");
await mkdir(profile, { recursive: true });
// 1,250 notes: past both the old 200 drawn and the 1,000 of the folder listing. Each week's lectures link to its first one.
const notes = {};
for (let week = 1; week <= 25; week++) for (let day = 1; day <= 50; day++) notes[`Week ${String(week).padStart(2, "0")}/Lecture ${week}-${day}.md`] = `# Lecture ${week}-${day}\n${day > 1 ? `\nBuilds on [[Lecture ${week}-1]].\n` : ""}`;
notes["Week 25/Lecture 25-50.md"] += "\n[[Lecture 25-49]]\n";
for (const relative of Object.keys(notes)) await mkdir(path.dirname(path.join(vault, relative)), { recursive: true });
await Promise.all(Object.entries(notes).map(([relative, content]) => writeFile(path.join(vault, relative), content)));
const first = "Week 01/Lecture 1-2.md", content = notes[first];
await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, folder: vault, activeId: "a", documents: [{ id: "a", path: path.join(vault, first), name: path.basename(first), content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), bom: false, encoding: "utf-8" }] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const application = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await application.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await fullSize(application, page);
  const heading = page.locator(".document-editor:not([hidden]) .rich-document").getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Lecture 1-2");
  const dialog = page.getByRole("dialog", { name: "Document tools", exact: true }), graph = dialog.getByRole("group", { name: "Vault graph", exact: true });
  const canvas = graph.locator("canvas"), filter = graph.getByLabel("Filter notes"), count = graph.getByRole("status");
  const settled = () => expect(graph).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  const show = async () => {
    await menuCommand(page, "Document tools…");
    await dialog.getByRole("button", { name: "Vault graph", exact: true }).click();
    await settled();
  };
  const middle = async () => { await canvas.scrollIntoViewIfNeeded(); const box = await canvas.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };

  await show();
  await expect(count).toContainText("Notes: 1,250 of 1,250");
  await expect(count).toContainText("Links: 1,226");
  await expect(dialog.getByRole("alert")).toHaveCount(0);

  // The one note left by the filter is drawn in the middle, and a click there opens it.
  await filter.fill("week 25 lecture 25-50");
  await expect(count).toContainText("Notes: 1 of 1,250");
  await page.mouse.click(...await middle());
  await expect(dialog).toBeHidden();
  await expect(heading).toHaveText("Lecture 25-50");

  await show();
  await graph.getByRole("button", { name: "Around the open note", exact: true }).click();
  await settled();
  await expect(count).toContainText("Notes: 3 of 1,250");
  await expect(count).toContainText("Links: 3");
  await graph.getByLabel("Links away").selectOption("2");
  await settled();
  await expect(count).toContainText("Notes: 50 of 1,250");
  await graph.getByRole("button", { name: "Every note", exact: true }).click();
  await settled();

  // Moved 60 px left of the middle, the note ends 118 px away after the wheel (1.41 times) and the button (1.4 times) zoom in.
  await filter.fill("week 07 lecture 7-7");
  await expect(count).toContainText("Notes: 1 of 1,250");
  const [x, y] = await middle(), over = () => canvas.evaluate(element => element.style.cursor);
  await canvas.press("ArrowRight");
  await page.mouse.move(x - 60, y);
  await expect.poll(over).toBe("pointer");
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -250);
  await graph.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.mouse.move(x - 60, y);
  await expect.poll(over).toBe("");
  await page.mouse.move(x - 118, y);
  await expect.poll(over).toBe("pointer");
  await graph.getByRole("button", { name: "Fit the graph", exact: true }).click();
  await page.mouse.move(x, y);
  await expect.poll(over).toBe("pointer");
  assert.deepEqual(errors, []);
  console.log("vault graph passed");
} finally { await closeElectron(application); }
