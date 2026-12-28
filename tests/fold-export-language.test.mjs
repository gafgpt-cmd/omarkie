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
const blockTitle = { presentation: "Presentation", causes: "Causes", mechanism: "Mechanism", uses: "Uses", dx: "Diagnosis", tx: "Treatment",
  monitoring: "Monitoring", complications: "Complications", pitfall: "Pitfalls", prognosis: "Prognosis" };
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
    `> ${t("AI")} · Payload · fixture · ${t("Some sections changed")}`,
    `## ${t("Typical case")}`,
    // Intent: the table that tells look-alikes apart is read first, so it stands above the flow and the one-line blocks.
    `## ${t("{{title}} (vs)", { title: "HM vs SNM" })}`,
    `## ${t("Flow")} · Crisis`,
    `## ⚠ ${t("Never", { context: "estudio" })}`,
    ...Object.values(blockTitle).map(key => `## ${t(key)}`),
    `## ${t("Numbers")}`,
    `## ${t("Mnemonic")} · Signos: CALOR`,
    `## ${t("Buzzwords")}`,
    `## ${t("Source gaps")}`,
    `## ${t("Left out of this sheet")}`,
    `## ${t("Study cards")}`,
  ]);
  for (const line of ["> IA · Payload · fixture · Algunas secciones han cambiado", "## Caso típico", "## Flujo · Crisis", "Evidencia del flujo: [^e5][^e6]",
    "## ⚠ Nunca", "## Causas", "## Usos", "## Complicaciones", "## Mecanismo", "## Errores frecuentes", "## HM vs SNM (comparación)", "| Nombre | HM | SNM |", "## Números", "| Números | Valor | Consecuencia |",
    "## Fuera de esta ficha", "- Desde la línea 1 (1)[^e21]", "## Tarjetas"]) assert.ok(markdown.split("\n").includes(line), line);
  const slides = estudioMarkdown(title, fold, false, { slides: true, t });
  assert.ok(slides.split("\n").includes("## Evidencia"));
  assert.match(marpSlides(slides, title, "model", t), /\nfooter: 'IA · Estudio'\n/);
});

test("English UI and the CLI (no translator) export the same Numbers heading and bytes", () => {
  const golden = { markdown: "be5e0531abc1028bc0e972f65a784a3e2585b7c275dc754d0d87114a0e602971",
    slides: "3d5d8638a27f7f69e7448d4b5e7f45702db8478f5333acb4053e8d9579de1d81", deck: "ee1ba0be9b7bac850371e6daca9b72f94b093d3229d07c2159dcc8d33f025d60" };
  for (const t of [undefined, createTranslator("en")]) {
    const markdown = estudioMarkdown(title, fold, true, { t }), slides = estudioMarkdown(title, fold, false, { slides: true, t });
    assert.deepEqual({ markdown: sha(markdown), slides: sha(slides), deck: sha(marpSlides(slides, title, "model", t)) }, golden);
  }
  assert.equal(sha(marpSlides(estudioMarkdown(title, fold, false, { slides: true }), title, "model")), golden.deck);
});

// Intent: no filler on a study sheet; a note that gives no effect for any number used to leave a whole empty column.
test("Estudio export leaves the Consequence column out only when no number has one", () => {
  const plain = { ...fold.estudio.numeros[0], label: "Succinilcolina", consequence: "" };
  const rows = numeros => estudioMarkdown(title, { ...fold, estudio: { ...fold.estudio, numeros } }, false).split("\n## Numbers\n")[1].split("\n").filter(line => line.startsWith("|"));
  assert.deepEqual(rows([plain]).map(line => line.replace(/\[\^e\d+\]/g, "")), ["| Numbers | Value |", "| --- | --- |", "| Succinilcolina ★ | **2,5 mg/kg** |"]);
  assert.deepEqual(rows([plain, fold.estudio.numeros[0]]).map(line => line.replace(/\[\^e\d+\]/g, "")), ["| Numbers | Value | Consequence |", "| --- | --- | --- |",
    "| Succinilcolina ★ | **2,5 mg/kg** |  |", "| Dantroleno ★ | **2,5 mg/kg** | dosis inicial |"]);
});

// Intent: each fact has one home on a study sheet; the export used to write every flow step again under its diagram.
test("Estudio export writes each flow step once, a step no arrow reaches included, and keeps every step's source", () => {
  const node = (id, text) => ({ id, text, evidence: ev(text) });
  const flow = { title: "Parada", nodes: [node("a", "Compresiones"), node("b", "Descarga"), node("c", "Adrenalina"), node("d", "Causas reversibles")],
    edges: [{ from: "a", to: "b", label: "desfibrilable" }, { from: "a", to: "c", label: "no desfibrilable" }] };
  const sheet = { meta: { model: "fixture" }, estudio: { ...fold.estudio, flujo: [flow] } };
  const section = markdown => markdown.split("\n## ").find(part => part.startsWith("Flow · Parada")).split("\n").filter(line => line && line !== "---").slice(1);
  assert.deepEqual(section(estudioMarkdown(title, sheet, false, { slides: true })), [
    "- Compresiones (e5) → **desfibrilable** → Descarga (e6)", "- Compresiones → **no desfibrilable** → Adrenalina (e7)", "- Causas reversibles (e8)"]);
  const page = section(estudioMarkdown(title, sheet, false));
  for (const { text } of flow.nodes) assert.equal(page.filter(line => line.includes(text)).length, 1, text);
  assert.equal(page.at(-1), "Flow evidence: [^e5][^e6][^e7][^e8]");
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
  for (const line of ["# lock · Estudio", "> IA · claude · fixture", "## Flujo · Lock sequence", "Evidencia del flujo: [^e1][^e2]", "## Números", "| Números | Valor | Consecuencia |"]) {
    assert.ok(sheet.split("\n").includes(line), line);
  }
  const deck = await save("slides", "es.marp.md", es);
  assert.match(deck, /\nfooter: 'IA · Estudio'\n/);
  for (const line of ["> IA · claude · fixture", "## Flujo · Lock sequence", "## Evidencia"]) assert.ok(deck.split("\n").includes(line), line);

  const cli = await save("fold", "cli.md");
  for (const line of ["> AI · claude · fixture", "## Flow · Lock sequence", "Flow evidence: [^e1][^e2]", "| Numbers | Value | Consequence |"]) assert.ok(cli.split("\n").includes(line), line);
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
