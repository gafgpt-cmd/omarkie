import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { closeView, openView } from "./shell-views.mjs";
import { closeFold, launch, learning, openFold, stop } from "./fold-desktop.mjs";
import { cardLink } from "../shared/board-links.mjs";
import { parseCanvas } from "../shared/json-canvas.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { openCards } from "./shell-views.mjs";
import { useTool } from "./glass-tray.mjs";

// Phase E, the triangle: note, Glass and board reach each other. Real pointer and keyboard, one control at a time.
function wav(seconds = 0.4, rate = 8_000) {
  const data = Buffer.alloc(seconds * rate, 128), header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString("base64");
}

const note = [
  "# Lecture",
  "",
  `<audio controls src="data:audio/wav;base64,${wav()}"></audio>`,
  "",
  "[00:00.000] Opening idea about retrieval.",
  "",
  "[00:00.200] Second idea about spacing.",
  "",
  ...Array.from({ length: 8 }, (_, index) => [`Filler paragraph ${index + 1} keeps the Timeline clear of the marks below.`, ""]).flat(),
  "Interleaving mixes problem types within one session.",
  "",
  "Sleep consolidates what the day rehearsed.",
  "",
].join("\n");
const lines = note.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const INTERLEAVING = lineOf("Interleaving"), SLEEP = lineOf("Sleep");
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: ["Lecture"], line }] });

const { app, page, errors, t, folder } = await launch("en", { "lecture.md": note });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
const board = async () => {
  const file = (await readdir(folder)).find(name => name.endsWith(".canvas"));
  return file ? parseCanvas(await readFile(path.join(folder, file), "utf8")).canvas : { nodes: [], edges: [] };
};
const sent = async kind => (await board()).nodes.filter(node => cardLink(node)?.kind === kind);
const undo = page.locator("[data-glass-board-undo]");

try {
  await learning(page, t);
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const failures = await page.evaluate(async ({ interleaving, sleep }) => {
    const adds = [
      { magnet: "m-ink", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#24292f", size: 4,
        parts: [{ box: { kind: "block" }, anchor: interleaving, points: [[0.1, 0.2, 0.5], [0.3, 0.6, 0.6], [0.5, 0.3, 0.6]] }] } },
      { magnet: "m-comment", fields: { kind: "comment", text: "Why does mixing help?", element: "fixture", elementKind: "paragraph",
        line: interleaving.landmarks[0].line, headings: ["Lecture"], thread: [], anchor: interleaving } },
      { magnet: "m-voice", fields: { kind: "voice", text: "Sleep note from the ward", audio: "memo.webm", mime: "audio/webm",
        duration: 1000, lang: "en", segments: [], anchor: sleep, x: 0, y: 0, w: 320, h: 64 } },
    ];
    const failed = [];
    for (const add of adds) {
      const reply = await window.desktop.glass({ action: "add", note: "lecture.md", ...add });
      if (!reply?.ok) failed.push(`${add.magnet}: ${reply?.error}`);
    }
    return failed;
  }, { interleaving: anchor(INTERLEAVING), sleep: anchor(SLEEP) });
  assert.deepEqual(failures, []);
  await page.reload();
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // OM-166 timestamp pin: Send, Undo by keyboard, Send again; the card keeps the second it plays from.
  await openView(page, "draw");
  await page.locator("[data-glass-media]").click();
  await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
  await expect.poll(() => page.locator(".glass-timeline-transcript button").count()).toBe(2);
  await expect(page.locator("[data-glass-send-pin]")).toBeDisabled();
  await expect(page.locator("[data-glass-send-pin]")).toHaveAttribute("title", t("Click a pin first, then send it to this note's board"));
  await page.locator('[data-glass-cue="1"]').click();
  await page.locator("[data-glass-pin-here]").click();
  await expect(page.locator("[data-glass-timestamp]")).toHaveCount(1, { timeout: 20_000 });
  const sendPin = page.locator("[data-glass-send-pin]");
  await expect(sendPin).toBeEnabled();
  assert.match(await sendPin.getAttribute("title"), /pin on this note's board/);
  await sendPin.click();
  await expect(undo).toBeVisible();
  await expect.poll(async () => (await sent("timestamp")).length).toBe(1);
  const pinCard = cardLink((await sent("timestamp"))[0]);
  assert.ok(pinCard.time > 0.1 && pinCard.timeline, "the card keeps the pin's second and Timeline");
  const notesBefore = (await board()).nodes.length;
  assert.equal(notesBefore, 2, "the first send brings the note card too");
  await expect(undo).toHaveAttribute("title", t("Take the card back off the board"));
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await board()).nodes.length).toBe(0);
  await sendPin.click();
  await expect.poll(async () => (await sent("timestamp")).length).toBe(1);

  // Voice memo: selected by pointer, sent from the selection bar.
  await page.locator('[data-voice-memo="m-voice"] .glass-voice-text').click();
  await page.locator('[data-glass-send-board="m-voice"]').click();
  await expect.poll(async () => cardLink((await sent("voice"))[0] ?? {})?.line).toBe(SLEEP);

  // Comment: the open bubble's board button.
  await page.locator('[data-bubble="m-comment"]').click();
  const commentBoard = page.locator('[data-bubble-panel="m-comment"] [data-bubble-board]');
  await expect(commentBoard).toHaveAttribute("title", t("Put this comment on this note's board as a card that links back here"));
  await commentBoard.click();
  await expect.poll(async () => cardLink((await sent("comment"))[0] ?? {})?.line).toBe(INTERLEAVING);
  await page.keyboard.press("Escape");

  // Ink: To board sits in the row of the ink tool in hand; then a click on the stroke. A miss sends nothing.
  await page.locator('[data-glass-tool="ink"]').click();
  const inkButton = page.locator("[data-glass-send-ink]");
  await expect(inkButton).toHaveAttribute("title", t("Click an ink stroke to put it on this note's board"));
  await inkButton.click();
  await expect(inkButton).toHaveAttribute("aria-pressed", "true");
  const stroke = await page.locator('.glass-ink path[data-ink="m-ink"]').first().boundingBox();
  assert.ok(stroke);
  await page.mouse.click(stroke.x + stroke.width / 2, stroke.y + stroke.height + 120);
  assert.equal((await sent("ink")).length, 0);
  await page.mouse.click(stroke.x + stroke.width / 2, stroke.y + stroke.height / 2);
  await expect.poll(async () => cardLink((await sent("ink"))[0] ?? {})?.line).toBe(INTERLEAVING);
  await expect(page.locator('[data-glass-tool="select"]')).toHaveAttribute("aria-pressed", "true");

  // Tile: the selected tile's Board button, text layer.
  await useTool(page, "[data-glass-tiles]");
  await useTool(page, '[data-glass-tool="tile"]');
  const tile = page.locator(`.glass-tile[data-tile="${SLEEP}"]`);
  await tile.focus();
  const tileBoard = tile.locator('[data-tile-action="board"]');
  await expect(tileBoard).toHaveAttribute("title", t("Put this block on this note's board as a card that links back here"));
  await tileBoard.click();
  await expect.poll(async () => cardLink((await sent("tile"))[0] ?? {})?.layer).toBe("text");
  assert.match((await sent("tile"))[0].text, /^Sleep consolidates/);
  await page.locator('[data-glass-tool="select"]').click().catch(() => {});

  // The board: every card jumps back; the timestamp chip plays the note from its second, even with Glass off.
  await closeView(page, "draw");
  await closeView(page, "layers"); // an open layer list shows Glass too
  await expect(page.locator(".glass-timeline audio")).toHaveCount(0);
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Note board"), exact: true }).click();
  const shell = page.locator(".canvas-shell");
  await expect(shell).toBeVisible();
  await expect(shell.locator("[data-canvas-link]")).toHaveCount(5);
  const chip = shell.locator("[data-canvas-play]");
  await expect(chip).toHaveCount(1);
  assert.match(await chip.getAttribute("title"), /^Play in the note from /);

  // Fold board: a read-only outline lists every card; it follows the board and Undo; Escape and Close fold it back.
  const fold = shell.locator("[data-canvas-fold]");
  assert.equal(await fold.getAttribute("title"), t("Fold the board into a read-only outline: groups become headings, cards bullets, connections arrows"));
  await fold.click();
  const outline = shell.locator("[data-canvas-outline]"), bullets = outline.locator(".canvas-outline-body li");
  await expect(outline).toBeVisible();
  await expect(fold).toHaveAttribute("aria-pressed", "true");
  const listed = await bullets.count();
  assert.ok(listed >= 5, `outline lists every card, got ${listed}`);
  await expect(outline.locator(".canvas-outline-body li", { hasText: /Sleep consolidates/ })).toHaveCount(1);
  assert.equal(await outline.locator("[contenteditable], textarea, input").count(), 0, "the outline is read only");
  const cardsBefore = (await board()).nodes.length;
  await shell.getByRole("button", { name: t("Text card"), exact: true }).click();
  const editor = shell.locator("textarea.canvas-editor");
  await expect(editor).toBeFocused();
  await editor.fill("Fresh idea");
  await page.keyboard.press("Control+Enter");
  await expect(bullets).toHaveCount(listed + 1);
  await expect(outline.locator(".canvas-outline-body li", { hasText: "Fresh idea" })).toHaveCount(1);
  const undoBoard = shell.getByRole("button", { name: t("Undo"), exact: true });
  await undoBoard.click();
  await expect(outline.locator(".canvas-outline-body li", { hasText: "Fresh idea" })).toHaveCount(0);
  await undoBoard.click();
  await expect(bullets).toHaveCount(listed);
  await expect.poll(async () => (await board()).nodes.length).toBe(cardsBefore);
  await shell.locator(".canvas-outline-body").focus();
  await page.keyboard.press("Escape");
  await expect(outline).toBeHidden();
  await expect(shell).toBeVisible();
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(outline).toBeVisible();
  await outline.locator("[data-canvas-outline-close]").click();
  await expect(outline).toBeHidden();

  await page.evaluate(() => { const audio = document.querySelector(".glass-timeline audio"); if (audio) audio.currentTime = 0; });
  await chip.press("Enter");
  await expect(shell).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.querySelector(".glass-timeline audio")?.currentTime ?? 0)).toBeGreaterThan(pinCard.time - 0.01);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  for (const kind of ["ink", "comment", "voice", "timestamp"]) {
    const [card] = await sent(kind), link = cardLink(card);
    await page.getByRole("button", { name: t("显示"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("Note board"), exact: true }).click();
    await expect(shell).toBeVisible();
    await shell.locator(`.react-flow__node[data-id="${card.id}"]`).getByRole("button", { name: t("Jump to source"), exact: true }).press("Enter");
    await expect(shell).toBeHidden();
    const words = lines[link.line - 1].replace(/<[^>]*>|^#+\s*|^\[[^\]]*\]\s*/g, "").trim().slice(0, 20);
    if (kind !== "timestamp") assert.ok(words, `${kind} card links a text line`);
    if (words) await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("p, li, h1, h2, h3")?.textContent ?? ""), { message: `${kind} card jumps to its line` })
      .toContain(words);
  }

  // The board was filled when it opened, so it holds every block: sending one again says so and adds no card.
  const filled = (await board()).nodes.length;
  await openView(page, "draw");
  await useTool(page, '[data-glass-tool="tile"]');
  await tile.focus();
  await tileBoard.click();
  await expect(page.locator(".glass-notice")).toHaveText(t("Already on this note's board."));
  await expect(undo).toHaveCount(0);
  assert.equal((await board()).nodes.length, filled);
  await page.locator('[data-glass-tool="select"]').click().catch(() => {});
  await closeView(page, "draw");

  // A chip whose recording is gone says so and leaves nothing waiting to play later.
  const boardFile = path.join(folder, (await readdir(folder)).find(name => name.endsWith(".canvas")));
  const boardText = await readFile(boardFile, "utf8"), goneBoard = JSON.parse(boardText);
  goneBoard.nodes.find(node => cardLink(node)?.kind === "timestamp")["x-omarkie-link"].timeline = "gone-timeline";
  await writeFile(boardFile, JSON.stringify(goneBoard));
  await page.evaluate(() => { const audio = document.querySelector(".glass-timeline audio"); if (audio) { audio.pause(); audio.currentTime = 0; } });
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Note board"), exact: true }).click();
  await expect(shell).toBeVisible();
  await chip.press("Enter");
  await expect(shell).toBeHidden();
  await expect(page.locator(".glass-notice")).toHaveText(t("The recording is not on the page."));
  assert.equal(await page.evaluate(() => document.querySelector(".glass-timeline audio")?.paused), true);
  await writeFile(boardFile, boardText);

  // OM-169 Fold keeps board lines: at Takeaway a board-linked line stays (strip group on by default, with an off switch);
  // a range collapse over board lines shows a card chip on its seam.
  await openFold(page, t);
  const foldLine = line => page.locator(`.fold-unit[data-line="${line}"]`);
  const words = line => foldLine(line).evaluate(root => root.classList.contains("fold-off") ? "" : [...root.querySelectorAll(".fold-w:not(.fold-off):not(.fold-added)")].map(token => token.textContent).join(""));
  const keepBox = group => page.locator(`.fold-strip-list label[data-group="${group}"] input`);
  await page.locator(".fold-document").focus();
  await stop(page, "4", "takeaway");
  const adjust = page.getByRole("group", { name: t("What the fold keeps"), exact: true }).getByRole("button", { name: t("Adjust"), exact: true });
  if ((await adjust.getAttribute("aria-expanded")) !== "true") await adjust.click();
  await expect(keepBox("board")).toBeChecked();
  await expect(page.locator(".fold-strip-list label[data-group=\"board\"]")).toContainText(t("Suggested: keep · these lines have cards on the note board"));
  for (const group of ["magnet", "ink"]) if (await keepBox(group).count() && await keepBox(group).isChecked()) await keepBox(group).click();
  await expect.poll(() => words(SLEEP)).toMatch(/Sleepconsolidates/);
  await keepBox("board").click();
  await expect(keepBox("board")).not.toBeChecked();
  await expect.poll(() => words(SLEEP)).not.toMatch(/Sleepconsolidates/);
  await keepBox("board").click();
  await expect.poll(() => words(SLEEP)).toMatch(/Sleepconsolidates/);
  await page.locator(".fold-document").focus();
  await stop(page, "3", "key");
  await foldLine(lineOf("Filler paragraph 8")).click({ modifiers: ["Shift"] });
  await foldLine(SLEEP).click({ modifiers: ["Shift"] });
  const seamChip = page.locator(".fold-seam [data-fold-seam-board]");
  await expect(seamChip).toHaveCount(1);
  assert.ok(Number(await seamChip.getAttribute("data-fold-seam-board")) >= 1);
  assert.match(await seamChip.getAttribute("title"), /board cards folded in here$/);
  await page.locator(".fold-seam").click();
  await expect(seamChip).toHaveCount(0);
  await closeFold(page);

  // OM-169 re-anchor: a margin card moves to another passage by Alt+Arrow and by drag; the pill's Undo puts it back.
  const tileId = (await sent("tile"))[0].id, tileLine = async () => cardLink((await sent("tile"))[0]).line;
  const margin = page.locator(`[data-board-card="${tileId}"]`), movedPill = page.locator("[data-board-moved]");
  await expect(margin).toBeVisible();
  assert.match(await margin.getAttribute("title"), /Drag onto another passage, or Alt\+Up\/Down, to re-anchor it\.$/);
  await margin.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(tileLine).toBe(INTERLEAVING);
  await expect(movedPill).toContainText(t("Card re-anchored to line {{line}}", { line: INTERLEAVING }));
  const reanchorUndo = page.locator("[data-board-reanchor-undo]");
  assert.equal(await reanchorUndo.getAttribute("title"), t("Put the card back on line {{line}}", { line: SLEEP }));
  await reanchorUndo.click();
  await expect.poll(tileLine).toBe(SLEEP);
  await expect(movedPill).toHaveCount(0);
  const FILLER = lineOf("Filler paragraph 6");
  const target = page.locator(".writing-area p", { hasText: "Filler paragraph 6 keeps" }).first();
  await target.scrollIntoViewIfNeeded();
  await expect(margin).toBeVisible();
  const from = await margin.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + 30, { steps: 4 });
  // Pressing focuses the card, which may scroll it into view: aim at the passage where it is now.
  const to = await target.boundingBox();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(tileLine).toBe(FILLER);
  await expect(movedPill).toBeVisible();
  await reanchorUndo.click();
  await expect.poll(tileLine).toBe(SLEEP);

  // OM-169 Pin to note: the board card comes back as a Glass sticky on its line, linked to the card; Glass Undo takes it off.
  const openBoard = async () => {
    await page.getByRole("button", { name: t("显示"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("Note board"), exact: true }).click();
    await expect(shell).toBeVisible();
  };
  await openBoard();
  const pin = shell.locator(`[data-canvas-pin="${tileId}"]`);
  assert.equal(await pin.getAttribute("title"), t("Pin to note: a sticky on its line in the note, linked back to this card"));
  // A board of many cards opens at a readable size, not whole: Fit brings the card into view.
  await shell.getByRole("button", { name: t("Fit board to view"), exact: true }).click();
  await pin.click();
  await expect(shell).toBeHidden();
  const pinned = page.locator(".glass-note", { has: page.locator(`[data-glass-board-card="${tileId}"]`) });
  await expect(pinned).toHaveCount(1);
  await expect(pinned.locator("textarea")).toHaveValue(/^Sleep consolidates/);
  // The pin is stored with its card link, not only drawn.
  await expect.poll(() => page.evaluate(async card => ((await window.desktop.glass({ note: "lecture.md", action: "show" }))?.value?.magnets ?? [])
    .filter(magnet => !magnet.deleted && magnet.fields?.kind === "sticky" && magnet.fields?.board?.card === card).length, tileId)).toBe(1);
  await expect(page.locator(".glass-notice", { hasText: "Unknown sticky note field" })).toHaveCount(0);
  await page.locator("[data-glass-undo]").click();
  await expect(pinned).toHaveCount(0);
  await openBoard();
  await pin.focus();
  await page.keyboard.press("Enter");
  await expect(pinned).toHaveCount(1);
  const back = pinned.locator(`[data-glass-board-card="${tileId}"]`);
  assert.equal(await back.getAttribute("title"), t("Open the card on the board"));
  await back.click();
  await expect(shell).toBeVisible();
  await shell.getByRole("button", { name: t("Close board"), exact: true }).click();
  await expect(shell).toBeHidden();

  // OM-170 spatial recall: a due card that sits on the board asks where it was; Show answer flies it to its place.
  // On by default; the switch turns it off and stays off. Grading is the same FSRS queue.
  assert.equal(cardLink((await sent("comment"))[0]).id, "m-comment");
  assert.deepEqual(await page.evaluate(async () => {
    const reply = await window.desktop.glass({ action: "srs-card", note: "lecture.md", magnet: "m-comment", front: "Why does mixing help?", back: "Interleaving." });
    return reply?.ok ? [] : [reply?.error];
  }), []);
  const cardsPanel = page.getByRole("complementary", { name: "Study cards", exact: true });
  const study = page.getByRole("complementary", { name: "Test me", exact: true });
  const testMe = async () => {
    await openCards(page);
    await cardsPanel.getByRole("button", { name: "Test me", exact: true }).click();
  };
  await testMe();
  const recall = study.locator('[data-spatial-recall]'), flying = recall.locator("[data-spatial-recall-card]");
  await expect(recall).toBeVisible();
  await expect(flying).toHaveText("?");
  await expect(recall).toContainText("Where was it on the note board?");
  assert.ok((await recall.locator(".spatial-recall-near").count()) >= 3, "the card's neighbours show, blurred");
  const before = await flying.boundingBox();
  const toggle = study.locator("[data-spatial-recall-switch]");
  assert.equal(await toggle.locator("xpath=..").getAttribute("title"), t("Spatial recall: before the answer, ask where the card sits on the note board; the answer flies it there. Grades are unchanged."));
  await study.getByRole("button", { name: "Show answer", exact: true }).click();
  await expect(recall).toHaveAttribute("data-revealed", "true");
  await expect(flying).toContainText("Why does mixing help?");
  await expect.poll(async () => { const box = await flying.boundingBox(); return Math.round(Math.hypot(box.x - before.x, box.y - before.y)); }).toBeGreaterThan(4);
  await expect(recall).toContainText("Here on the note board");
  await toggle.click();
  await expect(recall).toHaveCount(0);
  await study.getByRole("button", { name: "3 · Good", exact: true }).click();
  await expect(study).toContainText("Rated: 1");
  await study.getByRole("button", { name: "Back to cards", exact: true }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem("omarkie:spatial-recall")), "off");

  // OM-171 Send to: one selection menu (note board, picked board, heading, excerpt, sticker). The words menu keeps no second way to any of them.
  const page_ = page.locator(".document-editor:not([hidden]) .rich-document");
  const bar = page.getByRole("group", { name: t("选区操作"), exact: true });
  const sendTo = bar.locator("[data-send-to-menu]"), menu = bar.getByRole("menu", { name: "Send to", exact: true });
  const pill = page.locator("[data-selection-sent]");
  const selectPassage = async start => {
    await page_.getByText(start, { exact: false }).first().selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(sendTo).toBeVisible();
  };
  const clips = () => page.evaluate(async () => ((await window.desktop.glass({ note: "lecture.md", action: "show" }))?.value?.magnets ?? [])
    .filter(magnet => magnet.fields?.kind === "clip").length);
  await selectPassage("Interleaving mixes");
  assert.equal(await sendTo.getAttribute("title"), "Send the selected words to a board or out as an excerpt");
  await expect(bar.locator("[data-send-to-board], [data-pull-excerpt], [data-send-sticker]")).toHaveCount(0);
  await sendTo.click();
  await expect(sendTo).toHaveAttribute("aria-expanded", "true");
  const items = menu.getByRole("menuitem");
  assert.deepEqual(await items.allInnerTexts(), ["Note board", "A board you pick", "Heading", "Excerpt", "Sticker"]);
  for (const item of await items.all()) assert.ok(await item.getAttribute("title"), "every Send to item has a tooltip");
  await expect(menu.locator('[data-send-to="board"]')).toBeFocused();
  const textCards = async () => (await sent("text")).length;
  const textBefore = await textCards();
  await menu.locator('[data-send-to="board"]').click();
  await expect.poll(textCards).toBe(textBefore + 1);
  assert.equal(cardLink((await sent("text")).at(-1)).line, INTERLEAVING);
  await expect(pill).toContainText("Sent to the note board");
  assert.equal(await pill.locator("[data-selection-sent-undo]").getAttribute("title"), "Undo the send");
  await pill.locator("[data-selection-sent-undo]").click();
  await expect.poll(textCards).toBe(textBefore);
  await expect(pill).toHaveCount(0);
  // Keyboard: Enter opens, arrows walk and wrap, Escape closes only the menu, Enter on Excerpt pulls it out; Undo takes it back.
  const clipsBefore = await clips();
  await selectPassage("Sleep consolidates");
  await sendTo.focus();
  await page.keyboard.press("Enter");
  await expect(menu.locator('[data-send-to="board"]')).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.locator('[data-send-to="sticker"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.locator('[data-send-to="board"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(sendTo).toBeFocused();
  await page.keyboard.press("Enter");
  for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowDown");
  await expect(menu.locator('[data-send-to="excerpt"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(clips).toBe(clipsBefore + 1);
  await expect(pill).toContainText("Pulled out as an excerpt");
  await pill.locator("[data-selection-sent-undo]").click();
  await expect.poll(clips).toBe(clipsBefore);
  const explode = page.locator(".explode-view");
  if (await explode.isVisible()) { await explode.getByRole("button", { name: "Back to the page", exact: true }).click(); await expect(explode).toBeHidden(); }

  assert.equal(await readFile(path.join(folder, "lecture.md"), "utf8"), note, "sending never edits the note");
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log("PASS: triangle: every Glass kind sends to the board with Undo; a timestamp card plays in the note");
} finally {
  await closeElectron(app);
}
