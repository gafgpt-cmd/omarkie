import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { studyQueries } from "../shared/study-up-local.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
const note = `# Sepsis

## Recognition

Organ dysfunction caused by a dysregulated host response to infection. Screen with qSOFA at the bedside.

## Treatment

Give 30 mL/kg of crystalloid within the first 3 hours for hypotension or high lactate.
`;

test("study queries carry only the title and headings, never the note's sentences", () => {
  const queries = studyQueries(note, "sepsis.md");
  assert.deepEqual(queries.map(item => item.query), ["Sepsis Recognition", "Sepsis Treatment"]);
  for (const { query } of queries) assert.ok(!/dysfunction|crystalloid|qSOFA/.test(query), query);
  assert.ok(note.includes(queries[0].quote), "the anchor quote is the note's own words");
  assert.deepEqual(studyQueries("", "empty.md"), []);
});

test("study-find goes online only with a click token; each find is a credited draft; one Undo removes them", async () => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-find-")));
  scratch.push(home);
  const log = path.join(home, "calls.log"), bin = path.join(home, "fake-ytdlp.mjs"), fixture = path.join(home, "pictures.json");
  await writeFile(bin, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, process.argv.at(-1) + "\\n");
console.log(JSON.stringify({ id: "abcDEF12345", title: "Sepsis explained", channel: "Med School", upload_date: "20240105" }));
`, "utf8");
  await chmod(bin, 0o755);
  await writeFile(fixture, JSON.stringify([{ title: "Septic shock diagram", sourceUrl: "https://commons.wikimedia.org/wiki/File:S.png", sourceLabel: "Wikimedia Commons", width: 800, height: 600,
    licence: { code: "by-sa", version: "4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", attribution: "A" } },
  { title: "No licence", sourceUrl: "https://example.com/x.png", width: 800, height: 600 }]), "utf8");
  await writeFile(path.join(home, "sepsis.md"), note, "utf8");
  const saved = { bin: process.env.OMARKIE_YTDLP, search: process.env.OMARKIE_SWAP_SEARCH };
  process.env.OMARKIE_YTDLP = bin;
  process.env.OMARKIE_SWAP_SEARCH = fixture;
  const service = await new GlassService({ root: home, appData: path.join(home, ".app") }).open();
  const calls = async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
  const live = async () => (await service.request({ action: "list", note: "sepsis.md" })).magnets.filter(magnet => !magnet.deleted);
  try {
    const before = createHash("sha256").update(await readFile(path.join(home, "sepsis.md"))).digest("hex");
    const preview = await service.request({ action: "study-find", note: "sepsis.md", preview: true });
    assert.deepEqual(preview.queries, ["Sepsis Recognition", "Sepsis Treatment"]);
    await assert.rejects(service.request({ action: "study-find", note: "sepsis.md" }), error => error.code === "CONSENT_REQUIRED");
    const { token: other } = service.grantSwapConsent({ note: "sepsis.md", element: "el-1" });
    await assert.rejects(service.request({ action: "study-find", note: "sepsis.md", consent: other }), error => error.code === "CONSENT_REQUIRED");
    assert.deepEqual(await calls(), [], "nothing leaves the machine before the click");
    assert.equal((await live()).length, 0);

    const { token } = service.grantSwapConsent({ note: "sepsis.md", element: "study-find" });
    const found = await service.request({ action: "study-find", note: "sepsis.md", consent: token, run: "run-find1", historyGroup: "run-find1" });
    assert.deepEqual(found.counts, { video: 2, picture: 2 });
    assert.deepEqual(await calls(), ["ytsearch2:Sepsis Recognition", "ytsearch2:Sepsis Treatment"]);
    const drafts = await live();
    assert.equal(drafts.length, 4);
    for (const magnet of drafts) {
      assert.equal(magnet.fields.kind, "link");
      assert.equal(magnet.fields.proposed, true);
      assert.equal(magnet.fields.run, "run-find1");
      assert.match(magnet.fields.credit.url, /^https:\/\//);
    }
    const video = drafts.find(magnet => magnet.fields.url.includes("youtube.com"));
    assert.deepEqual(video.fields.credit, { url: "https://www.youtube.com/watch?v=abcDEF12345", title: "Sepsis explained (Med School)", date: "2024-01-05" });
    const picture = drafts.find(magnet => magnet.fields.url.includes("commons"));
    assert.equal(picture.fields.credit.licence, "CC BY-SA 4.0");
    assert.ok(!drafts.some(magnet => magnet.fields.url.includes("example.com")), "an unlicensed picture is dropped");
    await assert.rejects(service.request({ action: "study-find", note: "sepsis.md", consent: token }), error => error.code === "CONSENT_REQUIRED", "a token works once");

    await service.request({ action: "undo", note: "sepsis.md" });
    assert.equal((await live()).length, 0, "one Undo removes every find");
    assert.equal(createHash("sha256").update(await readFile(path.join(home, "sepsis.md"))).digest("hex"), before, "the note is untouched");
  } finally {
    await service.close();
    for (const [key, value] of [["OMARKIE_YTDLP", saved.bin], ["OMARKIE_SWAP_SEARCH", saved.search]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
