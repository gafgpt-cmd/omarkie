import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, rich } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// Q10: frontmatter reads as property chips; the YAML opens only while the caret is in it, and the file is never rewritten.
const note = "---\ntags: [block, nerve]\nstatus: draft\n---\n# Plexus\n\nBody text of the note.\n";
for (const language of ["en", "es"]) {
  const { app, page, errors, t, folder } = await launch(language, { "plexus.md": note });
  try {
    const document = rich(page), block = document.locator(".md-frontmatter-block");
    const chips = document.getByRole("group", { name: t("属性"), exact: true }), yaml = block.locator(".md-frontmatter");
    await expect(chips).toBeVisible();
    await expect(chips).toContainText("tags block, nerve");
    await expect(chips).toContainText("status draft");
    const height = async () => (await yaml.boundingBox())?.height ?? 0;
    assert.ok(await height() < 2, "YAML shows while the caret is elsewhere");
    await chips.click();
    await expect(block).toHaveClass(/is-active/);
    await expect(chips).toBeHidden();
    assert.ok(await height() > 40, "YAML stays closed after a click on the chips");
    await document.getByText("Body text of the note.", { exact: true }).click();
    await expect(chips).toBeVisible();
    assert.equal(await readFile(path.join(folder, "plexus.md"), "utf8"), note);
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}
console.log("PASS: frontmatter property chips, YAML on caret, file untouched (EN/ES)");
