import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { applyFlatten, clock, highlightHunk, overlapping, seeLines, timestampLines, voiceLines } from "../shared/glass-flatten.mjs";
import { markdownElements } from "../shared/element-model.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const anchor = block => ({ version: 2, landmarks: [{ kind: "block", block, headings: ["Title"] }] });
const text = "# Title\n\nFirst paragraph with salt water.\n\nLast paragraph.\n";

async function vault() {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-flatten-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(path.join(folder, ".obsidian"), { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(folder, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "assets" }));
  await writeFile(path.join(folder, "Note.md"), text);
  const service = await new GlassService({ root: folder, appData: data, device: "test-device" }).open();
  const add = (magnet, fields) => service.request({ action: "add", note: "Note.md", magnet, fields });
  return { folder, service, add };
}

test("pure rules: highlight, timestamp, voice, see link, bottom-up apply", () => {
  const elements = markdownElements(text);
  const first = elements.find(element => element.text.startsWith("First"));
  const hunk = highlightHunk(text, first, "salt water");
  assert.equal(hunk.type, "replace");
  assert.match(highlightHunk(text, first, "not here").reason, /formatting/);
  assert.match(highlightHunk(text, first, "a\nb").reason, /spans lines/);
  const tricky = "See [docs](https://pain.org) about pain.\n\nThe painful knee.\n\nRun `dose` now.\n";
  const [link, word, code] = markdownElements(tricky);
  const marked = highlightHunk(tricky, link, "pain");
  assert.equal(applyFlatten(tricky, [{ ...marked, id: "l" }]).split("\n")[0], "See [docs](https://pain.org) about ==pain==.", "never inside a link target");
  assert.match(highlightHunk(tricky, word, "pain").reason, /formatting/, "never inside a longer word");
  assert.match(highlightHunk(tricky, code, "dose").reason, /formatting/, "never inside a code span");
  const twice = "Give 5 mg now. Repeat 5 mg at night.\n";
  assert.match(highlightHunk(twice, markdownElements(twice)[0], "5 mg").reason, /more than once/, "a repeated phrase never highlights a guessed copy");
  assert.equal(clock(65), "01:05");
  assert.equal(clock(3725), "1:02:05");
  assert.deepEqual(timestampLines({ t: 65, label: "Key point", src: "https://example.org/talk.mp3" }), ["[\\[01:05\\]](<https://example.org/talk.mp3#t=65>) Key point"]);
  assert.deepEqual(timestampLines({ t: 5, label: "", src: "lecture.m4a" }), ["\\[00:05\\]"]);
  assert.deepEqual(voiceLines({ link: "assets/memo.webm", name: "memo.webm", transcript: "Say it.\n", linkStyle: "wikilink" }), ["![[assets/memo.webm]]", "", "> Say it."]);
  assert.deepEqual(seeLines({ to: { text: "Last paragraph.", headings: ["Title"] }, label: "", linkStyle: "markdown" }), ["See [Last paragraph.](#title)"]);
  const insert = { id: "a", type: "insert", at: first.to, lines: ["> [!note]", "> One"] };
  const second = { id: "b", type: "insert", at: first.to, lines: ["> Two"] };
  const next = applyFlatten(text, [{ ...hunk, id: "h" }, insert, second]);
  assert.equal(next, "# Title\n\nFirst paragraph with ==salt water==.\n\n> [!note]\n> One\n\n> Two\n\nLast paragraph.\n");
  assert.deepEqual([...overlapping([{ id: "x", type: "replace", from: 1, to: 5 }, { id: "y", type: "replace", from: 4, to: 8 }])], ["y"]);
});

test("one diff, accept two of four, undo restores bytes and marks; stale note re-previews", async () => {
  const { folder, service, add } = await vault();
  await add("m-sticky", { kind: "sticky", text: "Remember this.", color: "yellow", w: 232, h: 168, folded: false, x: 0, y: 0, anchor: anchor("First paragraph with salt water.") });
  await add("m-comment", { kind: "comment", text: "Shorten this.", anchor: anchor("Last paragraph.") });
  await add("m-ink", { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
    parts: [{ box: { kind: "block" }, anchor: anchor("Last paragraph."), points: [[0.1, 0.1, 0.5], [0.3, 0.4, 0.5]] }] });
  await add("m-prompt", { kind: "card", card: "prompt", question: "Why salt?", answer: "Osmosis.", anchor: anchor("First paragraph with salt water.") });
  const highlights = [{ id: "mark-1", quote: "salt water", line: 3 }];
  const { flatten } = await service.request({ action: "flatten-preview", note: "Note.md", highlights });
  assert.deepEqual(flatten.hunks.map(hunk => hunk.kind).sort(), ["comment", "highlight", "ink", "sticky"]);
  assert.deepEqual(flatten.stays.map(item => [item.id, /review prompt/i.test(item.reason)]), [["m-prompt", true]]);
  assert.equal(await readFile(path.join(folder, "Note.md"), "utf8"), text, "preview writes nothing");
  assert.ok(flatten.hunks.every(hunk => hunk.diff.some(row => row.kind === "add")));

  const preview = await service.request({ action: "flatten-accept", note: "Note.md", highlights, accept: ["m-sticky", "hl-mark-1"] });
  assert.equal(preview.needsUser, true, "an agent call without approval only previews");

  await writeFile(path.join(folder, "Note.md"), `${text}\nAdded on disk.\n`);
  const stale = await service.request({ action: "flatten-accept", note: "Note.md", highlights, accept: ["m-sticky"], approved: true, expectedHash: flatten.baseHash });
  assert.equal(stale.stale, true);
  assert.notEqual(stale.preview.baseHash, flatten.baseHash);
  await writeFile(path.join(folder, "Note.md"), text);

  const done = await service.request({ action: "flatten-accept", note: "Note.md", highlights, accept: ["m-sticky", "hl-mark-1"], approved: true, expectedHash: flatten.baseHash });
  assert.equal(done.flattened, true);
  const written = await readFile(path.join(folder, "Note.md"), "utf8");
  assert.match(written, /==salt water==/);
  assert.match(written, /> \[!note\]\n> Remember this\./);
  assert.doesNotMatch(written, /Shorten this/);
  const listed = await service.request({ action: "list", note: "Note.md" });
  assert.deepEqual(listed.magnets.map(magnet => magnet.id).sort(), ["m-comment", "m-ink", "m-prompt"], "two stay on Glass");
  assert.deepEqual(done.merge.highlights, ["mark-1"]);

  const undone = await service.request({ action: "merge-undo", note: "Note.md", merge: done.merge.id });
  assert.equal(undone.undone, true);
  assert.deepEqual(undone.merge.highlights, ["mark-1"]);
  assert.equal(await readFile(path.join(folder, "Note.md"), "utf8"), text, "byte-identical after one undo");
  const back = await service.request({ action: "list", note: "Note.md" });
  assert.deepEqual(back.magnets.map(magnet => magnet.id).sort(), ["m-comment", "m-ink", "m-prompt", "m-sticky"]);

  const all = await service.request({ action: "flatten-preview", note: "Note.md" });
  const inked = await service.request({ action: "flatten-accept", note: "Note.md", accept: all.flatten.hunks.map(hunk => hunk.id), approved: true, expectedHash: all.flatten.baseHash });
  assert.equal(inked.flattened, true);
  assert.equal((await readdir(path.join(folder, "assets"))).filter(name => name.endsWith(".svg")).length, 1, "ink lands as one SVG");
  assert.match(await readFile(path.join(folder, "Note.md"), "utf8"), /> \[!TIP\]\n> Shorten this\./);
});

// Bug: Flatten refused a note with highlights that never had anything on Glass ("Glass note not found.").
test("a note with highlights and no Glass: the preview leaves no trace, Accept writes, Undo and Glass undo take it back", async () => {
  const { folder, service } = await vault();
  const file = path.join(folder, "Note.md"), read = () => readFile(file, "utf8");
  const marked = "# Title\n\nFirst paragraph with ==salt water==.\n\nLast paragraph.\n";
  const highlights = [{ id: "mark-1", quote: "salt water", line: 3 }];
  const before = (await readdir(folder)).sort();
  const { flatten } = await service.request({ action: "flatten-preview", note: "Note.md", highlights });
  assert.deepEqual(flatten.hunks.map(hunk => hunk.id), ["hl-mark-1"]);
  assert.deepEqual(flatten.stays, []);
  const unapproved = await service.request({ action: "flatten-accept", note: "Note.md", highlights, accept: ["hl-mark-1"] });
  assert.equal(unapproved.needsUser, true, "a call without approval only previews");
  assert.deepEqual((await readdir(folder)).sort(), before, "a preview makes no Glass store");

  await writeFile(file, `${text}\nAdded on disk.\n`);
  const accept = { action: "flatten-accept", note: "Note.md", highlights, accept: ["hl-mark-1"], approved: true, expectedHash: flatten.baseHash };
  const stale = await service.request(accept);
  assert.equal(stale.stale, true, "a note changed since the preview is previewed again");
  assert.deepEqual(stale.preview.hunks.map(hunk => hunk.id), ["hl-mark-1"]);
  await writeFile(file, text);

  const done = await service.request(accept);
  assert.deepEqual(done.merge.highlights, ["mark-1"]);
  assert.equal(await read(), marked);
  await service.request({ action: "merge-undo", note: "Note.md", merge: done.merge.id });
  assert.equal(await read(), text);
  assert.deepEqual((await service.request({ action: "undo", note: "Note.md" })).highlights, { restore: [], drop: ["mark-1"] });
  assert.equal(await read(), marked, "the first flatten of a note is a Glass step like any other");
});

test("a highlight whose words sit on another line stays on Glass", async () => {
  const { folder, service, add } = await vault();
  await add("m-kept", { kind: "comment", text: "Mine.", anchor: anchor("Last paragraph.") });
  const highlights = [{ id: "mark-2", quote: "salt water", line: 5 }];
  const { flatten } = await service.request({ action: "flatten-preview", note: "Note.md", highlights });
  assert.deepEqual(flatten.hunks.map(hunk => hunk.id), ["m-kept"]);
  assert.deepEqual(flatten.stays.map(item => [item.id, item.reason]), [["hl-mark-2", "Its words are not in the note any more."]]);
  assert.equal(await readFile(path.join(folder, "Note.md"), "utf8"), text);
});

test("an unaccepted draft stays on Glass instead of flattening into the note", async () => {
  const { service, add } = await vault();
  await add("m-draft", { kind: "sticky", text: "Proposed by AI.", proposed: true, by: "ai", run: "run-flat1", anchor: anchor("Last paragraph.") });
  await add("m-kept", { kind: "comment", text: "Mine.", anchor: anchor("Last paragraph.") });
  const { flatten } = await service.request({ action: "flatten-preview", note: "Note.md" });
  assert.deepEqual(flatten.hunks.map(hunk => hunk.id), ["m-kept"]);
  assert.deepEqual(flatten.stays.map(item => [item.id, item.reason]), [["m-draft", "Accept the draft first."]]);
});

test("Glass undo and redo of a flatten report which study highlights to restore or drop", async () => {
  const { service, add } = await vault();
  const history = action => service.request({ action, note: "Note.md" });
  await add("m-stay", { kind: "comment", text: "Stays on Glass.", anchor: anchor("Last paragraph.") });
  const highlights = [{ id: "mark-1", quote: "salt water", line: 3 }];
  const { flatten } = await service.request({ action: "flatten-preview", note: "Note.md", highlights });
  await service.request({ action: "flatten-accept", note: "Note.md", highlights, accept: ["hl-mark-1"], approved: true, expectedHash: flatten.baseHash });
  assert.deepEqual((await history("undo")).highlights, { restore: ["mark-1"], drop: [] }, "undoing the flatten brings the highlight back");
  assert.deepEqual((await history("redo")).highlights, { restore: [], drop: ["mark-1"] }, "redoing it drops the highlight again");

  await service.request({ action: "merge-undo", note: "Note.md" });
  assert.deepEqual((await history("undo")).highlights, { restore: [], drop: ["mark-1"] }, "undoing a merge-undo re-flattens");
  assert.deepEqual((await history("redo")).highlights, { restore: ["mark-1"], drop: [] }, "redoing the merge-undo restores");

  await add("m-plain", { kind: "comment", text: "No flatten.", anchor: anchor("Last paragraph.") });
  assert.equal((await history("undo")).highlights, undefined, "an unrelated edit reports no highlights");
});
