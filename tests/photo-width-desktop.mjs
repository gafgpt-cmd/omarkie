// npm run build && node tests/photo-width-desktop.mjs
// Intent (a reader's request): a landscape photo alone on its line fills the text column, both edges level with the
// text, while a square or tall one keeps a sensible size. Sizes the writer gave, floats, table cells, small pictures
// and the Off setting stay as they were. The shape limits live in src/editor/pictureShape.ts. Two faults found on the
// way are kept from coming back: a PDF stretched each photo wider than the page and left late photos blank.
// A photo in an embedded note follows the same rule against the embed's own text, before and after it loads.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";

const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-photo-width-")), file = path.join(root, "coast.md"), pdf = path.join(root, "coast.pdf");
const photo = (source, width, height) => sharp(path.join(process.cwd(), "docs/showcase/images", source)).resize(width, height, { fit: "cover" }).jpeg().toBuffer();
const photos = {
  "still.jpg": ["coast-sunrise.jpg", 320, 180], "panorama.jpg": ["coast-sunrise.jpg", 2400, 1020],
  "harbour-small.jpg": ["harbour.jpg", 340, 255], "harbour.jpg": ["harbour.jpg", 2000, 1500],
  "village-small.jpg": ["hill-village.jpg", 250, 250], "village.jpg": ["hill-village.jpg", 1500, 1500],
  "lighthouse-small.jpg": ["lighthouse.jpg", 300, 400], "lighthouse.jpg": ["lighthouse.jpg", 3000, 4000],
  "strip.jpg": ["garden-plan.jpg", 360, 1600], "icon.jpg": ["lemon-cake.jpg", 64, 48], "badge.jpg": ["solar-orbits.png", 320, 40],
};
for (const [name, picture] of Object.entries(photos)) await writeFile(path.join(root, name), await photo(...picture));
const embedded = (await photo("harbour.jpg", 340, 255)).toString("base64");
const text = "The harbour wakes before the sun does. Boats leave one after another, their lamps still lit, and the first bread comes out of the oven on the corner. We walked the length of the quay twice, and then sat on the wall until the wind turned.";
const content = ["# Coast", text,
  "![Panorama](panorama.jpg)", "![Harbour](harbour.jpg)", "![Village](village.jpg)", "![Strip](strip.jpg)",
  "![Icon](icon.jpg)", "![Badge](badge.jpg)", "![Small village](village-small.jpg)", "![Small lighthouse](lighthouse-small.jpg)",
  "![Small harbour](harbour-small.jpg)", '<img src="harbour-small.jpg" alt="HTML harbour">', `![Embedded harbour](data:image/jpeg;base64,${embedded})`,
  "![Sized harbour](harbour.jpg){width=200}", '<img src="harbour.jpg" alt="Styled harbour" style="width: 180px">',
  `${text} ![Inline harbour](harbour-small.jpg) ${text}`,
  "| Place | Note |\n| --- | --- |\n| ![Table harbour](harbour-small.jpg) | Quay |",
  `![Floated harbour](harbour-small.jpg){float=right}\n\n${text} ${text} ${text}`,
  "## Last", text, "![Late still](still.jpg)", text, "![Late lighthouse](lighthouse.jpg)", text].join("\n\n") + "\n";
await writeFile(file, content);
// The embedded note sits in its own folder, and enough text comes first that its photos are still to load when it opens.
await mkdir(path.join(root, "album"));
for (const [name, picture] of Object.entries({ "wide.jpg": photos["still.jpg"], "large.jpg": photos["harbour.jpg"], "square.jpg": photos["village-small.jpg"], "tall.jpg": photos["lighthouse.jpg"], "icon.jpg": photos["icon.jpg"] })) await writeFile(path.join(root, "album", name), await photo(...picture));
const visit = "# Visit\n\n![[Album]]\n", album = ["# Album", ...Array(80).fill(text),
  "![Album wide](wide.jpg)", text, "![Album large](large.jpg)", text, '<img src="wide.jpg" alt="Album HTML wide">', text,
  "![Album square](square.jpg)", text, "![Album tall](tall.jpg)", text, "![Album icon](icon.jpg)", text,
  "![Album sized](large.jpg){width=200}", text, '<img src="large.jpg" alt="Album styled" style="width: 180px">', text].join("\n\n") + "\n";
await writeFile(path.join(root, "visit.md"), visit);
await writeFile(path.join(root, "album", "Album.md"), album);
await writeFile(path.join(root, "preferences.json"), JSON.stringify({ editorColumns: 127, fontSize: 16 }));
const documents = [["coast", content], ["visit", visit]].map(([id, content]) => ({ id, path: path.join(root, `${id}.md`), name: `${id}.md`, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), bom: false, lineEnding: "\n" }));
await writeFile(path.join(root, "session.json"), JSON.stringify({ version: 1, folder: root, activeId: "coast", documents }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: root, OMARKIE_LANGUAGE: "en" }, { filesClosed: true }); delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await rich.getByRole("heading", { name: "Last", exact: true }).waitFor({ state: "attached" });
  const resize = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, ...size }), { width, height });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
  };
  const image = name => rich.getByRole("img", { name, exact: true });
  const loaded = name => image(name).evaluate(image => image.complete && image.naturalWidth > 0);
  // The text's own box, so "fills the column" is measured against the words above and below the photo.
  const box = name => image(name).evaluate(image => {
    const words = [...image.closest(".note-embed-body, .rich-document").querySelectorAll("p")].find(line => !line.querySelector("img") && line.textContent.startsWith("The harbour")).getBoundingClientRect();
    const { left, right, width, height } = image.getBoundingClientRect();
    return { size: [width, height], gaps: [left - words.left, words.right - right], column: words.width };
  });
  const near = (actual, expected, what) => assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) <= 1), `${what}: ${actual.map(value => value.toFixed(1)).join(" × ")}, expected ${expected.map(value => value.toFixed(1)).join(" × ")}`);
  const fills = async (name, [width, height], where) => {
    const { size, gaps, column } = await box(name);
    near(size, [column, column * height / width], `${name} ${where}`);
    near(gaps, [0, 0], `${name} edges ${where}`);
  };

  await resize(1600, 1100);
  // The room is kept before the photo arrives, so the text below does not jump.
  for (const name of ["Late still", "Late lighthouse"]) assert.equal(await loaded(name), false, `${name} is still to load`);
  await fills("Late still", [320, 180], "before it loads");
  near((await box("Late lighthouse")).size, [450, 600], "Late lighthouse before it loads");

  // Photos load as they are scrolled near.
  for (const name of await rich.locator("img").evaluateAll(images => images.map(image => image.alt))) {
    await image(name).evaluate(image => image.scrollIntoView({ block: "center" }));
    await expect.poll(() => loaded(name)).toBe(true);
  }
  for (const [where, width] of [["in a wide window", 1600], ["in a narrow window", 800]]) {
    await resize(width, 1100);
    await fills("Panorama", [2400, 1020], where);
    await fills("Harbour", [2000, 1500], where);
    await fills("Small harbour", [340, 255], where);
    await fills("HTML harbour", [340, 255], where);
    await fills("Embedded harbour", [340, 255], where);
    await fills("Late still", [320, 180], where);
    for (const [name, size] of Object.entries({
      "Village": [600, 600], "Late lighthouse": [450, 600], "Small lighthouse": [450, 600],
      // Twice their own size, the limit in Preferences.
      "Small village": [500, 500], "Strip": [720, 3200], "Icon": [128, 96], "Badge": [640, 80],
      "Sized harbour": [200, 150], "Styled harbour": [180, 135],
      "Inline harbour": [340, 255], "Table harbour": [340, 255], "Floated harbour": [340, 255],
    })) near((await box(name)).size, size, `${name} ${where}`);
  }

  // The limit in Preferences: at 1.5× landscape still fills and the others grow less; Off enlarges nothing.
  await resize(1600, 1100);
  const limit = async (scale, sizes) => {
    await page.keyboard.press("ControlOrMeta+,");
    const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
    await preferences.getByRole("combobox", { name: "Standalone image scale limit" }).selectOption(String(scale));
    await preferences.getByRole("button", { name: "Done", exact: true }).click();
    for (const [name, size] of Object.entries(sizes)) await expect.poll(async () => (await box(name)).size.map(Math.round), { message: `${name} at ${scale}×` }).toEqual(size);
  };
  await limit(1.5, { "Small village": [375, 375], "Small lighthouse": [450, 600], "Late lighthouse": [450, 600] });
  await fills("Late still", [320, 180], "at 1.5×");
  await limit(1, { "Late still": [320, 180], "Small harbour": [340, 255], "Small village": [250, 250], "Small lighthouse": [300, 400] });
  // Off also lifts the height limit, as before: a large tall photo is as wide as the text.
  await fills("Late lighthouse", [3000, 4000], "when off");
  await limit(2, { "Late lighthouse": [450, 600] });

  // The same photos inside an embedded note.
  const open = id => app.evaluate(({ BrowserWindow }, document) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "opened", document }), documents.find(record => record.id === id));
  await open("visit");
  const embeddedSizes = async where => {
    for (const [name, shape] of Object.entries({ "Album wide": [320, 180], "Album large": [2000, 1500], "Album HTML wide": [320, 180] })) await fills(name, shape, where);
    for (const [name, size] of Object.entries({ "Album square": [500, 500], "Album tall": [450, 600], "Album icon": [128, 96], "Album sized": [200, 150], "Album styled": [180, 135] })) near((await box(name)).size, size, `${name} ${where}`);
  };
  const names = ["Album wide", "Album large", "Album HTML wide", "Album square", "Album tall", "Album icon", "Album sized", "Album styled"];
  await image("Album styled").waitFor({ state: "attached" });
  for (const name of names) assert.equal(await loaded(name), false, `${name} is still to load`);
  await embeddedSizes("in an embedded note before it loads");
  for (const name of names) {
    await image(name).evaluate(image => image.scrollIntoView({ block: "center" }));
    await expect.poll(() => loaded(name)).toBe(true);
  }
  await embeddedSizes("in an embedded note");
  await open("coast");
  await rich.getByRole("heading", { name: "Last", exact: true }).waitFor({ state: "attached" });

  // A slow disk at print time: each photo arrives late, and none may be missing from the page.
  await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["omarkie-asset://*/*"] }, (_, respond) => setTimeout(() => respond({}), 3000)));
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, pdf);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "pdf" }));
  await expect.poll(() => readFile(pdf).then(bytes => bytes.subarray(0, 4).toString(), () => ""), { timeout: 30000 }).toBe("%PDF");
  // Size on paper in CSS px: stored pixels over the resolution they print at, 96 px to the inch.
  const { stdout } = await promisify(execFile)("pdfimages", ["-list", pdf]);
  const printed = stdout.split("\n").slice(2).map(line => line.trim().split(/\s+/)).filter(row => row[2] === "image")
    .map(row => ({ stored: `${row[3]}x${row[4]}`, size: [row[3] / row[12] * 96, row[4] / row[13] * 96] }));
  // A photo cut by a page break is listed once per page, so sizes are looked up, not counted.
  const onPaper = stored => printed.filter(picture => picture.stored === stored).map(picture => picture.size);
  const paper = onPaper("2400x1020")[0]?.[0];
  assert.ok(paper > 600 && paper < 794, `the panorama fills the text of an A4 page: ${paper}`);
  // pdfimages rounds to whole pixels per inch, so a size read back can be off by a few px.
  const prints = (stored, sizes) => {
    const found = onPaper(stored);
    for (const [width, height] of sizes) assert.ok(found.some(size => Math.abs(size[0] - width) <= 4 && Math.abs(size[1] - height) <= 4), `${stored} on paper: ${JSON.stringify(found)}, expected ${width} × ${height}`);
  };
  prints("2400x1020", [[paper, paper * 1020 / 2400]]);
  prints("2000x1500", [[paper, paper * 0.75], [200, 150], [180, 135]]);
  prints("1500x1500", [[600, 600]]);
  prints("3000x4000", [[450, 600]]);
  // Paper enlarges nothing.
  prints("320x180", [[320, 180]]);
  prints("300x400", [[300, 400]]);
} finally { await closeElectron(app); }
