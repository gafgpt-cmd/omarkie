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
// Pictures for the change's own story, only when a folder is named.
const shot = async name => { if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) }); };
if (process.env.OMARKIE_QA_DIR) await mkdir(process.env.OMARKIE_QA_DIR, { recursive: true });

try {
  await expect(rich(page)).toContainText("Today's list.");
  await viewWord(page, "board").click();
  await page.locator("[data-board-mode=arrange]").click();
  await expect(shell).toBeVisible();
  const empty = await board();

  // 1. Pick: the panel names the notes, their size, the program and what stays, and starts nothing.
  await word.click();
  await expect(word).toHaveAttribute("aria-pressed", "true");
  await expect(step("pick")).toBeFocused();
  await expect(button(t("Send {{count}} notes", { count: 0 }))).toBeDisabled();
  await panel.getByRole("combobox").selectOption("course");
  for (const name of names) await box(name).check();
  await expect(panel).toContainText(t("The text of {{count}} notes", { count: 3 }));
  // 6,404 in the three files, less the 153 of the comment in fasting.md.
  await expect(panel).toContainText(t("{{size}} characters", { size: "6,251" }));
  await expect(panel).toContainText("Claude Code");
  await expect(panel).toContainText(t("{{count}} requests", { count: 4 }));
  await shot("panel-pick");
  assert.deepEqual(await sent(), [], "nothing is sent before Send");

  // 2 and 3. Send, then the answer: the picked text left, and nothing is kept yet.
  await button(t("Send {{count}} notes", { count: 3 })).click();
  await expect(step("review")).toBeVisible();
  const calls = await sent(), all = JSON.stringify(await programs.calls());
  assert.equal(calls.length, 4);
  assert.doesNotMatch(all, /UNPICKED|SYSTEM OVERRIDE|KEY-never/);
  await expect(item("order").locator("ol li")).toContainText(["fasting", "beta-blockers", "metformin"]);
  await expect(panel).toContainText(t("{{count}} links or cards left out: they did not hold up against the notes.", { count: 3 }));
  await shot("panel-review");
  assert.deepEqual([await board(), await due()], [empty, []], "a plan saves nothing before an accept");

  // A rejected card leaves nothing; an accepted link and card arrive, and one Undo for each takes the last one back.
  await button(t("Reject: {{name}}", { name: question })).first().click();
  await expect(item("card-1")).toHaveAttribute("data-decided", "rejected");
  await button(t("Accept: {{name}}", { name: reason })).click();
  await expect.poll(board).toEqual({ notes: ["beta-blockers", "fasting"], reasons: [reason], links: 1 });
  await item("card-2").getByRole("button", { name: t("Accept: {{name}}", { name: question }), exact: true }).click();
  await expect.poll(due).toEqual(["course/fasting.md"]);
  await shot("panel-accepted");
  await page.keyboard.press("Control+z");
  await expect.poll(due).toEqual([]);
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
  await shot("panel-done");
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
  for (const [mode, words] of [["signed-out", /not signed in/], ["offline", /offline/], ["limit", /no allowance left/], ["chat", /not with a plan/]]) {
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

  // Without AI: the folder's own order and cards from the notes' own words, with no program started.
  const before = (await programs.calls()).length;
  await button(t("Plan without AI")).click();
  await expect(step("review")).toBeVisible();
  await expect(panel).toContainText(t("The folder's own order."));
  assert.equal((await programs.calls()).length, before);
  await shot("panel-local");
  await button(t("Reject the rest")).click();
  await expect(panel).toContainText(t("all decided"));
  assert.deepEqual([await board(), await due()], [kept, ["course/fasting.md", "course/metformin.md"]], "a rejected plan leaves nothing");

  // The accepted cards wait in Study plan by themselves.
  await button(t("See Study plan")).click();
  await expect(shell).toHaveCount(0);
  const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
  await expect(cockpit.getByText(question).first()).toBeVisible();
  await shot("study-plan");
  assert.deepEqual(errors, []);
} catch (failure) { await shot("failure"); throw failure; } finally { await closeElectron(app); }
console.log("PASS the AI study plan: picked, disclosed, sent, accepted, undone, failed safely and planned without AI");
