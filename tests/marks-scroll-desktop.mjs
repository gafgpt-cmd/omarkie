// Guards where a much-marked note stands: with Study or Layers on, no mark, pin, card or picture moves the page under the reader.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import sharp from "sharp";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, rich, settle } from "./fold-desktop.mjs";
import { closeView, openView } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const topics = ["furosemide", "creatinine", "heparin", "magnesium", "noradrenaline", "ketamine", "lactate", "metformin", "dexamethasone", "enteral feeding", "prone position", "potassium", "shoulder block", "contrast imaging", "wound closure", "sepsis bundle"];
const sentence = (topic, index) => `Point ${index + 1} on ${topic}: read the chart first, then check the dose twice, and write down what changed since the last round so the next shift can follow the plan without asking again.`;
const paragraphs = topics.map(sentence);
const note = `# Ward guide\n\n${paragraphs.slice(0, 5).join("\n\n")}\n\n![Ward map](map.png)\n\n## Before the second dose\n\n${paragraphs.slice(5).join("\n\n")}\n`;
const { app, page, errors } = await launch("en", { "ward.md": note }, { async prepare(home, folder) {
  await writeFile(path.join(folder, "map.png"), await sharp({ create: { width: 640, height: 360, channels: 3, background: "#8aa" } }).png().toBuffer());
} });
const shot = async name => { if (process.env.OMARKIE_QA_DIR) { await settle(page); await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) }); } };

try {
  const menu = page.locator(".layers-selection");
  const box = phrase => rich(page).evaluate((root, phrase) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(phrase);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + phrase.length);
      const { left, right, top, height } = range.getBoundingClientRect();
      return { left, right, y: top + height / 2 };
    }
    throw new Error(`no ${phrase}`);
  }, phrase);
  async function select(phrase) {
    await rich(page).evaluate((root, phrase) => [...root.querySelectorAll("p")].find(p => p.textContent.includes(phrase)).scrollIntoView({ block: "center" }), phrase);
    await settle(page);
    const { left, right, y } = await box(phrase);
    await page.mouse.move(left + 0.5, y);
    await page.mouse.down();
    await page.mouse.move(right - 0.5, y, { steps: 6 });
    await page.mouse.up();
    await expect(menu).toBeVisible();
  }
  const stored = type => page.evaluate(async type => (await window.desktop.readingStore("ward.md", { action: "list", types: [type] })).value.filter(item => !item.deleted).length, type);

  await openView(page, "draw");
  await openView(page, "layers");
  await openView(page, "study");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
  // Many marks, two pinned notes, an excerpt and a sticker, all made as a reader makes them.
  for (const [index, topic] of topics.entries()) { await select(`Point ${index + 1} on ${topic}`); await page.keyboard.press(String(index % 5 + 1)); await expect(menu).toHaveCount(0); }
  await expect.poll(() => stored("mark")).toBe(topics.length);
  for (const [index, words] of [[2, "Ask at the round"], [8, "Read the trial again"]]) {
    await select(`Point ${index + 1} on ${topics[index]}: read the chart`);
    await page.keyboard.press("n");
    await menu.getByRole("textbox", { name: "Note", exact: true }).fill(words);
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
  }
  for (const [skin, name, index] of [["excerpt", "Excerpt", 4], ["sticker", "Sticker", 10]]) {
    await select(`Point ${index + 1} on ${topics[index]}: read the chart first`);
    await menu.getByRole("button", { name: "Send to" }).click();
    await menu.getByRole("menuitem", { name, exact: true }).click();
    await expect(page.locator(`.glass-pin[data-pin="${skin}"]`)).toHaveCount(1);
  }
  await shot("marked");

  const scroller = page.locator(".document-editor:not([hidden]) .rich-scroller");
  const stands = () => scroller.evaluate(element => Math.round(element.scrollTop));
  // Every place the page takes in half a second, frame by frame: one place when nothing moves it.
  const held = () => scroller.evaluate(element => new Promise(resolve => {
    const seen = new Set(), started = performance.now();
    const look = () => { seen.add(Math.round(element.scrollTop)); if (performance.now() - started < 500) requestAnimationFrame(look); else resolve([...seen]); };
    look();
  }));
  for (const [name, on, off] of [["Study", ["study"], ["draw", "layers"]], ["Layers", ["layers"], ["draw", "study"]], ["Layers and Study", ["layers", "study"], ["draw"]], ["every view", ["draw", "layers", "study"], []]]) {
    for (const id of on) await openView(page, id);
    for (const id of off) await closeView(page, id);
    await settle(page);
    // A press on the scroll bar or a key puts the page there in one go.
    for (const share of [0.25, 0.5, 0.9]) {
      const put = await scroller.evaluate((element, share) => { element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) * share); return Math.round(element.scrollTop); }, share);
      assert.ok(put > 0, "the note is longer than the window");
      assert.deepEqual(await held(), [put], `${name}: the page stays where it was put, ${share * 100}% down`);
    }
    const area = await scroller.boundingBox();
    await page.mouse.move(area.x + 30, area.y + area.height / 2);
    await page.mouse.wheel(0, -100_000);
    await expect.poll(stands).toBe(0);
    for (let at = 0; ;) {
      const end = await scroller.evaluate(element => Math.round(element.scrollHeight - element.clientHeight));
      if (at >= end - 1) break;
      const next = Math.min(at + 640, end);
      await page.mouse.wheel(0, 640);
      await expect.poll(stands, { message: `${name}: the wheel moves the page from ${at} by one turn`, timeout: 10_000 }).toBe(next);
      assert.deepEqual(await held(), [next], `${name}: the page stays where the wheel left it, at ${next} of ${end}`);
      at = next;
    }
  }
  await shot("end");
  assert.deepEqual(errors, []);
  console.log("PASS: a note full of marks, notes, cards and a picture stays where it was scrolled, in Study, in Layers and with every view on");
} finally {
  await closeElectron(app);
}
