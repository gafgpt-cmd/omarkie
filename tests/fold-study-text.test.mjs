import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const borrowed = ["window", "document", "navigator", "Node", "NodeFilter", "HTMLElement", "Element", "DocumentFragment", "Range", "Text",
  "getComputedStyle", "localStorage", "CSS", "Event", "KeyboardEvent", "MouseEvent", "CustomEvent", "DOMRect", "SVGElement",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLDialogElement", "MutationObserver", "getSelection",
  "requestAnimationFrame", "cancelAnimationFrame"];
const stubbed = ["IntersectionObserver", "ResizeObserver", "matchMedia", "MediaRecorder", "AudioContext", "Worker", "IS_REACT_ACT_ENVIRONMENT"];
const previous = new Map();
const glassRequests = [], graded = [];
let server, dom, FoldRecall, FoldCourse, FoldPatient, recall, t, foldDocumentLadder, extractUnits;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const note = "# Ward\n\n**Paciente ficticio:** Mujer de 68 años con disnea. **Motivo:** recibe 40 mg de furosemida cada 12 h. " +
  "La diuresis supera 100 mL/h tras la dosis. El potasio se revisa cada mañana.\n";
const marker = /\*\*|^#+ |^- /mu;

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  window.IntersectionObserver = window.ResizeObserver = Observer;
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
  window.HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute("open", ""); };
  window.HTMLDialogElement.prototype.close ??= function close() { this.removeAttribute("open"); };
  // A browser that lists a microphone and then refuses to open it.
  Object.defineProperty(window.navigator, "mediaDevices", { value: { getUserMedia: async () => { throw new Error("Could not start audio source"); } } });
  window.MediaRecorder = class { static isTypeSupported() { return true; } };
  window.AudioContext = class {};
  window.Worker = class {
    postMessage(input) {
      // The course folder worker gets note batches: each note folds to one excerpt cell holding Markdown.
      if (Array.isArray(input)) {
        const data = input.map(({ relative }) => ({ relative, fold: { title: "A", line: 1, cells: [{ line: 3, kind: "excerpt", section: "", text: "**Motivo:** disnea - de reposo" }] } }));
        queueMicrotask(() => this.onmessage({ data }));
        return;
      }
      const { reference, answer } = input;
      graded.push(reference);
      queueMicrotask(() => this.onmessage({ data: recall.gradeTeachBack(reference, answer) }));
    }
    terminate() {}
  };
  window.desktop = {
    async voice({ action }) {
      return action === "info" ? { ok: true, value: { configured: true, valid: true, key: "k", language: "es", maxSeconds: 60 } } : { ok: false };
    },
    async glass(request) { glassRequests.push(request); return { ok: true, value: {} }; },
    async readNotes(names) { return { ok: true, value: names.map(relative => ({ relative, content: note })) }; },
    async courseRecall() {
      return { ok: true, value: { incomplete: false, cards: [{ id: "c1", note: "a.md", line: 3, misses: 2, front: "**Motivo:** ¿dosis?", back: "- 40 mg cada 12 h" }] } };
    },
  };
  for (const key of [...borrowed, ...stubbed]) {
    const value = key === "window" ? window : key === "IS_REACT_ACT_ENVIRONMENT" ? true : window[key];
    expose(key, typeof value === "function" && /^[a-z]/.test(key) ? value.bind(window) : value);
  }
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ FoldRecall } = await server.ssrLoadModule("/src/components/fold/FoldRecall.tsx"));
  FoldCourse = (await server.ssrLoadModule("/src/components/fold/FoldCourse.tsx")).default;
  recall = await server.ssrLoadModule("/src/components/fold/recall.ts");
  ({ t } = await server.ssrLoadModule("/src/i18n.ts"));
  ({ foldDocumentLadder, extractUnits } = await server.ssrLoadModule("/shared/fold-units.mjs"));
  ({ FoldPatient } = await server.ssrLoadModule("/src/components/fold/FoldPatient.tsx"));
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

async function mount(element) {
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  await act(async () => root.render(element));
  return root;
}
const click = element => act(async () => { element.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
const button = (scope, label) => [...scope.querySelectorAll("button")].find(item => item.textContent === label || item.getAttribute("aria-label") === label);

test("recall shows plain text while grading and the saved card keep the Markdown source", async () => {
  const ladder = foldDocumentLadder(note);
  const question = recall.recallRounds(ladder)[0].questions[0];
  assert.match(`${question.cue}\n${question.hidden.join("\n")}`, /\*\*/u, "the fixture puts markers in the recall text");
  const root = await mount(createElement(FoldRecall, { ladder, title: "Ward", note: "Ward.md", canAccept: true, close() {} }));
  try {
    const dialog = document.querySelector(".fold-recall");
    const cue = dialog.querySelector(".fold-recall-cue").textContent, answer = dialog.querySelector(".exam-answer").textContent;
    assert.doesNotMatch(cue, marker, cue);
    assert.doesNotMatch(answer, marker, answer);
    assert.ok(cue.includes("Paciente ficticio:") || answer.includes("Paciente ficticio:"), "the words stay");
    await click(button(dialog, t("I don’t know")));
    await click(button(dialog, t("Make card")));
    const draft = recall.recallCard(question), accept = button(dialog, t("Accept"));
    assert.doesNotMatch(accept.getAttribute("aria-label"), marker, accept.getAttribute("aria-label"));
    await click(accept);
    const sent = glassRequests.find(request => request.action === "srs-card");
    assert.equal(sent.front, draft.front, "the card front written to disk is byte-identical");
    assert.equal(sent.back, draft.back, "the card back written to disk is byte-identical");
    assert.match(`${sent.front}\n${sent.back}`, /\*\*/u);
  } finally { await act(async () => root.unmount()); }
});

test("teach-back quotes plain text and grades against the Markdown source", async () => {
  const ladder = foldDocumentLadder(note);
  const root = await mount(createElement(FoldRecall, { ladder, title: "Ward", note: "Ward.md", canAccept: true, close() {} }));
  try {
    const dialog = document.querySelector(".fold-recall");
    await click(dialog.querySelector(".fold-teach-toggle"));
    const field = dialog.querySelector(".fold-teach-back textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(field, "Mujer de 68 años con disnea.");
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => { dialog.querySelector(".fold-teach-back form").requestSubmit(); });
    await act(async () => {});
    const quotes = [...dialog.querySelectorAll(".fold-teach-report q")].map(item => item.textContent);
    assert.ok(quotes.length);
    for (const quote of quotes) assert.doesNotMatch(quote, marker, quote);
    const reference = recall.teachBackSections(ladder, "Ward").flatMap(section => section.facts);
    assert.deepEqual(graded.at(-1), reference.filter(fact => graded.at(-1).includes(fact)), "the grader gets the section facts unchanged");
    assert.match(graded.at(-1).join("\n"), /\*\*/u, "with their Markdown markers");
  } finally { await act(async () => root.unmount()); }
});

for (const mode of ["recall", "teach-back"]) {
  test(`D10: ${mode} keeps microphone focus when capture fails to start`, async () => {
    const media = window.navigator.mediaDevices, original = media.getUserMedia;
    let rejectCapture;
    media.getUserMedia = () => new Promise((_, reject) => { rejectCapture = reject; });
    const root = await mount(createElement(FoldRecall, { ladder: foldDocumentLadder(note), title: "Ward", note: "Ward.md", canAccept: true, close() {} }));
    try {
      const dialog = document.querySelector(".fold-recall");
      if (mode === "teach-back") await click(dialog.querySelector(".fold-teach-toggle"));
      const mic = [...dialog.querySelectorAll("button")].find(item =>
        item.getAttribute("aria-label") === t("Speak your answer") || item.textContent === t("Speak your answer"));
      mic.focus();
      await click(mic);
      assert.equal(mic.disabled, false, "a pending microphone does not surrender native focus");
      assert.equal(mic.getAttribute("aria-disabled"), "true");
      await act(async () => rejectCapture(new Error("Could not start audio source")));
      assert.equal(dialog.querySelector(".srs-error")?.textContent, t("Could not start the microphone. Check its permission or type your explanation."));
      assert.ok(document.activeElement === mic, "the user can retry without tabbing back to the microphone");
      assert.equal(mic.getAttribute("aria-disabled"), null);
    } finally {
      media.getUserMedia = original;
      await act(async () => root.unmount());
    }
  });
}

test("recall keeps keyboard focus after Make card, Cancel and Accept", { timeout: 15_000 }, async () => {
  const root = await mount(createElement(FoldRecall, { ladder: foldDocumentLadder(note), title: "Ward", note: "Ward.md", canAccept: true, close() {} }));
  try {
    const dialog = document.querySelector(".fold-recall");
    await click(button(dialog, t("I don’t know")));
    const make = button(dialog, t("Make card"));
    make.focus();
    await click(make);
    // Compare labels: a failed assert.equal on DOM nodes makes node inspect the whole JSDOM graph.
    assert.equal(focused(), t("Accept"), "Make card hands focus to Accept");
    await click(button(dialog, t("Cancel")));
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.equal(focused(), t("Make card"), "Cancel returns to the replacement Make card button");
    await click(document.activeElement);
    assert.equal(focused(), t("Accept"));
    await click(document.activeElement);
    await act(async () => {});
    assert.match(focused(), new RegExp(`^(${[t("Next"), t("Next round"), t("Finish")].join("|")})$`, "u"), "Accept hands focus to Next");
  } finally { await act(async () => root.unmount()); }
});

test("patient Save keeps focus while saving and refuses before review", { timeout: 15_000 }, async () => {
  const content = "# Alta\n\n## Medicines\n\nTake furosemide 40 mg every morning.\n";
  const units = extractUnits(content);
  let release;
  const saves = [];
  window.desktop.exportHtml = (...args) => { saves.push(args); return new Promise(resolve => { release = () => resolve({ ok: true, value: "/tmp/x.html" }); }); };
  const root = await mount(createElement(FoldPatient, { content, units, close() {} }));
  try {
    const dialog = document.querySelector(".fold-patient");
    await click(button(dialog, t("Preview handout")));
    const save = button(dialog, t("Save printable handout"));
    await click(save);
    assert.equal(saves.length, 0, "Save before the review check does nothing");
    await act(async () => { dialog.querySelector(".fold-patient-review input").click(); });
    save.focus();
    await click(save);
    assert.equal(saves.length, 1);
    // jsdom keeps focus on a disabled button; Chromium drops it to <body>, so the button must stay enabled.
    assert.equal(save.disabled, false, "Save stays focusable while the file is written");
    assert.equal(save.getAttribute("aria-disabled"), "true");
    assert.equal(focused(), t("Save printable handout"), "the pressed Save button keeps focus while the file is written");
    await act(async () => { release(); });
    assert.equal(focused(), t("Save printable handout"));
  } finally { await act(async () => root.unmount()); }
});

function focused() { return document.activeElement?.localName === "button" ? document.activeElement.textContent : String(document.activeElement?.localName); }

test("course weak spots show cards as plain text", async () => {
  const root = await mount(createElement(FoldCourse, { vault: "/v", initialFolder: "", documents: [], inventoryIncomplete: false,
    files: [{ name: "a.md", path: "/v/a.md", relative: "a.md", isDirectory: "false" }], close() {}, open: async () => true }));
  try {
    for (let i = 0; i < 5 && !document.querySelector(".fold-course-cards"); i++) await act(async () => {});
    const card = document.querySelector(".fold-course-cards li");
    assert.ok(card, "the weak spot renders");
    assert.equal(card.querySelector("strong").textContent, "Motivo: ¿dosis?");
    assert.equal(card.querySelector("span").textContent, "40 mg cada 12 h");
    for (let i = 0; i < 5 && !document.querySelector(".fold-estudio-table td a"); i++) await act(async () => {});
    assert.equal(document.querySelector(".fold-estudio-table td a")?.textContent, "Motivo: disnea - de reposo");
  } finally { await act(async () => root.unmount()); }
});

