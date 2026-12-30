// Intent: omarkie releases carry a short plain list of what is new (modelled on Infinitary's release-notes ledger),
// never commit titles or Arch's -1 suffix, and stable promotions require valid notes.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { stampBuild } from "../scripts/build-version.mjs";
import { checkAllReleaseNotes, loadReleaseNotes, renderReleaseNotes, validateReleaseNotes } from "../scripts/release-notes.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

test("the repository release notes ledger is valid plain language with 0.5.0 ready", async () => {
  const all = await checkAllReleaseNotes(REPO_ROOT);
  const entry = all.find(item => item.version === "0.5.0");
  assert.ok(entry, "release-notes/0.5.0.json must exist");
  assert.ok(entry.items.length >= 3 && entry.items.length <= 10);
  for (const line of entry.items) assert.ok(!line.includes("-1"), `note must not contain Arch -1 suffix: ${line}`);
});

test("release notes validation refuses commit jargon, Arch -1 suffixes, HTML, empty lists and extra fields", () => {
  assert.deepEqual(validateReleaseNotes({ version: "0.5.0", items: ["Open PDFs beside your notes."] }, "0.5.0"), {
    version: "0.5.0",
    items: ["Open PDFs beside your notes."],
  });
  assert.throws(() => validateReleaseNotes({ version: "0.5.1", items: ["Plain note."] }, "0.5.0"), /does not match/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0-alpha.1", items: ["Plain note."] }), /must be X\.Y\.Z/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: [] }), /1 to 12/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: ["feat(editor): add widget"] }), /commit title/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: ["Upgrade to 0.5.0-1 for fixes."] }), /Arch -1/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: ["<b>Bold</b> text"] }), /not HTML/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: ["Line one\nLine two"] }), /one line/);
  assert.throws(() => validateReleaseNotes({ version: "0.5.0", items: ["Plain note."], extra: true }), /Unknown release notes field/);
});

test("loadReleaseNotes requires notes for stable releases and lets early alphas omit unwritten future notes", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-notes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "release-notes"));

  await assert.rejects(loadReleaseNotes({ version: "0.5.1", channel: "stable", root }), /Missing release notes/);
  const earlyAlpha = await loadReleaseNotes({ version: "0.5.1-alpha.1", channel: "alpha", root });
  assert.deepEqual(earlyAlpha, { version: "0.5.1", items: [] });

  await writeFile(path.join(root, "release-notes", "0.5.1.json"), "{broken json");
  await assert.rejects(loadReleaseNotes({ version: "0.5.1-alpha.1", channel: "alpha", root }), /Invalid JSON/);

  await writeFile(path.join(root, "release-notes", "0.5.1.json"), JSON.stringify({ version: "0.5.1", items: ["Faster search across big folders."] }));
  const loaded = await loadReleaseNotes({ version: "0.5.1", channel: "stable", root });
  assert.deepEqual(loaded.items, ["Faster search across big folders."]);
});

test("renderReleaseNotes formats plain stable and alpha release bodies with no -1 suffix", () => {
  const stable = renderReleaseNotes({
    version: "0.5.0",
    channel: "stable",
    promotedFrom: "0.5.0-alpha.10",
    items: ["Open PDFs beside your notes.", "Keep highlights when moving files."],
  });
  assert.match(stable, /^What's new in Omarkie 0\.5\.0:/);
  assert.match(stable, /- Open PDFs beside your notes\./);
  assert.match(stable, /Promoted from tested alpha 0\.5\.0-alpha\.10\./);
  assert.ok(!stable.includes("-1"));

  const alpha = renderReleaseNotes({
    version: "0.5.0-alpha.10",
    channel: "alpha",
    items: ["Open PDFs beside your notes."],
  });
  assert.match(alpha, /^Pre-release build of Omarkie toward 0\.5\.0\./);
  assert.match(alpha, /- Open PDFs beside your notes\./);

  assert.throws(() => renderReleaseNotes({ version: "0.5.0", channel: "stable", items: [] }), /at least one/);
});

test("stampBuild writes version, channel, commit and escaped release notes into index.html", () => {
  const html = [
    "<!doctype html><html><head>",
    '<meta name="omarkie-build" content="dev" />',
    '<meta name="omarkie-channel" content="" />',
    '<meta name="omarkie-commit" content="" />',
    '<meta name="omarkie-notes" content="" />',
    "</head><body></body></html>",
  ].join("\n");
  const items = ['Keep "quotes" & <plain> words safe.'];
  const stamped = stampBuild(html, {
    version: "0.5.0-alpha.1",
    channel: "alpha",
    commit: "cf5d15f1edcd",
    notes: items,
  });
  const doc = new JSDOM(stamped).window.document;
  assert.equal(doc.querySelector('meta[name="omarkie-build"]').getAttribute("content"), "0.5.0-alpha.1");
  assert.equal(doc.querySelector('meta[name="omarkie-channel"]').getAttribute("content"), "alpha");
  assert.equal(doc.querySelector('meta[name="omarkie-commit"]').getAttribute("content"), "cf5d15f1edcd");
  assert.deepEqual(JSON.parse(doc.querySelector('meta[name="omarkie-notes"]').getAttribute("content")), items);
  assert.throws(() => stampBuild("<html></html>", { version: "0.5.0", channel: "stable", commit: "abc" }), /lacks <meta/);
});
