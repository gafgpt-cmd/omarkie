import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { openCards, viewWord } from "./shell-views.mjs";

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

  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await openCards(page);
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
  await openCards(page);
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

  // The left column resizes from a grip seen at rest: drag, clamp, keys, double-click reset, kept across a reload.
  await size(1440, 900);
  const sidebar = page.locator(".app-shell > .sidebar"), grip = page.getByRole("separator", { name: "Resize panel", exact: true });
  await expect(grip).toHaveCount(1);
  const rest = await grip.evaluate(node => { const mark = getComputedStyle(node, "::after"); return { width: mark.width, height: mark.height, color: mark.backgroundColor }; });
  assert.ok(rest.width === "3px" && rest.height === "32px" && rest.color !== "rgba(0, 0, 0, 0)", `the grip shows at rest: ${JSON.stringify(rest)}`);
  const sideWidth = async () => Math.round((await box(sidebar)).width);
  const initial = await sideWidth();
  const dragBy = async dx => {
    const handle = await grip.boundingBox();
    const x = handle.x + handle.width / 2;
    await page.mouse.move(x, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(x + dx, handle.y + 200, { steps: 6 });
    await page.mouse.up();
  };
  await dragBy(100);
  await expect.poll(sideWidth).toBe(initial + 100);
  assert.ok((await pageBox()).left >= initial + 100 - 1, "the page moves aside for a wider column");
  await dragBy(1000);
  await expect.poll(sideWidth).toBe(560);
  await expect(grip).toHaveAttribute("aria-valuenow", "560");
  await dragBy(-1000);
  await expect.poll(sideWidth).toBe(264);
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(sideWidth).toBe(280);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(sideWidth).toBe(344);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(sideWidth).toBe(328);
  await expect(grip).toHaveAttribute("aria-valuenow", "328");
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Protocol" })).toBeVisible();
  await expect.poll(sideWidth).toBe(328);
  await grip.dblclick();
  await expect.poll(sideWidth).toBe(initial);

  // A narrow window keeps the page readable: the column gives way, then a right panel folds to its strip.
  await grip.focus();
  await page.keyboard.press("End");
  await expect.poll(sideWidth).toBe(560);
  await size(900, 600);
  assert.ok((await pageBox()).width >= 360, `a wide column never squeezes the page: ${JSON.stringify(await pageBox())}`);
  await size(1440, 900);
  await openCards(page);
  await expect(column.getByText(/Cards in this note:/)).toBeVisible();
  // Stacked under the page in a narrow window, the cards tray takes no width and stays open.
  await size(700, 600);
  await expect(column.getByText(/Cards in this note:/)).toBeVisible();
  await expect(column.getByRole("button", { name: "Collapse panel", exact: true })).toBeEnabled();
  assert.ok((await pageBox()).width >= 360, `the page keeps a readable width: ${JSON.stringify(await pageBox())}`);
  await column.getByRole("button", { name: "Close panel", exact: true }).click();
  // Beside the page, a panel with no room left folds to its strip and cannot expand until the window grows.
  await tutorButton.click();
  await expect(tutor.getByRole("button", { name: "Close Tutor", exact: true })).toBeVisible();
  await tutor.getByRole("button", { name: "Expand panel", exact: true }).click();
  await expect.poll(async () => Math.round((await box(tutor)).width)).toBeGreaterThanOrEqual(240);
  // Below the window's 660 px minimum (page zoom reaches such widths): lift the minimum so every window manager honours it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(400, 400));
  await size(560, 600);
  await expect.poll(async () => Math.round((await box(tutor)).width)).toBe(40);
  await expect(tutor.getByRole("button", { name: "Expand panel", exact: true })).toBeDisabled();
  assert.ok((await pageBox()).width >= 360, `the page keeps a readable width: ${JSON.stringify(await pageBox())}`);
  await size(1440, 900);
  await expect(tutor.getByRole("button", { name: "Collapse panel", exact: true })).toBeEnabled();
  assert.ok((await box(tutor)).width >= 240, "the Tutor opens again once the window grows");
  // Both sides at their widest still leave the page its readable width, whichever side grows last.
  const tutorGrip = tutor.getByRole("separator", { name: "Resize panel", exact: true }), sideGrip = page.locator(".sidebar-edge");
  await expect.poll(sideWidth).toBe(560);
  await tutorGrip.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => Math.round((await box(tutor)).width)).toBe(1440 - 560 - 360);
  assert.ok((await pageBox()).width >= 360, `a wide Tutor beside a wide column keeps the page readable: ${JSON.stringify(await pageBox())}`);
  await sideGrip.focus();
  await page.keyboard.press("Home");
  await expect.poll(sideWidth).toBe(264);
  await tutorGrip.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => Math.round((await box(tutor)).width)).toBe(1440 - 264 - 360);
  await sideGrip.focus();
  await page.keyboard.press("End");
  await expect.poll(sideWidth).toBe(264);
  assert.ok((await pageBox()).width >= 360, `a wide column beside a wide Tutor keeps the page readable: ${JSON.stringify(await pageBox())}`);
  // A medium window cannot hold three columns and a page: the left column steps aside, and asking for it puts the Tutor away.
  await tutorGrip.focus();
  await page.keyboard.press("Home");
  const word = id => viewWord(page, id), left = page.locator(".sidebar-edge");
  if (await word("layers").getAttribute("aria-pressed") !== "true") await word("layers").click();
  if (await word("outline").getAttribute("aria-pressed") !== "true") await word("outline").click();
  for (const id of ["layers", "tutor", "outline"]) await expect(word(id)).toHaveAttribute("aria-pressed", "true");
  for (const width of [1100, 900]) {
    await size(width, 800);
    await expect(word("layers")).toHaveAttribute("aria-pressed", "false");
    await expect(left).toBeHidden();
    for (const id of ["tutor", "outline"]) await expect(word(id)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await pageBox()).width, { message: `the page stays readable at ${width}` }).toBeGreaterThanOrEqual(340);
    const status = await box(page.locator(".statusbar")), buttons = await box(page.locator(".quick-actions"));
    assert.ok(status.left >= buttons.right || status.top >= buttons.top + buttons.height || status.top + status.height <= buttons.top, `the status text clears the buttons at ${width}: ${JSON.stringify({ status, buttons })}`);
  }
  await size(1100, 800);
  await word("layers").click();
  await expect(word("layers")).toHaveAttribute("aria-pressed", "true");
  await expect(word("tutor")).toHaveAttribute("aria-pressed", "false");
  await word("tutor").click();
  await expect(word("tutor")).toHaveAttribute("aria-pressed", "true");
  await expect(word("layers")).toHaveAttribute("aria-pressed", "false");
  await word("files").click();
  await expect(word("files")).toHaveAttribute("aria-pressed", "true");
  await expect(word("tutor")).toHaveAttribute("aria-pressed", "false");
  assert.deepEqual(errors, []);
  console.log("PASS: side panels reflow, resize, fold, close, keep their header on screen, and leave the page readable");
} finally {
  await closeElectron(app);
}
