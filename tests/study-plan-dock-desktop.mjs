import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments } from "./desktop-window.mjs";
import { launch, learning, resize, rich } from "./fold-desktop.mjs";
import { escapeHandOff } from "./focus-hand-off.mjs";

// Study plan: an item moves the page to its place and the plan stays docked, plain and in Learning mode.
// Focus mode: Line / Sentence / Paragraph pick what stays bright, and the pick survives a restart.
const filler = Array.from({ length: 50 }, (_, n) => `Filler line ${n + 1} keeps the page long.`).join("\n\n");
const guide = `# Guide\n\nStart here.\n\n${filler}\n\n## Deep end\n\nDeep text.\n\n${filler}\n\n## Last cove\n\nCove text.\n`;
const other = `# Other\n\n## Far shore\n\nFar text.\n\n${filler}\n\n## Near bay\n\nBay text.\n`;
// Each mode visits its own sections: a section on screen for a second counts as read and leaves the Unread list.
const visits = { plain: ["Deep end", "Far shore"], learning: ["Last cove", "Near bay"] };
const focusNote = "# Focus\n\nFirst sentence here. Second sentence there. Third one ends.\n\nAnother paragraph.\n";
const focusDim = "omarkie-focus-dim";

{
  const { app, page, t, errors } = await launch("en", { "guide.md": guide, "other.md": other });
  try {
    const toggle = page.getByRole("button", { name: t("Study cockpit"), exact: true });
    const plan = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
    const unread = plan.getByRole("region", { name: t("Unread sections"), exact: true });
    const status = plan.locator(".cockpit-status");
    for (const mode of ["plain", "learning"]) {
      if (mode === "learning") await learning(page, t);
      await toggle.click();
      await expect(plan).toBeVisible();
      await expect(status).toHaveText(t("Press an item to go to it in the note. The plan stays open."));
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      assert.equal(await toggle.getAttribute("aria-haspopup"), null, `${mode}: the plan is a docked panel, not a dialog`);

      // Mouse: a section in this note scrolls the page to it; the plan stays open beside it.
      const [here, there] = visits[mode];
      const deep = unread.getByRole("button", { name: new RegExp(here) });
      assert.match(await deep.getAttribute("title") ?? "", /^Go to/);
      await deep.click();
      await expect(rich(page).getByRole("heading", { name: here })).toBeInViewport();
      await expect(plan).toBeVisible();
      await expect(status).toHaveText(t("Showing {{place}} in {{note}}. The plan stays open.", { place: here, note: "guide.md" }));

      // Keyboard: a section in another note opens that note at the section; the plan stays open.
      const far = unread.getByRole("button", { name: new RegExp(there) });
      await far.focus();
      await page.keyboard.press("Enter");
      await expect(rich(page).getByRole("heading", { name: there })).toBeInViewport();
      await expect(plan).toBeVisible();
      await expect(status).toHaveText(t("Showing {{place}} in {{note}}. The plan stays open.", { place: there, note: "other.md" }));

      // The × closes it and gives the keys back to the button that opened it.
      await plan.getByRole("button", { name: t("Close study plan"), exact: true }).click();
      await expect(plan).toHaveCount(0);
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");

      // Esc closes it as well, and the button takes focus in the closing commit, so the next key keeps its own target.
      await toggle.click();
      await expect(plan).toBeVisible();
      assert.deepEqual(await escapeHandOff(plan.getByRole("button", { name: t("Close study plan"), exact: true }), "[data-testid='cockpit-button']"),
        { handed: true, kept: true }, mode);
      await expect(plan).toHaveCount(0);
    }
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}

async function caretAt(page, text, offset) {
  await rich(page).getByText(text).first().click();
  await page.evaluate(({ text, offset }) => {
    const walker = document.createTreeWalker(document.querySelector(".document-editor:not([hidden]) .rich-document"), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.includes(text)) continue;
      getSelection().collapse(node, node.data.indexOf(text) + offset);
      return;
    }
    throw new Error(`No text ${text}`);
  }, { text, offset });
}
const dimmed = page => page.evaluate(name => [...CSS.highlights.get(name) ?? []].map(range => range.toString()), focusDim);
const look = page => rich(page).evaluate(root => [...root.children].map(block => ({
  text: block.textContent, active: block.classList.contains("is-active"), mask: getComputedStyle(block).maskImage, opacity: getComputedStyle(block).opacity,
})));

async function checkScopes(page, t, label) {
  const scopes = page.getByRole("radiogroup", { name: t("Focus on"), exact: true });
  const pick = async scope => { await scopes.getByText(t(scope), { exact: true }).click(); await expect(scopes.getByRole("radio", { name: t(scope), exact: true })).toBeChecked(); };
  await caretAt(page, "Second sentence", 3);
  await page.keyboard.press("F8");
  await expect(page.locator(".app-shell")).toHaveClass(/focus-mode/);
  await expect(scopes).toBeVisible();

  // Line: the active paragraph keeps the line mask, everything else dims.
  await pick("Line");
  await expect.poll(async () => (await look(page)).find(block => block.active)?.mask ?? "").not.toBe("none");
  assert.deepEqual(await dimmed(page), [], `${label}: Line has no sentence dim`);
  const other = (await look(page)).find(block => block.text === "Another paragraph.");
  assert.ok(Number(other.opacity) < 1, `${label}: Line dims other paragraphs`);

  // Paragraph: the whole active paragraph is bright, other paragraphs dim.
  await pick("Paragraph");
  await expect.poll(async () => (await look(page)).find(block => block.active)?.mask).toBe("none");
  assert.equal((await look(page)).find(block => block.active).text, "First sentence here. Second sentence there. Third one ends.");
  assert.deepEqual(await dimmed(page), [], `${label}: Paragraph has no sentence dim`);
  assert.ok(Number((await look(page)).find(block => block.text === "Another paragraph.").opacity) < 1, `${label}: Paragraph dims other paragraphs`);

  // Sentence: only the caret's sentence stays bright inside the active paragraph.
  await pick("Sentence");
  await caretAt(page, "Second sentence", 3);
  await expect.poll(() => dimmed(page)).toEqual(["First sentence here. ", "Third one ends."]);
  assert.equal((await look(page)).find(block => block.active).mask, "none");
  await caretAt(page, "Third one", 2);
  await expect.poll(() => dimmed(page)).toEqual(["First sentence here. Second sentence there. "]);

  await page.keyboard.press("F8");
  await expect(page.locator(".app-shell")).not.toHaveClass(/focus-mode/);
  await expect.poll(() => dimmed(page)).toEqual([]);
}

{
  const { app, page, t, errors, env } = await launch("en", { "focus.md": focusNote });
  const preferences = path.join(env.OMARKIE_DATA_DIR, "preferences.json");
  let reopened;
  try {
    await checkScopes(page, t, "plain");
    await expect.poll(async () => JSON.parse(await readFile(preferences, "utf8").catch(() => "{}")).focusScope).toBe("sentence");

    // Source mode dims by line only, so Focus there offers no Line / Sentence / Paragraph pick.
    await page.locator('.source-toggle[aria-pressed="false"]').click();
    await page.locator(".document-editor:not([hidden]) .source-surface .cm-line").filter({ hasText: "Another paragraph." }).click();
    await page.keyboard.press("F8");
    await expect(page.locator(".app-shell")).toHaveClass(/focus-mode/);
    await expect(page.locator(".leave-focus")).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: t("Focus on"), exact: true })).toHaveCount(0);
    await page.keyboard.press("F8");
    await expect(page.locator(".app-shell")).not.toHaveClass(/focus-mode/);
    await page.locator('.source-toggle[aria-pressed="true"]').click();
    await expect(rich(page).getByText("Another paragraph.")).toBeVisible();

    await learning(page, t);
    await checkScopes(page, t, "learning");
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }

  // The pick is remembered: after a restart Focus mode opens on Sentence.
  reopened = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  try {
    const again = await reopened.firstWindow();
    await resize(reopened, again, 1440);
    await again.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await rich(again).getByText("Another paragraph.").click();
    await again.keyboard.press("F8");
    const scopes = again.getByRole("radiogroup", { name: t("Focus on"), exact: true });
    await expect(scopes.getByRole("radio", { name: t("Sentence"), exact: true })).toBeChecked();

    // Source view stays line-based: no picker there, Focus mode and its exit stay.
    const sourceToggle = again.locator(".source-toggle");
    await sourceToggle.click();
    await expect(again.locator(".document-editor:not([hidden]) .source-surface .cm-content")).toBeVisible();
    await expect(scopes).toHaveCount(0);
    await expect(again.locator(".app-shell")).toHaveClass(/focus-mode/);
    await expect(again.locator(".focus-controls .leave-focus")).toBeVisible();
    await sourceToggle.click();
    await expect(rich(again)).toBeVisible();
    await expect(scopes.getByRole("radio", { name: t("Sentence"), exact: true })).toBeChecked();
  } finally { await closeElectron(reopened); }
}
console.log("PASS: Study plan docks and stays open on item press (plain + Learning); Focus Line/Sentence/Paragraph dims the right range and persists.");
