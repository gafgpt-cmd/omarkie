import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseStudyPlaylist, togglePlaylistLine } from "../shared/study-playlist.mjs";
import { GlassService } from "../electron/glass-service.mjs";

test("parseStudyPlaylist extracts ordered items, sections, links, and rejects path traversal", () => {
  const md = [
    "# Course Playlist",
    "## Module 1",
    "- [ ] **Topic 1** · [Study](Study/T01%20Intro.md) · [PDF](Raw/T01.pdf) <!-- id:study:t01 -->",
    "- [x] [[Topic 2|Second Topic]]",
    "- [ ] Escape attempt [Bad](../outside.md)",
    "- [ ] External only [Web](https://example.com/a.md)",
  ].join("\n");

  const items = parseStudyPlaylist(md);
  assert.equal(items.length, 4);
  assert.deepEqual(items[0], {
    id: "study:t01",
    line: 3,
    done: false,
    title: "Topic 1",
    section: "Module 1",
    note: "Study/T01 Intro.md",
  });
  assert.equal(items[1].done, true);
  assert.equal(items[1].title, "Second Topic");
  assert.equal(items[1].note, "Topic 2.md");
  assert.equal(items[2].note, null);
  assert.equal(items[3].note, null);
});

test("togglePlaylistLine flips checkbox losslessly across LF and CRLF", () => {
  const src = "# List\r\n- [ ] **One** · [Note](a.md) <!-- id:one -->\r\n- [x] Two\r\n";
  const checked = togglePlaylistLine(src, 2, true);
  assert.equal(checked.changed, true);
  assert.equal(checked.markdown, "# List\r\n- [x] **One** · [Note](a.md) <!-- id:one -->\r\n- [x] Two\r\n");

  const noop = togglePlaylistLine(checked.markdown, 2, true);
  assert.equal(noop.changed, false);

  const unchecked = togglePlaylistLine(checked.markdown, 3, false);
  assert.equal(unchecked.changed, true);
  assert.equal(unchecked.markdown, "# List\r\n- [x] **One** · [Note](a.md) <!-- id:one -->\r\n- [ ] Two\r\n");
});

test("GlassService study-playlist reads and writes vault PLAYLIST.md", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "omarkie-playlist-"));
  const vault = path.join(tmp, "vault");
  const appData = path.join(tmp, "appData");
  await mkdir(vault, { recursive: true });
  const service = await new GlassService({ root: vault, appData, device: "fixture" }).open();
  try {
    const empty = await service.request({ action: "study-playlist" });
    assert.deepEqual(empty, { file: null, items: [] });

    const playlistPath = path.join(vault, "PLAYLIST.md");
    await writeFile(playlistPath, "## Unit 1\n- [ ] **Chapter 1** · [Read](ch1.md) <!-- id:ch1 -->\n", "utf8");

    const loaded = await service.request({ action: "study-playlist" });
    assert.equal(loaded.file, "PLAYLIST.md");
    assert.equal(loaded.items.length, 1);
    assert.equal(loaded.items[0].done, false);

    const toggled = await service.request({ action: "study-playlist-toggle", line: 2, done: true });
    assert.equal(toggled.items[0].done, true);
    assert.match(await readFile(playlistPath, "utf8"), /^- \[x\] \*\*Chapter 1\*\*/m);
  } finally {
    await service.close();
    await rm(tmp, { recursive: true, force: true });
  }
});
