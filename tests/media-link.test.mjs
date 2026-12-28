import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseMediaLink, parseMediaTimestamp } from "../shared/media-link.mjs";
import { resolveDocumentMedia } from "../electron/vault-media.mjs";

test("parseMediaLink parses local video/audio links and timestamp fragments while rejecting unsafe URLs", () => {
  assert.deepEqual(parseMediaLink("videos/lesson%201.mp4#t=95"), { path: "videos/lesson 1.mp4", kind: "video", startSeconds: 95 });
  assert.deepEqual(parseMediaLink("../audio/clip.m4a#t=1m30s"), { path: "../audio/clip.m4a", kind: "audio", startSeconds: 90 });
  assert.deepEqual(parseMediaLink("clips/demo.webm#t=1:02:03"), { path: "clips/demo.webm", kind: "video", startSeconds: 3723 });
  assert.equal(parseMediaTimestamp("t=45"), 45);
  assert.equal(parseMediaTimestamp("page=2"), 0);
  for (const bad of ["", "note.md", "slides.pdf", "https://example.com/v.mp4", "/abs/v.mp4", "a\\b.mp4", "bad%ZZ.mp4"]) {
    assert.equal(parseMediaLink(bad), null);
  }
});

test("resolveDocumentMedia resolves relative and symlinked vault media and rejects traversal", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-vault-media-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = path.join(root, "vault");
  const external = path.join(root, "external");
  const notesDir = path.join(vault, "notes");
  const videosDir = path.join(vault, "videos");
  await mkdir(notesDir, { recursive: true });
  await mkdir(videosDir, { recursive: true });
  await mkdir(external, { recursive: true });

  const note = path.join(notesDir, "lesson.md");
  const realVideo = path.join(external, "talk.mp4");
  const linkedVideo = path.join(videosDir, "talk.mp4");
  const outsideVideo = path.join(root, "secret.mp4");
  await writeFile(note, "# Lesson\n");
  await writeFile(realVideo, "mp4-bytes");
  await writeFile(outsideVideo, "secret");
  await symlink(realVideo, linkedVideo);

  const found = await resolveDocumentMedia(note, vault, "../videos/talk.mp4");
  assert.ok(found);
  assert.equal(found.mime, "video/mp4");
  const fromVault = await resolveDocumentMedia(note, vault, "videos/talk.mp4");
  assert.equal(fromVault?.resolved, found.resolved);
  assert.equal(await resolveDocumentMedia(note, vault, "../../secret.mp4"), null);
  assert.equal(await resolveDocumentMedia(note, vault, "lesson.md"), null);
});
