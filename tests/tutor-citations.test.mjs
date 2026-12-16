import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";
import { citationBlocks, citationMatch, citationPreview, citationRange } from "../shared/tutor-citations.mjs";

const pharmacology = "# Pharmacology\n\nIntro paragraph.\n\n## Ketamine\n\nKetamine blocks NMDA receptors and keeps airway reflexes.\n\n- Dose 0.5 mg/kg\n- Onset fast\n";

test("question terms become an OR prefix match without stopwords or accents", () => {
  assert.equal(citationMatch("¿Qué hace la ketamina en el receptor?"), '"hace"* OR "ketamina"* OR "receptor"*');
  assert.equal(citationMatch("What is the NMDA dose?"), '"nmda"* OR "dose"*');
  assert.equal(citationMatch("is it a the"), "");
});

test("blocks keep their exact source, line and heading trail", () => {
  const blocks = citationBlocks(pharmacology.replaceAll("\n", "\r\n"));
  assert.deepEqual(blocks.map(block => [block.line, block.headings, block.text]), [
    [3, ["Pharmacology"], "Intro paragraph."],
    [7, ["Pharmacology", "Ketamine"], "Ketamine blocks NMDA receptors and keeps airway reflexes."],
    [9, ["Pharmacology", "Ketamine"], "- Dose 0.5 mg/kg\n- Onset fast"],
  ]);
});

test("a citation finds its block nearest the cited line and refuses a changed note", () => {
  const text = "Same paragraph.";
  const content = `${text}\n\nOther.\n\n${text}\n`;
  assert.deepEqual(citationRange(content, { line: 5, text }), { from: 25, to: 40, line: 5 });
  assert.deepEqual(citationRange(content, { line: 1, text }), { from: 0, to: 15, line: 1 });
  assert.equal(citationRange(content, { line: 1, text: "paragraph." }), null);
  assert.equal(citationRange("Rewritten.\n", { line: 1, text }), null);
});

test("the vault index ranks the matching block first, across notes", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-cite-"));
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  const service = new GlassService({ root: vault, appData: data, device: "cite-device" });
  let sync;
  t.after(async () => {
    await sync?.close().catch(() => {});
    await service.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(vault, "Drugs"), { recursive: true });
  await writeFile(path.join(vault, "Drugs", "Pharmacology.md"), pharmacology, "utf8");
  await writeFile(path.join(vault, "Airway.md"), "# Airway\n\nPreoxygenate before induction.\n", "utf8");
  await service.open();
  sync = new GlassSync({ service, cacheDir: path.join(root, "cache"), appData: data, watcherFactory: async () => ({ close() {} }) });
  await sync.start();
  await sync.whenIdle();

  const [first, ...rest] = await sync.cite("Which receptors does ketamine block?");
  assert.deepEqual(first, { doc: "Drugs/Pharmacology.md", line: 7, headings: ["Pharmacology", "Ketamine"],
    text: "Ketamine blocks NMDA receptors and keeps airway reflexes." });
  assert.ok(rest.every(source => source.doc === "Drugs/Pharmacology.md"), "only notes that match are cited");
  assert.equal((await sync.cite("airway induction"))[0].doc, "Airway.md");
  assert.deepEqual(await sync.cite("zebrafish telomeres"), []);
  assert.deepEqual(await sync.cite("what is the"), []);
});

test("a long source preview ends on a whole word with an ellipsis", () => {
  const text = "Ketamine blocks NMDA receptors, keeps airway reflexes and breathing, raises heart rate and blood pressure, and gives dissociative analgesia within a minute of an intravenous dose.";
  const preview = citationPreview(text);
  assert.ok(text.length > 160);
  assert.equal(preview, "Ketamine blocks NMDA receptors, keeps airway reflexes and breathing, raises heart rate and blood pressure, and gives dissociative analgesia within a minute of…");
  assert.ok(preview.length <= 161);
  assert.equal(citationPreview("Short block.\nTwo lines."), "Short block. Two lines.");
  assert.equal(citationPreview("x".repeat(200)), `${"x".repeat(160)}…`);
});
