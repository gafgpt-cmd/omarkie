import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement, act } from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { createTranslator } from "../shared/i18n.mjs";
import { magnetLabel } from "../shared/glass-labels.mjs";

const source = new URL("../src/", import.meta.url);
const catalogs = new URL("../shared/locales/", import.meta.url);
const es = createTranslator("es"), en = createTranslator("en");
const nothing = () => {};

async function browser(t) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", { url: "https://locale.test/", pretendToBeVisual: true });
  const language = process.env.OMARKIE_LANGUAGE;
  process.env.OMARKIE_LANGUAGE = "es";
  const previous = new Map();
  const observers = class { observe() {} disconnect() {} };
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver, IntersectionObserver: observers, ResizeObserver: observers,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const hook = registerHooks({
    resolve(specifier, context, next) {
      try { return next(specifier, context); }
      catch (error) {
        if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error;
        for (const extension of [".ts", ".tsx"]) {
          try { return next(specifier + extension, context); }
          catch (missing) { if (missing.code !== "ERR_MODULE_NOT_FOUND") throw missing; }
        }
        throw error;
      }
    },
    load(url, context, next) {
      if (!url.startsWith(source.href)) return next(url, context);
      if (url.endsWith("/host.ts")) return { format: "module", shortCircuit: true, source: "export const host = new Proxy({}, {get: (_, key) => window.desktop?.[key]});" };
      if (url.endsWith(".css")) return { format: "module", shortCircuit: true, source: "" };
      if (!/\.tsx?$/.test(url)) return next(url, context);
      return { format: "module", shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        fileName: fileURLToPath(url),
      }).outputText };
    },
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  t.after(async () => {
    await act(async () => { root.unmount(); });
    hook.deregister();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    if (language === undefined) delete process.env.OMARKIE_LANGUAGE;
    else process.env.OMARKIE_LANGUAGE = language;
  });
  return async (component, props) => { await act(async () => { root.render(createElement(component, props)); }); };
}

function element(selector) {
  const found = document.querySelector(selector);
  assert.ok(found, selector);
  return found;
}
function translated(selector, key, options = {}, attribute) {
  const expected = es(key, options);
  const actual = attribute ? element(selector).getAttribute(attribute) : element(selector).textContent.trim();
  assert.notEqual(actual, en(key, options), `${selector} exposes English UI text for ${key}`);
  assert.notEqual(expected, en(key, options), `${key} must not fall back to English`);
  assert.equal(actual, expected, selector);
}

const place = { status: "resolved", x: 0, y: 0, width: 200, height: 140 };
const callbacks = { onSelect: nothing, onDelete: nothing, onJump: nothing, onMerge: nothing };

test("Spanish Glass controls expose translated accessible names", async t => {
  const render = await browser(t);
  const { default: Label } = await import("../src/components/GlassLabel.tsx");
  const label = { id: "label", text: "Label", nx: 0.5, ny: 0.5, dx: 10, dy: 10, marked: true };
  const props = { label, box: place, hidden: false, revealed: false, exam: false, editing: false, selected: true,
    ...callbacks, onReveal: nothing, onEdit: nothing, onText: nothing, onMove: nothing, onMark: nothing, onGrade: nothing };
  await render(Label, props);
  translated("[data-label-pin]", "Label pin: {{label}}", { label: "Label" }, "aria-label");
  translated("[data-label-mark]", "Marked for exam", {}, "title");
  assert.equal(element(".glass-label-name").textContent, "Label", "an authored label equal to a UI key is not translated");
  await render(Label, { ...props, hidden: true });
  translated("[data-label-pin]", "Reveal hidden label", {}, "aria-label");

  const { default: Compare } = await import("../src/components/CompareSlider.tsx");
  await render(Compare, { value: 50, direction: "horizontal", before: es("Before"), after: es("After"), onChange: nothing, onCommit: nothing, onSwap: nothing, onDelete: nothing });
  translated("[data-compare-handle]", "Compare before and after", {}, "aria-label");
  translated("[data-compare-handle]", "{{value}} percent {{label}}", { value: 50, label: es("Before") }, "aria-valuetext");
  translated(".glass-compare-tools", "Compare", {}, "aria-label");

  const { default: Image } = await import("../src/components/GlassImage.tsx");
  const image = { id: "image", name: "median nerve.png", sheets: [], wrap: "behind", rot: 0, w: 200, h: 140, aspect: 10 / 7, locked: false };
  await render(Image, { image, place, selected: true, scroller: document.querySelector("main"), ...callbacks, onPatch: nothing, onDrop: nothing, onLiveSize: nothing });
  translated("[data-glass-image]", "Image, {{name}}", { name: image.name }, "aria-label");
  translated("[data-glass-lock]", "Lock image", {}, "aria-label");
  translated('[data-glass-wrap="behind"]', "Behind text", {}, "aria-label");
  translated('[data-glass-wrap="front"]', "In front of text", {}, "title");

  const { default: Voice } = await import("../src/components/GlassVoice.tsx");
  const memo = { id: "memo", text: "Auscultate before the second dose.", lang: "it-IT", duration: 1000, segments: [] };
  await render(Voice, { memo, place, note: "fixture.md", selected: true, ...callbacks });
  translated("[data-voice-play]", "Play voice memo", {}, "aria-label");
  assert.equal(element("[data-voice-text]").textContent, memo.text);
  assert.equal(element("[data-voice-lang]").textContent, "it-IT");
  await render(Voice, { memo: { ...memo, text: "" }, place, note: "fixture.md", selected: true, ...callbacks });
  translated("[data-voice-text]", "No transcript");

  const { CutoutView, ClipView, ExtraPageView } = await import("../src/components/GlassClippings.tsx");
  const cutout = { id: "cutout", name: "Page cutout.png", source: { kind: "paragraph_open", line: 5 }, sourceKind: "page", region: { x: 0, y: 0, w: 50, h: 50 } };
  await render(CutoutView, { cutout, place, selected: true, ...callbacks });
  translated("[data-cutout]", "Cutout: {{name}}", { name: cutout.name }, "aria-label");
  translated("[data-cutout]", "Jump to source on line {{line}}", { line: 5 }, "title");
  assert.equal(element(".glass-cutout-badge").textContent, cutout.name);
  const sheetProps = { place, selected: true, inkColor: "ink", inkSize: 2, ...callbacks, onText: nothing, onStrokes: nothing, onFold: nothing, onSave: nothing };
  await render(ClipView, { ...sheetProps, clip: { id: "clip", title: "", text: "", folded: false, strokes: [] } });
  translated("[data-clip-title]", "Clipped page");
  translated("[data-sheet-ink-toggle]", "Draw on this page", {}, "aria-label");
  await render(ExtraPageView, { ...sheetProps, page: { id: "page", title: "", text: "", paper: "plain", strokes: [] } });
  translated("[data-extra-title]", "Extra page");
});

test("Spanish Glass exam translates controls without changing questions or answers", async t => {
  const render = await browser(t);
  const { default: Exam } = await import("../src/components/ExamPanel.tsx");
  const item = { id: "card", kind: "card", cue: "How do the gates move?", answer: "Keep the gate open.", marked: true };
  const props = { items: [item], revealed: new Set(), index: 0, markedOnly: false, onIndex: nothing, onReveal: nothing, onMarkedOnly: nothing, onGrade: nothing, onClose: nothing };
  await render(Exam, props);
  translated("[data-exam-panel]", "Exam mode", {}, "aria-label");
  translated("[data-exam-close]", "Leave exam mode", {}, "aria-label");
  translated("[data-exam-wait]", "Press Space to reveal");
  for (const [selector, key] of [["reveal", "Reveal"], ["previous", "Previous"], ["next", "Next"]]) translated(`[data-exam-${selector}]`, key);
  for (const grade of ["again", "hard", "good", "easy"]) {
    const key = grade[0].toUpperCase() + grade.slice(1);
    assert.equal(element(`[data-exam-grade="${grade}"]`).textContent.trim().replace(/^\d\s+/, ""), es(key));
    assert.notEqual(es(key).toLowerCase(), grade);
  }
  assert.equal(element("[data-exam-cue]").textContent, item.cue);
  await render(Exam, { ...props, revealed: new Set([item.id]) });
  assert.equal(element("[data-exam-answer]").textContent, item.answer);
  await render(Exam, { ...props, items: [] });
  assert.ok(document.body.textContent.includes(es("This note has no bubbles, cards or labels yet.")));
});

test("Spanish swap localizes system metadata but preserves candidate titles and licence codes", async t => {
  const render = await browser(t);
  const candidate = { id: "enhanced", kind: "enhance", source: "enhance", sourceLabel: "enhanced on this machine", title: es("{{name}} sharpened", { name: "badge" }), licence: { code: "local" }, width: 640, height: 480 };
  const authored = { id: "authored", kind: "find", source: "vault", sourceLabel: "your vault", title: "AI card", licence: { code: "own" }, width: 900, height: 640 };
  window.desktop = { glass: async request => ({ ok: true, value: request.action === "swap-options" ? {
    element: { id: "image", kind: "image", quote: "", markdown: "", headings: [] }, kind: "enhance", actions: ["enhance", "find"], hooks: { enhance: true }, warnings: [], candidates: [{ id: "current", current: true }, candidate, authored],
  } : { swaps: [{ swapId: "last", title: "AI card", kind: "image", mode: "cover" }], proposals: [] } }) };
  const { default: Swap } = await import("../src/components/GlassSwapPanel.tsx");
  await render(Swap, { note: "fixture.md", vault: "fixture", element: { id: "image", kind: "image", line: 1 }, onClose: nothing, onApplied: nothing });
  translated('[data-swap-kind="enhance"]', "Enhance");
  translated('[data-swap-kind="find"]', "Find better");
  assert.equal(element(".glass-swap-head strong").textContent, es("Change {{kind}}", { kind: es("Image") }));
  const metadata = element('[data-swap-candidate="enhanced"] .glass-swap-meta').textContent;
  assert.ok(metadata.includes(es("enhanced on this machine")));
  assert.ok(metadata.includes("LOCAL · 640×480"));
  assert.equal(element('[data-swap-candidate="enhanced"] .glass-swap-title').textContent, candidate.title);
  assert.equal(element('[data-swap-candidate="authored"] .glass-swap-title').textContent, "AI card");
  assert.ok(element('[data-swap-candidate="authored"] .glass-swap-meta').textContent.includes(es("your vault")));
  assert.equal(element("[data-swap-history] span").textContent, es("Last change: {{title}} ({{mode}})", { title: "AI card", mode: es("Cover") }));
  assert.equal(document.querySelector("[data-swap-restore]"), null, "undo is owned by the unified Glass history controls");
});

test("generated magnet labels translate while authored text equal to a UI key stays verbatim", () => {
  for (const [kind, fields, key] of [["card", { card: "ai" }, "AI card"], ["card", {}, "Card"], ["label", {}, "Label"], ["voice", {}, "Voice memo"], ["sticky", {}, "Sticky note"]]) {
    assert.equal(magnetLabel(kind, fields, es), es(key));
    assert.notEqual(magnetLabel(kind, fields, es), en(key));
  }
  assert.equal(magnetLabel("card", { card: "ai", title: "AI card" }, es), "AI card");
  assert.equal(magnetLabel("sticky", { text: "Sticky note" }, es), "Sticky note");
  assert.equal(magnetLabel("image", { name: "Image" }, es), "Image");
  assert.equal(magnetLabel("label", { text: "Label" }, es), "Label");
  assert.equal(magnetLabel("clip", { title: "Clipped page" }, es), "Clipped page");
  assert.equal(magnetLabel("extra-page", { title: "Extra page" }, es), "Extra page");
  assert.equal(magnetLabel("cutout", { name: "Page cutout" }, es), "Page cutout");
  assert.equal(magnetLabel("label", {}), "Label", "English export uses the same readable fallback without a translator");
});

test("Spanish calculator flags and errors preserve input data without English prose", async t => {
  const render = await browser(t);
  const pending = new Map();
  let nextTimer = 0;
  t.mock.method(window, "setTimeout", callback => { pending.set(++nextTimer, callback); return nextTimer; });
  t.mock.method(window, "clearTimeout", timer => pending.delete(timer));
  async function evaluateDebouncedCard() {
    assert.equal(pending.size, 1, "the rendered card schedules one real evaluation");
    const [callback] = pending.values();
    pending.clear();
    await act(callback);
  }
  const { CalcCardBody } = await import("../src/components/GlassLiveCard.tsx");
  const { evaluateCalc } = await import("../shared/calc-model.mjs");
  const card = { id: "calc", formula: "dose", inputs: [{ key: "dose", label: "Dose", unit: "mg", min: 0, max: 10 }], unit: "mg", precision: 2, citation: "Synthetic" };
  await render(CalcCardBody, { card, values: { dose: "12" }, onChange: nothing });
  await evaluateDebouncedCard();
  translated('[data-card-flag="dose"]', "{{label}} {{value}} {{unit}} is above the accepted {{range}}.", { label: "Dose", value: 12, unit: "mg", range: "0 – 10 mg" });
  assert.equal(element("[data-card-value]").textContent, "12", "out-of-range values are never clamped");
  const result = await evaluateCalc(card, { dose: "not a number" });
  assert.equal(typeof result.error, "object");
  assert.equal(result.error.values.label, "Dose");
  assert.notEqual(es(result.error.key, result.error.values), en(result.error.key, result.error.values));
  await render(CalcCardBody, { card: { ...card, formula: "unknown" }, values: { dose: "2" }, onChange: nothing });
  await evaluateDebouncedCard();
  translated("[data-card-error]", "The formula uses {{name}}, which is not one of the card's inputs.", { name: "unknown" });
});

test("compiled catalogs agree with their source fragments", () => {
  for (const language of ["en", "es", "ca", "ro", "zh"]) {
    const folder = new URL(`${language}/`, catalogs), merged = {};
    for (const file of readdirSync(folder).filter(file => file.endsWith(".json")).sort()) {
      const fragment = JSON.parse(readFileSync(new URL(file, folder), "utf8"));
      for (const [key, value] of Object.entries(fragment)) {
        assert.ok(!Object.hasOwn(merged, key), `${language}/${file}: duplicate ${key}`);
        const placeholders = text => [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]))].sort();
        assert.deepEqual(placeholders(value), placeholders(key), `${language}/${file}: preserve semantic placeholders in ${key}`);
        merged[key] = value;
      }
    }
    assert.deepEqual(JSON.parse(readFileSync(new URL(`${language}.json`, catalogs), "utf8")), merged, `${language}: run the official locale generator`);
  }
});

test("Spanish export and shared layers translate only generated labels", async t => {
  const render = await browser(t);
  const magnets = [
    { id: "generated", fields: { kind: "card", card: "ai" } },
    { id: "authored", fields: { kind: "card", card: "ai", title: "AI card" } },
    { id: "label", fields: { kind: "label" } },
    { id: "prompt", fields: { kind: "card", card: "prompt", question: "How does spacing help?" } },
    { id: "clip", fields: { kind: "clip", title: "Field notes", text: "Selected source" } },
    { id: "voice", fields: { kind: "voice", duration: 3 } },
  ];
  window.desktop = { glass: async () => ({ magnets }) };
  const { GlassExport } = await import("../src/components/GlassExport.tsx");
  await render(GlassExport, { note: "fixture.md", close: nothing, pdf: async () => {} });
  assert.match(element(".glass-export-note").textContent, /la nota y la bóveda no cambian/u);
  const choice = [...document.querySelectorAll(".glass-export-modes label")].find(label => label.textContent === es("速查表"));
  assert.ok(choice);
  await act(() => choice.querySelector("input").click());
  assert.deepEqual([...document.querySelectorAll(".glass-export-order input")].map(input => input.getAttribute("aria-label")),
    [es("AI card"), "AI card", es("Label"), "How does spacing help?", "Field notes", es("Voice memo")]);
  const { default: Shared } = await import("../src/components/SharedGlassLayer.tsx");
  const surface = document.createElement("section");
  document.body.append(surface);
  await render(Shared, { root: surface, editor: () => undefined });
  translated("[data-shared-glass]", "Shared glass (read-only)", {}, "aria-label");
});

test("Spanish print localizes generated headings and connections without rewriting source text", async t => {
  await browser(t);
  const { paintGlassPrint } = await import("../src/editor/glass-print.ts");
  const magnets = [
    { id: "generated", fields: { kind: "card", card: "ai" } },
    { id: "authored", fields: { kind: "card", card: "ai", title: "AI card", answer: "Keep the English source sentence." } },
    { id: "arrow", fields: { kind: "arrow", from: { kind: "magnet", magnet: "generated" }, to: { kind: "magnet", magnet: "authored" }, label: "Between source facts" } },
    { id: "missing", fields: { kind: "arrow", from: { kind: "magnet", magnet: "gone" }, to: { kind: "element" } } },
  ];
  await paintGlassPrint(document.querySelector("main"), { note: "review.md", title: "Glass handout", magnets, scope: "handout" });
  assert.equal(element(".glass-print h1").textContent, `Glass handout — ${es("玻璃讲义")}`);
  assert.deepEqual([...document.querySelectorAll(".glass-print-card > strong")].map(node => node.textContent), [es("AI card"), "AI card"]);
  assert.equal(element(".glass-print-card p").textContent, "AI card");
  assert.ok(element(".glass-print").textContent.includes("Keep the English source sentence."));
  translated(".glass-print-arrows > strong", "Connections");
  assert.deepEqual([...document.querySelectorAll(".glass-print-arrows li")].map(node => node.textContent), [
    `${es("AI card")} → AI card — Between source facts`,
    `${es("Magnet {{id}}", { id: "gone" })} → ${es("Page element")}`,
  ]);
});

test("Glass print keeps stock sticker art and valid ink as SVG", async t => {
  await browser(t);
  const { paintGlassPrint } = await import("../src/editor/glass-print.ts");
  const main = element("main");
  main.innerHTML = "<p>Original page text.</p>";
  const input = { note: "review.md", title: "Glass", magnets: [
    { id: "star", fields: { kind: "sticker", sticker: "star" } },
    { id: "trail", fields: { kind: "ink", tool: "pen", color: "#24292f", size: 4, parts: [{ points: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] }] } },
  ] };
  await paintGlassPrint(main, { ...input, scope: "page" });
  assert.equal(main.innerHTML, "<p>Original page text.</p>");
  await paintGlassPrint(main, { ...input, scope: "flat" });
  assert.equal(main.firstElementChild.textContent, "Original page text.");
  assert.equal(element('[data-kind="sticker"] svg').getAttribute("viewBox"), "0 0 32 32");
  assert.ok(element('[data-kind="sticker"] svg path').getAttribute("d"));
  assert.ok(element('[data-kind="ink"] svg path').getAttribute("d"));
});

test("Spanish stickers expose localized names and controls for every stock sticker", async t => {
  const render = await browser(t);
  const { default: Sticker } = await import("../src/components/StickerView.tsx");
  const { stickerIds, stickerName } = await import("../src/glass/sticker-model.ts");
  const callbacks = { onSelect: nothing, onRotate: nothing, onNudge: nothing, onDelete: nothing };
  for (const id of stickerIds) {
    const sticker = { id: "sticker", sticker: id, x: 0, y: 0, w: 72, h: 72, rotate: 0 };
    await render(Sticker, { sticker, place, selected: true, ...callbacks });
    translated('[data-magnet="sticker"]', stickerName(sticker), {}, "aria-label");
  }
  translated("[data-sticker-rotate]", "Rotate sticker", {}, "aria-label");
  translated("[data-sticker-rotate]", "Turn the sticker", {}, "title");
  translated("[data-sticker-delete]", "Delete sticker", {}, "aria-label");
  translated("[data-sticker-delete]", "Move sticker to trash", {}, "title");
  await render(Sticker, { sticker: { id: "custom", image: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E", rotate: 0 }, place, selected: false, ...callbacks });
  translated('[data-magnet="custom"]', "Custom sticker", {}, "aria-label");
});

test("Catalan stop descriptions use the bar's names", () => {
  const ca = createTranslator("ca");
  assert.ok(ca("Listen to Key").includes(ca("Key")));
  assert.ok(ca("Compare with Full · C").includes(ca("Full")));
  assert.ok(ca("Full shows every word the author wrote.").includes(ca("Full")));
  assert.ok(ca("Section titles stay through Takeaway, so every line keeps its place.").includes(ca("Takeaway")));
  const ladder = ca("Ladder: Key, Takeaway, Topic");
  for (const key of ["Key", "Takeaway", "Topic"]) assert.ok(ladder.includes(ca(key)), key);
});
test("Spanish catalogs never fall back to English UI labels", () => {
  const spanish = JSON.parse(readFileSync(new URL("es.json", catalogs), "utf8"));
  const english = JSON.parse(readFileSync(new URL("en.json", catalogs), "utf8"));

  const unchanged = new Map([
    ["Base", "Spanish cognate"], ["Total", "Spanish cognate"], ["Bases", "Spanish cognate"], ["Kraft", "Spanish paper name"], ["Corte", "Spanish source mode name"], ["Estudio", "Spanish mode name"],
    ["No", "Spanish negation"], ["Clip_tool", "Spanish cognate"], ["Extra_tool", "Spanish cognate"], ["Tutor", "Spanish cognate"], ["Tutor_view", "Spanish cognate"], ["Canvas_view", "feature name"], ["local", "Spanish cognate"], ["variable", "Spanish cognate"],
    ["排版", "Visual is a Spanish adjective"], ["编辑器", "Editor is a Spanish noun"],
    ["Dataview", "plugin name"], ["Glass", "feature name"], ["Canvas", "feature name (JSON Canvas board)"], ["Canvas…", "feature name (JSON Canvas board)"], ["Payload", "feature name"], ["OKF", "format identifier"], ["HTML", "format identifier"], ["Markdown", "format identifier"], ["Marp", "format identifier"],
    ["Emoji：:smile:", "emoji shortcode syntax"], ["{{what}}: {{old}} → {{new}}", "interpolation and punctuation only"], ["{{what}}: {{value}}", "interpolation and punctuation only"],
    ["{{value}} min", "standard time unit"], ["{{value}} h", "standard time unit"], ["{{value}} d", "standard time unit"],
  ]);
  const leaks = [];
  for (const [key, value] of Object.entries(english)) {
    if (unchanged.has(key) || key.includes("Answer with JSON:")) continue;
    if (!/[A-Za-z]/.test(value.replace(/\{\{.*?\}\}/g, ""))) continue;
    const base = key.replace(/_(zero|one|two|few|many|other)$/, "");
    const translatedValue = spanish[key] ?? spanish[base];
    if (!translatedValue || translatedValue === value) leaks.push(key);
  }
  assert.deepEqual(leaks, [], "English UI labels, including single words, must have Spanish translations");
});
