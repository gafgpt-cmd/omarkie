import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect } from "playwright/test";
import axe from "axe-core";
import { command, emitRegression, estudioServer, fixtureTime, glass, launchBench, launches, learning, openFold, rich, selectWords, sidebar, stop, syntheticAgent } from "./bench-ui.mjs";
import { appReady } from "./app-readiness.mjs";
import visualRuntime from "./visual-runtime.json" with { type: "json" };

const exact = name => ({ name, exact: true });
// Stability check: a pixel-compared journey runs twice, each from a fresh launch, and launchBench fails any view of the
// second launch that differs from the first. Each test is named after its flow.
const twice = async (info, journey) => {
  for (let launch = 0; launch < launches(info.title); launch++) await journey();
};
// A new card opens with its title field focused: the reader names it on the card.
const nameCard = async (page, title) => {
  const name = page.locator("[data-card-title-edit]:focus");
  await expect(name).toBeVisible({ timeout: 20_000 });
  await name.fill(title);
  await name.press("Enter");
};
const escape = async (page, selector) => { await page.keyboard.press("Escape"); await expect(page.locator(selector)).toHaveCount(0); };
// OM-161: record, attach and Timeline tools sit in the Media menu under their old tool ids.
const MEDIA = new Set(["voice", "memo", "lecture", "timeline"]);
const pickTool = async (page, tool) => {
  if (!MEDIA.has(tool)) return page.locator(`[data-glass-tool="${tool}"]`).click();
  await page.locator("[data-glass-media]").click();
  await page.locator(`[data-glass-media-menu] [data-glass-tool="${tool}"]`).click();
};
// Under 821 px the rail is a closed drawer and Review sits in the Layers chips, collapsed until a person opens them.
const layers = async (page, expanded) => {
  const toggle = page.locator(".study-chips-toggle");
  if (await toggle.isVisible() && await toggle.getAttribute("aria-expanded") !== String(expanded)) await toggle.click();
};

test("shell", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "shell");
  try {
    await capture("rich");
    const menus = ["app", "file", "edit", "paragraph", "table", "format", "display", "help"];
    await expect(page.locator(".menu-bar-item > button")).toHaveCount(menus.length);
    for (const [index, name] of menus.entries()) {
      await page.locator(".menu-bar-item > button").nth(index).click();
      await expect(page.locator(".menu-bar-panel")).toBeVisible();
      await capture(`menu-${name}`);
      await escape(page, ".menu-bar-panel");
    }
    for (const [key, name] of [["1", "outline"], ["2", "files"], ["3", "file-tree"]]) {
      await page.keyboard.press(`Control+Shift+${key}`);
      await sidebar(page);
      await capture(name);
    }
    await page.keyboard.press("Control+Shift+2");
    await sidebar(page);
    const row = page.locator(".sidebar .file-select").filter({ hasText: "canal" }).first();
    await row.focus();
    await row.press("Shift+F10");
    await expect(page.locator(".file-context-menu")).toBeVisible();
    await capture("file-context");
    await escape(page, ".file-context-menu");
    await expect(row).toBeFocused();
    await page.locator(".sidebar-switcher").click();
    await capture("sidebar-switcher");
    await escape(page, ".sidebar-switcher-menu");
    await page.locator(".menu-bar > .menu-bar-item > button").first().click();
    await capture("more-actions");
    await escape(page, ".menu-bar-panel");
    // Under 760 px the open sidebar overlays the text (by design), so focus the editor instead of clicking under it.
    await rich(page).focus();
    await page.keyboard.press("Control+f");
    await page.locator(".rich-search input").first().fill("gate");
    await capture("rich-find");
    await escape(page, ".rich-search");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".document-editor:not([hidden]) .cm-content")).toBeVisible();
    await capture("source");
    await page.locator(".document-editor:not([hidden]) .cm-content").focus();
    await page.keyboard.press("Control+f");
    await page.locator(".cm-search .cm-textfield").first().fill("gate");
    await capture("source-find");
    await escape(page, ".cm-search");
    await page.keyboard.press("Control+/");
    for (const [action, name] of [["preferences", "preferences"], ["about", "about"], ["statistics", "statistics"],
      ["global-search", "global-search"], ["encoding", "encoding"], ["table", "table-insert"],
      ["footnote", "footnote-insert"], ["plugins", "plugins"], ["document-tools", "document-tools"]]) {
      await rich(page).focus();
      await command(page, t, action);
      await expect(page.getByRole("dialog")).toBeVisible();
      if (action === "about") await expect(page.locator(".about-details"), "About must show the harness-pinned version, not package.json")
        .toContainText(`${visualRuntime.aboutVersion} (dev)`);
      await capture(name);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await command(page, t, "document-tools");
    const tools = page.getByRole("dialog", exact(t("文档工具")));
    for (const tab of ["references", "backlinks", "okf", "writing", "checks"]) {
      await tools.locator(`[data-tab="${tab}"]`).click();
      await expect(tools.locator(`[data-tab="${tab}"]`)).toHaveAttribute("aria-pressed", "true");
      await capture(`tools-${tab}`);
    }
    await tools.getByRole("button", exact(t("知识库图谱"))).click();
    await tools.getByRole("button", exact(t("刷新知识库索引"))).click();
    await expect(tools.getByRole("group", exact(t("知识库图谱")))).toBeVisible();
    await capture("vault-graph");
    await page.keyboard.press("Escape");
    await command(page, t, "clean-converted");
    await expect(page.locator(".clean-layer-scroll")).toBeVisible();
    await capture("clean-preview");
    await escape(page, ".clean-layer-scroll");
    await learning(page, t);
    await capture("learning");
    await selectWords(page, rich(page).locator("p").filter({ hasText: "Noble gas" }));
    await expect(page.locator(".layers-selection")).toBeVisible();
    await capture("learning-selection");
    await page.keyboard.press("Escape");
  } finally { await close(); }
}));

test("glass", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "glass");
  try {
    await glass(page, t);
    await capture("surface");
    const sticky = page.locator('.glass-note[data-magnet="sticky"]');
    await sticky.press("Enter");
    await sticky.locator("textarea").fill("Check both gate directions before moving the vessel.");
    await capture("sticky-edit");
    await page.keyboard.press("Escape");
    await sticky.getByRole("button", exact(t("Fold note"))).click();
    await expect(sticky).toHaveAttribute("data-folded", "true");
    await capture("sticky-folded");
    await sticky.getByRole("button", exact(t("Unfold note"))).click();
    await capture("sticky-unfolded");
    await sticky.locator("[data-glass-merge]").click();
    await expect(page.locator("[data-glass-merge-dialog]")).toBeVisible();
    await capture("sticky-merge-preview");
    await page.locator("[data-glass-merge-cancel]").first().click();
    await sticky.focus();
    await page.locator("[data-glass-xray-open]").click();
    await expect(page.locator("[data-glass-xray]")).toBeVisible();
    await capture("sticky-xray");
    await escape(page, "[data-glass-xray]");
    await sticky.press("Delete");
    await expect(sticky).toHaveCount(0);
    await page.locator("[data-glass-trash]").click();
    await capture("trash");
    await page.locator('[data-glass-restore="sticky"]').click();
    await escape(page, ".glass-trash");
    await expect(sticky).toBeVisible();
    await capture("restored");
    for (const [tool, view, palette] of [["ink", "pen", "[data-ink-palette]"], ["highlighter", "highlighter", "[data-ink-palette]"],
      ["eraser", "eraser", "[data-ink-palette]"], ["sticker", "sticker", '[data-glass-palette="sticker"]'],
      ["arrow", "arrow", '[data-glass-palette="arrow"]'], ["grid", "grid", '[data-glass-palette="grid"]'],
      ["extra-page", "extra-page", '[data-glass-palette="extra-page"]'], ["cutout", "cutout", '[data-glass-palette="cutout"]'],
      ["trace", "trace", '[data-glass-palette="trace"]'], ["measure", "measure", '[data-glass-palette="measure"]'],
      ["voice", "voice", '[data-voice-palette="voice"]'], ["memo", "memo", '[data-voice-palette="memo"]'],
      ["lecture", "lecture", '[data-voice-palette="lecture"]']]) {
      if (tool === "grid") await page.locator("[data-glass-grid]").click(); else await pickTool(page, tool);
      await expect(page.locator(palette)).toBeVisible();
      await capture(view);
      await page.locator('[data-glass-tool="select"]').click();
    }
    await page.locator("[data-glass-compare]").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await capture("compare-dialog");
    await page.keyboard.press("Escape");
    await page.locator('[data-glass-tool="card"]').press("Enter");
    const dialog = page.getByRole("dialog", exact(t("New card")));
    for (const [kind, view] of [["static", "section"], ["ai", "ai"], ["menu", "menu"], ["calc", "calc"], ["flow", "flow"], ["prompt", "prompt"]]) {
      await dialog.locator(`[data-card-new-kind="${kind}"]`).click();
      await capture(`new-card-${view}`);
    }
    await page.keyboard.press("Escape");
    const card = page.locator('.glass-card[data-card="card"]');
    await card.locator("[data-card-pill]").click();
    await expect(card.locator("[data-card-panel]")).toBeVisible();
    await capture("card-open");
    await card.press("Escape");
    await expect(card).toHaveAttribute("data-folded", "true");
    await capture("card-folded");
    const clip = page.locator('.glass-clip[data-magnet="clip"]');
    await clip.locator("[data-clip-pill]").click();
    await expect(clip.locator("[data-clip-fold]")).toBeVisible();
    await capture("clip-open");
    await clip.locator("[data-clip-fold]").click();
    await capture("clip-folded");
    await page.locator("[data-glass-ask-here]").click();
    await expect(page.locator("[data-bubble-panel]")).toBeVisible();
    await capture("ask-bubble");
    await page.keyboard.press("Escape");
    await page.locator("[data-exam-toggle]").click();
    await expect(page.locator("[data-exam-panel]")).toBeVisible();
    await capture("exam");
    await escape(page, "[data-exam-panel]");
    await page.locator("[data-glass-scrub-open]").click();
    await expect(page.locator('[data-glass-scrub][role="dialog"]')).toBeVisible();
    await page.locator("[data-glass-scrub-range]").press("Home");
    await capture("time-scrub");
    await page.locator("[data-glass-scrub-now]").click();
    await sidebar(page);
    const layer = page.locator('.sidebar [data-glass-layer-row="notes"]');
    await expect(layer).toBeVisible();
    await capture("layers");
    await layer.locator(".glass-layer-eye").click();
    await expect(sticky).toBeHidden();
    await capture("layer-hidden");
    await layer.locator(".glass-layer-eye").click();
    await layer.locator(".glass-layer-lock").click();
    await expect(layer.locator(".glass-layer-lock")).toHaveAttribute("aria-pressed", "true");
    await capture("layer-locked");
    await layer.locator(".glass-layer-lock").click();
    await layer.getByRole("slider").press("Home");
    await layer.getByRole("slider").press("ArrowRight");
    await capture("layer-opacity");
  } finally { await close(); }
}));

test("fold", async ({}, info) => twice(info, async () => {
  const { page, t, line, capture, close } = await launchBench(info, "fold");
  try {
    await glass(page, t);
    await openFold(page, t);
    for (const [name, key] of [["full", "1"], ["brief", "2"], ["key", "3"], ["takeaway", "4"]]) {
      await stop(page, name, key);
      if (name === "full") {
        await page.locator(`.fold-unit[data-line="${line}"]`).hover();
        await expect(page.locator(".fold-grip")).toBeVisible();
      }
      await capture(name);
      if (name === "full") {
        const trigger = page.locator('.fold-deck[data-action="deck"]').filter({ visible: true }).first();
        const popup = page.locator('.fold-deck-pop[role="dialog"]'), bar = page.getByRole("slider", exact(t("Fold level")));
        await trigger.focus(); await trigger.press("Enter");
        await expect(popup).toBeVisible();
        await capture("deck-trigger");
        await bar.focus();
        await expect.soft(popup, "Leaving the deck trigger closes its popup before entering it").toHaveCount(0);
        const triggerLeft = await popup.count();
        emitRegression("fold-deck-focusout-trigger", triggerLeft === 0, JSON.stringify({ actualOpenPopovers: triggerLeft, required: 0 }));
        if (triggerLeft) await bar.press("Escape");
        await capture("deck-trigger-focusout");
        await trigger.focus(); await trigger.press("Enter");
        await popup.getByRole("button").first().focus();
        await expect(popup).toBeVisible();
        await popup.getByRole("button").nth(1).focus();
        await expect(popup).toBeVisible();
        await capture("deck-inside");
        await bar.focus();
        await expect.soft(popup, "Leaving the actual deck popup closes it").toHaveCount(0);
        const popupLeft = await popup.count();
        emitRegression("fold-deck-focusout-popup", popupLeft === 0, JSON.stringify({ actualOpenPopovers: popupLeft, required: 0 }));
        if (popupLeft) await bar.press("Escape");
        await capture("deck-popup-focusout");
      }
    }
    await stop(page, "topic", "5");
    await capture("topic-cards");
    await page.getByRole("radio", exact(t("Map"))).press("Space");
    await expect(page.getByRole("tree", exact(t("Topic map")))).toBeVisible();
    await capture("topic-map");
    await page.getByRole("tree", exact(t("Topic map"))).getByRole("treeitem").first().press("Enter");
    await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "key");
    await capture("topic-return");
    const unit = page.locator(`.fold-unit[data-line="${line}"]`);
    await unit.press("Enter");
    await expect(page.getByRole("group", exact(t("Evidence")))).toBeVisible();
    await capture("evidence");
    await page.locator(".fold-peek-open").first().click();
    await expect(page.getByRole("group", exact(t("Why this line?")))).toBeVisible();
    await capture("why-line");
    for (let step = 0; step < 3 && await page.locator(".fold-peek-card").count(); step++) await unit.press("Escape");
    await expect(page.locator(".fold-peek-card")).toHaveCount(0);
    const keeps = page.getByRole("group", exact(t("What the fold keeps")));
    const adjust = keeps.getByRole("button", exact(t("Adjust")));
    if (await adjust.getAttribute("aria-expanded") !== "true") await adjust.click();
    await capture("keeps-open");
    const choice = keeps.getByRole("checkbox").first();
    const checked = await choice.isChecked();
    await choice.setChecked(!checked);
    await capture("keeps-changed");
    await choice.setChecked(checked);
    await adjust.press("Escape");
    await page.getByRole("button", exact(t("How it grew"))).click();
    const history = page.getByRole("group", exact(t("How it grew")));
    await expect(history.getByRole("slider", exact(t("Fold history")))).toBeVisible();
    await history.getByRole("slider", exact(t("Fold history"))).press("Home");
    await capture("growth-first");
    await history.getByRole("slider", exact(t("Fold history"))).press("ArrowRight");
    await capture("growth-next");
    await history.getByRole("button", exact(t("Back to now"))).click();
    await expect(history).toHaveCount(0);
    await unit.press("d");
    await expect(page.getByRole("menu", exact(t("Send line to")))).toBeVisible();
    await capture("send-menu");
    await page.locator('[data-fold-target="tray"], [data-fold-target="sheet"], [data-fold-target="page"]').first().click();
    await expect(page.locator(".fold-sent")).toBeVisible();
    await capture("sent");
    await page.locator(".fold-sent").getByRole("button", exact(t("撤销"))).click();
    await expect(page.locator(".fold-sent")).toHaveCount(0);
    await capture("undo-send");
    const cut = page.getByRole("button", exact(t("Corte")));
    await cut.click();
    const divider = page.locator(".fold-view [data-compare-handle]");
    await divider.press("ArrowRight");
    await capture("corte");
    await divider.press("Escape");
    await page.getByRole("button", exact(t("Memory fold"))).click();
    const memory = page.getByRole("dialog", exact(t("Memory fold")));
    await expect(memory).toBeVisible();
    await capture("memory-question");
    await memory.getByRole("button", exact(t("I don’t know"))).click();
    await expect(memory.getByRole("button", exact(t("Make card")))).toBeVisible();
    await capture("memory-missed");
    await memory.getByRole("button", exact(t("Make card"))).click();
    await expect(memory.getByRole("button", { name: new RegExp(`^${t("Accept card: {{question}}", { question: "" })}`) })).toBeVisible();
    await capture("memory-proposal");
    await memory.getByRole("button", exact(t("Cancel"))).click();
    await expect.soft(memory.getByRole("button", exact(t("Make card")))).toBeFocused();
    await capture("memory-proposal-cancel");
    await memory.getByRole("button", exact(t("Teach-back"))).click();
    const teach = page.getByRole("dialog", exact(t("Teach-back")));
    await expect(teach.getByRole("textbox", exact(t("Your explanation")))).toBeVisible();
    await capture("teach-back");
    await teach.getByRole("textbox", exact(t("Your explanation"))).fill("Close the upstream gate before opening the downstream gate.");
    await teach.getByRole("button", exact(t("Check my answer"))).click();
    await expect(teach.locator(".fold-teach-report")).toBeVisible();
    await capture("teach-back-report");
    await page.keyboard.press("Escape");
    await page.getByRole("button", exact(t("Patient handout"))).click();
    await expect(page.getByRole("dialog", exact(t("Patient handout")))).toBeVisible();
    await capture("patient-draft");
    const patient = page.getByRole("dialog", exact(t("Patient handout")));
    await patient.locator("summary").click();
    await expect(patient.locator("pre")).toBeVisible();
    await capture("patient-original");
    await patient.locator("summary").click();
    await patient.getByRole("textbox").first().fill("Read the gate direction before moving.");
    const beforePreview = await patient.boundingBox();
    await patient.getByRole("button", exact(t("Preview handout"))).click();
    await expect(patient.locator(".fold-patient-sheet")).toBeVisible();
    const previewDrift = Math.abs((await patient.boundingBox()).y - beforePreview.y);
    emitRegression("patient-preview-top-stable", previewDrift <= 1, JSON.stringify({ actual: previewDrift, maximum: 1 }));
    expect.soft(previewDrift, "Patient dialog keeps its top edge on preview").toBeLessThanOrEqual(1);
    await capture("patient-preview");
    await patient.getByRole("checkbox", exact(t("I checked the wording, instructions, and private details."))).check();
    await expect(patient.getByRole("button", exact(t("Save printable handout")))).toBeEnabled();
    const reviewedDrift = Math.abs((await patient.boundingBox()).y - beforePreview.y);
    emitRegression("patient-reviewed-top-stable", reviewedDrift <= 1, JSON.stringify({ actual: reviewedDrift, maximum: 1 }));
    expect.soft(reviewedDrift, "Patient dialog keeps its top edge on review").toBeLessThanOrEqual(1);
    await capture("patient-reviewed");
    await page.keyboard.press("Escape");
    await unit.press("Enter");
    await page.getByRole("group", exact(t("Evidence"))).getByRole("button", exact(t("Open in editor"))).click();
    await expect(page.getByRole("button", exact(t("Back to fold · Esc")))).toBeVisible();
    await expect(page.locator("[data-cid]:focus")).toHaveCount(1);
    await expect(page.locator(".fold-reveal-flash")).toHaveCount(0);
    await capture("source-jump");
    // Pointer parked off the page: a fold line appearing under a still pointer gets a timer-driven hover grip.
    await page.mouse.move(0, 0);
    await page.getByRole("button", exact(t("Back to fold · Esc"))).press("Enter");
    await expect(page.locator(".fold-view")).toBeVisible();
    await capture("back-to-fold");
    await page.getByRole("button", exact(t("Edition"))).click();
    const picker = page.getByRole("dialog", exact(t("Compare with an earlier edition")));
    await expect(picker).toBeVisible();
    await capture("edition-picker");
    const earlier = picker.getByRole("option").filter({ hasText: "earlier.md" }).first();
    await earlier.click();
    await expect(page.locator(".fold-edition-card").first()).toBeVisible();
    await capture("edition-diff");
    await page.locator(".fold-edition-card").first().press("Escape");
  } finally { await close(); }
}));

test("estudio", async ({}, info) => twice(info, async () => {
  const { page, env, folder, t, d, capture, close } = await launchBench(info, "estudio");
  let server;
  try {
    server = await estudioServer(info.project.metadata.language);
    await learning(page, t);
    await page.keyboard.press("Control+,");
    const prefs = page.getByRole("dialog", exact(t("偏好设置")));
    // Builds before Payload was on by default gate it behind a preference; the fail-first proof runs one.
    await expect(prefs).toBeVisible(); if (await prefs.getByLabel(t("Enable Payload"), { exact: true }).count()) await prefs.getByLabel(t("Enable Payload"), { exact: true }).check();
    await prefs.getByLabel(t("Payload model"), { exact: true }).fill("synthetic-local");
    await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(server.origin);
    await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
    await prefs.getByRole("button", exact(t("完成"))).click();
    await openFold(page, t);
    await stop(page, "estudio", "6");
    const study = page.getByRole("region", exact(t("Estudio")));
    await expect(study).toBeVisible();
    await capture("empty");
    assert.deepEqual(server.calls, [], "Opening Estudio makes no model call");
    await study.getByRole("button", exact(t("Write study sheet"))).click();
    await expect(study.getByRole("alert")).not.toBeEmpty();
    await capture("connection-error");
    server.hold();
    await study.getByRole("button", exact(t("Try again"))).click();
    await expect(study.getByRole("button", exact(t("Cancel")))).toBeEnabled();
    await capture("writing");
    await study.getByRole("button", exact(t("Cancel"))).click();
    await expect(study.getByRole("button", exact(t("Cancel")))).toHaveCount(0);
    await capture("cancelled");
    server.release();
    server.reply("invalid");
    await study.getByRole("button", exact(t("Write study sheet"))).click();
    await expect(study.getByRole("alert")).not.toBeEmpty();
    await capture("schema-error");
    await study.getByRole("button", exact(t("Try again"))).click();
    const table = study.getByRole("table", exact(d.table));
    await expect(table).toBeVisible();
    assert.deepEqual(server.calls, ["estudio", "estudio", "estudio", "estudio"]);
    await capture("ready");
    const evidence = study.getByRole("group", exact(t("Evidence")));
    await table.getByRole("button", exact(d.rightAction)).click();
    await expect(evidence).toBeVisible();
    await capture("evidence");
    await page.keyboard.press("Escape");
    await study.getByRole("button", exact(t("Wide"))).click();
    await expect(study).toHaveAttribute("data-wide", "true");
    await capture("wide");
    await study.getByRole("button", exact(t("Quiz cells"))).click();
    const exam = page.getByRole("dialog", exact(t("Estudio exam")));
    await expect(exam.locator("[data-exam-cue]")).toBeVisible();
    await capture("cell-question");
    await page.keyboard.press("Space");
    await expect(exam.locator("[data-exam-answer]")).toBeVisible();
    await capture("cell-answer");
    await page.keyboard.press("1");
    await expect(exam.locator('[data-exam-grade="again"]')).toHaveAttribute("aria-pressed", "true");
    await capture("cell-graded");
    await page.keyboard.press("Escape");
    await study.getByRole("button", exact(t("Start case"))).first().click();
    const interactive = study.getByRole("region", exact(t("Interactive case")));
    await expect(interactive).toBeVisible();
    await capture("case-question");
    await interactive.getByRole("group", exact(t("Case choices"))).getByRole("button").first().click();
    await expect(interactive.getByRole("heading", exact(t("Source feedback")))).toBeVisible();
    await capture("case-feedback");
    await interactive.getByRole("button", exact(t("Close case"))).click();
    await study.getByRole("button", exact(t("Accept all {{count}}", { count: 2 }))).click();
    await expect(page.locator("[data-srs-open]").first()).toHaveAttribute("data-srs-total", "3");
    await capture("accepted-cards");
    await layers(page, true);
    await page.locator("[data-srs-open]:visible").click();
    const srs = page.locator("[data-srs-panel]");
    await expect(srs.locator("[data-srs-front]")).toBeVisible();
    await capture("srs-question");
    await srs.locator('[data-srs-grade="again"]').click();
    await expect(srs.locator("[data-srs-back]")).toBeVisible();
    await capture("srs-answer");
    await escape(page, "[data-srs-panel]");
    await layers(page, false);
    await stop(page, "key", "3");
    await stop(page, "estudio", "6");
    await expect(table).toBeVisible();
    await capture("cached-return");
    assert.deepEqual(server.calls, ["estudio", "estudio", "estudio", "estudio"], "Reopening the real cached sheet stays local");
    const rounds = [];
    for (const [suffix, nextReply, view] of [[" Updated.", "warning", "payload-check-warning"], [" Checked.", "valid", "updated"]]) {
      const before = server.calls.length;
      await stop(page, "key", "3");
      await page.locator(".fold-document").focus();
      await page.keyboard.press("Escape");
      await page.getByRole("button", exact(t("显示"))).click();
      await page.getByRole("menuitemcheckbox", exact(t("Learning mode"))).click();
      await expect(rich(page)).toHaveAttribute("contenteditable", "true");
      // End only reaches the visual line end; at 360 CSS px the lead wraps and the suffix would split its quoted sentence.
      await rich(page).locator("p").filter({ hasText: d.lead }).first().evaluate(paragraph => {
        const range = document.createRange(); range.selectNodeContents(paragraph); range.collapse(false);
        paragraph.closest("[contenteditable]").focus(); getSelection().removeAllRanges(); getSelection().addRange(range);
      });
      await page.keyboard.type(suffix);
      await page.keyboard.press("Control+s");
      await learning(page, t);
      await openFold(page, t);
      await stop(page, "estudio", "6");
      await expect(study.getByText(t("Some sections changed"), { exact: true })).toBeVisible();
      if (view === "payload-check-warning") await capture("stale");
      server.reply(nextReply);
      await study.getByRole("button", exact(t("Update study sheet"))).click();
      await expect(study.getByRole("button", exact(t("Cancel")))).toHaveCount(0);
      if (view === "payload-check-warning") await expect(study.getByText(t("Not shown by checks"), { exact: true }).first()).toBeVisible();
      await capture(view);
      rounds.push(server.calls.length - before);
    }
    assert.deepEqual(rounds, [2, 1], "A payload-check warning asks once more by name; a clean update asks once");
    assert.deepEqual(server.calls, Array(7).fill("estudio"));
    await page.keyboard.press("Control+,");
    const settings = page.getByRole("dialog", exact(t("偏好设置")));
    const agentSlot = settings.locator('[data-fold-slot="estudio"]');
    await agentSlot.getByRole("combobox", exact(t("Model route"))).selectOption("agent");
    await agentSlot.getByRole("combobox", exact(t("Agent"))).selectOption("codex");
    await agentSlot.getByRole("textbox", exact(t("Model"))).fill("synthetic-fixture");
    await agentSlot.getByRole("checkbox").check();
    await settings.getByRole("button", exact(t("完成"))).click();
    const verify = study.getByRole("button", exact(t("Verify this sheet")));
    await expect(verify).toBeEnabled();
    await verify.click();
    await expect(study.getByText(t("Checking numbers against published sources…"), { exact: true })).toBeVisible();
    await capture("verification-running");
    const axi = syntheticAgent(env, folder);
    let job;
    await expect.poll(async () => !!(job = await axi("poll", "--agent", "codex")).job?.id).toBe(true);
    assert.equal(job.job.task, "verify-sheet");
    const retrieved = new Date(fixtureTime()).toISOString().slice(0, 10);
    const claim = job.claims.find(cell => cell.text === "5 min");
    assert.ok(claim);
    const reply = await axi("reply", job.job.id, "--json", JSON.stringify({ cells: [{ id: claim.id, sources: [
      { pmid: "987654321", title: "Synthetic fixture source A", quote: d.measure, retrieved },
      { doi: "10.1234/synthetic-fixture", title: "Synthetic fixture source B", quote: d.measure, retrieved },
    ] }] }));
    assert.equal(reply.status, "done");
    const sources = study.locator("details.fold-estudio-sources"), verification = study.locator("details.fold-estudio-verify");
    await expect(sources).toBeVisible();
    await expect(sources).not.toHaveAttribute("open", "");
    await sources.scrollIntoViewIfNeeded();
    await capture("sources-collapsed");
    await sources.locator("summary").click();
    await expect(sources.locator('a[href="https://pubmed.ncbi.nlm.nih.gov/987654321/"]')).toBeVisible();
    await expect(sources.locator('a[href="https://doi.org/10.1234/synthetic-fixture"]')).toBeVisible();
    await capture("sources-expanded");
    await expect(verification).not.toHaveAttribute("open", "");
    await verification.scrollIntoViewIfNeeded();
    await capture("verification-collapsed");
    await verification.locator("summary").click();
    await expect(verification).toHaveAttribute("open", "");
    await capture("verification-expanded");
  } finally { try { await server?.close(); } finally { await close(); } }
}));

test("estudio-balance", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "estudio-balance");
  let server;
  try {
    server = await estudioServer(info.project.metadata.language);
    await learning(page, t);
    await page.keyboard.press("Control+,");
    const prefs = page.getByRole("dialog", exact(t("偏好设置")));
    // Builds before Payload was on by default gate it behind a preference; the fail-first proof runs one.
    await expect(prefs).toBeVisible(); if (await prefs.getByLabel(t("Enable Payload"), { exact: true }).count()) await prefs.getByLabel(t("Enable Payload"), { exact: true }).check();
    await prefs.getByLabel(t("Payload model"), { exact: true }).fill("synthetic-local");
    await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(server.origin);
    await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
    await prefs.getByRole("button", exact(t("完成"))).click();
    await openFold(page, t);
    await stop(page, "estudio", "6");
    const study = page.getByRole("region", exact(t("Estudio")));
    await study.getByRole("button", exact(t("Write study sheet"))).click();
    await expect(study.getByRole("alert")).not.toBeEmpty();
    server.reply("left-only");
    await study.getByRole("button", exact(t("Try again"))).click();
    await expect(study.locator(".fold-estudio-block")).toHaveCount(2);
    await expect(study.getByRole("button", exact(t("Cancel")))).toHaveCount(0);
    assert.deepEqual(server.calls, ["estudio", "estudio"]);
    await capture("ready");
    await study.getByRole("button", exact(t("Wide"))).click();
    await expect(study).toHaveAttribute("data-wide", "true");
    await capture("wide");
  } finally { try { await server?.close(); } finally { await close(); } }
}));

test("study", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "study");
  try {
    await learning(page, t);
    await page.getByRole("button", exact(t("Study cockpit"))).click();
    await expect(page.getByRole("complementary", exact(t("Study cockpit")))).toBeVisible();
    await capture("cockpit");
    await page.keyboard.press("Escape");
    await layers(page, true);
    await page.locator("[data-srs-open]:visible").click();
    const srs = page.locator("[data-srs-panel]");
    await expect(srs.locator("[data-srs-front]")).toBeVisible();
    await capture("srs-question");
    await srs.locator('[data-srs-grade="again"]').click();
    await expect(srs.locator("[data-srs-back]")).toBeVisible();
    await capture("srs-answer");
    for (let step = 0; step < 2 && !await srs.locator("[data-srs-rescue]").count(); step++) await srs.locator("[data-srs-next]").click();
    await srs.locator("[data-srs-rescue]").click();
    await expect(page.locator("[data-leech-rescue]")).toBeVisible();
    await capture("leech-rescue");
    await escape(page, "[data-leech-rescue]");
    await escape(page, "[data-srs-panel]");
    await layers(page, false);
    await sidebar(page);
    await page.getByRole("button", exact(t("Study cards"))).click();
    const cards = page.getByRole("complementary", exact(t("Study cards")));
    await expect(cards).toBeVisible();
    await capture("study-cards-empty");
    await cards.getByRole("button", exact(t("从高亮和笔记生成卡片"))).click();
    const draftAnswers = cards.getByRole("textbox", exact(t("答案")));
    await expect(draftAnswers).toHaveCount(3);
    await expect(draftAnswers.nth(2)).toHaveValue("Check the gate direction");
    await capture("study-cards-generated");
    await cards.getByRole("button", exact(t("保存选中卡片"))).click();
    await expect(cards).toContainText(t("本笔记卡片：{{total}} / {{limit}}", { total: 3, limit: 10 }));
    await capture("study-cards-saved");
    await cards.getByRole("button", exact(t("考考我"))).click();
    const recall = page.getByRole("complementary", exact(t("考考我")));
    await expect(recall.locator(".recall-card > p")).toBeVisible();
    await capture("test-me");
    await recall.getByRole("button", exact(t("显示答案"))).click();
    await capture("test-me-answer");
    await recall.getByRole("button", exact(t("返回卡片"))).click();
    await cards.getByRole("button", exact(t("关闭{{title}}", { title: t("Study cards") }))).click();
    await page.getByRole("button", exact(t("Canvas"))).click();
    const picker = page.getByRole("dialog", exact(t("Canvas")));
    await expect(picker).toBeVisible();
    await capture("board-picker");
    await picker.getByRole("textbox", exact(t("New board name"))).fill("Gate practice");
    await page.keyboard.press("Enter");
    const board = page.getByRole("dialog", exact("Gate practice.canvas"));
    await expect(board).toBeVisible();
    await capture("board-empty");
    await board.getByRole("button", exact(t("Text card"))).click();
    await expect(board.locator(".react-flow__node")).toHaveCount(1);
    await expect(board.getByText(t("Saved"), { exact: true })).toBeVisible();
    await capture("board-text");
    await board.getByRole("button", exact(t("Close board"))).click();
  } finally { await close(); }
}));

test("live-cards", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "live-cards");
  const openCard = async kind => {
    await page.locator('[data-glass-tool="card"]').press("Enter");
    const dialog = page.getByRole("dialog", exact(t("New card")));
    await dialog.locator(`[data-card-new-kind="${kind}"]`).click();
    return dialog;
  };
  try {
    await glass(page, t);
    let dialog = await openCard("calc");
    await dialog.locator("[data-card-new-formula]").fill("rate * duration");
    await dialog.locator("[data-card-new-unit]").fill("m");
    await dialog.locator("[data-card-new-inputs]").fill("rate | Rate | m/s | 0 | 10\nduration | Duration | s | 0 | 200");
    await dialog.locator("[data-card-new-citation]").fill("Synthetic canal exercise");
    await capture("calculator-dialog");
    await dialog.locator("[data-card-new-submit]").click();
    await nameCard(page, "Gate duration");
    const calc = page.locator('.glass-card[data-card-kind="calc"]').first();
    await calc.locator('[data-card-input="rate"] input').fill("2");
    await calc.locator('[data-card-input="duration"] input').fill("70");
    await expect(calc.locator("[data-card-value]")).toHaveText("140");
    await capture("calculator");
    await calc.locator('[data-card-input="duration"] input').fill("240");
    await expect(calc.locator('[data-card-flag="duration"]')).toBeVisible();
    await capture("calculator-range");
    await calc.locator("[data-card-pill]").click();
    dialog = await openCard("calc");
    await dialog.locator("[data-card-new-formula]").fill("rate * duration");
    await dialog.locator("[data-card-new-unit]").fill("kg");
    await dialog.locator("[data-card-new-inputs]").fill("rate | Rate | m/s | 0 | 10\nduration | Duration | s | 0 | 200");
    await dialog.locator("[data-card-new-citation]").fill("Synthetic canal exercise");
    await dialog.locator("[data-card-new-submit]").click();
    await nameCard(page, "Wrong unit");
    const wrong = page.locator('.glass-card[data-card-kind="calc"]').filter({ hasText: "Wrong unit" });
    await wrong.locator('[data-card-input="rate"] input').fill("2");
    await wrong.locator('[data-card-input="duration"] input').fill("70");
    await expect(wrong.locator("[data-card-error]")).toBeVisible();
    await capture("calculator-unit-error");
    await wrong.press("Delete");
    dialog = await openCard("flow");
    await dialog.locator("[data-card-new-flow]").fill("Question: Is the upstream gate closed?\n- Yes\n  Result: Open the downstream gate.\n- No\n  Question: Is the walkway clear?\n  - Yes\n    Result: Close the upstream gate.\n  - No\n    Result: Clear the walkway first.");
    await dialog.locator("[data-card-new-citation]").fill("Synthetic canal exercise");
    await capture("flow-dialog");
    await dialog.locator("[data-card-new-submit]").click();
    await nameCard(page, "Gate check");
    const flow = page.locator('.glass-card[data-card-kind="flow"]');
    await expect(flow.locator("[data-flow-question]")).toBeVisible();
    await capture("flow-question");
    await flow.locator('[data-flow-choice="1"]').click();
    await expect(flow.locator("[data-flow-question]")).toHaveText("Is the walkway clear?");
    await capture("flow-branch");
    await flow.locator('[data-flow-choice="0"]').click();
    await expect(flow.locator("[data-flow-result]")).toContainText("Close the upstream gate.");
    await capture("flow-result");
    await flow.locator("[data-flow-back]").click();
    await capture("flow-back");
    await flow.locator("[data-flow-all]").click();
    await expect(flow.locator("[data-flow-outline]")).toBeVisible();
    await capture("flow-outline");
    await flow.locator("[data-flow-all]").click();
    await flow.locator("[data-flow-diagram-toggle]").click();
    await expect(flow.locator("[data-flow-diagram] svg")).toBeVisible();
    await capture("flow-diagram");
  } finally { await close(); }
}));

test("media", async ({}, info) => twice(info, async () => {
  const { page, t, folder, capture, close } = await launchBench(info, "media");
  const draw = async (locator, from, to) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 });
    await page.mouse.up();
  };
  try {
    await glass(page, t);
    const frame = page.locator('.glass-image[data-magnet="photo"]');
    const body = frame.locator("[data-glass-image-body]");
    await body.click({ position: { x: 40, y: 30 } });
    await expect(frame.locator("[data-glass-sheets-toggle]")).toBeVisible();
    await capture("image-selected");
    await frame.locator("[data-glass-sheets-toggle]").click();
    await capture("sheets");
    await frame.locator("[data-sheet-add]").click();
    const sheet = frame.locator("[data-glass-sheets] li").first();
    await expect(sheet.locator("[data-sheet-name]")).toHaveValue(t("Muscles"));
    await capture("sheet-added");
    await sheet.locator("[data-sheet-draw]").click();
    await expect(frame.locator("[data-trace-surface]")).toBeVisible();
    await draw(body, [0.2, 0.72], [0.7, 0.72]);
    await expect(frame.locator("[data-trace-sheet] path")).toHaveCount(1);
    await capture("trace-drawn");
    await page.locator('[data-glass-tool="select"]').click();
    await frame.locator("[data-glass-sheets-toggle]").click();
    await sheet.locator("[data-sheet-eye]").click();
    await expect(frame.locator("[data-trace-sheet]")).toHaveAttribute("opacity", "0");
    await capture("sheet-hidden");
    await sheet.locator("[data-sheet-eye]").click();
    await sheet.locator("[data-sheet-opacity]").press("Home");
    for (let index = 0; index < 8; index++) await sheet.locator("[data-sheet-opacity]").press("ArrowRight");
    await capture("sheet-opacity");
    await frame.locator("[data-glass-sheets-toggle]").click();
    await page.locator('[data-glass-tool="label"]').click();
    const bodyBox = await body.boundingBox();
    await page.mouse.click(bodyBox.x + 80, bodyBox.y + 35);
    const input = page.locator("[data-label-input]");
    await input.fill("Upper gate");
    await capture("label-edit");
    await input.press("Enter");
    const label = page.locator("[data-label]");
    await expect(label.locator(".glass-label-name")).toHaveText("Upper gate");
    await capture("label-visible");
    await page.locator("[data-labels-hide]").click();
    await expect(label).toHaveAttribute("data-hidden", "true");
    await capture("label-hidden");
    await label.locator("[data-label-pin]").click();
    await expect(label.locator(".glass-label-name")).toBeVisible();
    await capture("label-revealed");
    await page.locator("[data-labels-hide]").click();
    await page.locator('[data-glass-tool="measure"]').click();
    await page.locator('[data-measure-mode="scale"]').click();
    await draw(body, [0.15, 0.68], [0.6, 0.68]);
    await expect(page.locator("[data-scale-dialog]")).toBeVisible();
    await page.locator("[data-scale-length]").fill("50");
    await page.locator("[data-scale-unit]").selectOption("mm");
    await page.locator("[data-scale-precision]").selectOption("0");
    await capture("scale-dialog");
    await page.locator("[data-scale-apply]").click();
    await expect(frame.locator("[data-scale-label]")).toContainText("50 mm");
    await capture("scaled-image");
    await page.locator('[data-measure-mode="line"]').click();
    await draw(body, [0.15, 0.68], [0.6, 0.68]);
    await expect(frame.locator("[data-measure-label]").filter({ hasText: "50 mm" })).toHaveCount(1);
    await capture("line-measure");
    await page.locator('[data-measure-mode="angle"]').click();
    const box = await body.boundingBox();
    for (const [x, y] of [[0.5, 0.65], [0.78, 0.65], [0.5, 0.9]]) await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await expect(frame.locator('[data-measure-label][data-measure-kind="angle"]')).toHaveText("90.0°");
    await capture("angle-measure");
    await page.locator('[data-glass-tool="select"]').click();
    await page.locator("[data-glass-file]").setInputFiles(`${folder}/diagram.png`);
    await expect(page.locator(".glass-image")).toHaveCount(2);
    const second = page.locator('.glass-image:not([data-magnet="photo"])');
    const secondId = await second.getAttribute("data-magnet");
    await page.locator("[data-glass-compare]").click();
    await page.locator("[data-compare-left]").selectOption("photo");
    await page.locator("[data-compare-right]").selectOption(secondId);
    await capture("compare-dialog");
    await page.locator("[data-compare-create]").click();
    const compare = page.locator("[data-compare-card]");
    await expect(compare).toBeVisible();
    await capture("compare-card");
    await compare.getByRole("slider").press("ArrowRight");
    await expect(compare.getByRole("slider")).toHaveAttribute("aria-valuenow", "51");
    await capture("compare-moved");
    await compare.locator("[data-compare-swap]").first().click();
    await capture("compare-swapped");
    await compare.locator("[data-compare-delete]").first().click();
    const paragraph = rich(page).locator("p").filter({ hasText: "Paragraph 4:" });
    await paragraph.scrollIntoViewIfNeeded();
    await page.locator('[data-glass-tool="extra-page"]').click();
    await page.locator('[data-page-paper="grid"]').click();
    await paragraph.click({ position: { x: 40, y: 10 }, force: true });
    const extra = page.locator(".glass-extra-page").first();
    await extra.locator("[data-sheet-text]").fill("Gate practice: compare the two directions.");
    await capture("extra-page");
    await extra.locator("[data-sheet-ink-toggle]").click();
    await draw(extra.locator(".glass-sheet-ink"), [0.1, 0.2], [0.6, 0.3]);
    await expect(extra.locator("[data-sheet-stroke]")).toHaveCount(1);
    await capture("extra-page-ink");
    await extra.locator("[data-extra-delete]").click();
    await page.locator('[data-glass-tool="cutout"]').click();
    await draw(paragraph, [0.04, 0.05], [0.8, 0.9]);
    await expect(page.locator(".glass-cutout")).toHaveCount(1);
    await capture("cutout");
    await page.locator('[data-glass-tool="select"]').click();
    await rich(page).getByRole("heading").first().scrollIntoViewIfNeeded();
    const clip = page.locator('.glass-clip[data-magnet="clip"]');
    await clip.locator("[data-clip-pill]").click();
    await clip.locator("[data-sheet-text]").fill("# Gate practice\n\nKeep the walkway clear.");
    await clip.locator("[data-clip-title]").click();
    await expect(clip.locator("[data-clip-title]")).toHaveText("Gate practice");
    await capture("clip-edited");
    await clip.locator("[data-clip-save]").click();
    await expect(clip.locator("[data-sheet-saved]")).toContainText("Gate practice.md");
    await capture("clip-saved");
  } finally { await close(); }
}));

test("timeline", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "timeline");
  try {
    await glass(page, t);
    await pickTool(page, "timeline");
    const timeline = page.locator(".glass-timeline");
    await expect(timeline).toBeVisible();
    await expect(timeline.locator("[data-glass-cue]")).toHaveCount(2);
    await capture("created");
    const second = timeline.locator('[data-glass-cue="1"]');
    await second.click();
    await expect(second).toHaveAttribute("aria-current", "true");
    await capture("cue-seek");
    await page.locator("[data-glass-pin-here]").click();
    await expect(page.locator("[data-glass-timestamp]")).toHaveCount(1);
    await capture("pinned");
    await timeline.press("ArrowRight");
    await expect.poll(() => timeline.locator("audio").evaluate(audio => audio.currentTime)).toBeGreaterThan(0.5);
    await capture("keyboard-seek");
  } finally { await close(); }
}));

test("documents", async ({}, info) => twice(info, async () => {
  const { page, t, d, capture, close } = await launchBench(info, "documents");
  try {
    await expect(rich(page).locator(".note-embed-body").first()).toContainText(d.lead);
    await capture("section-embed");
    const table = rich(page).locator(".note-embed").filter({ has: page.locator(".base-table") });
    await expect(table.locator(".base-row")).toHaveCount(2);
    await table.scrollIntoViewIfNeeded();
    await capture("base-embedded-table");
    const cards = rich(page).locator(".note-embed").filter({ has: page.locator(".base-cards") });
    await expect(cards.locator(".base-card")).toHaveCount(3);
    await cards.scrollIntoViewIfNeeded();
    await capture("base-embedded-cards");
    await sidebar(page);
    await page.getByRole("button", exact("reading.base")).click();
    const base = page.getByRole("dialog", exact("reading"));
    await expect(base.getByRole("tab", exact("Unread"))).toHaveAttribute("aria-selected", "true");
    await capture("base-dialog-table");
    await base.getByRole("tab", exact("All books")).click();
    await expect(base.locator(".base-card")).toHaveCount(3);
    await capture("base-dialog-cards");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+,");
    const prefs = page.getByRole("dialog", exact(t("偏好设置")));
    await prefs.getByLabel(t("Smart punctuation"), { exact: true }).selectOption(info.project.metadata.language);
    await prefs.getByLabel(t("Smart punctuation"), { exact: true }).scrollIntoViewIfNeeded();
    await capture("smart-preferences");
    await prefs.getByRole("button", exact(t("完成"))).click();
    await learning(page, t);
    await expect(rich(page).locator(".md-smart").first()).toBeVisible();
    await rich(page).locator("p").filter({ hasText: "EN:" }).scrollIntoViewIfNeeded();
    await capture("smart-reading");
    await command(page, t, "image-export");
    const image = page.getByRole("dialog", exact(t("Export image")));
    await expect(image).toBeVisible();
    await capture("export-image");
    await image.getByLabel(t("Scale"), { exact: true }).selectOption("2");
    await capture("export-image-2x");
    await image.getByLabel(t("主题"), { exact: true }).selectOption("light");
    await capture("export-image-light");
    await page.keyboard.press("Escape");
  } finally { await close(); }
}));

test("sketch", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "sketch");
  try {
    await glass(page, t);
    await page.locator("[data-glass-board]").click();
    await expect(page.locator('[data-board-open="board"]')).toBeVisible();
    await capture("picker");
    await page.locator('[data-board-open="board"]').click();
    const board = page.locator(".board-shell"), canvas = board.locator(".excalidraw__canvas.interactive").first();
    await expect(canvas).toBeVisible();
    await expect(board.locator(".board-status")).toContainText(t("Saved locally"));
    await capture("surface");
    // A click changes the selection, which saves 700 ms later: a picture waits until no save has run for longer than that.
    const settled = () => page.evaluate(() => new Promise(resolve => {
      let since = performance.now();
      const look = setInterval(() => {
        if (document.querySelector(".board-status .board-spin")) since = performance.now();
        else if (performance.now() - since > 1200) { clearInterval(look); resolve(); }
      }, 40);
    }));
    await canvas.click();
    await page.keyboard.press("r");
    await expect(board.getByTestId("toolbar-rectangle")).toBeChecked();
    await settled();
    await capture("rectangle-tool");
    await board.locator(".properties-trigger").first().click();
    await expect(board.locator(".color-picker-input").first()).toBeVisible();
    await settled();
    await capture("stroke-picker");
    await page.keyboard.press("Escape");
    await canvas.click();
    await page.keyboard.press("t");
    await expect(board.getByTestId("toolbar-text")).toBeChecked();
    await settled();
    await capture("text-tool");
    await board.getByTestId("font-family-show-fonts").click();
    await expect(board.getByTestId("font-family-show-fonts")).toHaveAttribute("aria-expanded", "true");
    await settled();
    await capture("font-picker");
    await page.keyboard.press("Escape");
    await expect(board.locator('.App-menu_top .dropdown-menu-button[data-testid="main-menu-trigger"]')).toBeHidden();
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await expect(page.locator(".HelpDialog")).toBeVisible();
    await settled();
    await capture("help");
    await page.keyboard.press("Escape");
    await page.getByRole("button", exact(t("Close board"))).click();
  } finally { await close(); }
}));

test("recording", async ({}, info) => twice(info, async () => {
  const { page, t, folder, capture, close } = await launchBench(info, "recording");
  try {
    const seconds = value => value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    async function clockGeometry(clock) {
      const measured = await clock.evaluate(node => {
        const rect = node.getBoundingClientRect(), pill = node.closest("[data-voice-pill]").getBoundingClientRect();
        const style = getComputedStyle(node), root = getComputedStyle(document.documentElement);
        const ctx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
        const rgba = color => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
        const actual = rgba(style.color), candidates = ["--ink", "--muted"].map(key => root.getPropertyValue(key).trim()).filter(Boolean).map(rgba);
        return { box: { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
          pill: { x: pill.x, y: pill.y, right: pill.right, bottom: pill.bottom }, viewport: [innerWidth, innerHeight],
          actual, candidates, color: style.color, fontFamily: style.fontFamily };
      });
      const { box, pill, viewport, actual, candidates } = measured;
      const bounded = box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 && box.right <= viewport[0] && box.bottom <= viewport[1]
        && box.x >= pill.x && box.y >= pill.y && box.right <= pill.right && box.bottom <= pill.bottom;
      const themed = actual[3] > 0 && candidates.some(expected => expected.slice(0, 3).every((value, index) => Math.abs(value - actual[index]) <= 2));
      emitRegression("voice-counter-bounds", bounded, JSON.stringify(measured));
      emitRegression("voice-counter-theme", themed, JSON.stringify(measured));
      expect.soft(bounded, "The actual live counter remains inside its pill and viewport").toBe(true);
      expect.soft(themed, "The actual live counter uses this theme's semantic ink").toBe(true);
    }
    await glass(page, t);
    const memo = page.locator('[data-voice-memo="memo"]');
    await expect(memo.locator("[data-voice-text]")).toHaveText("Synthetic local transcript.");
    await capture("memo-ready");
    for (const [tool, mode] of [["voice", "dictation"], ["memo", "memo"]]) {
      await pickTool(page, tool);
      await rich(page).locator("p").filter({ hasText: "Paragraph 1:" }).first().click({ position: { x: 20, y: 5 }, force: true });
      await expect(page.locator('[data-voice-pill="recording"]')).toHaveAttribute("data-voice-mode", mode);
      const clock = page.locator('[data-voice-pill="recording"] [data-voice-clock]');
      await expect(clock).toHaveText(/^\d{2}:[0-5]\d$/);
      const start = seconds(await clock.innerText());
      await expect.poll(async () => seconds(await clock.innerText())).toBeGreaterThan(start);
      await clockGeometry(clock);
      await capture(`${mode}-recording`);
      await page.locator("[data-voice-cancel]").click();
      await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
      await capture(`${mode}-cancelled`);
    }
    await page.locator('[data-glass-tool="select"]').click();
    await memo.locator("[data-voice-play]").click();
    await expect(memo).toHaveAttribute("data-voice-playing", "true");
    await memo.locator("[data-voice-play]").click();
    await expect(memo).not.toHaveAttribute("data-voice-playing", "true");
    await capture("memo-played");
    const directory = path.join(folder, "Studies"), before = new Set(await readdir(directory));
    // The saved lecture's native player prints its archive's real length, so Stop lands at one fixed archive length.
    // 9.2 s reads 0:09 whether the player truncates or rounds, with room for click latency on either side.
    const archiveSeconds = 9.2;
    await page.evaluate(() => {
      const start = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function benchArchiveStart(...args) {
        globalThis.__benchArchiveStartedAt = performance.now();
        return Reflect.apply(start, this, args);
      };
    });
    await pickTool(page, "lecture");
    await rich(page).locator("p").filter({ hasText: "Paragraph 1:" }).first().click({ position: { x: 20, y: 5 }, force: true });
    const pill = page.locator('[data-voice-pill="recording"][data-voice-mode="lecture"]'), clock = pill.locator("[data-voice-clock]");
    await expect(clock).toHaveText(/^\d{2}:[0-5]\d$/);
    const start = seconds(await clock.innerText());
    await expect.poll(async () => seconds(await clock.innerText())).toBeGreaterThan(Math.max(start, 2));
    await expect(page.locator("[data-voice-pending]")).toHaveCount(0);
    await clockGeometry(clock);
    await capture("lecture-recording");
    const progressed = seconds(await clock.innerText());
    expect(progressed).toBeGreaterThan(start);
    // Every clock text the pill paints from here on is kept, so a mark that resets the counter for one frame is seen.
    await pill.evaluate(node => {
      const painted = globalThis.__benchClockPainted = [];
      new MutationObserver(() => {
        const text = node.querySelector("[data-voice-clock]")?.textContent;
        if (text) painted.push(text);
      }).observe(node, { subtree: true, childList: true, characterData: true });
    });
    await pill.locator("[data-voice-mark]").click();
    await expect(pill.locator("[data-voice-mark]")).toHaveText(`${t("Mark")} (1)`);
    await capture("lecture-marked");
    expect(seconds(await clock.innerText())).toBeGreaterThanOrEqual(progressed);
    const painted = (await page.evaluate(() => globalThis.__benchClockPainted)).map(seconds);
    expect(Math.min(progressed, ...painted), "A mark keeps the live counter's elapsed time").toBe(progressed);
    const archived = await page.evaluate(() => (performance.now() - globalThis.__benchArchiveStartedAt) / 1000);
    expect(archived, "Lecture views captured before the fixed archive length").toBeLessThan(archiveSeconds - 1);
    await page.waitForFunction(ms => performance.now() - globalThis.__benchArchiveStartedAt >= ms, archiveSeconds * 1000, { polling: 10 });
    await pill.locator('[data-voice-stop="save"]').click();
    await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
    let saved;
    await expect.poll(async () => (saved = (await readdir(directory)).filter(name => name.endsWith(".md") && !before.has(name))).length).toBe(1);
    const relative = `Studies/${saved[0]}`, body = await readFile(path.join(folder, relative), "utf8");
    assert.match(body, /Synthetic local transcript\./u);
    const audio = /!\[\[(.+\.m4a)\]\]/u.exec(body);
    assert.ok(audio, "Real lecture save embeds its actual local audio archive");
    assert.ok((await readFile(path.join(directory, audio[1]))).length > 16);
    await expect(page.locator(".glass-notice")).toHaveText(t("Saved {{note}}", { note: relative }));
    await expect(page.locator(".glass-notice")).not.toContainText(folder);
    await expect.poll(() => page.locator(".glass-timeline audio[data-glass-player]").evaluate(audio => audio.duration),
      { message: "Saved lecture archive has the fixed length" }).toBeGreaterThanOrEqual(Math.trunc(archiveSeconds));
    expect(await page.locator(".glass-timeline audio[data-glass-player]").evaluate(audio => audio.duration)).toBeLessThan(Math.trunc(archiveSeconds) + 0.5);
    await capture("lecture-saved");
    await pickTool(page, "lecture");
    await rich(page).locator("p").filter({ hasText: "Paragraph 1:" }).first().click({ position: { x: 20, y: 5 }, force: true });
    await expect(pill).toBeVisible();
    await pill.locator("[data-voice-cancel]").click();
    await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
    expect((await readdir(directory)).filter(name => name.endsWith(".md") && !before.has(name))).toEqual(saved);
    await capture("lecture-cancelled");
  } finally { await close(); }
}));

test("recording-save", async ({}, info) => twice(info, async () => {
  const { app, page, t, folder, note, source, capture, close } = await launchBench(info, "recording-save");
  try {
    await glass(page, t);
    const saved = {};
    const seconds = value => value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    async function audioAsset(magnet) {
      const reply = await page.evaluate(async ({ note, magnet }) =>
        window.desktop.glass({ action: "asset", note, magnet, which: "audio" }), { note, magnet });
      assert.equal(reply?.ok, true, "The saved audio is readable through the actual public asset API");
      assert.match(reply.value.mime, /^audio\//);
      const bytes = Buffer.from(reply.value.base64, "base64");
      assert.ok(bytes.length > 16, "Real Stop saved nonempty encoded audio, not a placeholder");
      return bytes;
    }
    for (const [tool, mode, selector, attribute] of [
      ["voice", "dictation", ".glass-note[data-magnet]", "data-magnet"],
      ["memo", "memo", "[data-voice-memo]", "data-voice-memo"],
    ]) {
      const marks = page.locator(selector);
      const before = new Set(await marks.evaluateAll((nodes, attr) => nodes.map(node => node.getAttribute(attr)), attribute));
      await pickTool(page, tool);
      const anchorText = mode === "memo" ? "Paragraph 8:" : "Paragraph 1:";
      await rich(page).locator("p").filter({ hasText: anchorText }).first().click({ position: { x: 20, y: 5 }, force: true });
      const pill = page.locator(`[data-voice-pill="recording"][data-voice-mode="${mode}"]`);
      const clock = pill.locator("[data-voice-clock]");
      await expect(clock).toHaveText(/^\d{2}:[0-5]\d$/);
      const started = seconds(await clock.innerText());
      await expect.poll(async () => seconds(await clock.innerText())).toBeGreaterThan(started);
      await capture(`${mode}-recording`);
      await pill.locator('[data-voice-stop="stop"]').click();
      await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
      await expect(marks).toHaveCount(before.size + 1);
      const added = (await marks.evaluateAll((nodes, attr) => nodes.map(node => node.getAttribute(attr)), attribute)).filter(id => !before.has(id));
      assert.equal(added.length, 1);
      saved[mode] = added[0];
      const result = page.locator(`${selector}[${attribute}="${added[0]}"]`);
      if (mode === "dictation") await expect(result.locator("textarea")).toHaveValue("Synthetic local transcript.");
      else {
        await expect(result.locator("[data-voice-text]")).toHaveText("Synthetic local transcript.");
        await expect(result.locator("[data-voice-clock]")).toHaveText(/^\d{2}:[0-5]\d$/);
        saved.audio = await audioAsset(added[0]);
        await result.locator("[data-voice-play]").click();
        await expect(result).toHaveAttribute("data-voice-playing", "true");
        await result.locator("[data-voice-play]").click();
        await expect(result).not.toHaveAttribute("data-voice-playing", "true");
        await expect(result.locator(".glass-voice-error")).toHaveCount(0);
      }
      await capture(`${mode}-saved`);
    }
    assert.equal(await readFile(path.join(folder, note), "utf8"), source, "Dictation is an anchored sticky; neither recording overwrites source prose");
    await page.reload({ waitUntil: "domcontentloaded" });
    await appReady(app, page);
    await glass(page, t);
    await expect(page.locator(`.glass-note[data-magnet="${saved.dictation}"] textarea`)).toHaveValue("Synthetic local transcript.");
    await expect(page.locator(`[data-voice-memo="${saved.memo}"] [data-voice-text]`)).toHaveText("Synthetic local transcript.");
    assert.deepEqual(await audioAsset(saved.memo), saved.audio, "Reload reads the identical persisted local audio");
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.evaluate(`${axe.source}\n;undefined`);
    await capture("persisted");
    await writeFile(info.outputPath("recording-save.json"), JSON.stringify({ dictation: saved.dictation, memo: saved.memo,
      audioBytes: saved.audio.length, sourceUnchanged: true, persistedAfterReload: true, screenshots: "unmasked-functional-evidence-no-pixel-comparison" }, null, 2));
  } finally { await close(); }
}));

test("recall-date", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "recall-date");
  try {
    await learning(page, t);
    await openFold(page, t);
    await page.locator(".fold-unit").first().hover();
    await expect(page.locator(".fold-grip")).toBeVisible();
    await page.getByRole("button", exact(t("Memory fold"))).click();
    const recall = page.getByRole("dialog", exact(t("Memory fold")));
    await expect(recall.getByRole("textbox", exact(t("Your answer")))).toBeVisible();
    await capture("question");
    await recall.getByRole("button", exact(t("I don’t know"))).click();
    const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(fixtureTime()));
    await expect(recall.locator(".fold-recall-grade")).toBeVisible();
    const glyph = await recall.locator(".fold-recall-grade").evaluate(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let text;
      while ((text = walker.nextNode()) && !/[✓◐✗]/u.test(text.textContent)) { /* skip text without a grade glyph */ }
      if (!text) throw new Error("Visible recall feedback has no actual grade glyph");
      return { symbol: parseFloat(getComputedStyle(text.parentElement).fontSize), text: parseFloat(getComputedStyle(node).fontSize) };
    });
    emitRegression("recall-grade-glyph-size", glyph.symbol / glyph.text >= 1.1, JSON.stringify({ actual: glyph.symbol / glyph.text, minimum: 1.1 }));
    expect.soft(glyph.symbol / glyph.text, "Recall grade glyph remains legible").toBeGreaterThanOrEqual(1.1);
    const tokens = await recall.locator(".fold-recall-token").allTextContents();
    emitRegression("recall-missing-date-whole", tokens.includes(date), JSON.stringify({ actual: tokens, requiredWholeDate: date }));
    expect.soft(tokens, "A missing source date remains one complete token").toContain(date);
    await capture("date-missed");
    await page.keyboard.press("Escape");
  } finally { await close(); }
}));

test("fold-short", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "fold-short");
  try {
    await learning(page, t);
    await openFold(page, t);
    await expect(page.getByRole("slider", exact(t("Fold level")))).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator(".fold-bar-note")).toHaveText(t("Too short to fold"));
    await capture("disabled");
    await page.locator(".fold-document").focus();
    await page.keyboard.press("Escape");
  } finally { await close(); }
}));

test("partial", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "partial");
  let server;
  try {
    server = await estudioServer(info.project.metadata.language, { partial: true });
    assert.ok(server.total > 1);
    await learning(page, t);
    await page.keyboard.press("Control+,");
    const prefs = page.getByRole("dialog", exact(t("偏好设置")));
    // Builds before Payload was on by default gate it behind a preference; the fail-first proof runs one.
    await expect(prefs).toBeVisible(); if (await prefs.getByLabel(t("Enable Payload"), { exact: true }).count()) await prefs.getByLabel(t("Enable Payload"), { exact: true }).check();
    await prefs.getByLabel(t("Payload model"), { exact: true }).fill("synthetic-local");
    await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(server.origin);
    await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox", exact(t("Model route"))).selectOption("payload");
    await prefs.getByRole("button", exact(t("完成"))).click();
    await openFold(page, t);
    await stop(page, "estudio", "6");
    const study = page.getByRole("region", exact(t("Estudio")));
    await study.getByRole("button", exact(t("Write study sheet"))).click();
    await expect(study.getByRole("status").filter({ hasText: t("Writing · {{done}}/{{total}}", { done: 0, total: server.total }) })).toBeVisible();
    await capture("writing");
    await expect.poll(() => server.calls.length).toBeGreaterThanOrEqual(1);
    server.releaseFirst();
    await expect(study.locator(".fold-estudio-lead")).not.toBeEmpty();
    await expect(study.getByRole("status").filter({ hasText: t("Writing · {{done}}/{{total}}", { done: 1, total: server.total }) })).toBeVisible();
    await expect(study.getByRole("button", exact(t("Cancel")))).toBeEnabled();
    await capture("partial-sheet");
    server.release();
    await expect(study.getByRole("button", exact(t("Cancel")))).toHaveCount(0);
    await expect(study.locator(".fold-estudio-lead")).not.toBeEmpty();
    await capture("complete");
    assert.equal(server.calls.length, server.total, "Each real chunk uses exactly one loopback synthetic reply");
  } finally { try { await server?.close(); } finally { await close(); } }
}));

test("policy", async ({}, info) => twice(info, async () => {
  const { page, t, capture, close } = await launchBench(info, "policy");
  try {
    await page.keyboard.press("Control+,");
    const prefs = page.getByRole("dialog", exact(t("偏好设置"))), slot = prefs.locator('[data-fold-slot="estudio"]');
    await expect(slot.locator("[data-egress]")).toHaveAttribute("data-egress", "none");
    await slot.scrollIntoViewIfNeeded();
    await capture("local-route");
    await slot.getByRole("combobox", exact(t("Model route"))).selectOption("agent");
    await slot.getByRole("combobox", exact(t("Agent"))).selectOption("codex");
    await slot.getByRole("textbox", exact(t("Model"))).fill("synthetic-fixture");
    await expect(slot.getByRole("checkbox")).not.toBeChecked();
    await expect(slot.locator("[data-egress]")).toHaveAttribute("data-egress", "blocked");
    await capture("blocked-consent");
    await prefs.getByRole("button", exact(t("完成"))).click();
    await learning(page, t);
    await openFold(page, t);
    const level = page.getByRole("slider", exact(t("Fold level")));
    const consentReason = t("Allow this slot to send note text to {{destination}} in Preferences → Fold first.", { destination: "agent:codex" });
    await expect(level).toHaveAttribute("aria-description", consentReason);
    await level.press("6");
    await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "key");
    await expect(page.locator(".fold-sent")).toContainText(consentReason);
    await capture("blocked-stop");
    await page.locator(".fold-document").focus();
    await page.keyboard.press("Escape");
    await glass(page, t);
    const image = rich(page).getByRole("img", exact("Gate diagram"));
    await image.scrollIntoViewIfNeeded();
    await image.hover();
    await image.click();
    await page.locator('[data-element-action="change"]').click();
    const swap = page.locator("[data-swap-panel]");
    await swap.locator("[data-swap-never-online]").check();
    await expect(swap.locator("[data-swap-online]")).toBeDisabled();
    await capture("never-online-setting");
    await swap.locator("[data-swap-close]").click();
    await page.keyboard.press("Control+,");
    await slot.getByRole("checkbox").check();
    await prefs.getByRole("button", exact(t("完成"))).click();
    await openFold(page, t);
    await expect(level).toHaveAttribute("aria-description", t("This vault never goes online; only a loopback route can fold."));
    await level.press("6");
    await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "key");
    await capture("never-online-stop");
    await page.locator(".fold-document").focus();
    await page.keyboard.press("Escape");
  } finally { await close(); }
}));

test("swap", async ({}, info) => twice(info, async () => {
  const { page, t, folder, note, source, capture, close, publicIdentifiers } = await launchBench(info, "swap");
  try {
    await glass(page, t);
    const image = rich(page).getByRole("img", exact("Gate diagram")), panel = page.locator("[data-swap-panel]");
    async function openSwap() {
      await image.scrollIntoViewIfNeeded(); await image.hover(); await image.click();
      await page.locator('[data-element-action="change"]').click();
      await expect(panel.locator("[data-swap-candidate]").first()).toBeVisible();
    }
    async function choose() {
      await panel.locator("[data-swap-complaint]").fill("diagram");
      await panel.locator("[data-swap-search]").click();
      await panel.locator("[data-swap-candidate]").filter({ hasText: "alternate-diagram.png" }).click();
      await expect(panel.locator("[data-swap-compare]")).toBeVisible();
    }
    await openSwap();
    await expect(panel.locator("[data-swap-online]")).not.toBeChecked();
    await capture("find");
    await choose();
    await capture("candidate");
    await panel.locator("[data-compare-handle]").press("ArrowRight");
    await capture("comparison-moved");
    await panel.locator("[data-swap-cover]").click();
    await expect(panel.locator("[data-swap-notice]")).toHaveText(t("Covered on your glass. The note is untouched."));
    assert.equal(await readFile(path.join(folder, note), "utf8"), source);
    await capture("covered");
    await panel.locator("[data-swap-close]").click();
    await page.locator("[data-glass-undo]").click();
    await expect(page.locator("[data-glass-redo]")).toBeEnabled();
    assert.equal(await readFile(path.join(folder, note), "utf8"), source);
    await capture("restored");
    await openSwap(); await choose();
    await panel.locator("[data-swap-replace]").click();
    await expect(panel.locator("[data-swap-preview]")).toBeVisible();
    const identifiers = await publicIdentifiers(), preview = identifiers.calls.filter(call => call.method === "swapApply").at(-1);
    assert.ok(preview, "Actual Swap preview invoked the approved public identifier callsite");
    assert.equal(preview.identifier, preview.expected);
    await expect(panel.locator("[data-swap-preview]")).toContainText(preview.identifier);
    await capture("replace-preview");
    await panel.locator("[data-swap-cancel-preview]").click();
    await expect(panel.locator("[data-swap-preview]")).toHaveCount(0);
    await capture("preview-cancelled");
    await panel.locator("[data-swap-replace]").click();
    await expect(panel.locator("[data-swap-preview]")).toBeVisible();
    await panel.locator("[data-swap-accept]").click();
    await expect(panel.locator("[data-swap-notice]")).toHaveText(t("Replaced in the page."));
    await expect.poll(() => readFile(path.join(folder, note), "utf8")).toContain("alternate-diagram");
    await capture("replaced");
    await panel.locator("[data-swap-close]").click();
    await page.locator("[data-glass-undo]").click();
    await expect.poll(() => readFile(path.join(folder, note), "utf8")).toBe(source);
    await capture("replacement-restored");
    await page.locator("[data-glass-redo]").click();
    await expect.poll(() => readFile(path.join(folder, note), "utf8")).toContain("alternate-diagram");
    await capture("replacement-redone");
    await page.locator("[data-glass-undo]").click();
    await expect.poll(() => readFile(path.join(folder, note), "utf8")).toBe(source);
    await expect(page.locator("[data-glass-redo]")).toBeEnabled();
    // The bench container has no Trash, so this Undo always ends with a notice. It renders after Redo turns on: wait for it, then for it to leave.
    await expect(page.locator(".glass-notice")).toBeVisible();
    await expect(page.locator(".glass-notice")).toHaveCount(0, { timeout: 10_000 });
    await openSwap();
    await panel.locator("[data-swap-never-online]").check();
    await expect(panel.locator("[data-swap-online]")).toBeDisabled();
    await capture("never-online");
    await panel.locator("[data-swap-close]").click();
  } finally { await close(); }
}));
