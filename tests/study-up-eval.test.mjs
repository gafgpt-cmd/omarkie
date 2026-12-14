import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { GlassService } from "../electron/glass-service.mjs";

// OM-194 gate: Study it up (local tier) on fold-eval fixtures 01-08. Nothing invented, every base file byte-identical, one Undo.
// OMARKIE_STUDY_EVAL_OUT=<dir> also writes each run as a study page next to the hand-made sheet for the blind rating.
const fixtures = fileURLToPath(new URL("./fixtures/fold/", import.meta.url));
const manifest = JSON.parse(await readFile(path.join(fixtures, "manifest.json"), "utf8")).fixtures.filter(row => row.number <= 8);
const labels = {
  en: { gap: "Not defined in this note: {{term}}. What is it?", outline: "Outline", traps: "Never do", placeholder: "[…]" },
  es: { gap: "No definido en esta nota: {{term}}. ¿Qué es?", outline: "Esquema", traps: "Nunca hacer", placeholder: "[…]" },
};
const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const words = text => String(text ?? "").normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+(?:[.,][\p{N}]+)*/gu) ?? [];
const sourceWords = markdown => new Set(words(markdown));

// Every word and number a draft shows must be in the note; only the UI's own label words are allowed on top.
function invented(fields, vocabulary, language) {
  const label = labels[language];
  const allowed = new Set([...words(label.gap.replace("{{term}}", "")), ...words(label.outline), ...words(label.traps), "a", "b", "c", "d"]);
  const shown = [fields.quote, fields.question, fields.answer, fields.text, fields.gap].filter(value => typeof value === "string");
  return [...new Set(shown.flatMap(words))].filter(word => !vocabulary.has(word) && !allowed.has(word));
}

async function snapshot(folder) {
  const out = {};
  for (const name of await readdir(folder)) if (!name.startsWith(".")) out[name] = hash(await readFile(path.join(folder, name)));
  return out;
}

function studyPage(title, drafts) {
  const field = (type, key) => drafts.filter(row => row.type === type).map(row => row.fields[key]);
  const section = (heading, lines) => lines.length ? `## ${heading}\n\n${lines.join("\n")}\n` : "";
  const cards = drafts.filter(row => row.type.startsWith("question-"));
  return [`# ${title}\n`,
    section("Key points", field("takeaway", "question").map(text => `- ${text}`)),
    // A highlight sits on the page inside its sentence; the export shows that sentence with the mark in bold.
    section("Marked on the page", [...drafts.filter(row => row.type === "highlight").reduce((lines, { fields: { quote, anchor } }) => {
      const block = String(anchor?.landmarks?.[0]?.block ?? "").replace(/\*\*|==|`/g, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
      const sentence = block.split(/(?<=[.!?])\s+/).find(text => text.includes(quote)) ?? quote;
      return lines.set(sentence, (lines.get(sentence) ?? sentence).replace(quote, `**${quote}**`));
    }, new Map()).values()].map(line => `- ${line}`)),
    section("Never do", field("traps", "text").map(text => text.split("\n").slice(1).join("\n"))),
    section("Outline", field("outline", "text").map(text => text.split("\n").slice(1).join("\n"))),
    section("Self-test", cards.map(row => `- Q: ${row.fields.question.replace(/\n/g, " ")}\n  A: ${row.fields.answer}`)),
    section("Not defined in the note", field("gap", "gap").map(text => `- ${text}`)),
  ].filter(Boolean).join("\n");
}

const typeOf = magnet => magnet.fields.gap ? "gap" : magnet.fields.kind === "highlight" ? "highlight"
  : magnet.fields.kind === "sticky" ? (magnet.fields.color === "rose" ? "traps" : "outline") : magnet.fields.card === "fold" ? "takeaway" : "question-card";

test("study-up on 8 fold-eval fixtures: nothing invented, base files byte-identical, one Undo clears each run", async () => {
  const out = process.env.OMARKIE_STUDY_EVAL_OUT?.trim();
  if (out) await mkdir(out, { recursive: true });
  const totals = [];
  for (const row of manifest) {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-eval-")));
    scratch.push(home);
    const source = await readFile(path.join(fixtures, row.id, "input.md"));
    await writeFile(path.join(home, "input.md"), source);
    const before = await snapshot(home);
    const service = await new GlassService({ root: home, appData: path.join(home, ".app") }).open();
    try {
      const run = `run-eval${row.number}`;
      const result = await service.request({ action: "study-up", note: "input.md", run, historyGroup: run, labels: labels[row.lang] });
      assert.ok(result.added >= 5, `${row.id}: ${JSON.stringify(result.counts)}`);
      const drafts = (await service.request({ action: "list", note: "input.md" })).magnets.filter(magnet => !magnet.deleted && magnet.fields.run === run);
      const vocabulary = sourceWords(source.toString("utf8"));
      for (const magnet of drafts) {
        assert.deepEqual(invented(magnet.fields, vocabulary, row.lang), [], `${row.id}: ${JSON.stringify(magnet.fields).slice(0, 200)}`);
        if (magnet.fields.kind === "highlight") assert.ok(source.toString("utf8").includes(magnet.fields.quote), `${row.id}: verbatim ${magnet.fields.quote}`);
      }
      assert.deepEqual(await snapshot(home), before, `${row.id}: base files untouched by the run`);
      totals.push({ id: row.id, drafts: drafts.length });
      if (out) {
        await writeFile(path.join(out, `${row.id}.study-up.md`), studyPage(row.title, drafts.map(magnet => ({ type: typeOf(magnet), fields: magnet.fields }))), "utf8");
        await writeFile(path.join(out, `${row.id}.hand-made.md`), await readFile(path.join(fixtures, row.id, "expected-estudio.md")));
        await writeFile(path.join(out, `${row.id}.source.md`), source);
      }
      await service.request({ action: "undo", note: "input.md" });
      const left = (await service.request({ action: "list", note: "input.md" })).magnets.filter(magnet => !magnet.deleted);
      assert.equal(left.length, 0, `${row.id}: one Undo clears the run`);
      assert.deepEqual(await snapshot(home), before, `${row.id}: base files byte-identical after Undo`);
    } finally {
      await service.close();
    }
  }
  assert.equal(totals.length, 8);
});
