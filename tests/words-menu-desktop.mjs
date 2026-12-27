// Guards one menu for selected words, the same one on a right click, with every row and key still reachable.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import sharp from "sharp";
import { spellcheckDictionaries } from "../scripts/spellcheck-dictionaries.mjs";
import { highlightPresets } from "../shared/highlight-colours.mjs";
import { emptyCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, learning, rich, settle } from "./fold-desktop.mjs";

// A hidden window draws about one frame a second, and every step here waits for a drawn frame.
process.env.OMARKIE_TEST_HIDDEN = "0";
// Marks, pins and board cards show once they are synced to disk, so the waits follow the disk; the ceiling ends one that never comes.
const expect = playwrightExpect.configure({ timeout: ceiling });

const sentences = [
  "Intravenous furosemide relieves pulmonary congestion within thirty minutes",
  "Check serum creatinine, weigh every patient daily, write down urine output",
  "Avoid hypotonic fluids during acute hyponatremia because brain swelling kills",
  "Start low molecular weight heparin twelve hours after hip surgery",
  "Oral anticoagulants need bridging only when embolic risk stays high",
  "Give magnesium before potassium whenever both electrolytes run short",
  "Noradrenaline remains first choice for vasodilatory shock after volume",
  "Early enteral feeding protects gut mucosa during critical illness",
  "Ketamine keeps airway reflexes but raises secretions and blood pressure",
  "Regional blocks reduce opioid needs following major shoulder repair",
  "Stop metformin before contrast imaging when renal function worsens",
  "Broad spectrum antibiotics start within one hour of suspected sepsis",
  "Measure plasma lactate again after two hours of resuscitation",
  "Turn unconscious patients every three hours to spare their skin",
  "Dexamethasone lowers nausea scores without delaying wound closure",
  "Prone positioning improves oxygenation in severe respiratory distress",
];
const note = `# Ward guide\n\n${sentences.slice(0, 5).join(".\n\n")}.\n\n## Before the second dose\n\n${sentences.slice(5).join(".\n\n")}.\n\nReplace potasium slowly today.\n\n![Ward map](map.png)\n`;
// Fresh words for every use: each pair stands once in the note.
const phrases = sentences.flatMap(sentence => sentence.replaceAll(",", " ,").split(" ").filter(word => word !== ",").reduce((pairs, word, at, all) =>
  at % 2 || !all[at + 1] ? pairs : [...pairs, `${word} ${all[at + 1]}`], [])).filter(pair => note.split(pair).length === 2);

const { app, page, errors, t, folder } = await launch("en", { "ward.md": note }, { async prepare(home, folder) {
  // Chromium looks for its dictionaries once, when the app starts.
  await spellcheckDictionaries(path.join(home, "Dictionaries"), null, "build/cache");
  await writeFile(path.join(folder, "map.png"), await sharp({ create: { width: 320, height: 120, channels: 3, background: "#8aa" } }).png().toBuffer());
  await writeFile(path.join(folder, "Round.canvas"), serializeCanvas(emptyCanvas()));
} });
const evidence = process.env.OMARKIE_QA_DIR;
const menu = page.locator(".layers-selection"), menus = page.locator(".layers-selection, .spelling-menu"), sendTo = menu.getByRole("menu", { name: "Send to" });
const requests = [];
page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
const shot = async name => { if (evidence) { await settle(page); await page.screenshot({ path: path.join(evidence, `${name}.png`) }); } };
const surface = () => page.locator(".document-editor:not([hidden]) .rich-document, .document-editor:not([hidden]) .cm-content").locator("visible=true").first();
const text = () => surface().innerText();
const selected = () => page.evaluate(() => String(window.getSelection()));
const clipboard = value => app.evaluate(({ clipboard }, value) => { if (value !== undefined) clipboard.writeText(value); return clipboard.readText(); }, value);
const studied = async () => (await readFile(path.join(folder, ".omarkie/store.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map(row => JSON.parse(row).entry);
const board = async name => { const file = (await readdir(folder)).find(file => file === name); return file ? JSON.parse(await readFile(path.join(folder, file), "utf8")).nodes : []; };

// Brings the words to mid-screen, or reads their box where they stand once it holds still: a note card or pin
// that was just saved takes its room in the text some frames later, and moves every line under it.
const toMiddle = phrase => findWords(phrase, true), wordsBox = phrase => findWords(phrase, false);
const findWords = (phrase, scroll) => surface().evaluate(async (root, [phrase, scroll]) => {
  const read = () => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(phrase);
      if (at < 0) continue;
      if (scroll) node.parentElement.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + phrase.length);
      const { left, top, width, height } = range.getBoundingClientRect(), line = node.parentElement.closest("p, h1, h2, .cm-line").getBoundingClientRect();
      return { left, top, width, height, lineStart: line.left, lineEnd: line.right - 3 };
    }
    throw new Error(`no ${phrase}`);
  };
  let box = read();
  for (let still = 0, frames = 0; !scroll && still < 12; frames += 1) {
    if (frames > 600) throw new Error(`${phrase} never holds still`);
    await new Promise(requestAnimationFrame);
    const now = read();
    still = now.top === box.top && now.left === box.left ? still + 1 : 0;
    box = now;
  }
  return box;
}, [phrase, scroll]);
async function drag(phrase, stay) {
  if (!stay) await toMiddle(phrase);
  await settle(page);
  // A press on words that are still selected starts a text move, so the old selection goes first.
  if (await selected()) {
    const line = await wordsBox(phrase), y = line.top + line.height / 2;
    // The last paragraph's Change button can hang over the end of this line.
    const clear = await surface().evaluate((root, [spots, y]) => spots.find(x => root.contains(document.elementFromPoint(x, y))),
      [[line.lineEnd, line.lineEnd - 140, line.lineStart + 3], y]);
    assert.ok(clear, `a clear spot beside ${phrase}`);
    await page.mouse.click(clear, y);
    await expect.poll(selected).toBe("");
    await settle(page);
    await expect(menus, "a click that unselects the words leaves no menu for them").toHaveCount(0);
  }
  const { left, top, width, height } = await wordsBox(phrase), y = top + height / 2;
  const scrolled = () => page.evaluate(() => document.querySelector(".document-editor:not([hidden]) .rich-scroller:not([hidden]), .document-editor:not([hidden]) .cm-scroller").scrollTop);
  const start = await scrolled();
  await page.mouse.move(left + 0.5, y);
  await page.mouse.down();
  await page.mouse.move(left + width / 2, y, { steps: 3 });
  await page.mouse.move(left + width - 0.5, y, { steps: 3 });
  await page.mouse.up();
  assert.equal(await scrolled(), start, `the note stays put under the pointer that selects ${phrase}`);
  assert.equal((await selected()).trim(), phrase);
  return { x: left + width / 2, y };
}
async function rightClick(phrase, stay) {
  const at = await drag(phrase, stay);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(menus, "one menu, never two").toHaveCount(1);
  return at;
}
const rows = () => menu.evaluate(root => [...root.querySelectorAll("button")].map(button => {
  const copy = button.cloneNode(true);
  copy.querySelectorAll("kbd").forEach(key => key.remove());
  return button.getAttribute("aria-label") ?? copy.textContent.trim();
}));
const row = name => ["Note board", "A board you pick", "Heading", "Excerpt", "Sticker"].includes(name) ? sendTo.getByRole("menuitem", { name, exact: true })
  : [...line, "potassium", "Add to dictionary"].includes(name) ? menu.getByRole("menuitem", { name, exact: true }) : menu.getByRole("button", { name: new RegExp(`^${name}(?: ?[A-Z1-8])?$`) });
// Arrow keys from the row that has the focus, then Enter.
async function walkTo(name) {
  const target = row(name);
  await expect(async () => { if (!await target.evaluate(node => node === document.activeElement)) { await page.keyboard.press("ArrowDown"); assert.fail(`${name} not reached`); } }).toPass({ intervals: [0], timeout: 10_000 });
  await page.keyboard.press("Enter");
}
const ways = {
  async pointer(name, phrase, inSend) {
    await drag(phrase);
    await expect(menu).toBeVisible();
    if (inSend) await row("Send to").click();
    await row(name).click();
  },
  async keyboard(name, phrase, inSend) {
    await drag(phrase);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.keyboard.press("Alt+Enter");
    await expect(menu).toBeVisible();
    if (inSend) await walkTo("Send to");
    await walkTo(name);
  },
};
async function shortcut(key, phrase) { await drag(phrase); await expect(menu).toBeVisible(); await page.keyboard.press(key); }

const left = async (phrase, expected) => {
  await expect.poll(async () => (await studied()).some(entry => entry.anchor?.quote === phrase && Object.entries(expected).every(([key, value]) => value === true ? entry[key] : entry[key] === value)), { message: `${phrase}: ${JSON.stringify(expected)}` }).toBe(true);
  await expect(menu).toHaveCount(0);
};
const mark = colour => phrase => left(phrase, { type: "mark", colour });
const written = (label, words, expected) => async phrase => {
  await menu.getByRole("textbox", { name: label, exact: true }).fill(words);
  await page.keyboard.press("Enter");
  await left(phrase, expected);
};
const panel = (name, close, ready) => async phrase => {
  const side = page.getByRole("complementary", { name, exact: true });
  await expect(side).toBeVisible();
  await ready(side, phrase);
  await side.getByRole("button", { name: close, exact: true }).click();
  await expect(side).toHaveCount(0);
};
const tutor = verb => panel("Tutor", "Close Tutor", async (side, phrase) => {
  // A proposal has no button of its own among the actions: its send button names it.
  if (verb === "Propose edit") await expect(side.getByRole("button", { name: "Draft proposal", exact: true })).toBeVisible();
  else await expect(side.getByRole("group", { name: "Tutor actions" }).getByRole("button", { name: verb, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(side.locator(".tutor-source summary")).toHaveText(phrase);
});
const card = panel("Study cards", "Close Study cards", (side, phrase) => expect(side).toContainText(phrase));
const outcomes = {
  "Custom highlight colour": async phrase => {
    const picker = menu.getByRole("dialog", { name: "Custom highlight colour" });
    await picker.getByRole("textbox", { name: "Hex" }).fill("#12ab9f");
    await page.keyboard.press("Enter");
    await mark("#12ab9f")(phrase);
  },
  Capture: phrase => left(phrase, { type: "mark", front: true }),
  Note: written("Note", "Ask at the round", { type: "scrap", kind: "note", body: "Ask at the round" }),
  Doubt: written("Doubt", "Which dose?", { type: "scrap", kind: "doubt", body: "Which dose?" }),
  "This is wrong": written("Your correction", "The right words", { type: "ink", to: "The right words" }),
  Comment: async phrase => {
    const bubble = page.getByRole("dialog", { name: "Comment bubble" });
    // By key: a click that meets the bubble while it still moves is retried after scrolling the bubble to the page's
    // end, which takes its paragraph out of view, and a bubble without its paragraph hides.
    await expect(bubble.getByRole("textbox", { name: "Question" })).toBeFocused();
    await bubble.getByRole("button", { name: "X-ray preview" }).press("Enter");
    await expect(bubble.locator("[data-bubble-quote]")).toContainText(phrase);
    await bubble.getByRole("button", { name: "Close comment" }).press("Enter");
    await expect(bubble).toHaveCount(0);
  },
  [t("制作卡片")]: card,
  "Ask Tutor": tutor("Answer"),
  [t("Payload")]: panel(t("Payload"), t("Close Payload"), async side => { await expect(side.getByRole("textbox", { name: "Ask one question about this text" })).toBeVisible(); assert.deepEqual(requests, [], "opening the summary sends nothing"); }),
};
const pick = found => async phrase => {
  const picker = page.getByRole("dialog", { name: "All boards", exact: true }), round = page.getByRole("dialog", { name: "Round.canvas", exact: true });
  await expect(picker.or(round)).toBeVisible();
  if (await picker.isVisible()) await picker.getByRole("button", { name: /^Round/ }).click();
  await expect.poll(async () => (await board("Round.canvas")).some(node => found(node, phrase))).toBe(true);
  await round.getByRole("button", { name: "Close board", exact: true }).click();
  await expect(round).toHaveCount(0);
};
const pin = skin => phrase => expect(page.locator(`.glass-pin[data-pin="${skin}"]`).filter({ hasText: phrase })).toHaveCount(1);
let headings = 0;
const sent = {
  "Note board": phrase => expect.poll(async () => (await board("ward.canvas")).filter(node => node.text?.includes(phrase)).length).toBe(1),
  "A board you pick": pick((node, phrase) => node.text?.includes(phrase)),
  Heading: async phrase => { headings += 1; await pick(node => node.type === "file" && node.file === "ward.md" && node.subpath === (note.indexOf(phrase) < note.indexOf("## Before") ? "#Ward guide" : "#Before the second dose"))(phrase); assert.equal((await board("Round.canvas")).filter(node => node.type === "file").length, headings); },
  Excerpt: pin("excerpt"),
  Sticker: pin("sticker"),
};
const colours = highlightPresets.map(({ id }) => `Highlight: ${id}`);
const words = [...colours, "Custom highlight colour", "Capture", "Note", "Doubt", "This is wrong", "Comment", t("制作卡片"), "Ask Tutor", t("Payload"), "Send to"];
const misspelled = () => expect.poll(() => page.evaluate(() => Array.from(CSS.highlights.get("omarkie-spelling") ?? [], String)), { message: "the typo is marked" }).toContain("potasium");
const line = ["Cut", "Copy", "Paste", "Select all"];

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");

  // The rows, in the approved order, each once; Send to holds the five places.
  await drag(phrases[0]);
  assert.deepEqual(await rows(), words);
  await row("Send to").click();
  assert.deepEqual(await rows(), [...words, ...Object.keys(sent)]);
  await expect(menu.locator("[data-one-capture] svg.lucide-bookmark-plus")).toHaveCount(1);
  await expect(row("This is wrong").locator("svg.lucide-circle-x")).toHaveCount(1);
  await shot("words-menu");
  await page.keyboard.press("Escape");
  await expect(sendTo).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Every row once by pointer and once by keyboard, then every key.
  const fresh = phrases.values(), next = () => { const { value } = fresh.next(); assert.ok(value, "the note has fresh words left"); return value; };
  for (const way of ["pointer", "keyboard"]) {
    for (const [index, { id }] of highlightPresets.entries()) if (way === "pointer" || index === 0) { const phrase = next(); await ways[way](`Highlight: ${id}`, phrase); await mark(id)(phrase); }
    for (const [name, done] of Object.entries(outcomes)) { const phrase = next(); await ways[way](name, phrase); await done(phrase); }
    for (const [name, done] of Object.entries(sent)) { const phrase = next(); await ways[way](name, phrase, true); await done(phrase); }
  }
  for (const [key, done] of [...highlightPresets.map(({ id }, index) => [String(index + 1), mark(id)]),
    ["n", outcomes.Note], ["d", outcomes.Doubt], ["w", outcomes["This is wrong"]], ["c", card],
    ["a", tutor("Answer")], ["e", tutor("Explain back")], ["q", tutor("Quiz me")], ["p", tutor("Propose edit")]]) {
    const phrase = next(); await shortcut(key, phrase); await done(phrase);
  }
  console.log(`PASS: every row by pointer and keyboard, and all 16 keys, on ${phrases.length} fresh word pairs`);

  // A right click on the selected words: the same menu, the edit line on top. Layers and the plain note each remember
  // rich text or source, and a change to the words leaves Layers, so the two views agree here and also differ.
  const layers = async () => { await page.getByRole("button", { name: t("显示"), exact: true }).click(); await page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true }).click(); };
  const open = page.locator(".app-shell.learning-mode"), source = page.locator(".document-editor:not([hidden]) .cm-content").locator("visible=true");
  // Draw is a view of its own: while it is on, Layers only unticks itself and the note stays in the reading views.
  const leave = async () => {
    const draw = page.locator('.view-words [data-view="draw"]');
    if (await draw.getAttribute("aria-pressed") === "true") await draw.click();
    await expect(draw).toHaveAttribute("aria-pressed", "false");
    if (await open.count()) await layers();
    await expect(open).toHaveCount(0);
  };
  const show = async view => {
    if (await source.count() !== (view === "source" ? 1 : 0)) await page.keyboard.press("ControlOrMeta+/");
    await expect(source).toHaveCount(view === "source" ? 1 : 0);
    await expect(surface()).toBeVisible();
  };
  for (const [reading, plainView] of [["rich", "rich"], ["source", "rich"], ["source", "source"]]) {
    const mode = `${reading} in Layers, ${plainView} outside`;
    const reset = async () => {
      if (!await open.count()) await layers();
      await expect(open).toHaveCount(1);
      await show(reading);
      await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
    };
    await leave();
    await show(plainView);
    const phrase = "patient daily", whole = await text();
    await reset();
    await rightClick(phrase);
    assert.deepEqual(await rows(), [...line, ...words], mode);
    for (const name of line) await expect(row(name)).toBeEnabled();
    await shot(`right-click-${reading}-${plainView}`);
    await clipboard("before copy");
    await row("Copy").click();
    await expect.poll(() => clipboard()).toBe(phrase);
    assert.equal(await selected(), phrase, `${mode}: Copy keeps the words selected`);

    await rightClick(phrase);
    await clipboard("before cut");
    await row("Cut").click();
    await expect.poll(() => clipboard()).toBe(phrase);
    await expect.poll(text).toBe(whole.replace(phrase, ""));
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(text, { message: `${mode}: one undo takes the cut back` }).toBe(whole);

    await reset();
    await clipboard("plasma urea");
    await rightClick(phrase);
    await row("Paste").click();
    await expect.poll(text).toBe(whole.replace(phrase, "plasma urea"));
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(text, { message: `${mode}: one undo takes the paste back` }).toBe(whole);

    await reset();
    await rightClick(phrase);
    await row("Select all").click();
    await expect(menu).toHaveCount(0);
    await clipboard("before select all");
    await page.keyboard.press("ControlOrMeta+c");
    await expect.poll(async () => { const all = await clipboard(); return all.includes("Ward guide") && all.includes("Replace potasium slowly today."); }, { message: `${mode}: Select all takes the whole note` }).toBe(true);

    // A misspelled selected word: suggestions first, then the edit line, then the rows.
    await toMiddle("potasium");
    await misspelled();
    await rightClick("potasium");
    await expect(row("Add to dictionary")).toBeVisible();
    const listed = await rows(), learnt = listed.indexOf("Add to dictionary");
    assert.ok(listed.slice(0, learnt).includes("potassium"), `${mode}: suggestions ${listed.slice(0, learnt)}`);
    assert.deepEqual(listed.slice(learnt + 1), [...line, ...words]);
    await shot(`misspelled-${reading}-${plainView}`);
    await row("potassium").click();
    await expect.poll(text).toBe(whole.replace("potasium", "potassium"));
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(text, { message: `${mode}: one undo takes the suggestion back` }).toBe(whole);
  }
  await show("rich");
  await layers();
  await expect(open).toHaveCount(1);
  await show("rich");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");

  // Anywhere else keeps the menu it had.
  const plain = page.locator(".spelling-menu"), named = () => plain.getByRole("menuitem").allInnerTexts();
  const elsewhere = async (phrase, at) => { await page.mouse.click(at.left + at.width / 2, at.top + at.height / 2, { button: "right" }); await expect(plain, phrase).toBeVisible(); await expect(menus).toHaveCount(1); };
  await drag("patient daily");
  await elsewhere("text beside a selection", await wordsBox("weigh every"));
  assert.deepEqual(await named(), line);
  await page.keyboard.press("Escape");
  await expect(menus).toHaveCount(0);
  // The reading views never offered a replacement for a typo nobody selected: they show the text, not an editor.
  const typo = async () => { await toMiddle("potasium"); await misspelled(); await settle(page); await elsewhere("an unselected typo", await wordsBox("potasium")); };
  await typo();
  await expect.poll(named).toEqual(["Add to dictionary", ...line]);
  await page.keyboard.press("Escape");
  await expect(menus).toHaveCount(0);
  await rich(page).getByRole("img", { name: "Ward map" }).click({ button: "right" });
  await expect(menus, "a picture opens neither text menu").toHaveCount(0);
  await page.keyboard.press("Escape");

  // Inside the window at each edge; a short window scrolls to the last row behind a thin bar.
  const inside = async name => {
    const [box, view] = await Promise.all([menu.boundingBox(), page.evaluate(() => [innerWidth, innerHeight])]);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= view[0] && box.y + box.height <= view[1], `${name}: ${JSON.stringify(box)} in ${view}`);
  };
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight]), { timeout: 30000 }).toEqual([width, height]);
    await settle(page);
  };
  await size(720, 850);
  // Editing closed Layers, and the message that says so stands over the page's lower edge for some seconds: a drag there would end on it.
  await expect(page.locator(".toast")).toHaveCount(0);
  // One line in from the page's edge: a drag right at the edge makes Chromium scroll on, to select what lies past it.
  const place = (phrase, block) => surface().evaluate((root, [phrase, block]) => {
    const node = [...root.querySelectorAll("p,h1")].find(node => node.textContent.includes(phrase)), line = node.offsetHeight;
    node.scrollIntoView({ block });
    root.closest(".rich-scroller").scrollTop += { start: -line, center: 0, end: line }[block];
  }, [phrase, block]);
  for (const [edge, phrase, block] of [["left and top", "Avoid", "start"], ["right", "kills", "center"], ["bottom", "potasium", "end"]]) {
    await place(phrase, block); await settle(page);
    await rightClick(phrase, true);
    await settle(page);
    await inside(edge);
    await page.keyboard.press("Escape");
  }
  await size(1280, 500);
  await rightClick("patient daily");
  await row("Send to").click();
  await settle(page);
  await inside("short window");
  const last = row("Sticker");
  await last.scrollIntoViewIfNeeded();
  const [frame, lowest] = await Promise.all([menu.boundingBox(), last.boundingBox()]);
  assert.ok(lowest.y >= frame.y && lowest.y + lowest.height <= frame.y + frame.height, "the last row scrolls into the menu");
  assert.deepEqual(await menu.evaluate(node => [node.scrollHeight > node.clientHeight, node.offsetWidth - node.clientWidth - 2 * parseFloat(getComputedStyle(node).borderLeftWidth)]), [true, 6], "it scrolls behind a 6px bar");
  await shot("short-window");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await size(1280, 850);

  // With every view off, the selected words keep the plain edit menu.
  await leave();
  await expect(rich(page)).toHaveAttribute("contenteditable", "true");
  const at = await drag("patient daily");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(plain).toBeVisible();
  assert.deepEqual(await named(), line);
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menus).toHaveCount(0);
  await typo();
  await expect.poll(named).toEqual(expect.arrayContaining(["potassium", "Add to dictionary", ...line]));

  assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), note, "the note on disk is the one it started with");
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log("PASS: right click on selected words in rich text and source, edit line and undo, spelling, other places, window edges");
} catch (error) {
  // Closing the app throws what the app logged, which would replace this failure.
  console.error(error);
  await shot("failure").catch(() => {});
  // A failure can leave the note changed, and closing would then wait on the question to save it.
  await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
  throw error;
} finally {
  await closeElectron(app);
}
