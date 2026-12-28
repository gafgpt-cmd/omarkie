import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import MarkdownIt from "markdown-it";
import { FoldService } from "../electron/fold-service.mjs";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { foldVersions } from "../shared/fold-prompt.mjs";

const cli = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const parse = new MarkdownIt();
const note = "notes/lock.md";
const first = 'Read the "ready" sign.';
const second = "Close the upstream gate.";
const time = "Wait 5 min for the water to settle.";
const table = "| Gate | Action |\n| --- | --- |\n| Upstream | Clockwise |";
const source = `# Canal lock\n\n${first} ${second} ${time} The keeper notes the water level at the start of watch. The chart by the door shows the normal range through the year. After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. Check the walkway for loose timber and ask the deck crew to clear it before any boat enters. Record the time and direction of each crossing in the shift log. The next keeper reads the notes before taking the post. The shed contains a spare handle and a short length of rope for the crew to use during the weekly inspection.\n\n${table}\n\n![Gate plan](<gate plan.png>)\n`;

// Every CLI call is a fresh Node process; a shared compile cache stops each one from recompiling the same modules.
const compileCache = await mkdtemp(path.join(tmpdir(), "omarkie-fold-export-cache-"));
after(() => rm(compileCache, { recursive: true, force: true }));

async function vault(t) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-fold-export-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "vault"), out = path.join(dir, "exports"), data = path.join(dir, "data");
  await mkdir(path.join(root, "notes"), { recursive: true });
  await mkdir(out);
  await writeFile(path.join(root, note), source);
  await writeFile(path.join(root, "notes", "gate plan.png"), "synthetic image bytes");
  const axi = async (...args) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [cli, ...args, "--vault", root], {
        cwd: out, env: { ...process.env, OMARKIE_DATA_DIR: data, NODE_COMPILE_CACHE: compileCache }, timeout: 5_000,
      });
      assert.equal(stderr, "");
      return decode(stdout);
    } catch (error) {
      if (!Number.isInteger(error.code) || !error.stdout || error.stderr) throw error;
      return { exit: error.code, ...decode(error.stdout) };
    }
  };
  const show = (stop, ...flags) => axi("fold", "show", "--note", note, "--stop", stop, ...flags);
  const save = (stop, file) => axi("export", "--mode", "fold", "--note", note, "--stop", stop, "--out", file);
  return { root, out, axi, show, save };
}

test("Fold CLI shows five local stops offline and exports the selected Markdown without touching the note", async t => {
  const { root, out, axi, show, save } = await vault(t);
  const stops = ["full", "brief", "key", "takeaway", "topic"];
  // One call fills the empty compile cache first; parallel cold calls each write it at exit and outrun the timeout on Windows.
  const views = [await show(stops[0], "--full")];
  views.push(...await Promise.all(stops.slice(1).map(stop => show(stop, "--full"))));
  assert.equal(views[0].markdown, source);
  for (const [index, view] of views.entries()) {
    assert.deepEqual([view.note, view.stop, view.by], [note, stops[index], "author"]);
    assert.match(parse.render(view.markdown), /<th>Gate<\/th>/, `${view.stop} keeps a table at this stop`);
  }
  assert.match(views[0].markdown, /before taking the post/);
  assert.doesNotMatch(views[2].markdown, /before taking the post/);
  assert.match(views[4].markdown, /^# Canal lock\n/);
  assert.doesNotMatch(views[4].markdown, /Clockwise/, "Topic keeps the table headers, not the detail rows");
  assert.ok(views[4].markdown.length < views[0].markdown.length);
  assert.match((await show("full")).help[0], /--full/);
  const result = await save("key", "lock-key");
  assert.deepEqual([result.mode, result.stop, result.untouched], ["fold", "key", true]);
  const exported = await readFile(path.join(out, "lock-key.md"), "utf8");
  assert.equal(exported.replace("../vault/notes/gate%20plan.png", "gate plan.png"), views[2].markdown);
  const html = parse.render(exported);
  assert.match(html, /<table>/);
  assert.match(html, /src="\.\.\/vault\/notes\/gate%20plan\.png"/);
  assert.match((await save("full", "lock-key.md")).error, /already exists/);
  assert.match((await save("key", path.join(root, note))).error, /already exists/);
  assert.equal(await readFile(path.join(root, note), "utf8"), source);
  assert.equal(await readFile(path.join(out, "lock-key.md"), "utf8"), exported);
  assert.deepEqual(await readdir(root), ["notes"], "read and export must not create a Glass store");
  const invalid = await axi("fold", "show", "--note", note, "--stop", "unknown");
  assert.deepEqual([invalid.exit, invalid.code], [2, "VALIDATION_ERROR"]);
  assert.equal((await axi("fold", "show", "--help")).usage.includes("--stop <full|brief|key|takeaway|topic|estudio>"), true);
});

test("Topic Markdown keeps nested sections when the note has several H1s", async t => {
  const { root, show } = await vault(t);
  const prose = source.split("\n\n")[1];
  await writeFile(path.join(root, note), `# Arrival\n\n${prose}\n\n## Checks\n\n${prose}\n\n# Departure\n\n${prose}\n`);
  const view = await show("topic", "--full");
  assert.deepEqual(parse.parse(view.markdown, {}).filter(token => token.type === "heading_open").map(token => token.tag), [
    "h1", "h2", "h3", "h2",
  ]);
});

test("moved Fold exports keep reference links and encoded filename punctuation", async t => {
  const { root, out, show, save } = await vault(t);
  const linked = source.replace(first, "Read the [manual][handbook] and the [chart](chart%29.md#tide).")
    + '\n[handbook]: manual.md#steps "Lock handbook"\n';
  await writeFile(path.join(root, note), linked);
  assert.equal((await show("full", "--full")).markdown, linked);
  for (const stop of ["full", "key"]) {
    const file = `${stop}.md`;
    assert.equal((await save(stop, file)).stop, stop);
    const exported = await readFile(path.join(out, file), "utf8");
    const links = parse.parse(exported, {}).flatMap(token => token.children ?? [])
      .filter(token => token.type === "link_open").map(token => [token.attrGet("href"), token.attrGet("title")]);
    assert.deepEqual(links, [
      ["../vault/notes/manual.md#steps", "Lock handbook"],
      ["../vault/notes/chart%29.md#tide", null],
    ], stop);
  }
});

test("G18 exports Key slides with local illustrations and opt-in external links", async t => {
  const { root, out, axi } = await vault(t);
  const original = `${source}\n## Inspection\n\n![Remote chart](https://example.invalid/chart.png)\n`;
  await writeFile(path.join(root, note), original);
  const args = ["export", "--mode", "slides", "--note", note];
  const saved = await axi(...args, "--stop", "key", "--out", "lock.marp.md");
  assert.deepEqual([saved.mode, saved.stop, saved.untouched], ["slides", "key", true], JSON.stringify(saved));
  const output = path.join(out, "lock.marp.md"), deck = await readFile(output, "utf8");
  const html = parse.render(deck);
  assert.match(html, /<h2>Inspection<\/h2>/);
  assert.match(html, /<img src="\.\.\/vault\/notes\/gate%20plan\.png"/);
  assert.match(html, /<a href="https:\/\/example\.invalid\/chart\.png">Remote chart<\/a>/);
  assert.doesNotMatch(html, /<img src="https:/);
  assert.match((await axi(...args, "--stop", "key", "--out", output)).error, /already exists/);
  const invalid = await axi(...args, "--stop", "brief", "--out", "invalid.md");
  assert.deepEqual([invalid.exit, invalid.code], [2, "VALIDATION_ERROR"]);
  assert.deepEqual(await readdir(out), ["lock.marp.md"]);
  assert.equal(await readFile(output, "utf8"), deck);
  assert.equal(await readFile(path.join(root, note), "utf8"), original);
});

test("Estudio show and export render only cached grounded facts and refuse missing or invalidated evidence", async t => {
  const { root, out, show, save, axi } = await vault(t);
  const slides = file => axi("export", "--mode", "slides", "--note", note, "--stop", "estudio", "--out", file);
  const empty = await show("estudio", "--full");
  assert.deepEqual([empty.exit, empty.code], [1, "FOLD_NO_ESTUDIO"]);
  assert.equal((await slides("missing.md")).code, "FOLD_NO_ESTUDIO");
  const lower = "- 5 marks the lower limit.";
  const studySource = source.replace(first, `${first} ${lower}`);
  await writeFile(path.join(root, note), studySource);
  const storeDir = path.join(root, ".omarkie"), noteId = "lockrecord";
  await mkdir(storeDir);
  await writeFile(path.join(storeDir, "notes.jsonl"), `${JSON.stringify({ op: "note", id: noteId, path: note, title: "Canal lock" })}\n`);
  const service = new FoldService({ storeDir, runner: { versions: foldVersions, run: ({ chunk }) => {
    const unit = chunk.units.find(unit => unit.text.includes(first));
    const answer = { oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) };
    if (!unit) return answer;
    const evidence = quote => [{ elementId: unit.elementId, quote }];
    answer.oneLiner = { text: lower, stars: 2, evidence: evidence(lower) };
    answer.flujo = [{ title: "Lock sequence", nodes: [{ id: "read", text: first, evidence: evidence(first) },
      { id: "close", text: second, evidence: evidence(second) }], edges: [{ from: "read", to: "close" }] }];
    answer.numeros = [{ label: "Wait", value: "5", unit: "min", consequence: "for the water to settle", decisive: true, stars: 1, evidence: evidence(time) }];
    return answer;
  } } });
  await service.run({ noteId, title: "Canal lock", markdown: studySource, slot: "estudio", route: "agent", agent: "claude", model: "fixture", outLang: "en" }).done;
  await service.close();

  const view = await show("estudio", "--full");
  assert.deepEqual([view.stop, view.by], ["estudio", "model"], JSON.stringify(view));
  assert.match(view.markdown, /> AI · claude · fixture/);
  assert.match(view.markdown, /\[\^e\d+\]: Close the upstream gate\./);
  const tokens = parse.parse(view.markdown, {});
  assert.equal(tokens.find(token => token.type === "fence"), undefined, "one unbranched sequence is read as steps, not as diagram code");
  assert.match(view.markdown, /^1\. Read the "ready" sign\.\[\^e\d+\]\n2\. Close the upstream gate\.\[\^e\d+\]$/m, "each step in order with its own source");
  const html = parse.render(view.markdown);
  assert.match(html, /<p>- 5 marks the lower limit\./, "the signed lead stays literal, not a list item");
  assert.match(html, /<strong>5 min<\/strong>/);
  const result = await save("estudio", "sheet.md");
  assert.equal(result.stop, "estudio");
  assert.equal(await readFile(path.join(out, "sheet.md"), "utf8"), view.markdown);
  assert.equal((await slides("sheet.marp.md")).mode, "slides");
  const deck = await readFile(path.join(out, "sheet.marp.md"), "utf8");
  assert.match(deck, /footer: 'AI · Estudio'/);
  assert.match(deck, /> AI · claude · fixture/);
  assert.match(deck, /^- Read the "ready" sign\. \(e\d+\) → Close the upstream gate\. \(e\d+\)$/m, "each step once, with its source");
  const evidence = parse.render(deck);
  assert.match(evidence, /<h2>Evidence<\/h2>\n<ul>\n<li><strong>e1:<\/strong> - 5 marks the lower limit\.<\/li>/);
  assert.match(evidence, /<li><strong>e\d+:<\/strong> Close the upstream gate\.<\/li>/);
  assert.match(deck, /\*\*5 min\*\*/);
  assert.doesNotMatch(deck, /```mermaid|\[\^e\d+\]/);
  const refused = await save("estudio", path.join(storeDir, "..new.md"));
  assert.match(refused.error, /inside the glass store/);

  await writeFile(path.join(root, note), source.replace(first, "Read the sign.").replace(second, "Check the upstream gate.").replace(time, "Wait for the water to settle."));
  const stale = await show("estudio", "--full");
  assert.deepEqual([stale.exit, stale.code], [1, "FOLD_NO_ESTUDIO"], JSON.stringify(stale));
  assert.equal((await slides("stale.md")).code, "FOLD_NO_ESTUDIO");
  assert.deepEqual((await readdir(out)).sort(), ["sheet.marp.md", "sheet.md"]);
});
