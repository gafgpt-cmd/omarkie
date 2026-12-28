import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { convertPdf, pdfConverter, renderOfficeToPdf, resolveDocumentPdf, siblingMarkdown } from "../electron/pdf.mjs";
import { clampPdfZoom, parsePdfLink, stepPdfZoom } from "../shared/pdf-link.mjs";
import { t as translate } from "../electron/i18n.mjs";

// A stand-in converter with the pdf-md calling convention: <file.pdf> --output <folder>; writes Markdown and a picture.
async function fixture(t, body = 'const [file,, out] = process.argv.slice(2); const fs = require("fs"), path = require("path"); fs.appendFileSync(process.env.CALLS, "x"); fs.mkdirSync(path.join(out, "_images"), { recursive: true }); fs.writeFileSync(path.join(out, "_images", "page1.png"), "png"); fs.writeFileSync(path.join(out, path.basename(file, ".pdf") + ".md"), "# Converted\\n\\n![p](_images/page1.png)\\n"); fs.writeFileSync(path.join(out, "notes.md"), "x");') {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-pdf-")); t.after(() => rm(root, { recursive: true, force: true }));
  const script = path.join(root, "convert.cjs"), pdf = path.join(root, "Book Name.pdf"), data = path.join(root, "data"), calls = path.join(root, "calls");
  await writeFile(script, body); await writeFile(pdf, "%PDF-1.7"); await mkdir(data); await writeFile(calls, "");
  process.env.CALLS = calls;
  return { root, script, pdf, data, calls, converter: [process.execPath, script] };
}

test("the converter comes from the environment, the data folder or PATH, and none means no conversion", async t => {
  const { root, script, data } = await fixture(t);
  assert.deepEqual(await pdfConverter(data, { OMARKIE_PDF_CONVERTER: JSON.stringify([process.execPath, script]) }), [process.execPath, script]);
  await writeFile(path.join(data, "pdf-converter"), process.execPath + "\n");
  assert.deepEqual(await pdfConverter(data, {}), [process.execPath]);
  const bin = path.join(root, "bin"), empty = path.join(root, "empty"); await mkdir(bin); await mkdir(empty);
  const shim = path.join(bin, process.platform === "win32" ? "pdf-md.exe" : "pdf-md"); await writeFile(shim, "", { mode: 0o755 });
  assert.deepEqual(await pdfConverter(empty, { PATH: bin }), [shim]);
  assert.equal(await pdfConverter(empty, { PATH: empty }), null);
  // A bare interpreter name in the argv resolves on PATH, like `["python3", "/path/to/orchestrator.py"]`.
  const interpreter = path.basename(process.execPath).replace(/\.exe$/i, "");
  assert.deepEqual(await pdfConverter(empty, { PATH: path.dirname(process.execPath), OMARKIE_PDF_CONVERTER: JSON.stringify([interpreter, script]) }), [process.execPath, script]);
  const invalid = { message: translate("PDF 转换器设置无效。") };
  for (const value of ['["pdf-md"', '["", 1]', `${process.execPath}\0`, JSON.stringify([`${process.execPath}\0`]), JSON.stringify([process.execPath, "bad\0arg"])]) {
    await assert.rejects(pdfConverter(data, { OMARKIE_PDF_CONVERTER: value }), invalid);
    await writeFile(path.join(data, "pdf-converter"), value + "\n");
    await assert.rejects(pdfConverter(data, {}), invalid);
  }
});

test("a PDF converts once into a Markdown copy with its pictures; a changed PDF converts again", async t => {
  const { pdf, data, calls, converter } = await fixture(t);
  const markdown = await convertPdf(pdf, data, converter);
  assert.equal(path.basename(markdown), "Book Name.md");
  assert.match(await readFile(markdown, "utf8"), /# Converted/);
  assert.equal(await readFile(path.join(path.dirname(markdown), "_images", "page1.png"), "utf8"), "png");
  assert.equal(await convertPdf(pdf, data, converter), markdown);
  assert.equal((await readFile(calls, "utf8")).length, 1);
  await utimes(pdf, new Date(), new Date(Date.now() + 5000));
  assert.notEqual(await convertPdf(pdf, data, converter), markdown);
  assert.equal((await readFile(calls, "utf8")).length, 2);
});

test("a leftover copy folder without Markdown is replaced by the next conversion", async t => {
  const { pdf, data, converter } = await fixture(t);
  const markdown = await convertPdf(pdf, data, converter), { rm: remove } = await import("node:fs/promises");
  for (const name of [path.basename(markdown), "notes.md"]) await remove(path.join(path.dirname(markdown), name));
  assert.equal(await convertPdf(pdf, data, converter), markdown);
  assert.match(await readFile(markdown, "utf8"), /# Converted/);
});

test("a failing converter or one that writes no Markdown leaves no copy behind", async t => {
  const failing = await fixture(t, 'process.stderr.write("engine crashed\\n"); process.exit(3);');
  await assert.rejects(convertPdf(failing.pdf, failing.data, failing.converter), error => /engine crashed/.test(error.stderr));
  const silent = await fixture(t, "");
  await assert.rejects(convertPdf(silent.pdf, silent.data, silent.converter), /Markdown/);
  const { readdir } = await import("node:fs/promises");
  assert.deepEqual(await readdir(path.join(silent.data, "PDF")), []);
});

test("siblingMarkdown reuses an existing sibling .md before conversion", async t => {
  const { root, pdf } = await fixture(t);
  assert.equal(await siblingMarkdown(pdf), null);
  const sibling = path.join(root, "Book Name.md");
  await writeFile(sibling, "# Preconverted\n");
  assert.equal(path.basename(await siblingMarkdown(pdf)), "Book Name.md");
  assert.equal(await siblingMarkdown(path.join(root, "note.md")), null);
});

test("parsePdfLink parses relative PDF and Office links and #page/#slide fragments while rejecting unsafe URLs", () => {
  assert.deepEqual(parsePdfLink("slides/deck.pdf#page=8"), { path: "slides/deck.pdf", page: 8, kind: "pdf" });
  assert.deepEqual(parsePdfLink("../PDF/Topic%201.pdf#page=12&zoom=150"), { path: "../PDF/Topic 1.pdf", page: 12, kind: "pdf" });
  assert.deepEqual(parsePdfLink("atlas.PDF#3"), { path: "atlas.PDF", page: 3, kind: "pdf" });
  assert.deepEqual(parsePdfLink("atlas.pdf"), { path: "atlas.pdf", page: 1, kind: "pdf" });
  assert.deepEqual(parsePdfLink("decks/lecture.pptx#slide=5"), { path: "decks/lecture.pptx", page: 5, kind: "office" });
  assert.deepEqual(parsePdfLink("docs/handout.docx#page=2"), { path: "docs/handout.docx", page: 2, kind: "office" });
  assert.deepEqual(parsePdfLink("decks/talk.odp"), { path: "decks/talk.odp", page: 1, kind: "office" });
  for (const bad of ["", "note.md", "https://example.com/a.pdf", "file:///etc/a.pdf", "/abs/a.pdf", "a\\b.pdf", "bad%ZZ.pdf"]) {
    assert.equal(parsePdfLink(bad), null);
  }
  assert.equal(clampPdfZoom(10), 4);
  assert.equal(clampPdfZoom(0.1), 0.5);
  assert.equal(stepPdfZoom(1, "in"), 1.2);
  assert.equal(stepPdfZoom(1.2, "reset"), 1);
});

test("renderOfficeToPdf reuses sibling PDF, caches headless LibreOffice output, and errors when missing", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-office-pdf-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, "data");
  const deck = path.join(root, "Lecture.pptx");
  const calls = path.join(root, "calls");
  const shim = path.join(root, "soffice.cjs");
  await mkdir(data, { recursive: true });
  await writeFile(deck, "pptx-bytes");
  await writeFile(calls, "");
  await writeFile(shim, `
    const fs = require("fs"), path = require("path");
    const args = process.argv.slice(2);
    const outDir = args[args.indexOf("--outdir") + 1];
    const src = args.at(-1);
    fs.appendFileSync(${JSON.stringify(calls)}, "x");
    fs.writeFileSync(path.join(outDir, path.basename(src, path.extname(src)) + ".pdf"), "%PDF-1.7\\n");
  `);

  await assert.rejects(renderOfficeToPdf(deck, data, ""), /LibreOffice/);

  const converted = await renderOfficeToPdf(deck, data, [process.execPath, shim]);
  assert.match(await readFile(converted, "utf8"), /%PDF-1\.7/);
  assert.equal((await readFile(calls, "utf8")).length, 1);

  assert.equal(await renderOfficeToPdf(deck, data, [process.execPath, shim]), converted);
  assert.equal((await readFile(calls, "utf8")).length, 1);

  await utimes(deck, new Date(), new Date(Date.now() + 5000));
  const reconverted = await renderOfficeToPdf(deck, data, [process.execPath, shim]);
  assert.notEqual(reconverted, converted);
  assert.equal((await readFile(calls, "utf8")).length, 2);

  const sibling = path.join(root, "Lecture.pdf");
  await writeFile(sibling, "%PDF-1.7\nsibling\n");
  const reused = await renderOfficeToPdf(deck, data, "");
  assert.equal(path.basename(reused), "Lecture.pdf");
  assert.equal((await readFile(calls, "utf8")).length, 2);
});

test("resolveDocumentPdf resolves relative and vault-symlink PDFs and rejects traversal", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-pdf-resolve-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = path.join(root, "vault");
  const external = path.join(root, "external");
  const notesDir = path.join(vault, "notes");
  const pdfDir = path.join(vault, "pdf");
  await mkdir(notesDir, { recursive: true });
  await mkdir(pdfDir, { recursive: true });
  await mkdir(external, { recursive: true });

  const note = path.join(notesDir, "lesson.md");
  const realPdf = path.join(external, "deck.pdf");
  const linkedPdf = path.join(pdfDir, "deck.pdf");
  const outsidePdf = path.join(root, "secret.pdf");
  await writeFile(note, "# Lesson\n");
  await writeFile(realPdf, "%PDF-1.7\n");
  await writeFile(outsidePdf, "%PDF-1.7\n");
  await symlink(realPdf, linkedPdf);

  const found = await resolveDocumentPdf(note, vault, "../pdf/deck.pdf");
  assert.equal(path.basename(found.logical), "deck.pdf");
  const fromVault = await resolveDocumentPdf(note, vault, "pdf/deck.pdf");
  assert.equal(fromVault.resolved, found.resolved);
  await assert.rejects(resolveDocumentPdf(note, vault, "../../secret.pdf"));
  await assert.rejects(resolveDocumentPdf(note, vault, "lesson.md"));
});
