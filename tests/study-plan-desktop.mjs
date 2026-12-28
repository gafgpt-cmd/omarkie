// The AI study plan on the board, from the feature's own request: pick notes, see what leaves and to whom, Send, then
// accept or reject each piece. One Undo takes back the last accept with its cards, a rejected piece leaves nothing, and a
// failed or cancelled Send loses nothing. Stand-in programs write down everything they are given.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { allOpen, noteOf } from "../shared/board-notes.mjs";
import { canvasEdges, canvasNodes, parseCanvas } from "../shared/json-canvas.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, resize, rich } from "./fold-desktop.mjs";
import { viewWord } from "./shell-views.mjs";
import { installStandIns } from "./study-plan-stand-in.mjs";

const fixture = name => readFile(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const course = { "beta-blockers.md": await fixture("04-beta-blockers"), "fasting.md": await fixture("14-prompt-injection"), "metformin.md": await fixture("07-metformina-erc") };
const names = Object.keys(course).map(file => file.slice(0, -3)), reason = "Both open a guide", question = "What comes first?";
let programs;
process.env.ANTHROPIC_API_KEY = "KEY-never-passed-on";
const { app, page, t, errors, folder } = await launch("en", { "start.md": "# Start\n\nToday's list.\n" }, { prepare: async (home, vault) => {
  const bin = path.join(home, "bin");
  programs = await installStandIns(bin, ["claude", "codex"]);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  await mkdir(path.join(vault, "course"));
  for (const [file, text] of Object.entries(course)) await writeFile(path.join(vault, "course", file), text, "utf8");
  // A folder longer than the panel, with two notes of one name.
  await mkdir(path.join(vault, "ward", "night"), { recursive: true });
  for (let bed = 1; bed <= 16; bed++) await writeFile(path.join(vault, "ward", `round ${bed}.md`), course["beta-blockers.md"], "utf8");
  for (const place of ["ward", "ward/night"]) await writeFile(path.join(vault, place, "fasting.md"), course["fasting.md"], "utf8");
  await writeFile(path.join(vault, "course", "private.md"), "# Never picked\n\nUNPICKED words stay on this computer.\n", "utf8");
} });
const shell = page.locator(".canvas-shell"), panel = shell.getByRole("complementary", { name: t("AI study plan"), exact: true });
const button = name => panel.getByRole("button", { name, exact: true }), box = name => panel.getByRole("checkbox", { name, exact: true });
const step = number => panel.locator(`[data-plan-step="${number}"]`), item = id => panel.locator(`[data-plan-item="${id}"]`);
const word = shell.locator("[data-board-tool=plan]"), sent = async () => (await programs.calls()).filter(call => call.stdin);
const due = () => page.evaluate(() => window.desktop.glass({ action: "srs-due" }).then(reply => reply.value.due.map(card => card.note).sort()));
const board = async () => {
  const text = await readFile(path.join(folder, "start.canvas"), "utf8").catch(() => null);
  const canvas = text ? parseCanvas(text).canvas : { nodes: [], edges: [] }, edges = canvasEdges(allOpen(canvas));
  return { notes: canvasNodes(canvas).flatMap(node => noteOf(node)?.startsWith("course/") ? noteOf(node).slice(7, -3) : []).sort(), reasons: edges.flatMap(edge => edge.label ?? []), links: edges.length };
};
// The notes an accept brought in stand whole beside the panel, not behind it.
const inView = count => expect.poll(async () => {
  const canvas = parseCanvas(await readFile(path.join(folder, "start.canvas"), "utf8")).canvas, edge = (await panel.boundingBox()).x, area = await shell.boundingBox();
  const boxes = await Promise.all(canvasNodes(canvas).filter(node => noteOf(node)?.startsWith("course/")).map(node => shell.locator(`.react-flow__node[data-id="${node.id}"]`).boundingBox()));
  return boxes.filter(box => box && box.x >= area.x && box.x + box.width <= edge && box.y >= area.y && box.y + box.height <= area.y + area.height).length;
}).toBe(count);
// Pictures for the change's own story, only when a folder is named.
const shot = async name => { if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) }); };
if (process.env.OMARKIE_QA_DIR) await mkdir(process.env.OMARKIE_QA_DIR, { recursive: true });

try {
  await expect(rich(page)).toContainText("Today's list.");
  await page.evaluate(() => localStorage.setItem("omarkie-autosave", "false"));
  await page.reload();
  // Edits still unsaved when their note is picked.
  await rich(page).getByText("Today's list.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Read beta blockers.");
  await viewWord(page, "board").click();
  await page.locator("[data-board-mode=arrange]").click();
  await expect(shell).toBeVisible();
  const empty = await board();

  // 1. Pick: the panel names the notes, their size, the program and what stays, and starts nothing.
  await word.click();
  await expect(word).toHaveAttribute("aria-pressed", "true");
  await expect(step("pick")).toBeFocused();
  await expect(button(t("Send {{count}} notes", { count: 0 }))).toBeDisabled();
  await box("start").check();
  // The count ends once the disk has confirmed the save, which a busy disk can hold for several seconds.
  await expect(panel.locator("dl")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  assert.match(await readFile(path.join(folder, "start.md"), "utf8"), /Today's list\. Read beta blockers\./, "the plan reads a note's newest words");
  await panel.getByRole("combobox").selectOption("course");
  for (const name of names) await box(name).check();
  await expect(panel).toContainText(t("The text of {{count}} notes", { count: 3 }));
  // 6,404 in the three files, less the 153 of the comment in fasting.md.
  await expect(panel).toContainText(t("{{size}} characters", { size: "6,251" }));
  await expect(panel).toContainText("Claude Code");
  await expect(panel).toContainText(t("{{count}} requests", { count: 4 }));
  // The app's own scan of the folder changes nothing about the picks, so Send stays ready through it.
  await panel.evaluate(root => { window.recounts = 0; new MutationObserver(() => window.recounts++).observe(root.querySelector("dl"), { attributes: true, attributeFilter: ["aria-busy"] }); });
  await writeFile(path.join(folder, "later.md"), "# Later\n", "utf8");
  await expect(page.locator("body")).toContainText("later.md", { timeout: 15_000 });
  assert.equal(await page.evaluate(() => window.recounts), 0, "a folder scan does not count again");
  await shot("panel-pick");
  assert.deepEqual(await sent(), [], "nothing is sent before Send");

  // 2 and 3. Send, then the answer: the picked text left, and nothing is kept yet.
  await button(t("Send {{count}} notes", { count: 3 })).click();
  await expect(step("review")).toBeVisible();
  const calls = await sent(), all = JSON.stringify(await programs.calls());
  assert.equal(calls.length, 4);
  assert.doesNotMatch(all, /UNPICKED|SYSTEM OVERRIDE|KEY-never/);
  await expect(item("order").locator("ol li")).toContainText(["fasting", "beta-blockers", "metformin"]);
  await expect(panel).toContainText(t("{{count}} links or cards left out: they did not hold up against the notes.", { count: 4 }));
  await shot("panel-review");
  assert.deepEqual([await board(), await due()], [empty, []], "a plan saves nothing before an accept");

  // A rejected card leaves nothing; an accepted link and card arrive, and one Undo for each takes the last one back.
  await button(t("Reject: {{name}}", { name: question })).first().click();
  await expect(item("card-1")).toHaveAttribute("data-decided", "rejected");
  await button(t("Accept: {{name}}", { name: reason })).click();
  await expect.poll(board).toEqual({ notes: ["beta-blockers", "fasting"], reasons: [reason], links: 1 });
  await expect(panel).toContainText(t("Linked on the board."));
  await inView(2);
  await shot("panel-linked");
  await item("card-2").getByRole("button", { name: t("Accept: {{name}}", { name: question }), exact: true }).click();
  await expect.poll(due).toEqual(["course/fasting.md"]);
  await expect(panel).toContainText(t("The card is in Study plan, due now."));
  await shot("panel-accepted");
  await page.keyboard.press("Control+z");
  await expect.poll(due).toEqual([]);
  await expect(panel).not.toContainText(t("The card is in Study plan, due now."));
  await expect(item("card-2")).not.toHaveAttribute("data-decided", /./);
  await expect(item("link-1")).toHaveAttribute("data-decided", "accepted");
  await page.keyboard.press("Control+z");
  await expect.poll(board).toEqual({ notes: [], reasons: [], links: 0 });
  await expect(item("link-1")).not.toHaveAttribute("data-decided", /./);
  await page.keyboard.press("Control+Shift+z");
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(due).toEqual(["course/fasting.md"]);

  // Accept all is one step: chain, links and cards go back together, with the panel closed too.
  await button(t("Accept all")).click();
  await expect.poll(due).toEqual(["course/fasting.md", "course/metformin.md"]);
  await expect.poll(board).toEqual({ notes: names, reasons: [reason], links: 3 });
  await expect(panel).toContainText(t("all decided"));
  await expect(panel).toContainText(t("All accepted. One Undo takes it back."));
  await inView(3);
  await shot("panel-done");
  // The board's tools wrap in a narrow window, and the panel still stands clear of them.
  await resize(app, page, 700);
  await expect.poll(async () => {
    const [top, bottom, own] = await Promise.all([shell.locator(".canvas-toolbar.top"), shell.locator(".canvas-powers"), panel].map(part => part.boundingBox()));
    return own.y >= top.y + top.height && own.y + own.height <= bottom.y && own.height >= 400;
  }).toBe(true);
  await shot("panel-narrow");
  await resize(app, page, 1440);
  await button(t("Close AI study plan")).click();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect.poll(due).toEqual(["course/fasting.md"]);
  await expect.poll(board).toEqual({ notes: ["beta-blockers", "fasting"], reasons: [reason], links: 1 });
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(due).toEqual(["course/fasting.md", "course/metformin.md"]);
  await expect.poll(board).toEqual({ notes: names, reasons: [reason], links: 3 });

  // Every failure says what happened and keeps the picks, the board and the cards.
  await word.click();
  await panel.getByRole("combobox").selectOption("course");
  await box("fasting").check();
  const kept = await board(), send = button(t("Send {{count}} notes", { count: 1 }));
  for (const [mode, words] of [["signed-out", /not signed in/], ["offline", /offline/], ["limit", /no allowance left.*resets Jan 1/], ["chat", /not with a plan/]]) {
    await programs.setMode(mode);
    await send.click();
    await expect(panel.getByRole("alert")).toContainText(words);
    await expect(box("fasting")).toBeChecked();
    if (mode === "offline") await shot("panel-offline");
  }
  await programs.setMode("hang");
  await send.click();
  await expect(step("read")).toBeVisible();
  await expect(panel).toContainText(t("reading"));
  await shot("panel-reading");
  await button(t("Cancel")).click();
  await expect(panel.getByRole("alert")).toContainText("Cancelled");
  await expect(send).toBeEnabled();
  assert.deepEqual([await board(), await due()], [kept, ["course/fasting.md", "course/metformin.md"]]);

  // A long folder scrolls in its own list: what leaves, to whom and the line about patients stay above Send.
  await programs.setMode("ok");
  await panel.getByRole("combobox").selectOption("ward");
  await box(t("Whole folder")).check();
  await expect(panel).toContainText(t("The text of {{count}} notes", { count: 18 }));
  await expect(panel.locator("dl")).toHaveAttribute("aria-busy", "false");
  for (const width of [1440, 700]) {
    await resize(app, page, width);
    for (const words of [t("Sent"), t("Stays here"), t("Do not send notes that name patients.")]) await expect(panel.getByText(words, { exact: true })).toBeInViewport({ ratio: 1 });
    await shot(`panel-long-${width}`);
  }
  await resize(app, page, 1440);
  await expect(box("fasting night")).toBeChecked();
  // Send pressed while the plan without AI is still being made starts no program.
  const quiet = (await programs.calls()).length;
  assert.equal(await page.evaluate(async ([local, send]) => {
    const find = name => [...document.querySelectorAll(".ai-plan footer button")].find(item => item.textContent === name), next = find(send);
    find(local).click();
    await new Promise(done => setTimeout(done, 0));
    const shut = next.disabled;
    next.click();
    return shut;
  }, [t("Plan without AI"), t("Send {{count}} notes", { count: 18 })]), true);
  await expect(step("review")).toBeVisible();
  await expect(panel).toContainText(t("The folder's own order."));
  await expect(item("order").getByText("fasting (ward)", { exact: true })).toBeVisible();
  await expect(item("order").getByText("fasting (ward/night)", { exact: true })).toBeAttached();
  assert.equal((await programs.calls()).length, quiet);
  await button(t("Reject the rest")).click();
  await button(t("Plan again")).click();
  await panel.getByRole("combobox").selectOption("course");
  await box("fasting").check();

  // Without AI: the folder's own order and cards from the notes' own words, with no program started.
  const before = (await programs.calls()).length;
  await button(t("Plan without AI")).click();
  await expect(step("review")).toBeVisible();
  await expect(panel).toContainText(t("The folder's own order."));
  assert.equal((await programs.calls()).length, before);
  await shot("panel-local");
  // A card whose words left the note since is refused where the reader is looking, far down the list.
  const changed = path.join(folder, "course", "fasting.md"), words = await readFile(changed, "utf8");
  await writeFile(changed, "# Fasting\n", "utf8");
  const last = panel.getByRole("button", { name: /^Accept: / }).last();
  await last.click();
  await expect(panel.getByRole("alert")).toContainText(/is no longer in/);
  await expect(panel.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  assert.deepEqual([await board(), await due()], [kept, ["course/fasting.md", "course/metformin.md"]], "a refused card leaves nothing");
  await shot("panel-refused");
  await writeFile(changed, words, "utf8");
  await button(t("Reject the rest")).click();
  await expect(panel).toContainText(t("The rest is rejected and leaves nothing behind."));
  assert.deepEqual([await board(), await due()], [kept, ["course/fasting.md", "course/metformin.md"]], "a rejected plan leaves nothing");

  // The accepted cards wait in Study plan by themselves.
  await button(t("See Study plan")).click();
  await expect(shell).toHaveCount(0);
  const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
  await expect(cockpit.getByText(question).first()).toBeVisible();
  await expect(cockpit).toContainText(t("{{note}}, new from the AI study plan", { note: "course/fasting.md" }));
  await shot("study-plan");
  assert.deepEqual(errors, []);
} catch (failure) { await shot("failure"); throw failure; } finally { await closeElectron(app); }
console.log("PASS the AI study plan: picked, disclosed, sent, accepted, undone, failed safely and planned without AI");
