import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, realpath, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const repository = fileURLToPath(new URL("..", import.meta.url));
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "bases-desktop-"))), vault = path.join(root, "vault"), profile = path.join(root, "profile");
for (const folder of [vault, path.join(vault, "Library"), profile]) await mkdir(folder, { recursive: true });
const qa = process.env.OMARKIE_QA_DIR || path.join(root, "qa"); await mkdir(qa, { recursive: true });
const book = (author, pages, status, extra = "") => `---\nauthor: ${author}\npages: ${pages}\nread: 0\nstatus: ${status}\npublished: 1900\n${extra}---\n# ${author}\n\nNotes here.\n`;
const notes = {
  "home.md": "# Home\n\nStart.\n",
  "shelf.md": "# Shelf\n\n![[reading.base#Unread]]\n\n![[reading.base#All books]]\n\n![[reading.base#Nope]]\n\n![[missing.base]]\n",
  "Library/Moby.md": book("Melville", 600, "reading"),
  "Library/Dune.md": book("Herbert", 500, "todo"),
  "Library/Emma.md": book("Austen", 400, "todo"),
  "Library/Ulysses.md": book("Joyce", 700, "done"),
  "Library/Old.md": book("Anon", 900, "todo", "tags: [archive]\n"),
  "Outside.md": book("Elsewhere", 1000, "todo"),
};
for (const [relative, content] of Object.entries(notes)) await writeFile(path.join(vault, relative), content);
const reading = await readFile(path.join(repository, "tests/fixtures/bases/reading.base"), "utf8");
await writeFile(path.join(vault, "reading.base"), reading);
const home = { id: "home.md", path: path.join(vault, "home.md"), name: "home.md", content: notes["home.md"], savedContent: notes["home.md"], diskHash: createHash("sha256").update(notes["home.md"]).digest("hex"), bom: false, encoding: "utf-8", lineEnding: "\n" };
await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, folder: vault, activeId: "home.md", documents: [home] }));

async function launch(language) {
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const application = await electron.launch({ args: [repository, ...headlessArguments], env });
  const page = await application.firstWindow(), errors = [], outbound = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/^https?:/.test(request.url())) outbound.push(request.url()); });
  await fullSize(application, page);
  await page.evaluate(() => localStorage.setItem("omarkie-autosave", "false"));
  return { application, page, errors, outbound };
}
async function theme(page, name) {
  await page.evaluate(name => { localStorage.setItem("omarkie-theme", name); localStorage.setItem("omarkie-theme-chosen", "true"); }, name);
  await page.reload(); await page.locator(".app-shell").waitFor();
}

let { application, page, errors, outbound } = await launch("en");
try {
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const dialog = page.getByRole("dialog", { name: "reading", exact: true });
  const rows = dialog.locator(".base-row");
  const names = () => rows.locator(":is(td.base-name, .base-card-title)").allTextContents();
  await expect(rich.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await page.reload(); await page.locator(".app-shell").waitFor();

  await page.getByRole("button", { name: "reading.base", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".base-path")).toHaveText("reading.base");
  await expect(dialog.getByRole("tab")).toHaveText(["Unread", "All books"]);
  await expect(dialog.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(names).toEqual(["Moby", "Dune"]);
  await expect(dialog.locator("th")).toHaveText(["Title", "Author", "pages"]);
  await expect(dialog.locator(".base-count")).toHaveText("Showing 2 of 3 notes");
  await expect(dialog.locator(".base-notice")).toHaveText(["Formula \"pages_left\" is not calculated."]);
  await expect(dialog.locator("th.base-number")).toHaveText(["pages"]);
  await dialog.screenshot({ path: path.join(qa, "bases-light-en.png") });

  await dialog.getByRole("tab", { name: "Unread" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "All books" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("tab", { name: "All books" })).toBeFocused();
  await expect.poll(async () => (await names()).length).toBe(5);
  await expect(dialog.locator(".base-count")).toHaveText("Notes: 5");
  await expect(dialog.locator("ul.base-cards > li.base-card")).toHaveCount(5);
  await expect(dialog.locator(".base-card").first().locator("dt")).toHaveText(["Author", "published"]);
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(rows.nth(1)).toBeFocused();
  await dialog.screenshot({ path: path.join(qa, "bases-cards-light-en.png") });
  await dialog.getByRole("tab", { name: "All books" }).focus();
  await page.keyboard.press("Home");
  await expect(dialog.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(names).toEqual(["Moby", "Dune"]);

  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await dialog.screenshot({ path: path.join(qa, "bases-keyboard-en.png") });
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Herbert");

  await rich.getByText("Notes here.", { exact: true }).click();
  await page.keyboard.press("End"); await page.keyboard.type(" #archive");
  await page.getByRole("button", { name: "reading.base", exact: true }).click();
  await expect.poll(names).toEqual(["Moby", "Emma"]);
  await expect(dialog.locator(".base-count")).toHaveText("Notes: 2");
  assert.equal(await readFile(path.join(vault, "Library/Dune.md"), "utf8"), notes["Library/Dune.md"], "draft stays unsaved");

  await writeFile(path.join(vault, "Library/Moby.md"), book("Melville", 600, "done"));
  await writeFile(path.join(vault, "Library/New.md"), book("Fresh", 800, "todo"));
  await expect.poll(names, { timeout: 15_000 }).toEqual(["New", "Emma"]);
  await rename(path.join(vault, "Library/New.md"), path.join(vault, "Outside-new.md"));
  await expect.poll(names, { timeout: 15_000 }).toEqual(["Emma"]);
  await expect(dialog.locator(".base-count")).toHaveText("Notes: 1");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "shelf.md", exact: true }).click();
  await expect(rich.getByRole("heading", { name: "Shelf", exact: true })).toBeVisible();
  const embeds = rich.locator(".note-embed"), embedNames = () => embeds.first().locator("td.base-name").allTextContents();
  await expect(embeds.locator(".note-embed-open")).toHaveText(["reading › Unread", "reading › All books", "reading › Unread", "missing.base"]);
  await expect.poll(embedNames).toEqual(["Emma"]);
  await expect(embeds.first().locator(".base-row").first()).not.toHaveAttribute("tabindex");
  await expect(embeds.nth(1).locator(".base-card")).toHaveCount(5);
  // One read in the page: a redraw after the file changes above can replace the cards between two separate reads.
  const [cardList, firstCard, secondCard] = await rich.evaluate(root => { const list = root.querySelectorAll(".note-embed")[1].querySelector(".base-cards"); return [list, ...[...list.querySelectorAll(".base-card")].slice(0, 2)].map(item => { const { x, y } = item.getBoundingClientRect(); return { x, y }; }); });
  assert.ok(firstCard.x - cardList.x < 8 && firstCard.y === secondCard.y, "embedded cards drop the editor's list indent and line up");
  await expect(embeds.nth(2).locator(".base-notice-alert")).toHaveText("View \"Nope\" not found; showing \"Unread\".");
  await expect(embeds.nth(3).locator(".note-embed-message")).toHaveText("Embedded base not found.");
  await writeFile(path.join(vault, "Library/Ulysses.md"), book("Joyce", 700, "todo"));
  await expect.poll(embedNames, { timeout: 15_000 }).toEqual(["Ulysses", "Emma"]);
  await page.screenshot({ path: path.join(qa, "bases-embed-light-en.png") });

  await embeds.first().locator("td.base-name", { hasText: "Emma" }).click();
  await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Austen");
  await page.getByRole("button", { name: "shelf.md", exact: true }).click();
  await rich.getByRole("heading", { name: "Shelf", exact: true }).click();
  await page.keyboard.press("End"); await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const htmlPath = path.join(root, "shelf.html");
  await application.evaluate(({ dialog, BrowserWindow }, htmlPath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: htmlPath });
    BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "html" });
  }, htmlPath);
  await expect.poll(async () => { try { return (await readFile(htmlPath, "utf8")).includes("base-table"); } catch { return false; } }).toBe(true);
  const html = await readFile(htmlPath, "utf8");
  assert.match(html, /<a [^>]*href="reading\.base"[^>]*>reading › Unread<\/a>/);
  assert.match(html, /<td class="base-name">Ulysses<\/td>/);
  assert.match(html, /<li class="base-card base-row"/);
  assert.equal(await readFile(path.join(vault, "shelf.md"), "utf8"), notes["shelf.md"]);

  await theme(page, "dark");
  await page.getByRole("button", { name: "reading.base", exact: true }).click();
  await expect(dialog.locator(".base-count")).toHaveText(/^Notes: \d+$/);
  await dialog.screenshot({ path: path.join(qa, "bases-dark-en.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "shelf.md", exact: true }).click();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document .note-embed .base-table").first()).toBeVisible();
  await page.screenshot({ path: path.join(qa, "bases-embed-dark-en.png") });
  assert.equal(await readFile(path.join(vault, "reading.base"), "utf8"), reading, "looking at a base never writes it");

  // Intent: make a new Base from the app, change a value in its cell with Undo, group and total its rows.
  const onDisk = relative => readFile(path.join(vault, relative), "utf8"), books = page.getByRole("dialog", { name: "Books", exact: true });
  const cell = (name, column) => books.locator(`.base-row[data-path$="/${name}.md"] [data-column="${column}"]`);
  const drawn = () => books.locator("tbody tr, tfoot tr").evaluateAll(rows => rows.map(row => [...row.children].map(item => item.textContent.trim()).join(" | ").trim()));
  const total = books.locator("tfoot td.base-number");
  await page.getByRole("button", { name: "reading.base", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "New Base…", exact: true }).click();
  await page.getByRole("dialog", { name: "New Base", exact: true }).getByRole("textbox").fill("Books");
  await page.keyboard.press("Enter");
  await expect(books.getByLabel("Add a column", { exact: true })).toBeFocused();
  await expect(books.locator("th")).toHaveText(["Name"]);
  await expect(books.locator(".base-row")).toHaveCount(Object.keys(notes).length + 1);
  for (const column of ["Pages", "status", "in stock"]) { await page.keyboard.type(column); await page.keyboard.press("Enter"); await expect(books.getByLabel("Add a column", { exact: true })).toHaveValue(""); }
  await expect(books.locator("thead th")).toHaveText(["Name", "pages", "status", "in stock"]);
  await books.getByLabel("Total of pages", { exact: true }).selectOption({ label: "Sum" });
  await books.getByRole("combobox", { name: "Group by", exact: true }).selectOption({ label: "status" });
  await expect.poll(drawn).toEqual([
    "doneNotes: 1", "Moby | 600 | done |", "| Sum 600 |  |",
    "todoNotes: 6", "Dune | 500 | todo |", "Emma | 400 | todo |", "Old | 900 | todo |", "Ulysses | 700 | todo |", "Outside-new | 800 | todo |", "Outside | 1000 | todo |", "| Sum 4300 |  |",
    "No valueNotes: 2", "home |  |  |", "shelf |  |  |",
    "Totals | Sum 4900 |  |",
  ]);
  await expect.poll(() => onDisk("Books.base")).toBe("views:\n  - type: table\n    name: Table\n    order:\n      - file.name\n      - pages\n      - status\n      - in stock\n    summaries:\n      pages: Sum\n    groupBy:\n      property: status\n      direction: ASC\n");
  await books.getByRole("button", { name: "Columns and groups", exact: true }).click();

  // A note that is not open is written at once; the rest of it stays, and Undo and Redo go both ways.
  const ulysses = await onDisk("Library/Ulysses.md"), longer = ulysses.replace("pages: 700", "pages: 750");
  await cell("Ulysses", "pages").click();
  await page.keyboard.type("750"); await page.keyboard.press("Enter");
  await expect(total).toHaveText("Sum 4950");
  assert.equal(await onDisk("Library/Ulysses.md"), longer);
  await expect(cell("Ulysses", "pages")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(total).toHaveText("Sum 4900");
  assert.equal(await onDisk("Library/Ulysses.md"), ulysses);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(total).toHaveText("Sum 4950");
  assert.equal(await onDisk("Library/Ulysses.md"), longer);

  // Regression: a view loaded just before a field opened was drawn over it, and what was typed went nowhere. Escape and
  // F2 in one task put the opening between the two; the note behind the dialog tells when the changed file was read.
  await cell("Ulysses", "pages").click();
  await writeFile(path.join(vault, "Library/Old.md"), notes["Library/Old.md"].replace("author: Anon", "author: Anonymous").replace("pages: 900", "pages: 950"));
  const kept = await page.evaluate(async () => {
    const press = (target, key) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    for (let after = 0; after < 10;) {
      const field = document.querySelector(".base-dialog .base-field"), cell = field.closest("[data-column]");
      press(field, "Escape"); press(cell, "F2");
      const opened = document.querySelector(".base-dialog .base-field");
      await new Promise(resolve => setTimeout(resolve, 50));
      if (!opened?.isConnected) return false;
      if ([...document.querySelectorAll(".rich-document .note-embed")].some(embed => embed.textContent.includes("Anonymous"))) after += 1;
    }
    return true;
  });
  assert.ok(kept, "an open field stays while the table behind it changes");
  await page.keyboard.press("Escape");
  await expect(total).toHaveText("Sum 5000");
  await writeFile(path.join(vault, "Library/Old.md"), notes["Library/Old.md"]);
  await expect(total).toHaveText("Sum 4950", { timeout: 15_000 });

  // Escape keeps the value; by keyboard alone, a new status moves the note to its group and a new property is added.
  await page.keyboard.press("Enter"); await page.keyboard.type("1"); await page.keyboard.press("Escape");
  await expect(books).toBeVisible();
  await expect(cell("Ulysses", "pages")).toHaveText("750");
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("F2"); await page.keyboard.type("done");
  await page.keyboard.press("Tab"); await page.keyboard.type("2"); await page.keyboard.press("Enter");
  await expect.poll(async () => (await drawn()).slice(0, 4)).toEqual(["doneNotes: 2", "Moby | 600 | done |", "Ulysses | 750 | done | 2", "| Sum 1350 |  |"]);
  await expect.poll(() => onDisk("Library/Ulysses.md")).toBe(longer.replace("status: todo", "status: \"done\"").replace("published: 1900\n", "published: 1900\n\"in stock\": 2\n"));
  await books.screenshot({ path: path.join(qa, "bases-grouped-dark-en.png") });

  // Closing the Base keeps its Undo.
  await page.keyboard.press("Escape");
  await expect(books).toBeHidden();
  await page.getByRole("button", { name: "Books.base", exact: true }).click();
  for (let step = 0; step < 3; step++) await books.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(total).toHaveText("Sum 4900");
  await expect.poll(() => onDisk("Library/Ulysses.md")).toBe(ulysses);

  // A note open with unsaved words takes the value into its draft: the words stay, and nothing is saved early.
  await cell("Dune", "pages").click();
  await page.keyboard.type("510"); await page.keyboard.press("Enter");
  await expect(total).toHaveText("Sum 4910");
  assert.equal(await onDisk("Library/Dune.md"), notes["Library/Dune.md"]);
  await books.locator('.base-row[data-path$="/Dune.md"] .base-name').click();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document p").first()).toContainText("Notes here. #archive");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => onDisk("Library/Dune.md")).toBe(notes["Library/Dune.md"].replace("pages: 500", "pages: 510").replace("Notes here.", "Notes here. #archive"));
  for (const relative of ["Library/Emma.md", "Library/Old.md", "Outside.md", "home.md", "shelf.md"]) assert.equal(await onDisk(relative), notes[relative], relative);
  assert.deepEqual(errors, []);
  assert.deepEqual(outbound, []);
} finally { await closeElectron(application); }

({ application, page, errors, outbound } = await launch("es"));
try {
  const dialog = page.getByRole("dialog", { name: "reading", exact: true });
  for (const [name, file] of [["light", "bases-light-es.png"], ["dark", "bases-dark-es.png"]]) {
    await theme(page, name);
    await page.getByRole("button", { name: "reading.base", exact: true }).click();
    await expect(dialog.locator(".base-path")).toHaveText("reading.base");
    await expect(dialog.locator(".base-count")).toHaveText(/^Notas: \d+$/);
    await dialog.screenshot({ path: path.join(qa, file) });
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outbound, []);
} finally { await closeElectron(application); }
console.log("PASS: a .base opens from the sidebar, switches views and rows by keyboard and follows drafts and external edits/renames without writing the base; a new Base takes columns, groups and totals, and a cell edit reaches the note with Undo and Redo");
