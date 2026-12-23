import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { creditOf, draftRows, draftRuns, isDraft, splitDraftFields, spreadNotes, validRunId, withoutDrafts } from "../shared/glass-draft.mjs";
import { buildMarkdownExport } from "../shared/glass-export.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
const anchor = { version: 2, landmarks: [{ kind: "block", block: "Alpha", headings: ["Note"], line: 3 }] };
const sticky = (text, extra = {}) => ({ kind: "sticky", text, color: "yellow", x: 0, y: 0, w: 180, h: 120, anchor, ...extra });

async function open() {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-draft-"));
  scratch.push(home);
  await writeFile(path.join(home, "note.md"), "# Note\n\nAlpha\n", "utf8");
  return new GlassService({ root: home, appData: path.join(home, ".app") }).open();
}
const listed = async service => (await service.request({ action: "list", note: "note.md" })).magnets.filter(magnet => !magnet.deleted);

test("a credit keeps only http(s) links and needs a link or a title", () => {
  assert.deepEqual(creditOf({ url: " https://example.org/a ", title: "A\u0007 page", date: "2026", licence: "CC BY" }),
    { url: "https://example.org/a", title: "A  page", date: "2026", licence: "CC BY" });
  assert.equal(creditOf({ url: "javascript:alert(1)" }), null);
  assert.deepEqual(creditOf({ url: "file:///etc/passwd", title: "T" }), { title: "T" });
  assert.equal(creditOf("https://example.org"), null);
});

test("draft fields split off a write and bad values are refused", () => {
  const { draft, rest } = splitDraftFields({ kind: "sticky", text: "x", proposed: true, by: "ai", run: "run-abcd", credit: { title: "Paper" } });
  assert.deepEqual(draft, { proposed: true, by: "ai", run: "run-abcd", credit: { title: "Paper" } });
  assert.deepEqual(rest, { kind: "sticky", text: "x" });
  assert.throws(() => splitDraftFields({ proposed: "yes" }), /true or false/);
  assert.throws(() => splitDraftFields({ run: "x" }), /run id/);
  assert.throws(() => splitDraftFields({ credit: { url: "ftp://x" } }), /http/);
  assert.equal(validRunId("run-abcd"), true);
});

test("draft rows group by run, newest run first, and skip deleted or accepted marks", () => {
  const magnets = [
    { id: "a", kind: "sticky", fields: { kind: "sticky", proposed: true, run: "run-one1", by: "ai" } },
    { id: "b", kind: "ink", fields: { kind: "ink", proposed: true, run: "run-two2", by: "ai" } },
    { id: "c", kind: "sticky", fields: { kind: "sticky", proposed: false } },
    { id: "d", kind: "sticky", deleted: true, fields: { kind: "sticky", proposed: true } },
    { id: "e", kind: "image", fields: { kind: "image", proposed: true, run: "run-one1", credit: { url: "https://x.org" } } },
  ];
  const rows = draftRows(magnets);
  assert.deepEqual(rows.map(row => [row.id, row.layer]), [["a", "notes"], ["b", "ink"], ["e", "media"]]);
  assert.deepEqual(rows.find(row => row.id === "e").credit, { url: "https://x.org" });
  assert.deepEqual(draftRuns(rows).map(run => [run.run, run.ids]), [["run-two2", ["b"]], ["run-one1", ["a", "e"]]]);
  assert.deepEqual(withoutDrafts(magnets).map(magnet => magnet.id), ["c"]);
});

test("export leaves drafts out and credits an accepted found mark", () => {
  const magnets = [
    { id: "m1", kind: "sticky", fields: sticky("Kept", { credit: { url: "https://example.org/x>y", title: "Source [one]", date: "2025" } }) },
    { id: "m2", kind: "sticky", fields: sticky("Proposed", { proposed: true }) },
  ];
  const text = buildMarkdownExport({ noteName: "note", noteText: "# Note\n\nAlpha\n", magnets }).markdown;
  assert.match(text, /Kept/);
  assert.doesNotMatch(text, /Proposed/);
  assert.ok(text.includes("Source: [Source \\[one\\]](<https://example.org/x%3Ey>) (2025)"), text);
});

test("a run lands as drafts, accept keeps it, one undo removes a whole run, and drafts cannot join review", async () => {
  const service = await open();
  for (const text of ["one", "two"]) await service.request({ action: "add", note: "note.md", historyGroup: "run-test1",
    fields: sticky(text, { proposed: true, by: "ai", run: "run-test1" }) });
  let marks = await listed(service);
  assert.equal(marks.length, 2);
  assert.ok(marks.every(isDraft));
  await assert.rejects(service.request({ action: "srs-card", note: "note.md", magnet: marks[0].id, front: "Q", back: "A" }), /Accept this draft/);
  await assert.rejects(service.request({ action: "merge-preview", note: "note.md", magnet: marks[0].id }), /Accept this draft/);

  await service.request({ action: "set", note: "note.md", magnet: marks[0].id, fields: { proposed: false } });
  marks = await listed(service);
  assert.equal(marks.filter(isDraft).length, 1, "accept touches only the draft flag");
  assert.equal(marks.find(mark => !isDraft(mark)).fields.text, "one");
  await service.request({ action: "srs-card", note: "note.md", magnet: marks.find(mark => !isDraft(mark)).id, front: "Q", back: "A" });

  await service.request({ action: "undo", note: "note.md" });
  assert.equal((await listed(service)).filter(isDraft).length, 2, "undo of the accept brings the draft back");
  const studied = marks.find(mark => !isDraft(mark)).id;
  assert.deepEqual((await service.request({ action: "srs-due" })).due, [], "a card on a draft drops out of the due list");
  await assert.rejects(service.request({ action: "srs-answer", note: "note.md", magnet: studied, grade: "good" }), /Accept this draft/);
  await service.request({ action: "undo", note: "note.md" });
  assert.deepEqual(await listed(service), [], "one undo clears the whole run");
});

test("draft notes are laid out clear of each other and of the text each one cites", () => {
  const box = (id, y, cited) => ({ id, x: 560, y, w: 220, h: 140, cited: { x: 80, y: cited, w: 640, h: 24 } });
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const notes = [box("first", 100, 100), box("second", 130, 130), box("third", 160, 160)];
  const fixed = { x: 560, y: 300, w: 220, h: 140 };
  for (const page of [1000, 760]) for (const rtl of [false, true]) {
    const spots = spreadNotes(notes, [fixed], page, rtl);
    const placed = notes.map(note => ({ ...note, ...spots.get(note.id) }));
    for (const note of placed) {
      assert.ok(note.x >= 0 && note.x + note.w <= page, `${note.id} stays on a ${page} page`);
      assert.ok(!hits(note, note.cited), `${note.id} leaves its paragraph readable`);
      assert.ok(!hits(note, fixed), `${note.id} leaves a placed note alone`);
      for (const other of placed) if (other !== note) assert.ok(!hits({ ...note, y: note.y - 26, h: note.h + 26 }, other), `${note.id} and its buttons leave ${other.id} clear`);
    }
  }
});
