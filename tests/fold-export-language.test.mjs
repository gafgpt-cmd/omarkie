import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { exportGlassNote } from "../electron/glass-export.mjs";
import { FoldService } from "../electron/fold-service.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { foldVersions } from "../shared/fold-prompt.mjs";
import { marpSlides } from "../shared/fold-slides.mjs";
import { createTranslator } from "../shared/i18n.mjs";

const ev = quote => [{ elementId: "u1", start: 0, end: quote.length, quote }];
// FoldEstudio.tsx blockTitle: the pane's heading keys per block kind.
const blockTitle = { mechanism: "Mechanism", dx: "Diagnosis", tx: "Treatment", monitoring: "Monitoring", pitfall: "Pitfalls", prognosis: "Prognosis" };
const fold = { meta: { model: "fixture" }, estudio: {
  oneLiner: { text: "Dantroleno es el antídoto.", stars: 2, evidence: ev("Dantroleno es el antídoto.") },
  caso: [{ entity: "Paciente", text: "Rigidez del masetero tras succinilcolina", stars: 1, evidence: ev("rigidez del masetero") }],
  flujo: [{ title: "Crisis", nodes: [{ id: "a", text: "Sospecha", evidence: ev("sospecha") }, { id: "b", text: "Dantroleno", evidence: ev("dantroleno") }],
    edges: [{ from: "a", to: "b", label: "confirmada" }] }],
  nunca: [{ text: "Repetir succinilcolina", why: "agrava la crisis", stars: 1, evidence: ev("no repetir") }],
  bloques: Object.keys(blockTitle).map(kind => ({ kind, bullets: [{ text: `Punto ${kind}`, evidence: ev(kind) }] })),
  vs: [{ title: "HM vs SNM", columns: ["HM", "SNM"], rows: [{ label: "Inicio", stars: 1, cells: [{ text: "Minutos", evidence: ev("minutos") }, { text: "Días", evidence: ev("días") }] }] }],
  numeros: [{ label: "Dantroleno", value: "2,5", unit: "mg/kg", consequence: "dosis inicial", decisive: true, stars: 1, evidence: ev("2,5 mg/kg") }],
  mnemonics: [{ label: "Signos", word: "CALOR", items: [{ letter: "C", text: "CO2 alto", evidence: ev("CO2") }] }],
  buzzwords: [{ term: "Masetero", concept: "HM", evidence: ev("masetero") }],
  gaps: [{ text: "Sin dosis pediátrica", evidence: [] }],
  checks: { lines: 9, dropped: [{ evidence: ev("descartado") }] },
  cards: [{ q: "¿Antídoto?", a: "Dantroleno", evidence: ev("antídoto") }],
} };
const title = "Hipertermia maligna";
const sha = text => createHash("sha256").update(text).digest("hex");
const headings = markdown => markdown.split("\n").filter(line => /^(?:#|> )/.test(line));

test("Estudio export headings use the UI language with the pane's own strings", () => {
  const t = createTranslator("es");
  const markdown = estudioMarkdown(title, fold, true, { t });
  // The same keys FoldEstudio.tsx renders as headings.
  assert.deepEqual(headings(markdown), [
    `# ${title} · ${t("Estudio")}`,
    // The file names the agent as stored, so pinned exports stay byte-stable.
    `> ${t("AI")} · Payload · fixture · ${t("Some sections changed")}`,
    `## ${t("Typical case")}`,
    `## ${t("Flow")} · Crisis`,
    `## ${t("Flow evidence")}`,
    `## ⚠ ${t("Never", { context: "estudio" })}`,
    ...Object.values(blockTitle).map(key => `## ${t(key)}`),
    `## ${t("{{title}} (vs)", { title: "HM vs SNM" })}`,
    `## ${t("Numbers")}`,
    `## ${t("Mnemonic")} · Signos: CALOR`,
    `## ${t("Buzzwords")}`,
    `## ${t("Source gaps")}`,
    `## ${t("Study cards")}`,
  ]);
  for (const line of ["> IA · Payload · fixture · Algunas secciones han cambiado", "## Caso típico", "## Flujo · Crisis", "## Evidencia del flujo",
    "## ⚠ Nunca", "## Mecanismo", "## Errores frecuentes", "## HM vs SNM (comparación)", "## Números", "| Números | Valor | Consecuencia |",
    "- Omitido tras la verificación[^e17]", "## Tarjetas"]) assert.ok(markdown.split("\n").includes(line), line);
  const slides = estudioMarkdown(title, fold, false, { slides: true, t });
  assert.ok(slides.split("\n").includes("## Evidencia"));
  assert.match(marpSlides(slides, title, "model", t), /\nfooter: 'IA · Estudio'\n/);
});

test("English UI and the CLI (no translator) export the same Numbers heading and bytes", () => {
  const golden = { markdown: "e8aee5410932a7a5832549c53a74d5efbb8a73edf30bc6af4646c7108aacfb0c",
    slides: "0596fb55d57cbe2864f6624a7a2107e9ec9887b1edc7fcde6913946f3c34872c", deck: "cf3c34045760dddd22318e5c0ef30ad4344bb895d07698d48025d428736a8364" };
  for (const t of [undefined, createTranslator("en")]) {
    const markdown = estudioMarkdown(title, fold, true, { t }), slides = estudioMarkdown(title, fold, false, { slides: true, t });
    assert.deepEqual({ markdown: sha(markdown), slides: sha(slides), deck: sha(marpSlides(slides, title, "model", t)) }, golden);
  }
  assert.equal(sha(marpSlides(estudioMarkdown(title, fold, false, { slides: true }), title, "model")), golden.deck);
});

test("the app's Estudio Markdown and Marp exports follow the translator it passes; omitted keeps English", async t => {
  const first = 'Read the "ready" sign.', second = "Close the upstream gate.", time = "Wait 5 min for the water to settle.";
  const source = `# Canal lock\n\n${first} ${second} ${time} The keeper notes the water level at the start of watch. The chart by the door shows the normal range through the year. After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. Check the walkway for loose timber and ask the deck crew to clear it before any boat enters. Record the time and direction of each crossing in the shift log. The next keeper reads the notes before taking the post. The shed contains a spare handle and a short length of rope for the crew to use during the weekly inspection.\n`;
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-fold-export-language-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "vault"), out = path.join(dir, "exports"), appData = path.join(dir, "data"), note = "notes/lock.md";
  const storeDir = path.join(root, ".omarkie"), noteId = "lockrecord";
  await mkdir(path.join(root, "notes"), { recursive: true });
  await mkdir(out);
  await mkdir(storeDir);
  await writeFile(path.join(root, note), source);
  await writeFile(path.join(storeDir, "notes.jsonl"), `${JSON.stringify({ op: "note", id: noteId, path: note, title: "Canal lock" })}\n`);
  const service = new FoldService({ storeDir, runner: { versions: foldVersions, run: ({ chunk }) => {
    const unit = chunk.units.find(unit => unit.text.includes(first));
    const answer = { oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) };
    if (!unit) return answer;
    const evidence = quote => [{ elementId: unit.elementId, quote }];
    answer.flujo = [{ title: "Lock sequence", nodes: [{ id: "read", text: first, evidence: evidence(first) },
      { id: "close", text: second, evidence: evidence(second) }], edges: [{ from: "read", to: "close" }] }];
    answer.numeros = [{ label: "Wait", value: "5", unit: "min", consequence: "for the water to settle", decisive: true, stars: 1, evidence: evidence(time) }];
    return answer;
  } } });
  await service.run({ noteId, title: "Canal lock", markdown: source, slot: "estudio", route: "agent", agent: "claude", model: "fixture", outLang: "en" }).done;
  await service.close();

  const es = createTranslator("es");
  const save = async (mode, file, translator) => readFile((await exportGlassNote({ root, note, mode, stop: "estudio", out: path.join(out, file), appData, t: translator })).out, "utf8");
  const sheet = await save("fold", "es.md", es);
  for (const line of ["# lock · Estudio", "> IA · claude · fixture", "## Flujo · Lock sequence", "## Evidencia del flujo", "## Números", "| Números | Valor | Consecuencia |"]) {
    assert.ok(sheet.split("\n").includes(line), line);
  }
  const deck = await save("slides", "es.marp.md", es);
  assert.match(deck, /\nfooter: 'IA · Estudio'\n/);
  for (const line of ["> IA · claude · fixture", "## Flujo · Lock sequence", "## Evidencia"]) assert.ok(deck.split("\n").includes(line), line);

  const cli = await save("fold", "cli.md");
  for (const line of ["> AI · claude · fixture", "## Flow · Lock sequence", "## Flow evidence", "| Numbers | Value | Consequence |"]) assert.ok(cli.split("\n").includes(line), line);
  const cliDeck = await save("slides", "cli.marp.md");
  assert.match(cliDeck, /\nfooter: 'AI · Estudio'\n/);
  assert.ok(cliDeck.split("\n").includes("## Evidence"));
});

test("Estudio export's Numbers column matches the pane in every locale and export mode", () => {
  for (const locale of ["en", "es", "ca", "ro", "zh"]) {
    const t = createTranslator(locale);
    const header = `| ${t("Numbers")} | ${t("Value")} | ${t("Consequence")} |`;
    for (const options of [{ t }, { t, slides: true }, { canvasLabel: t }]) {
      const markdown = estudioMarkdown(title, fold, false, options);
      assert.ok(markdown.split("\n").includes(header), `${locale}: ${header}`);
    }
  }
  assert.ok(estudioMarkdown(title, fold, false).split("\n").includes("| Numbers | Value | Consequence |"));
});
