import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { launch, learning, rich, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// Exploded note: the page pulled apart beside its Glass artefacts. Keys and clicks frame one element at
// the zoom its kind reads best at; the mouse pans, zooms and moves cards, and the camera stays where it is left.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion"), TREATMENT = lineOf("Intravenous furosemide");
const PITFALLS = lineOf("Do not give fluids"), TABLE = lineOf("| Variable");
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-explode-shots-"));
await mkdir(evidence, { recursive: true });

const headings = line => {
  const path = [];
  for (const text of lines.slice(0, line - 1)) {
    const match = /^(#+)\s+(.*)$/.exec(text);
    if (match) { path.length = match[1].length - 1; path.push(match[2]); }
  }
  return path.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
const view = page => page.locator(".explode-view");
const node = (page, id) => page.locator(`.explode-view .react-flow__node[data-id="${id}"]`);

// The camera at rest: zoom read from the drawn transform, the framed node's box against the pane.
async function camera(page, id) {
  await settle(page);
  return page.evaluate(id => {
    const pane = document.querySelector(".explode-view .react-flow").getBoundingClientRect();
    const zoom = new DOMMatrixReadOnly(getComputedStyle(document.querySelector(".explode-view .react-flow__viewport")).transform).a;
    const element = id && document.querySelector(`.explode-view .react-flow__node[data-id="${id}"]`);
    const box = element?.getBoundingClientRect();
    return { zoom, pane: { w: pane.width, h: pane.height },
      box: box && { x: box.x - pane.x, y: box.y - pane.y, w: box.width, h: box.height } };
  }, id);
}
// Wait until the flight lands on the frame the view says it rests at.
async function landed(page) {
  await expect.poll(async () => {
    const [x, y, zoom] = (await view(page).getAttribute("data-camera")).split(" ").map(Number);
    // Near its goal the flight still moves a little, and a drag begun then changes the zoom. Only two drawn frames tell:
    // on a busy computer two looks 50 ms apart can fall in one frame.
    const [before, drawn] = await page.locator(".explode-view .react-flow__viewport").evaluate(async element => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => { const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(element).transform); resolve([a, e, f]); }));
      return [await frame(), await frame()];
    });
    // data-camera rounds the zoom to four decimals, the drawn style to six digits.
    return `${drawn}` === `${before}` && Math.abs(drawn[0] - zoom) < 0.00006 && Math.abs(drawn[1] - x) < 1 && Math.abs(drawn[2] - y) < 1;
  }, { intervals: [50] }).toBe(true);
}
const viewport = page => page.locator(".explode-view .react-flow__viewport").evaluate(element => { const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(element).transform); return { x: e, y: f, zoom: a }; });
const same = (left, right, what) => assert.ok(["x", "y", "zoom"].every(key => Math.abs(left[key] - right[key]) < 1.5), `${what}: ${JSON.stringify([left, right])}`);
// The camera after a mouse gesture, once the view has taken it over; it must still be there a flight later.
async function stays(page, what) {
  await landed(page);
  const now = await viewport(page);
  await page.waitForTimeout(500);
  same(await viewport(page), now, `${what}: the camera stays`);
  return now;
}
async function drag(page, from, by) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 });
}
// A point of the pane with no card under it.
const emptyAt = page => page.evaluate(() => {
  const pane = document.querySelector(".explode-view .react-flow").getBoundingClientRect();
  for (let y = pane.top + 60; y < pane.bottom - 60; y += 20) for (let x = pane.left + 30; x < pane.right - 30; x += 20)
    if (document.elementFromPoint(x, y)?.matches(".react-flow__pane")) return { x, y };
});
const inside = ({ box, pane }) => box.x >= -1 && box.y >= -1 && box.x + box.w <= pane.w + 1 && box.y + box.h <= pane.h + 1;
const centred = ({ box, pane }) => Math.abs(box.x + box.w / 2 - pane.w / 2) < 2;
async function focusOn(page, id) {
  for (let step = 0; step < 30 && await view(page).getAttribute("data-focus") !== id; step++) await page.keyboard.press("ArrowRight");
  await expect(view(page)).toHaveAttribute("data-focus", id);
  await landed(page);
}

const { app, page, errors, t, folder } = await launch("en", { "ward.md": `${ward}\n\nSee [reference](#explode-focus-target) and [[handover]] for context, then [pitfalls](#pitfalls) or [web](https://example.invalid/guide).\n\nRenal note[^1].\n\n[^1]: Check renal function daily.\n`, "handover.md": "# Night handover\n" });
try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.evaluate(async magnets => {
    for (const { magnet, fields } of magnets) {
      const reply = await window.desktop.glass({ note: "ward.md", action: "add", magnet, fields });
      if (!reply?.ok) throw new Error(reply?.error ?? "seed failed");
    }
  }, [
    { magnet: "sticky-1", fields: { kind: "sticky", text: "Weigh before the ward round", color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(ASSESSMENT) } },
    { magnet: "clip-1", fields: { kind: "clip", title: "Loop diuretic doses", text: "", anchor: anchor(PITFALLS) } },
    { magnet: "card-1", fields: { kind: "card", card: "ai", title: "Dose", question: "Starting IV furosemide dose?", answer: "40 mg", anchor: anchor(TREATMENT), x: 0, y: 0, folded: true } },
    { magnet: "ink-1", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] } },
    { magnet: "ink-2", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#b42318", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION), points: [[0.05, 0.4, 0.5], [0.2, 0.5, 0.6], [0.5, 0.5, 0.5]] }] } },
  ]);

  // A yellow study highlight on the treatment paragraph, made the way a reader does.
  const actions = page.getByRole("group", { name: t("Selection actions"), exact: true });
  await expect(async () => {
    await rich(page).getByText(lines[TREATMENT - 1], { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible({ timeout: 500 });
  }).toPass();
  await actions.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("yellow") }), exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("study-yellow"))).toBe(true);

  // X explodes the note over the page; it opens framed on the block in view.
  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await expect(view(page)).toHaveAttribute("data-level", "element");
  await expect(node(page, `p:${DEFINITION}`)).toBeVisible();
  await expect(node(page, "a:sticky-1")).toBeVisible();

  // Docked by kind: practice right of the page, reference left.
  const sides = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".explode-artefact:not([data-explode-kind=highlight])")].map(element => [element.closest(".react-flow__node").dataset.id, element.dataset.side])));
  assert.deepEqual(sides, { "a:ink-1:0": "left", "a:sticky-1": "right", "a:card-1": "right", "a:clip-1": "left" });
  // Cards and ink show what they hold; a footnote's words are a part too.
  const dose = node(page, "a:card-1");
  await expect(dose).toContainText("Dose");
  await expect(dose).toContainText("Starting IV furosemide dose?");
  await expect(dose).toContainText("40 mg");
  // Ink that belongs together is one card, named by the words it marks; its strokes can be shown one by one.
  const inkCard = node(page, "a:ink-1:0"), firstWord = lines[DEFINITION - 1].split(" ")[0];
  await expect(inkCard.locator(".explode-label")).toHaveText(/^Ink (under|on) “.+”$/u);
  await expect(inkCard.locator(".explode-label")).toContainText(firstWord);
  await expect(node(page, "a:ink-2:0")).toHaveCount(0);
  await inkCard.locator("[data-explode-strokes]").dispatchEvent("click");
  await expect(node(page, "a:ink-2:0")).toHaveCount(1);
  await node(page, "a:ink-2:0").locator("[data-explode-strokes]").dispatchEvent("click");
  await expect(node(page, "a:ink-2:0")).toHaveCount(0);
  await expect(view(page)).toHaveAttribute("data-focus", "a:ink-1:0");
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => node(page, "a:ink-1:0").locator("img.explode-ink").evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator(".explode-part", { hasText: "Check renal function daily." })).toHaveCount(1);
  // The highlight docks left in its own colour: the yellow preset the reading layer paints.
  const highlight = page.locator(".explode-artefact[data-explode-kind=highlight]");
  await expect(highlight).toHaveAttribute("data-side", "left");
  const marks = await highlight.evaluate(element => {
    const probe = document.createElement("span");
    probe.style.color = "#ffe14d";
    document.body.append(probe);
    const yellow = getComputedStyle(probe).color;
    probe.remove();
    return { yellow, top: getComputedStyle(element).borderTopColor, swatch: getComputedStyle(element.querySelector("p")).backgroundColor };
  });
  assert.equal(marks.top, marks.yellow, `highlight bar is yellow: ${JSON.stringify(marks)}`);
  assert.notEqual(marks.swatch, "rgba(0, 0, 0, 0)", `highlight text is tinted: ${JSON.stringify(marks)}`);

  // Text: body copy at reading size (16 px on screen), centred, whole block in view.
  await focusOn(page, `p:${DEFINITION}`);
  const text = await camera(page, `p:${DEFINITION}`);
  const size = await node(page, `p:${DEFINITION}`).locator("p").first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  assert.ok(Math.abs(size * text.zoom - 16) < 0.5, `text reads at ${(size * text.zoom).toFixed(1)} px`);
  assert.ok(inside(text) && centred(text), `text framed: ${JSON.stringify(text)}`);
  await page.screenshot({ path: path.join(evidence, "explode-text.png") });

  // Ink rides the definition, docked left: the next stop, framed to fill about a third of the view.
  await page.keyboard.press("ArrowRight");
  await expect(view(page)).toHaveAttribute("data-focus", "a:ink-1:0");
  await landed(page);
  const ink = await camera(page, "a:ink-1:0"), share = Math.max(ink.box.w / ink.pane.w, ink.box.h / ink.pane.h);
  assert.ok(Math.abs(share - 1 / 3) < 0.03, `ink fills ${share.toFixed(2)} of the view`);
  assert.ok(ink.zoom > text.zoom, "a mark zooms in past reading size");

  // A note fits whole with a margin.
  await node(page, "a:sticky-1").click();
  await expect(view(page)).toHaveAttribute("data-focus", "a:sticky-1");
  await landed(page);
  const note = await camera(page, "a:sticky-1");
  assert.ok(inside(note) && centred(note), `note framed: ${JSON.stringify(note)}`);
  assert.ok(note.box.h >= note.pane.h * 0.69 || note.box.w >= note.pane.w * 0.69 || Math.abs(note.zoom - 2) < 0.01, `note fills the view: ${JSON.stringify(note)}`);
  await page.screenshot({ path: path.join(evidence, "explode-note.png") });

  // A table fits whole; picked by click from the whole-note map the bar's button opens.
  await page.locator(".explode-bar").getByRole("button", { name: t("Whole note") }).click();
  await expect(view(page)).toHaveAttribute("data-level", "note");
  await landed(page);
  await node(page, `p:${TABLE}`).click();
  await expect(view(page)).toHaveAttribute("data-focus", `p:${TABLE}`);
  await landed(page);
  const table = await camera(page, `p:${TABLE}`);
  assert.ok(inside(table) && centred(table), `table framed: ${JSON.stringify(table)}`);
  assert.ok(Math.abs(Math.max(table.box.w / table.pane.w, table.box.h / table.pane.h) - 0.88) < 0.02, `table fills ${JSON.stringify(table)}`);

  // Keys zoom between the same stops: - out to the section, = back in to the table.
  await page.keyboard.press("-");
  await expect(view(page)).toHaveAttribute("data-level", "section");
  await landed(page);
  await page.keyboard.press("=");
  await expect(view(page)).toHaveAttribute("data-focus", `p:${TABLE}`);
  await landed(page);

  // Keys step out: element → section → whole note, and no further.
  const box = await page.locator(".explode-view .react-flow").boundingBox();
  await page.keyboard.press("-");
  await expect(view(page)).toHaveAttribute("data-level", "section");
  await landed(page);
  const section = await page.evaluate(() => document.querySelector(".explode-view").dataset.focus);
  const sectionView = await camera(page, section);
  assert.ok(inside(sectionView), `section framed: ${JSON.stringify(sectionView)}`);
  await page.keyboard.press("-");
  await expect(view(page)).toHaveAttribute("data-level", "note");
  await landed(page);
  const map = await camera(page);
  const all = await page.evaluate(() => {
    const pane = document.querySelector(".explode-view .react-flow").getBoundingClientRect();
    return [...document.querySelectorAll(".explode-view .react-flow__node")].every(element => {
      const box = element.getBoundingClientRect();
      return box.left >= pane.left - 1 && box.right <= pane.right + 1 && box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1;
    });
  });
  assert.ok(all, "the whole note is in view");
  await page.screenshot({ path: path.join(evidence, "explode-map.png") });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await stays(page, "zoom in from the whole note");
  // One gesture that only reaches the whole note stops there; a second one goes on to the board (one-board-desktop.mjs).
  // Sent in one go: on a busy computer separate wheel turns can rest long enough to count as two gestures.
  await view(page).evaluate((element, at) => {
    for (let turn = 0; turn < 4; turn++) element.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, ctrlKey: true, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await stays(page, "zoom out to the whole note");
  await expect(view(page)).toHaveAttribute("data-level", "note");
  assert.ok(Math.abs((await camera(page)).zoom - map.zoom) < 0.002, "no zoom out past the whole note");

  // Ctrl+wheel zooms at the pointer: what lies under it stays under it.
  const aim = await node(page, `p:${TABLE}`).boundingBox(), point = { x: aim.x + aim.width / 2, y: aim.y + aim.height / 2 };
  await page.mouse.move(point.x, point.y);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await stays(page, "zoom in");
  const near = await node(page, `p:${TABLE}`).boundingBox();
  assert.ok(near.width > aim.width * 1.8, `zoomed in: ${aim.width} to ${near.width}`);
  assert.ok(Math.abs(near.x + near.width / 2 - point.x) < 3 && Math.abs(near.y + near.height / 2 - point.y) < 3, `zoom holds the pointer's place: ${JSON.stringify([near, point])}`);

  // The wheel scrolls up and down, with Shift sideways.
  let was = await viewport(page);
  await page.mouse.wheel(0, 90);
  same(await stays(page, "wheel"), { ...was, y: was.y - 90 }, "the wheel scrolls down");
  was = await viewport(page);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 70);
  await page.keyboard.up("Shift");
  same(await stays(page, "shift+wheel"), { ...was, x: was.x - 70 }, "Shift+wheel scrolls sideways");

  // Dragging empty canvas pans; it is no click, so nothing steps out.
  await node(page, `p:${TABLE}`).click();
  await expect(view(page)).toHaveAttribute("data-focus", `p:${TABLE}`);
  await landed(page);
  was = await viewport(page);
  const empty = await emptyAt(page);
  assert.ok(empty, "the framed table leaves empty canvas to grab");
  await drag(page, empty, { x: 120, y: 80 });
  assert.equal(await page.locator(".explode-view .react-flow__pane").evaluate(element => getComputedStyle(element, "::before").cursor), "grabbing");
  await page.mouse.up();
  const panned = await stays(page, "pan");
  assert.ok(panned.x - was.x > 100 && panned.y - was.y > 60 && panned.zoom === was.zoom, `the drag pans: ${JSON.stringify([was, panned])}`);
  await expect(view(page)).toHaveAttribute("data-focus", `p:${TABLE}`);

  // A dragged card stays where it is dropped, its line follows, and it is neither opened nor framed.
  await page.locator(".explode-bar").getByRole("button", { name: t("Whole note") }).click();
  await landed(page);
  const wire = page.locator('.explode-view .react-flow__edge[data-id="l:a:sticky-1"] path').first();
  const sticky = await node(page, "a:sticky-1").boundingBox(), line = await wire.getAttribute("d"), others = await node(page, "a:card-1").boundingBox();
  const camBefore = await viewport(page);
  await drag(page, { x: sticky.x + sticky.width / 2, y: sticky.y + sticky.height / 2 }, { x: -60, y: 50 });
  assert.notEqual(await wire.getAttribute("d"), line, "the line follows while the card moves");
  await page.mouse.up();
  same(await stays(page, "card drag"), camBefore, "a card drag leaves the camera alone");
  const dropped = await node(page, "a:sticky-1").boundingBox();
  assert.ok(sticky.x - dropped.x > 45 && dropped.y - sticky.y > 35, `the card moved: ${JSON.stringify([sticky, dropped])}`);
  assert.deepEqual(await node(page, "a:card-1").boundingBox(), others, "the other cards stay");
  await expect(view(page)).toHaveAttribute("data-level", "note");
  // A press without movement selects it, at its new place.
  await node(page, "a:sticky-1").click();
  await expect(view(page)).toHaveAttribute("data-focus", "a:sticky-1");
  await landed(page);
  const reframed = await camera(page, "a:sticky-1");
  assert.ok(inside(reframed) && centred(reframed), `the moved card is framed: ${JSON.stringify(reframed)}`);

  // A hold that turns into a drag ends its peek and moves the card.
  const heldAt = await node(page, "a:sticky-1").boundingBox();
  await page.mouse.move(heldAt.x + heldAt.width / 2, heldAt.y + heldAt.height / 2);
  await page.mouse.down();
  await expect(view(page)).toHaveAttribute("data-peeking", /^p:/u);
  await page.mouse.move(heldAt.x + heldAt.width / 2 + 40, heldAt.y + heldAt.height / 2 + 30, { steps: 20 });
  await expect(view(page)).not.toHaveAttribute("data-peeking", /./u);
  await page.mouse.up();
  await stays(page, "drag after a hold");
  const carried = await node(page, "a:sticky-1").boundingBox();
  assert.ok(Math.abs(carried.x - heldAt.x - 40) < 6 && Math.abs(carried.y - heldAt.y - 30) < 6, `the held card moved: ${JSON.stringify([heldAt, carried])}`);
  await expect(view(page)).toHaveAttribute("data-focus", "a:sticky-1");

  // Keys take the camera back from the mouse.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 300);
  await stays(page, "wheel off the card");
  await focusOn(page, `p:${TABLE}`);
  const again = await camera(page, `p:${TABLE}`);
  assert.ok(inside(again) && centred(again), `a key frames its stop: ${JSON.stringify(again)}`);

  // The dial docks everything right, then left, then back by kind; the choice sticks.
  await page.locator("[data-explode-side]").click();
  await expect(view(page)).toHaveAttribute("data-side-mode", "right");
  await expect(page.locator('.explode-artefact[data-side="left"]')).toHaveCount(0);
  await page.locator("[data-explode-side]").click();
  await expect(page.locator('.explode-artefact[data-side="right"]')).toHaveCount(0);
  await page.locator("[data-explode-side]").click();
  await expect(view(page)).toHaveAttribute("data-side-mode", "kind");

  // Tab and Shift+Tab step elements like the arrows, also from a link inside a part.
  await view(page).focus();
  await page.keyboard.press("Home");
  await landed(page);
  await page.keyboard.press("Tab");
  await expect(view(page)).toHaveAttribute("data-level", "element");
  const firstStop = await view(page).getAttribute("data-focus");
  await page.keyboard.press("Tab");
  await expect(view(page)).not.toHaveAttribute("data-focus", firstStop);
  await page.keyboard.press("Shift+Tab");
  await expect(view(page)).toHaveAttribute("data-focus", firstStop);
  await expect(view(page)).toBeFocused();
  await page.keyboard.press("Home");
  await landed(page);
  const link = page.locator(".explode-part-body a").first();
  await link.click();
  await landed(page);
  await expect(link).toBeFocused();
  const linked = await view(page).getAttribute("data-focus");
  await page.keyboard.press("Shift+Tab");
  await expect(view(page)).not.toHaveAttribute("data-focus", linked);
  await expect(view(page)).toBeFocused();
  // A wiki link in a part starts no window navigation: the main process cancels it and the page would wait on it forever.
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.explodeNavigations = [];
    BrowserWindow.getAllWindows()[0].webContents.on("did-start-navigation", details => { if (details.isMainFrame && !details.isSameDocument) globalThis.explodeNavigations.push(details.url); });
  });
  const wiki = page.locator('.explode-part-body a[href^="omarkie-wiki:"]').first();
  await wiki.click();
  await expect(wiki).toBeFocused({ timeout: 5000 });
  assert.deepEqual(await app.evaluate(() => globalThis.explodeNavigations), [], "a wiki link click navigates the window");
  await page.keyboard.press("Shift+Tab");
  await expect(view(page)).toBeFocused();

  // D turns the dial and lands in the bar; the bar + layer controls keep their own Tab ring; Esc returns to the canvas.
  const dial = page.locator("[data-explode-side]");
  const close = page.locator(".explode-bar").getByRole("button", { name: t("Back to the page") });
  const layers = page.locator(".explode-layers button");
  const layerCount = await layers.count();
  const lastControl = layerCount > 0 ? layers.last() : page.locator(".explode-bar [data-help]").last();
  await page.keyboard.press("d");
  await expect(view(page)).toHaveAttribute("data-side-mode", "right");
  await expect(dial).toBeFocused();
  await page.keyboard.press("d");
  await expect(view(page)).toHaveAttribute("data-side-mode", "left");
  await page.keyboard.press("Enter");
  await expect(view(page)).toHaveAttribute("data-side-mode", "kind");
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-all-boards]")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  const helps = page.locator(".explode-bar [data-help]");
  for (let i = 0; i < await helps.count(); i++) {
    await page.keyboard.press("Tab");
    await expect(helps.nth(i)).toBeFocused();
  }
  for (let i = 0; i < layerCount; i++) {
    await page.keyboard.press("Tab");
    await expect(layers.nth(i)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-board-mode=read]")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(lastControl).toBeFocused();
  const held = await view(page).getAttribute("data-focus");
  await page.keyboard.press("Escape");
  await expect(view(page)).toBeFocused();
  await expect(view(page)).toHaveAttribute("data-focus", held);

  // Esc folds it back onto the page, at the element last framed.
  await page.keyboard.press("Home");
  await landed(page);
  await node(page, `p:${PITFALLS}`).click();
  await expect(view(page)).toHaveAttribute("data-focus", `p:${PITFALLS}`);
  await view(page).press("Escape");
  await expect(view(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(line => {
    const scroller = document.querySelector(".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])").getBoundingClientRect();
    const block = [...document.querySelectorAll(".writing-area > .document-editor:not([hidden]) .rich-document > [data-cid]")]
      .find(element => element.textContent.startsWith(line));
    const box = block?.getBoundingClientRect();
    return !!box && box.top >= scroller.top - 1 && box.top < scroller.bottom;
  }, lines[PITFALLS - 1].slice(0, 30))).toBe(true);

  // Esc closes it too when focus is not in the view, as after a click in a sidebar.
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);

  // A double click on a part goes to it on the page.
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await view(page).press("Home");
  await landed(page);
  await node(page, `p:${TREATMENT}`).dblclick();
  await expect(view(page)).toHaveCount(0);
  await expect(rich(page).getByText(lines[TREATMENT - 1].slice(0, 30))).toBeInViewport();

  // X closes what X opened.
  await page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await page.keyboard.press("x");
  await expect(view(page)).toHaveCount(0);

  // Reduced motion: the camera jumps straight to each frame.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  const opened = await view(page).getAttribute("data-focus");
  await page.keyboard.press("ArrowRight");
  await expect(view(page)).not.toHaveAttribute("data-focus", opened);
  const [x, y, zoom] = (await view(page).getAttribute("data-camera")).split(" ").map(Number);
  const drawn = await page.locator(".explode-view .react-flow__viewport").evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform));
  assert.ok(Math.abs(drawn.a - zoom) < 0.002 && Math.abs(drawn.e - x) < 1 && Math.abs(drawn.f - y) < 1, "no glide under reduced motion");
  // The bar's close button returns to the page too.
  await page.locator(".explode-bar").getByRole("button", { name: t("Back to the page") }).click();
  await expect(view(page)).toHaveCount(0);

  // The free board holds the card's words and the drawing, never a kind's name.
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  await page.locator("[data-board-mode=arrange]").click();
  const cards = () => readFile(path.join(folder, "ward.canvas"), "utf8").then(text => JSON.parse(text).nodes).catch(() => []);
  await expect.poll(async () => (await cards()).some(card => card.type === "file" && /\.svg$/.test(card.file))).toBe(true);
  const written = (await cards()).map(card => card.text);
  assert.ok(written.includes("Dose\n\nStarting IV furosemide dose?\n\n40 mg"), JSON.stringify(written));
  assert.ok(!written.includes("ink"), "no card reads as the name of its kind");
  await page.getByRole("button", { name: t("Close board"), exact: true }).click();

  // Links open as they do in the note, with Ctrl or Cmd and a click; a drag over one, or a plain click, opens nothing.
  await app.evaluate(({ dialog, shell }) => {
    globalThis.explodeOpened = [];
    dialog.showMessageBox = async () => ({ response: 1 });
    shell.openExternal = async url => { globalThis.explodeOpened.push(url); };
  });
  const followed = () => app.evaluate(() => globalThis.explodeOpened);
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toHaveAttribute("data-ready", "true");
  const home = async () => { await view(page).focus(); await page.keyboard.press("Home"); await landed(page); };
  await home();
  const web = page.locator('.explode-part-body a[href^="https:"]').first();
  await web.click();
  await landed(page);
  await home();
  const spot = await web.boundingBox();
  await page.keyboard.down("Control");
  await page.mouse.move(spot.x + 2, spot.y + spot.height / 2);
  await page.mouse.down();
  await page.mouse.move(spot.x + spot.width - 2, spot.y + spot.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  assert.deepEqual(await followed(), [], "a plain click or a drag opens a link");
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await web.click({ modifiers: ["Control"] });
  await expect.poll(followed).toEqual(["https://example.invalid/guide"]);
  await expect(view(page)).toBeVisible();
  await home();
  await page.locator('.explode-part-body a[href="#pitfalls"]').first().click({ modifiers: ["Control"] });
  const pitfalls = await page.locator(".explode-view .react-flow__node", { has: page.getByRole("heading", { name: "Pitfalls" }) }).getAttribute("data-id");
  await expect(view(page)).toHaveAttribute("data-focus", pitfalls);
  await home();
  await page.locator('.explode-part-body a[href^="omarkie-wiki:"]').first().click({ modifiers: ["Control"] });
  await expect(view(page)).toHaveCount(0);
  await expect(rich(page)).toContainText("Night handover");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // An empty note says so.
  await page.keyboard.press("Control+n");
  await expect(rich(page)).toContainText("Untitled");
  await page.locator("[data-view=board]").filter({ visible: true }).first().click();
  await expect(view(page)).toContainText(t("Nothing to explode yet"));
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log(`explode: ok (shots in ${evidence})`);
