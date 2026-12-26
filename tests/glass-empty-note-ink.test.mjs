import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import react from "@vitejs/plugin-react";
import fc from "fast-check";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";
import { buildMarkdownExport } from "../shared/glass-export.mjs";
import { inkSvg } from "../shared/glass-merge.mjs";
import { validInkBox, validInkParts } from "../shared/ink-core.mjs";

let server, model, fold;
const scratch = [];
before(async () => {
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  model = await server.ssrLoadModule("/src/glass/ink-model.ts");
  fold = await server.ssrLoadModule("/src/components/fold/glass-marks.ts");
});
after(async () => {
  await server?.close();
  for (const root of scratch) await rm(root, { recursive: true, force: true });
});

const text = "The heart has four chambers.";
const sized = (element, box) => { element.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => box }); };
// A page 640 px wide whose text column starts at 565, 58; every line of text adds a paragraph below the last.
function notePage(lines = [], { width = 640, height = 800, shown = true } = {}) {
  const { window } = new JSDOM(`<!doctype html><body><div style="padding: 28px 30px 100px">${lines.map(() => "<p></p>").join("")}</div></body>`);
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.document = window.document;
  const page = window.document.querySelector("div");
  sized(page, { left: 535, top: 30, width, height });
  const blocks = [...page.children].map((element, index) => {
    sized(element, shown ? { left: 565, top: 58 + 44 * index, width: width - 60, height: 28 } : { left: 0, top: 0, width: 0, height: 0 });
    return { block: lines[index], headings: [], line: 2 * index + 1, kind: "paragraph", element };
  });
  return { page, blocks };
}
const split = ({ page, blocks }, points) => model.splitStroke(points.map(([x, y]) => ({ x, y, pressure: 0.5 })), model.liveBoxes(blocks), blocks, page);
const place = ({ page, blocks }, parts) => {
  const { placed, orphans } = model.placeInk([{ id: "m-ink", tool: "pen", color: "#24292f", size: 4, parts }], blocks, { left: 0, top: 0 }, page);
  assert.equal(orphans, 0);
  return placed.flatMap(item => item.points.map(([x, y]) => [item.x + x, item.y + y]));
};
const near = (seen, wanted, message) => {
  assert.equal(seen.length, wanted.length, message);
  seen.forEach((point, index) => assert.ok(Math.hypot(point[0] - wanted[index][0], point[1] - wanted[index][1]) <= 0.5, `${message}: ${point} is not ${wanted[index]}`));
};
// In the text column, above and below its first line, and out in both margins.
const drawn = [[600, 40], [700, 300], [900, 520], [500, 610], [1300, 700]];

test("ink drawn anywhere in an empty note is one page part the journal takes, and typing leaves it where it was drawn", () => {
  const empty = notePage(), reopened = notePage(), typed = notePage([text]), longer = notePage([text, "More.", "And more."], { height: 2400 });
  fc.assert(fc.property(
    fc.array(fc.tuple(fc.double({ min: 0, max: 7680, noNaN: true }), fc.double({ min: 0, max: 4320, noNaN: true })), { minLength: 1, maxLength: 12 }),
    points => {
      const parts = split(empty, points);
      assert.deepEqual(parts.map(part => part.box), [{ kind: "page" }]);
      assert.ok(validInkParts(parts), "the journal takes the stroke");
      near(place(reopened, parts), points, "the note opened again");
      near(place(typed, parts), points, "the first line typed");
      near(place(longer, parts), points, "a longer note on a taller page");
    },
  ), { seed: 0x5eed2026, numRuns: 200 });
});

test("ink hangs from the page only while no text is on screen", () => {
  assert.equal(split(notePage([text], { shown: false }), drawn)[0].box.kind, "page", "a paragraph that is not drawn cannot hold ink");
  assert.ok(split(notePage([text]), drawn).every(part => part.box.kind === "block"), "one line of text is enough to hold it");
});

test("page ink follows the text column when the window narrows, and keeps its height", () => {
  const parts = split(notePage(), drawn);
  // The column goes from 580 to 290 px: ink inside it halves its distance from the left edge, margin ink keeps its own.
  near(place(notePage([text], { width: 350 }), parts), [[582.5, 40], [632.5, 300], [732.5, 520], [500, 610], [1010, 700]], "half as wide");
});

test("the page box takes no other fields", () => {
  assert.equal(validInkBox({ kind: "page" }), true);
  for (const box of [{ kind: "page", index: 0 }, { kind: "page", text: "x" }, { kind: "sheet" }]) assert.equal(validInkBox(box), false, JSON.stringify(box));
});

test("Fold shows page ink with the note's first paragraph and never in doubt", () => {
  const magnets = [{ id: "m-ink", fields: { kind: "ink", tool: "pen", color: "#24292f", size: 4, parts: split(notePage(), drawn) } }];
  const context = nodes => ({ text: "", from: 0, to: 0, index: 0, headings: [], nodes });
  const [mark] = fold.glassMarks(magnets, context([{ id: "n3", line: 3, kind: "paragraph", source: text, from: 0, to: text.length }]));
  assert.equal(mark.line, 3);
  assert.equal(mark.check, undefined);
  assert.equal(fold.glassMarks(magnets, context([]))[0].line, null, "an empty note has no paragraph to fold");
});

async function vault(content) {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-empty-note-ink-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), appData = path.join(root, "app-data"), file = path.join(folder, "new.md");
  await mkdir(folder); await mkdir(appData);
  await writeFile(file, content);
  const open = () => new GlassService({ root: folder, appData, device: "test-device" }).open();
  return { file, open, fields: { kind: "ink", layer: "ink", tool: "pen", color: "#24292f", size: 4, parts: split(notePage(), drawn) } };
}

test("the journal keeps page ink through closing, reopening, deleting and restoring", async () => {
  const { file, open, fields } = await vault("");
  let service = await open();
  try {
    await service.request({ action: "add", note: "new.md", magnet: "m-page", fields });
    await service.close();
    service = await open();
    await service.request({ action: "delete", note: "new.md", magnet: "m-page" });
    await service.request({ action: "restore", note: "new.md", magnet: "m-page" });
    const [magnet] = (await service.request({ action: "list", note: "new.md" })).magnets;
    near(place(notePage([text]), model.inkStrokeFromMagnet(magnet).parts), drawn, "read back from the journal");
    assert.equal(await readFile(file, "utf8"), "", "ink never writes to the note");
  } finally { await service.close(); }
});

const picture = "!\\[[^\\n]*\\]\\([^\\n]+\\)(?:\\{[^\\n]*\\})?";
for (const [name, content, expected] of [
  ["an empty note", "", `^${picture}\\n\\n$`],
  ["a note with only properties", "---\ntags: [heart]\n---\n", `^---\\ntags: \\[heart\\]\\n---\\n\\n${picture}\\n\\n$`],
  ["a note that has text by now", `${text}\n\nMore.\n`, `^The heart has four chambers\\.\\n\\n${picture}\\n\\nMore\\.\\n$`],
]) test(`page ink merges and flattens into ${name}`, async () => {
  const { file, open, fields } = await vault(content);
  const service = await open();
  try {
    await service.request({ action: "add", note: "new.md", magnet: "m-page", fields });
    const { flatten } = await service.request({ action: "flatten-preview", note: "new.md", highlights: [] });
    assert.deepEqual([flatten.hunks.map(hunk => hunk.id), flatten.stays], [["m-page"], []]);
    const { merge } = await service.request({ action: "merge-preview", note: "new.md", magnet: "m-page" });
    const accepted = await service.request({ action: "merge-accept", note: "new.md", magnet: "m-page", expectedHash: merge.baseHash, approved: true });
    assert.equal(accepted.merged, true);
    assert.match(await readFile(file, "utf8"), new RegExp(expected, "u"));
    const exported = buildMarkdownExport({ noteName: "new.md", noteText: content, magnets: [{ id: "m-page", fields }], mode: "flat" });
    assert.match(exported.markdown, new RegExp(picture, "u"));
    assert.ok(exported.markdown.startsWith(content.split("\n\n")[0].trimEnd()), "the note's own text comes first");
  } finally { await service.close(); }
});

test("a picture of page ink keeps its proportions", () => {
  const parts = split(notePage(), [[700, 200], [900, 200], [900, 400], [700, 400], [700, 200]]);
  const [, width, height] = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/u.exec(inkSvg({ parts, tool: "pen", color: "#24292f", size: 4 })).map(Number);
  assert.ok(Math.abs(width / height - 1) < 0.05, `a square came out ${width} × ${height}`);
});
