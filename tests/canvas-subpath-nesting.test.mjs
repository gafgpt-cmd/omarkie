import assert from "node:assert/strict";
import { test } from "node:test";
import { locateSubpath } from "../shared/json-canvas.mjs";

const section = (markdown, subpath) => {
  const found = locateSubpath(markdown, subpath);
  return found && found.lines.slice(found.start, found.end).join("\n");
};

test("#Parent#Child only resolves a child that sits inside the parent's section", () => {
  const note = "# Anatomy\n\nIntro.\n\n# Physiology\n\n## Summary\n\nPhysiology summary.\n";
  assert.equal(section(note, "#Physiology#Summary"), "## Summary\n\nPhysiology summary.\n");
  assert.equal(locateSubpath(note, "#Anatomy#Summary"), null, "Anatomy has no Summary: the card's target is gone");
});

test("a child with a common name is taken from its own parent", () => {
  const note = "# One\n\n## Notes\n\nFirst.\n\n# Two\n\n## Notes\n\nSecond.\n\n### Deep\n\nDeeper.\n\n# Three\n\nEnd.\n";
  assert.equal(section(note, "#One#Notes"), "## Notes\n\nFirst.\n");
  assert.equal(section(note, "#Two#Notes"), "## Notes\n\nSecond.\n\n### Deep\n\nDeeper.\n");
  assert.equal(section(note, "#Two#Notes#Deep"), "### Deep\n\nDeeper.\n");
  assert.equal(section(note, "#Two#Deep"), "### Deep\n\nDeeper.\n", "a grandchild is still inside the section");
  assert.equal(locateSubpath(note, "#One#Deep"), null);
  assert.equal(locateSubpath(note, "#Three#Notes"), null);
});

test("a single heading and the whole note resolve as before", () => {
  const note = "# One\n\n## Notes\n\nFirst.\n\n# Two\n\nSecond.\n";
  assert.equal(section(note, "#Notes"), "## Notes\n\nFirst.\n");
  assert.equal(section(note, "#One"), "# One\n\n## Notes\n\nFirst.\n");
  assert.equal(section(note, ""), note);
});
