import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, rich, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const note = [
  "# Ward Guide",
  "",
  "Intravenous furosemide relieves pulmonary congestion within thirty minutes.",
  "",
  "Avoid hypotonic fluids during acute hyponatremia correction.",
  "",
].join("\n");

const { app, page, errors, t, folder } = await launch("en", { "ward.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // Seed one FSRS review so study.jsonl exists and we can prove peeking never biases FSRS.
  const seed = await page.evaluate(() => window.desktop.glass({
    action: "srs-answer",
    note: "ward.md",
    magnet: "m-1",
    front: "First-line loop diuretic?",
    back: "Intravenous furosemide",
    grade: "good",
    create: true,
  }));
  assert.ok(seed?.ok, seed?.error);
  const studyPath = path.join(folder, ".omarkie", "study.jsonl");
  const studyBefore = await readFile(studyPath, "utf8");

  // Select text and pull an excerpt to the side canvas.
  const actions = page.getByRole("group", { name: t("Selection actions"), exact: true });
  await expect(async () => {
    await rich(page).getByText("Intravenous furosemide relieves pulmonary congestion within thirty minutes.", { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible({ timeout: 500 });
  }).toPass();
  await actions.locator("[data-send-to-menu]").click();
  await actions.locator("[data-pull-excerpt]").click();

  // OM-202: the excerpt stays pinned on its words; Explode is a lens opened by choice.
  await expect(page.locator('.glass-pin[data-pin="excerpt"]')).toHaveCount(1);
  await expect(page.locator(".explode-view")).toHaveCount(0);
  await page.locator("[data-view=explode]").filter({ visible: true }).first().click();

  const view = page.locator(".explode-view");
  await expect(view).toHaveAttribute("data-ready", "true");
  const excerptCard = view.locator('.explode-artefact[data-explode-kind="clip"]').first();
  await expect(excerptCard).toBeVisible();
  await expect(excerptCard).toContainText("Intravenous furosemide");

  // Source block has faint tint and highlighted excerpt span.
  const sourcePart = view.locator('.explode-part[data-line="3"]');
  await expect(sourcePart).toHaveAttribute("data-has-excerpt", "true");
  await expect(sourcePart.locator("mark.explode-source-tint")).toContainText("Intravenous furosemide");

  // Whole note shows both source and excerpt -> live tether edge active.
  await view.locator(".explode-bar").getByRole("button", { name: t("Whole note") }).click();
  await expect(view).toHaveAttribute("data-level", "note");
  await expect(view.locator(".explode-leader.explode-tether-live").first()).toBeVisible();

  // Focus excerpt card, hold Space -> flies to source part; release Space -> flies back to excerpt.
  await excerptCard.click();
  await settle(page);
  const excerptFocus = await view.getAttribute("data-focus");
  assert.ok(excerptFocus?.startsWith("a:excerpt-"), `expected excerpt focus, got ${excerptFocus}`);

  await page.keyboard.down(" ");
  await expect(view).toHaveAttribute("data-peeking", "p:3");
  await expect(view).toHaveAttribute("data-focus", "p:3");
  await expect(sourcePart).toHaveAttribute("data-tether-active", "true");
  await page.keyboard.up(" ");
  await expect(view).not.toHaveAttribute("data-peeking", /.+/);
  await expect(view).toHaveAttribute("data-focus", excerptFocus);

  // Press-and-hold on excerpt card -> flies to source; release -> flies back.
  // The flight back is drawn by script, so settle() cannot see it: measured on the way, the card has left by the press.
  await expect.poll(() => view.evaluate(element => {
    const [x, y, zoom] = element.dataset.camera.split(" ").map(Number);
    const drawn = new DOMMatrixReadOnly(getComputedStyle(element.querySelector(".react-flow__viewport")).transform);
    return Math.max(Math.abs(drawn.e - x), Math.abs(drawn.f - y), Math.abs(drawn.a - zoom) * 100);
  })).toBeLessThan(1);
  const box = await excerptCard.boundingBox();
  assert.ok(box, "excerpt card must have a bounding box");
  // The pointer still rests where the excerpt click left it; a move to that same spot can reuse the hover target the
  // peek camera put under it (the source part), so enter the card from outside for a fresh hit test.
  await page.mouse.move(box.x - 20, box.y - 20);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(view).toHaveAttribute("data-peeking", "p:3", { timeout: 2000 });
  await page.mouse.up();
  await expect(view).not.toHaveAttribute("data-peeking", /.+/);
  await expect(view).toHaveAttribute("data-focus", excerptFocus);

  // Peeking must never alter FSRS study.jsonl or touch the source Markdown.
  assert.equal(await readFile(studyPath, "utf8"), studyBefore, "peeking must never bias FSRS");
  assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), note);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-150 excerpt tether, source faint tint, Space/press-and-hold peek, FSRS untouched.");
