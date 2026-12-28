import test from "node:test";
import assert from "node:assert/strict";
import { extractSourceTabs, resolveVaultRelative } from "../shared/source-tabs.mjs";

test("extractSourceTabs parses mapping, list, wikilink, and fuentes alias shapes", () => {
  const mapped = [
    "---",
    "title: Topic 1",
    "sources:",
    "  PDF: ../PDF/Topic01.pdf#page=4",
    "  Slides: ../Slides/Deck01.pptx#slide=2",
    "  Markdown: ../Markdown/Topic01.md",
    "  Video: ../Videos/Lecture01.mp4",
    "  Data: ../Data/table.csv",
    "---",
    "# Body",
  ].join("\n");

  assert.deepEqual(extractSourceTabs(mapped).map(({ label, target, kind }) => ({ label, target, kind })), [
    { label: "PDF", target: "../PDF/Topic01.pdf#page=4", kind: "pdf" },
    { label: "Slides", target: "../Slides/Deck01.pptx#slide=2", kind: "office" },
    { label: "Markdown", target: "../Markdown/Topic01.md", kind: "markdown" },
    { label: "Video", target: "../Videos/Lecture01.mp4", kind: "video" },
    { label: "Data", target: "../Data/table.csv", kind: "file" },
  ]);

  const listShape = [
    "---",
    "fuentes:",
    "  - label: Original PDF",
    "    path: docs/atlas.pdf",
    "  - \"[[notes/source.md|Converted Notes]]\"",
    "  - docs/atlas.pdf",
    "  - https://example.com/evil.pdf",
    "  - /etc/passwd",
    "  - ..\\windows.pdf",
    "---",
    "Content",
  ].join("\n");

  assert.deepEqual(extractSourceTabs(listShape).map(({ label, target, kind }) => ({ label, target, kind })), [
    { label: "Original PDF", target: "docs/atlas.pdf", kind: "pdf" },
    { label: "Converted Notes", target: "notes/source.md", kind: "markdown" },
  ]);

  const withBase = [
    "---",
    "base: Subjects/Unit01/",
    "fuentes:",
    "  D: Topics/Lesson01.pdf#page=3",
    "  Local: ./Sibling.md",
    "---",
    "# Study",
  ].join("\n");

  assert.deepEqual(extractSourceTabs(withBase).map(({ label, target, kind }) => ({ label, target, kind })), [
    { label: "D", target: "Subjects/Unit01/Topics/Lesson01.pdf#page=3", kind: "pdf" },
    { label: "Local", target: "./Sibling.md", kind: "markdown" },
  ]);
});

test("extractSourceTabs returns empty for notes without frontmatter or with invalid YAML", () => {
  assert.deepEqual(extractSourceTabs("# Plain note\nNo frontmatter"), []);
  assert.deepEqual(extractSourceTabs("---\nunclosed: [1, 2\n---\n"), []);
  assert.deepEqual(extractSourceTabs("---\ntitle: No sources\n---\n"), []);
});

test("resolveVaultRelative resolves relative paths inside the vault and rejects escapes", () => {
  assert.equal(resolveVaultRelative("Study/Unit01/Note.md", "../../Markdown/Topic01.md#intro"), "Markdown/Topic01.md");
  assert.equal(resolveVaultRelative("Study/Note.md", "./Sibling.md"), "Study/Sibling.md");
  assert.equal(resolveVaultRelative(null, "Markdown/Topic01.md"), "Markdown/Topic01.md");
  assert.equal(resolveVaultRelative("Study/Note.md", "../../outside.md"), null);
  assert.equal(resolveVaultRelative("Study/Note.md", "/abs/file.md"), null);
  assert.equal(resolveVaultRelative("Study/Note.md", "https://example.com/a.md"), null);
});
