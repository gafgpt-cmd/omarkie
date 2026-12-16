import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect } from "playwright/test";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Right panels reflow the page, resize from their edge, fold to a strip, close, and keep their header on screen.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-right-panel-"));
const vault = path.join(home, "vault"), file = path.join(vault, "protocol.md");
const source = "# Protocol\n\n" + Array.from({ length: 30 }, (_, index) => `Step ${index + 1} is wrapped\nat a fixed column by its author.\n\n`).join("");
await mkdir(vault);
await writeFile(file, source);
const record = { id: "fixture", path: file, name: "protocol.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
  };
  await size(1440, 900);
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Protocol" })).toBeVisible();
  await expect(rich.locator("p").first().locator("br")).toHaveCount(0);
  // The soft break draws as one space: the two wrapped words never glue.
  await expect(rich.locator("p").first()).toHaveText("Step 1 is wrapped at a fixed column by its author.");
  assert.ok(await rich.locator("p").first().locator(".md-softbreak").evaluate(node => node.getBoundingClientRect().width > 0), "soft break has no width");
  const box = locator => locator.evaluate(node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; });
  const pageBox = () => box(page.locator(".document-editor:not([hidden])"));

  await page.getByRole("button", { name: "Learning mode", exact: true }).click();
  const rail = page.getByRole("region", { name: "Layers", exact: true }).or(page.getByRole("group", { name: "Layers", exact: true }));
  await rail.getByRole("button", { name: "Study cards", exact: true }).click();
  const column = page.locator('[data-right-panel="study"]');
  await expect(column.getByText(/Cards in this note:/)).toBeVisible();
  const close = column.getByRole("button", { name: "Close panel", exact: true });
  const collapse = column.getByRole("button", { name: "Collapse panel", exact: true });
  await expect(close).toBeVisible();
  await expect(collapse).toBeVisible();
  let panel = await box(column), text = await pageBox();
  assert.ok(text.right <= panel.left + 1, `page reflows beside the column: ${JSON.stringify({ text, panel })}`);

  const edge = column.getByRole("separator", { name: "Resize panel", exact: true });
  const handle = await edge.boundingBox(), grab = handle.x + handle.width / 2;
  await page.mouse.move(grab, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(grab - 100, handle.y + 200, { steps: 4 });
  await page.mouse.move(grab - 200, handle.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box(column)).width)).toBe(Math.round(panel.width + 200));
  assert.ok((await pageBox()).right <= (await box(column)).left + 1, "a wider column still reflows the page");
  const moved = await edge.boundingBox();
  await page.mouse.move(moved.x + moved.width / 2, moved.y + 200);
  await page.mouse.down();
  await page.mouse.move(1400, moved.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box(column)).width)).toBe(240);

  await collapse.click();
  await expect(column.getByText(/Cards in this note:/)).toBeHidden();
  await expect.poll(async () => Math.round((await box(column)).width)).toBe(40);
  assert.ok((await pageBox()).width > text.width, "folding the column gives the page its width back");
  await column.getByRole("button", { name: "Expand panel", exact: true }).click();
  await expect(column.getByText(/Cards in this note:/)).toBeVisible();
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Protocol" })).toBeVisible();
  await rail.getByRole("button", { name: "Study cards", exact: true }).click();
  await expect.poll(async () => Math.round((await box(column)).width)).toBe(240);
  await column.getByRole("button", { name: "Close panel", exact: true }).click();
  await expect(column).toHaveCount(0);

  const tutorButton = page.getByRole("button", { name: "Tutor", exact: true });
  await tutorButton.click();
  const tutor = page.locator('[data-right-panel="tutor"]');
  await expect(tutor.getByRole("button", { name: "Close Tutor", exact: true })).toBeVisible();
  await tutor.locator(".payload-body").evaluate(body => {
    for (let index = 0; index < 80; index++) body.append(Object.assign(document.createElement("p"), { textContent: `Long answer line ${index}` }));
    body.append(Object.assign(document.createElement("button"), { textContent: "last" }));
    body.lastElementChild.focus();
  });
  for (const [width, height] of [[1440, 900], [780, 600]]) {
    await size(width, height);
    const toolbar = await box(page.locator(".toolbar"));
    const header = await box(tutor.locator("header"));
    panel = await box(tutor);
    assert.equal(toolbar.top, 0, `${width}: the window never scrolls the toolbar away`);
    assert.ok(header.top >= toolbar.top + toolbar.height - 1, `${width}: the Tutor header stays on screen: ${JSON.stringify(header)}`);
    assert.ok(panel.top + panel.height <= height + 1, `${width}: the Tutor fits the window and scrolls inside`);
    assert.ok((await pageBox()).right <= panel.left + 1, `${width}: the page reflows beside the Tutor`);
  }
  await tutor.getByRole("button", { name: "Collapse panel", exact: true }).click();
  await expect.poll(async () => Math.round((await box(tutor)).width)).toBe(40);
  await tutor.getByRole("button", { name: "Close Tutor", exact: true }).click();
  await expect(tutor).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log("PASS: right panels reflow, resize, fold, close, and keep their header on screen");
} finally {
  await closeElectron(app);
}
