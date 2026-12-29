import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { isolatedEnvironment } from "./desktop-window.mjs";
import { foldReady, laidOut, rich, settle } from "./fold-desktop.mjs";
import { arrowToLine, tabTo, variants } from "./fold-proof.mjs";
import { ASSESSMENT, DEFINITION, TREATMENT, focusInFold, intoFold, proofSuite, sampled, themed, unit, view, ward, wardLines } from "./fold-proof-study-desktop.mjs";
import { speechWav } from "./lecture-audio.mjs";

// docs/fold-eval.md §9.6 "Proof", second half of the study moments: Clase plegada and Arrastra el significado, each in
// the four variants of fold-proof.mjs. Conventions, output lines and exit rule are those of fold-proof-study-desktop.mjs.

// The Estudio sheet is staged without a model, as fold-verify-desktop.mjs: the Estudio slot routes to an agent, and the
// agent's side of the bridge (omarkie-axi fold poll / reply) is played here with a reply built from the note's own text.
const AGENT_SLOT = JSON.stringify({ foldSlots: { estudio: { route: "agent", agent: "codex", agentModel: "fixture", allow: "agent:codex" } } });
const withAgent = ({ home }) => writeFile(path.join(home, "preferences.json"), AGENT_SLOT);
// A staged row of the sheet's Numbers block, from one sentence of the note: the sentence verbatim is the value and the
// evidence, its first two words name the row. Nothing else is said: the app reads a row as one line and sends back a
// cell whose numbers or conditions its evidence does not carry (a repeated "when" counts as an added condition).
const rowOf = quote => ({ label: quote.split(" ").slice(0, 2).join(" "), quote });
// `action` is the visible name of the sheet's one action in the variant's language.
async function writeSheet({ page, home, folder, variant }, action, rows) {
  const env = { ...await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: variant.language }), ELECTRON_RUN_AS_NODE: "1" };
  delete env.OMARKIE_DEV_URL;
  const axi = async (...args) => {
    try { return decode((await promisify(execFile)(electron, [path.resolve("electron/omarkie-axi.mjs"), "fold", ...args], { cwd: folder, env, timeout: 30_000 })).stdout); }
    catch (error) { if (!error.stdout) throw error; return { exit: error.code, ...decode(error.stdout) }; }
  };
  await page.keyboard.press("6");
  await expect(view(page)).toHaveAttribute("data-stop", "estudio");
  const pane = page.locator(".fold-estudio-pane"), write = pane.getByRole("button", { name: action, exact: true });
  await expect(pane).toBeFocused();
  // Keyboard reach: Tab walks from the sheet to its one action.
  for (let step = 0; step < 12 && !(await write.evaluate(button => button === document.activeElement)); step++) await page.keyboard.press("Tab");
  await expect(write).toBeFocused();
  await page.keyboard.press("Enter");
  // The note is sent in chunks; every chunk is answered with the rows whose quote it holds, until every row is on the sheet.
  // A Spanish sheet answered with this English note's own words is asked for once more, and gets the same answer.
  const cells = pane.locator("th .fold-estudio-trigger"), deadline = Date.now() + 30_000;
  while (await cells.count() < rows.length) {
    assert.ok(Date.now() < deadline, `the sheet shows ${await cells.count()} of ${rows.length} staged rows`);
    const polled = await axi("poll", "--agent", "codex");
    if (!polled.job?.id) continue;
    const mine = rows.flatMap(row => { const source = polled.units.find(item => item.text.includes(row.quote)); return source ? [{ ...row, evidence: [{ elementId: source.elementId, quote: row.quote }] }] : []; });
    const reply = { ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])), oneLiner: mine[0] ? { text: mine[0].quote, stars: 1, evidence: mine[0].evidence } : null,
      numeros: mine.map(row => ({ label: row.label, value: row.quote, unit: "", consequence: row.label, decisive: true, stars: 1, evidence: row.evidence })) };
    const done = await axi("reply", polled.job.id, "--json", JSON.stringify(reply));
    assert.equal(done.status, "done", JSON.stringify(done));
  }
  await expect(cells).toHaveCount(rows.length);
  return pane;
}
// Tab to the Estudio cell showing `label` (the row header of a staged row).
async function tabToCell(page, label) {
  const at = () => page.evaluate(() => document.activeElement?.classList.contains("fold-estudio-trigger") ? document.activeElement.textContent.replace(/★+$/, "").trim() : null);
  for (let step = 0; step < 60 && await at() !== label; step++) await page.keyboard.press("Tab");
  assert.equal(await at(), label, `Tab reaches the Estudio cell; cells are ${JSON.stringify(await page.locator(".fold-estudio-trigger").allTextContents())}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Clase plegada: a transcript note with its audio; Topic cards are timestamps, lines seek the lecture, an Estudio cell
// goes back to the sentence it came from.

const clock = seconds => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const stamp = seconds => `${clock(seconds)}.${Math.round(seconds * 10) % 10}`;
// Seconds at which each sentence of the staged lecture starts: the audio has a voiced burst there, the note a stamped paragraph.
const SAID = [0.6, 3.9, 7.2, 10.6], SECTIONS = [[0], [1], [2, 3]], SECONDS = 13;
const LECTURES = {
  en: { name: "Folded lecture", said: [
    "Spaced practice fights forgetting across a long course. Each review comes a little later than the last one, so recall stays effortful and the memory grows stronger.",
    "Retrieval beats rereading when the exam is weeks away. Close the notes, write what you remember, then check the gaps against the source before moving on.",
    "With 120 students, interleaving topics raised the final mark. Mixing problem types forces you to choose the method, which is the skill the exam actually tests.",
    "Sleep keeps what you learned during the day. A short review before bed and another the next morning hold more than one long session the night before."],
    copy: { hint: "Lines with a time play the lecture from that second", cards: "Topic cards", play: "Play lecture", pause: "Pause lecture", write: "Write study sheet", evidence: "Evidence",
      source: line => `Source · line ${line}`, back: "Back to fold · Esc" } },
  es: { name: "Clase plegada", said: [
    "La práctica espaciada combate el olvido durante un curso largo. Cada repaso llega un poco más tarde que el anterior, así el recuerdo sigue costando esfuerzo y la memoria se refuerza.",
    "Recuperar supera a releer cuando el examen queda a semanas. Cierra los apuntes, escribe lo que recuerdas y comprueba los huecos con la fuente antes de seguir.",
    "Con 120 estudiantes, intercalar temas subió la nota final. Mezclar tipos de problema te obliga a elegir el método, que es lo que el examen evalúa de verdad.",
    "El sueño conserva lo aprendido durante el día. Un repaso corto antes de dormir y otro a la mañana siguiente retienen más que una sesión larga la víspera."],
    copy: { hint: "Las líneas con hora reproducen la clase desde ese segundo", cards: "Tarjetas del tema", play: "Reproducir clase", pause: "Pausar clase", write: "Crear ficha de estudio", evidence: "Evidencia",
      source: line => `Fuente · línea ${line}`, back: "Volver al pliegue · Esc" } },
};
for (const lecture of Object.values(LECTURES)) {
  lecture.note = [`---\ntype: Reference\ntitle: "${lecture.name}"\ntags: [lecture]\n---`, `# ${lecture.name}`, `![[${lecture.name}.wav]]`,
    ...SECTIONS.flatMap(section => [`## ${clock(SAID[section[0]])}`, ...section.map(index => `${stamp(SAID[index])} ${lecture.said[index]}`)])].join("\n\n") + "\n";
  const lines = lecture.note.split("\n");
  lecture.lineOf = index => lines.findIndex(text => text.startsWith(`${stamp(SAID[index])} `)) + 1;
  lecture.first = index => /^[^.]+\./.exec(lecture.said[index])[0];
}
const topicCards = page => page.locator(".fold-card").evaluateAll(cards => cards.map(card => ({
  title: card.querySelector(".fold-card-title").textContent, time: Number(card.dataset.time),
  lines: [...card.querySelectorAll(".fold-topic-line")].map(line => ({ time: Number(line.dataset.time), label: line.querySelector(".fold-time").textContent, text: line.querySelector("p").textContent })),
})));
const player = page => page.locator(".fold-view > audio").evaluate(audio => ({ time: audio.currentTime, paused: audio.paused, duration: audio.duration }));
async function clase(context) {
  const { page, gate, measure, keyboardOnly, labels } = context, lecture = LECTURES[labels], { copy } = lecture;
  await gate("keyboard-only", () => keyboardOnly(async () => {
    // The motion probe's control is the switch to Full: this short transcript only reflows when its paragraphs open.
    await intoFold(context, ["1", "full"]);
    await page.keyboard.press("5");
    await expect(view(page)).toHaveAttribute("data-stop", "topic");
    await expect(page.locator(".fold-card").first()).toBeFocused();
    await gate("lecture-topic", async () => {
      const cards = await topicCards(page);
      // Topic cards are the timestamps: one per section of the transcript, named and timed by its first stamped line.
      assert.deepEqual(cards.map(card => [card.title, card.time]), SECTIONS.map(section => [clock(SAID[section[0]]), SAID[section[0]]]));
      // Topic timestamps match transcript lines: a line shown with a time is the paragraph stamped with that second.
      const shown = cards.flatMap(card => card.lines);
      assert.ok(shown.length >= SECTIONS.length, "every card shows a timed line");
      for (const line of shown) {
        const index = lecture.said.findIndex(said => said.startsWith(line.text.replace(/\s*…$/, "")));
        assert.equal(line.time, SAID[index], `"${line.text}" carries ${line.time}`);
        assert.ok(line.label.endsWith(clock(SAID[index])), `"${line.text}" is labelled ${line.label}`);
      }
      // Lecture audio: the note's embed is loaded as the fold's player, as long as the staged recording.
      await expect.poll(async () => Math.round((await player(page)).duration)).toBe(SECONDS);
    });
    await gate("lecture-copy", async () => {
      // Visible labels in the variant's language: the hint that timed lines play, the card list.
      await expect(page.locator(".fold-topic-hint")).toContainText(copy.hint);
      assert.equal(await page.locator(".fold-cards").getAttribute("aria-label"), copy.cards);
    });
    await themed(context, ".fold-card");
    // Timestamp seeks: each card, chosen with Home and the arrows, opens Key and plays the lecture from its second.
    const landings = [];
    await sampled(context, "reduced-motion", async () => {
      for (const card of [1, 2, 0]) {
        if (landings.length) { await page.keyboard.press("5"); await expect(view(page)).toHaveAttribute("data-stop", "topic"); }
        await page.keyboard.press("Home");
        for (let step = 0; step < card; step++) await page.keyboard.press("ArrowRight");
        const focused = await page.evaluate(() => document.activeElement?.querySelector?.(".fold-card-title")?.textContent ?? null);
        await page.evaluate(() => {
          const audio = document.querySelector(".fold-view > audio"), seek = window.__proofSeek = { down: 0, at: 0, time: null };
          window.addEventListener("keydown", event => { seek.down = event.timeStamp; }, { capture: true, once: true });
          audio.addEventListener("seeked", () => { seek.at = performance.now(); seek.time = audio.currentTime; }, { once: true });
        });
        await page.keyboard.press("Enter");
        await expect(view(page)).toHaveAttribute("data-stop", "key");
        const seek = await page.waitForFunction(() => window.__proofSeek.time !== null && window.__proofSeek, null, { timeout: 5_000 }).then(handle => handle.jsonValue(), () => page.evaluate(() => window.__proofSeek));
        const speaking = await page.waitForFunction(() => document.querySelector(".fold-unit[data-speaking]")?.dataset.line, null, { timeout: 5_000 }).then(handle => handle.jsonValue(), () => null);
        landings.push({ card, focused, seek, speaking: Number(speaking), playing: !(await player(page)).paused, inFold: await focusInFold(page) });
      }
    });
    await gate("lecture-seek", async () => {
      for (const { card, focused, seek, speaking, playing, inFold } of landings) {
        const index = SECTIONS[card][0], second = SAID[index];
        // The arrows reach the card of that timestamp.
        assert.equal(focused, clock(second));
        // Seek: Enter lands the audio on the card's second (within 250 ms, as fold-lecture-desktop) and it plays.
        assert.ok(seek.time !== null && Math.abs(seek.time - second) <= 0.25, `card ${clock(second)} seeked to ${seek.time}`);
        assert.ok(playing, `card ${clock(second)}: the lecture is not playing`);
        // The fold shows where the voice is: the line being spoken is that card's stamped paragraph.
        assert.equal(speaking, lecture.lineOf(index), `card ${clock(second)}: spoken line`);
        assert.ok(inFold, "focus left the fold after the seek");
        measure("lecture-seek", `landing-error-${clock(second)}`, (Math.abs(seek.time - second) * 1000).toFixed(0), "ms");
        measure("lecture-seek", `key-to-seeked-${clock(second)}`, (seek.at - seek.down).toFixed(0), "ms");
      }
    });
    await gate("lecture-player", async () => {
      // The player is a button in the fold's bar, reached with Tab: it names its state and position; Space pauses.
      const button = page.locator(".fold-bar .fold-play:not(.fold-listen)");
      for (let step = 0; step < 6 && !(await button.evaluate(element => element === document.activeElement)); step++) await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      assert.match(await button.getAttribute("aria-label"), new RegExp(`^${copy.pause}, \\d\\d:\\d\\d$`));
      await page.keyboard.press("Space");
      await expect.poll(async () => (await player(page)).paused).toBe(true);
      const { time } = await player(page);
      // It played on from the last card's second, and the label is the paused position.
      assert.ok(time > SAID[0] && time < SECONDS, `paused at ${time}`);
      // The label follows the media pause/timeupdate events, rendered a task later.
      await expect(button).toHaveAttribute("aria-label", `${copy.play}, ${clock(time)}`);
    });

    // Estudio: a cell of the sheet goes back to the sentence of the transcript it came from.
    const cell = 2, rows = SAID.map((_, index) => rowOf(lecture.first(index)));
    const pane = await writeSheet(context, copy.write, rows);
    await tabToCell(page, rows[cell].label);
    await page.keyboard.press("Enter");
    const evidence = pane.locator(".fold-estudio-evidence");
    await gate("estudio-source", async () => {
      // The cell opens on its evidence: the transcript sentence verbatim, and the source line it sits on.
      await expect(evidence.locator("q")).toHaveText(lecture.first(cell));
      await expect(evidence.getByRole("button")).toContainText(copy.source(lecture.lineOf(cell)));
      assert.equal(await evidence.getAttribute("aria-label"), copy.evidence);
      await expect.poll(async () => Math.abs((await player(page)).time - SAID[cell])).toBeLessThanOrEqual(0.25);
      // Return to source: Shift+Enter opens the note on that stamped paragraph, flashed and on screen.
      await page.keyboard.press("Shift+Enter");
      await expect(view(page)).toHaveCount(0);
      const flash = rich(page).locator(".fold-reveal-flash");
      await expect(flash).toHaveText(`${stamp(SAID[cell])} ${lecture.said[cell]}`);
      await expect(flash).toBeInViewport();
      await expect(page.getByRole("button", { name: copy.back, exact: true })).toBeVisible();
    });
    await gate("estudio-cell-audio", async () => {
      const audio = rich(page).locator("audio");
      await expect(audio).toHaveCount(1);
      await expect.poll(async () => Math.abs(await audio.evaluate(element => element.currentTime) - SAID[cell])).toBeLessThanOrEqual(0.25);
      measure("estudio-cell-audio", "expected", SAID[cell], "s");
      measure("estudio-cell-audio", "source-position", await audio.evaluate(element => element.currentTime), "s");
    });
    await gate("estudio-back", async () => {
      // Esc returns to the sheet, with the keys still in the fold.
      await page.keyboard.press("Escape");
      await expect(view(page)).toHaveAttribute("data-stop", "estudio");
      await expect.poll(async () => Math.abs((await player(page)).time - SAID[cell])).toBeLessThanOrEqual(0.25);
      assert.ok(await focusInFold(page), "focus is outside the fold after coming back");
    });
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Arrastra el significado: a fold line leaves the fold by the D menu (keys) or a real drag (pointer) for a study sheet,
// the loose tray, or the page as a card; it keeps its source link and its evidence, and comes back.

const first = line => /^[^.]+\./.exec(wardLines[line - 1])[0];
const section = line => wardLines.slice(0, line).findLast(text => text.startsWith("## ")).slice(3);
const ARRASTRA = {
  en: { menu: "Send line to", page: "Scrap on the page", tray: "Loose scraps", doubts: "Doubts", added: sheet => `Added to ${sheet}`, loose: "Added to loose scraps", show: "Show on page", undo: "Undo",
    pinned: line => `Card pinned beside line ${line}`, card: "Fold line", write: "Write study sheet" },
  es: { menu: "Enviar línea a", page: "Recorte en la página", tray: "Recortes sueltos", doubts: "Dudas", added: sheet => `Añadido a ${sheet}`, loose: "Añadido a recortes sueltos", show: "Mostrar en la página", undo: "Deshacer",
    pinned: line => `Tarjeta fijada junto a la línea ${line}`, card: "Línea plegada", write: "Crear ficha de estudio" },
};
const DRAG_TYPES = ["application/x-omarkie-fold+json", "text/markdown", "text/plain", "text/uri-list"];
// The scraps journal on disk (vault/.omarkie/store.jsonl): the last record of each scrap is its state.
async function journal(folder) {
  const text = await readFile(path.join(folder, ".omarkie", "store.jsonl"), "utf8").catch(() => ""), scraps = new Map();
  for (const record of text.split("\n").filter(Boolean).map(line => JSON.parse(line).entry)) if (record?.type === "scrap") scraps.set(record.id, record);
  return [...scraps.values()];
}
const journaled = (folder, match) => expect.poll(async () => (await journal(folder)).filter(match).length, { message: "scrap in the journal on disk" }).toBe(1).then(async () => (await journal(folder)).find(match));
// A journaled scrap of the fold line at `line`: the line as folded at Key, the author's paragraph as evidence, the note as source.
function assertScrap(scrap, line) {
  // The scrap is kept as evidence, not as a loose note.
  assert.equal(scrap.kind, "evidence");
  // Fold line: Key keeps the first sentence of the paragraph.
  assert.equal(scrap.body.replace(/\s*…$/, ""), first(line));
  // Exact evidence: the whole source paragraph, verbatim.
  assert.equal(scrap.question ?? scrap.anchor?.block, wardLines[line - 1]);
  // Source link: the note it came from.
  assert.equal(scrap.document, "ward.md");
}
const noticeText = page => page.locator(".fold-sent span").first().textContent();
// A real mouse drag of the line's grip onto `target` (a locator resolved once the drag has started: the tray only shows then).
async function drag(page, line, target) {
  // The grip shows for the line under the pointer: hover once the fold has laid out, until the grip sits beside this line.
  await laidOut(page);
  let grip;
  await expect(async () => {
    const box = await unit(page, line).boundingBox();
    await page.mouse.move(box.x + 40, box.y + box.height / 2);
    grip = await page.locator(".fold-grip").boundingBox();
    expect(grip && grip.y + grip.height / 2 > box.y && grip.y + grip.height / 2 < box.y + box.height).toBe(true);
  }).toPass({ timeout: 5_000 });
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(from.x + 10, from.y + 10, { steps: 4 });
    await expect(target).toBeVisible();
    await settle(page);
    const zone = await target.boundingBox();
    await page.mouse.move(zone.x + Math.min(zone.width / 2, 200), zone.y + Math.min(zone.height / 2, 60), { steps: 10 });
  } finally { await page.mouse.up(); }
}
async function arrastra(context) {
  const { app, page, folder, gate, measure, keyboardOnly, pointerOnly, labels } = context, copy = ARRASTRA[labels];
  const tray = page.locator('.study-tray[data-fold-drop="tray"]'), notice = page.locator(".fold-sent"), menu = page.getByRole("menu");
  const send = async line => { await arrowToLine(page, line); await page.keyboard.press("d"); await expect(menu.getByRole("menuitem").first()).toBeFocused(); };
  await gate("keyboard-only", () => keyboardOnly(async () => {
    await intoFold(context);
    // D is the keyboard drag: a menu of targets on the focused line.
    await send(TREATMENT);
    const items = await menu.getByRole("menuitem").allTextContents(), named = await menu.getAttribute("aria-label");
    await themed(context, '[role="menu"]');
    for (let step = 0; step < items.length && await page.evaluate(() => document.activeElement?.textContent) !== copy.doubts; step++) await page.keyboard.press("ArrowDown");
    const chosen = await page.evaluate(() => document.activeElement?.textContent);
    await sampled(context, "reduced-motion", async () => { await page.keyboard.press("Enter"); await expect(notice).toBeVisible(); });
    const sent = await noticeText(page);
    let scrap;
    await gate("send-sheet", async () => {
      // The arrows reach the Doubts sheet; the line is sent there and the keys stay on the line.
      assert.equal(chosen, copy.doubts);
      await expect(unit(page, TREATMENT)).toBeFocused();
      // Bytes on disk: the journaled scrap keeps the fold line, its exact evidence and its source, anchored at the paragraph.
      scrap = await journaled(folder, item => item.sheet === "doubts" && !item.deleted);
      assertScrap(scrap, TREATMENT);
      assert.equal(scrap.anchor?.line, TREATMENT);
    });
    await gate("send-copy", async () => {
      // Visible labels in the variant's language: the menu, its targets, the notice.
      assert.equal(named, copy.menu);
      assert.equal(items[0], copy.page);
      assert.equal(items.at(-2), copy.tray);
      assert.equal(sent, copy.added(copy.doubts));
      assert.deepEqual(await notice.getByRole("button").allTextContents(), [copy.show, copy.undo]);
    });
    await gate("send-return", async () => {
      // Return: Tab to "Show on page", Enter; the note opens on the source paragraph with the scrap beside it.
      await page.keyboard.press("Tab");
      await expect(notice.getByRole("button").first()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(view(page)).toHaveCount(0);
      await expect(rich(page).locator(".fold-reveal-flash")).toHaveText(wardLines[TREATMENT - 1]);
      const onPage = page.locator(`.study-scrap[data-scrap="${scrap?.id}"]`);
      await expect(onPage).toBeInViewport();
      // The scrap shows the fold line and, under it, the author's words.
      assert.equal((await onPage.locator(".study-fold-line").textContent()).replace(/\s*…$/, ""), first(TREATMENT));
      await expect(onPage.locator("q")).toHaveText(wardLines[TREATMENT - 1]);
    });
    await page.keyboard.press("Control+Shift+H");
    await expect(view(page)).toBeVisible();
    await foldReady(page);
    let loose;
    await gate("send-undo", async () => {
      // Undo: a line sent to the loose tray shows there with its evidence, then Tab, Enter on Undo peels it off again.
      await send(ASSESSMENT);
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowUp");
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), copy.tray);
      await page.keyboard.press("Enter");
      await expect(notice.locator("span").first()).toHaveText(copy.loose);
      assert.equal(await tray.getAttribute("aria-label"), copy.tray);
      await expect(tray.locator(".study-scrap q")).toHaveText(wardLines[ASSESSMENT - 1]);
      loose = await journaled(folder, item => item.sheet !== "doubts" && !item.deleted);
      assertScrap(loose, ASSESSMENT);
      await page.keyboard.press("Tab");
      await expect(notice.getByRole("button", { name: copy.undo, exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(notice).toHaveCount(0);
      await expect(page.locator(`.study-scrap[data-scrap="${loose.id}"]`)).toHaveCount(0);
      // Bytes on disk: the journal records the scrap as deleted; the earlier one stands.
      await expect.poll(async () => (await journal(folder)).map(item => [item.id, !!item.deleted]).sort()).toEqual([[scrap?.id, false], [loose.id, true]].sort());
    });
    await gate("undo-focus", async () => {
      // Keyboard-only path: after Undo the fold still answers its keys (design §2 Keys: arrows move line focus).
      const at = await page.evaluate(() => document.activeElement?.tagName === "BODY" ? "body" : document.activeElement?.className.split(" ")[0]);
      measure("undo-focus", "focus-after-undo", at || "none");
      await page.keyboard.press("ArrowDown");
      assert.ok(await page.evaluate(() => !!document.activeElement?.closest(".fold-unit")), `after Undo focus is on ${at} and ArrowDown reaches no fold line`);
    });
  }));

  // Pointer-only segments from here: the real drag of the grip, its drop zones, the card on the page.
  pointerOnly("grip-drag");
  await page.evaluate(() => {
    // What a drop really carries: read from the DataTransfer of the trusted drop event.
    window.__proofDrops = [];
    window.addEventListener("drop", event => window.__proofDrops.push(Object.fromEntries(event.dataTransfer.types.map(type => [type, event.dataTransfer.getData(type)]))), true);
  });
  let carried;
  await gate("drag-tray", async () => {
    await sampled(context, "reduced-motion-drag", async () => { await drag(page, ASSESSMENT, tray); await expect(notice).toBeVisible(); });
    await expect(notice.locator("span").first()).toHaveText(copy.loose);
    // Actual drop: the tray holds the line with its evidence, and the journal has it.
    await expect(tray.locator(".study-scrap q")).toHaveText(wardLines[ASSESSMENT - 1]);
    const dropped = await journaled(folder, item => item.sheet !== "doubts" && !item.deleted);
    assertScrap(dropped, ASSESSMENT);
    [carried] = await page.evaluate(() => window.__proofDrops);
    // Four payload types: plain words, a linked excerpt, the payload, the way back.
    assert.deepEqual(Object.keys(carried ?? {}).sort(), DRAG_TYPES);
    const payload = JSON.parse(carried["application/x-omarkie-fold+json"]), link = new URL(carried["text/uri-list"]);
    // Source link and exact evidence travel with the line.
    assert.deepEqual([payload.note, payload.line, payload.stop, payload.quote], ["ward.md", ASSESSMENT, "key", wardLines[ASSESSMENT - 1]]);
    assert.deepEqual([link.protocol, link.hostname, link.searchParams.get("note"), link.searchParams.get("line"), link.searchParams.get("stop")], ["omarkie:", "open", "ward.md", String(ASSESSMENT), "key"]);
    assert.ok(carried["text/plain"].startsWith(first(ASSESSMENT)) && carried["text/plain"].includes(wardLines[ASSESSMENT - 1]), carried["text/plain"]);
    assert.ok(carried["text/markdown"].includes(`> ${wardLines[ASSESSMENT - 1]}`) && carried["text/markdown"].includes("[[ward#") && carried["text/markdown"].includes(`L${ASSESSMENT}`), carried["text/markdown"]);
    // Undo with the pointer: the dropped scrap leaves the tray and is deleted in the journal.
    await notice.getByRole("button", { name: copy.undo, exact: true }).click();
    await expect(page.locator(`.study-scrap[data-scrap="${dropped.id}"]`)).toHaveCount(0);
    await expect.poll(async () => (await journal(folder)).find(item => item.id === dropped.id)?.deleted).toBe(true);
  });

  // With the Glass layer on, the page target is a card (G9) pinned beside the line.
  await page.keyboard.press("Control+Shift+H");
  await expect(view(page)).toHaveCount(0);
  await rich(page).click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("g");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  await page.keyboard.press("Control+Shift+H");
  await expect(view(page)).toBeVisible();
  await foldReady(page);
  await gate("drag-card", async () => {
    await sampled(context, "reduced-motion-card", async () => { await drag(page, ASSESSMENT, unit(page, DEFINITION)); await expect(notice).toBeVisible(); });
    await expect(notice.locator("span").first()).toHaveText(copy.pinned(ASSESSMENT));
    await notice.getByRole("button", { name: copy.show, exact: true }).click();
    await expect(view(page)).toHaveCount(0);
    const card = page.locator('.glass-card[data-card-kind="fold"]'), pill = card.locator("[data-card-pill]"), proof = card.locator("[data-card-evidence]");
    await expect(card).toBeVisible({ timeout: 15_000 });
    if (await pill.getAttribute("aria-expanded") !== "true") await pill.click();
    // Active card that unfolds to its evidence: the fold line once, the author's paragraph verbatim, the link to its section.
    await expect(proof).toHaveText(wardLines[ASSESSMENT - 1], { timeout: 15_000 });
    assert.equal((await card.locator("[data-card-fold-line]").textContent()).replace(/\s*…$/, ""), first(ASSESSMENT));
    await expect(card.locator("[data-card-source]")).toContainText(`[[ward#${section(ASSESSMENT)}]]`);
    await expect(card.locator(".glass-card-heading")).toHaveText(copy.card);
    // It folds away and unfolds again.
    await pill.click();
    await expect(proof).toBeHidden();
    await pill.click();
    await expect(proof).toBeVisible();
  });
  await gate("drag-return", async () => {
    // Return: the link the drag carried opens the note in Fold view at the line's stop, on the line.
    assert.ok(carried?.["text/uri-list"], "no link was carried by the drag");
    await app.evaluate(({ app: electron }, url) => electron.emit("open-url", { preventDefault() {} }, url), carried["text/uri-list"]);
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await expect(unit(page, ASSESSMENT)).toBeFocused();
  });

  // glass-fold-magic "Arrastra el significado": "drag a fold line or Estudio cell onto the page". The cell, by pointer.
  pointerOnly("estudio-cell-drag");
  await gate("estudio-cell-drag", async () => {
    if (!(await view(page).count())) { await page.keyboard.press("Control+Shift+H"); await expect(view(page)).toBeVisible(); await foldReady(page); }
    const row = rowOf(first(TREATMENT)), pane = await writeSheet(context, copy.write, [row]);
    const cell = pane.locator("th .fold-estudio-trigger", { hasText: row.label });
    await cell.scrollIntoViewIfNeeded();
    const from = await cell.boundingBox(), to = await pane.locator(".fold-estudio-head :is(h1, h2)").boundingBox();
    assert.ok(from && to, "visible Estudio cell and paper drop target");
    const x = from.x + from.width / 2, y = from.y + from.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x + 12, y + 12, { steps: 4 });
      await page.mouse.move(to.x + 12, to.y + to.height / 2, { steps: 12 });
    } finally { await page.mouse.up(); }
    await expect(notice.locator("span").first()).toHaveText(copy.pinned(TREATMENT));
    await expect(view(page)).not.toHaveAttribute("data-dragging", "true");
    const dropped = (await page.evaluate(() => window.__proofDrops)).at(-1);
    assert.deepEqual(Object.keys(dropped).sort(), DRAG_TYPES);
    const payload = JSON.parse(dropped["application/x-omarkie-fold+json"]);
    assert.deepEqual([payload.by, payload.stop, payload.text, payload.quote], ["model", "estudio", row.label, row.quote]);
    await notice.getByRole("button", { name: copy.show, exact: true }).click();
    await expect(view(page)).toHaveCount(0);
    const card = page.locator('.glass-card[data-card-kind="fold"]').filter({ hasText: row.label });
    const proof = card.locator("[data-card-evidence]");
    await expect(proof).toHaveText(row.quote);
    await expect(card.locator("[data-card-source]")).toContainText(`[[ward#${section(TREATMENT)}]]`);
    await app.evaluate(({ app: electron }, url) => electron.emit("open-url", { preventDefault() {} }, url), dropped["text/uri-list"]);
    await expect(view(page)).toHaveAttribute("data-stop", "estudio");
    const source = page.locator(`.fold-estudio-trigger[data-source-line="${TREATMENT}"]:focus`);
    await expect(source).toBeInViewport();
  });
  await gate("estudio-cell-send", () => keyboardOnly(async () => {
    const row = rowOf(first(TREATMENT));
    const cell = page.locator(`th .fold-estudio-trigger[data-source-line="${TREATMENT}"]`, { hasText: row.label });
    await tabToCell(page, row.label);
    await expect(cell, "Tab reaches the original table cell").toBeFocused();
    await page.keyboard.press("d");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(cell, "Escape closes send and returns to the table cell").toBeFocused();
    for (const [label, sheet] of [[copy.tray, null], [copy.doubts, "doubts"]]) {
      await page.keyboard.press("d");
      if (sheet === null) {
        await page.keyboard.press("End");
        await page.keyboard.press("ArrowUp");
      } else {
        const items = menu.getByRole("menuitem");
        for (let step = 0; step < await items.count() && await page.evaluate(() => document.activeElement?.textContent) !== label; step++)
          await page.keyboard.press("ArrowDown");
      }
      const target = menu.getByRole("menuitem", { name: label, exact: true });
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(cell, "sending restores focus to the table cell").toBeFocused();
      await expect(notice).toBeVisible();
      const sent = await journaled(folder, item => !item.deleted && (sheet ? item.sheet === sheet && item.anchor?.line === TREATMENT : item.anchor === null) && item.question === row.quote);
      assert.equal(sent.body, row.label);
      await tabTo(page, at => at.role === "button" && at.text === copy.undo, copy.undo);
      await page.keyboard.press("Enter");
      await expect(cell, "Undo restores focus to the table cell").toBeFocused();
      await expect.poll(async () => (await journal(folder)).find(item => item.id === sent.id)?.deleted).toBe(true);
    }
  }));
}

const suite = proofSuite("fold-proof-study2-desktop");
for (const variant of variants) {
  const lecture = LECTURES[variant.language];
  await suite.moment("clase", variant, { notes: { [`${lecture.name}.md`]: lecture.note }, prepare: async ({ home, folder }) => {
    await speechWav(path.join(folder, `${lecture.name}.wav`), SAID.map(second => [second * 1000, second * 1000 + 1200]), SECONDS, 16_000);
    await withAgent({ home });
  } }, clase);
  await suite.moment("arrastra", variant, { notes: { "ward.md": ward }, prepare: withAgent }, arrastra);
}
suite.finish();
