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
let server, dom, FoldRecall, FoldCourse, FoldPatient, recall, t, foldDocumentLadder, extractUnits, tutorReply;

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
  window.Element.prototype.scrollIntoView = () => {};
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
  ({ tutorReply } = await server.ssrLoadModule("/src/components/tutor-verbs.ts"));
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

// Intent: on request Tutor names what a teach-back missed or got wrong against the Key level, labelled AI, and each point offers Make card.
const canal = "# Canal\n\n## Gate\n\nWait **5 min** before opening the gate. The spare hinge is in the cupboard.\n\nNever cross the marked line.\n\nInspect the seal.\n";
const explained = "Wait ten minutes before opening the gate. Check that the seal is sound.";
const verdict = JSON.stringify({ points: [
  { line: 1, verdict: "wrong", note: "You said ten minutes; the wait is 5 min.", question: "How long do you wait before opening the gate?" },
  { line: 2, verdict: "missed", note: "You left out the marked line.", question: "What must you never cross?" },
] });
// An agent's raw text goes through the app's own reply parser, as in the live bridge.
async function teachBack(bodies) {
  const asks = [];
  const judge = (draft, question) => {
    const reply = Promise.resolve(bodies[asks.length]).then(body => tutorReply(draft, question, body));
    asks.push({ draft, reply });
    return reply;
  };
  const root = await mount(createElement(FoldRecall, { ladder: foldDocumentLadder(canal), title: "Canal", note: "Canal.md", canAccept: true, close() {}, judge }));
  const dialog = document.querySelector(".fold-recall");
  await click(dialog.querySelector(".fold-teach-toggle"));
  const field = dialog.querySelector(".fold-teach-back textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(field, explained);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => { dialog.querySelector(".fold-teach-back form").requestSubmit(); });
  await act(async () => {});
  const ask = async () => { const pressed = button(dialog, t("Ask AI what I missed")); pressed.focus(); await click(pressed); };
  return { asks, dialog, ask, points: () => [...dialog.querySelectorAll(".fold-teach-ai li")], leave: () => act(async () => root.unmount()) };
}

test("teach-back asks Tutor only on request, then names each miss under an AI label", async () => {
  const { asks, dialog, ask, points, leave } = await teachBack([verdict]);
  try {
    const local = () => [...dialog.querySelectorAll(".fold-teach-report > ul > li")].map(item => item.dataset.grade);
    const before = local();
    assert.equal(before.length, 3, "the local check answers first");
    assert.equal(asks.length, 0, "nothing leaves the app before the reader asks");
    await ask();
    assert.equal(asks.length, 1);
    assert.equal(asks[0].draft.verb, "teach");
    assert.equal(asks[0].draft.anchor.block, "1. Wait **5 min** before opening the gate.\n2. Never cross the marked line.\n3. Inspect the seal.");
    assert.equal(asks[0].draft.anchor.quote, explained);
    assert.deepEqual(points().map(item => [...item.querySelectorAll("strong, q, q + span")].map(part => part.textContent)), [
      [t("Wrong"), "Wait 5 min before opening the gate.", "You said ten minutes; the wait is 5 min."],
      [t("Missed"), "Never cross the marked line.", "You left out the marked line."],
    ]);
    assert.equal(dialog.querySelector(".fold-teach-ai h3").textContent, `${t("AI")} · ${t("Key")}`);
    assert.equal(document.activeElement?.id, "fold-teach-ai", "the answer takes the focus its button had");
    assert.deepEqual(local(), before, "the local check stays as it was");
  } finally { await leave(); }
});

test("a teach-back miss becomes a card only after Accept, with the Key line as its answer", async () => {
  const { ask, points, leave } = await teachBack([verdict]);
  const sent = () => glassRequests.filter(request => request.action === "srs-card" && request.note === "Canal.md");
  try {
    await ask();
    await click(button(points()[0], t("Make card")));
    assert.equal(points()[0].querySelector(".fold-card-question").textContent, "How long do you wait before opening the gate?");
    assert.equal(sent().length, 0, "a proposal saves nothing");
    await click(button(points()[0], t("Accept")));
    await act(async () => {});
    assert.deepEqual(sent().map(({ front, back }) => ({ front, back })), [
      { front: "How long do you wait before opening the gate?", back: "Wait **5 min** before opening the gate." },
    ]);
    assert.equal(points()[0].querySelector("[role=status]").textContent, t("Accepted"));
    assert.ok(document.activeElement === points()[0].querySelector("[role=status]"), "the replaced Accept hands its focus on");
    assert.ok(button(points()[1], t("Make card")), "the other miss still offers its card");
  } finally { await leave(); }
});

test("a teach-back answer Tutor garbles is an error the reader can retry, never nothing missed", async () => {
  const outside = JSON.stringify({ points: [{ line: 9, verdict: "missed", note: "Gone.", question: "Which line?" }] });
  const { dialog, ask, points, leave } = await teachBack([outside, "```json\n{\"points\":[]}\n```"]);
  try {
    await ask();
    assert.equal(dialog.querySelector("[role=alert]").textContent, t("Tutor did not return a valid verdict. Try again."));
    assert.equal(dialog.querySelectorAll(".fold-teach-ai").length, 0);
    await ask();
    assert.equal(dialog.querySelectorAll("[role=alert]").length, 0);
    assert.equal(points().length, 0);
    assert.equal(dialog.querySelector(".fold-teach-ai p").textContent, t("AI found nothing missed or wrong."));
  } finally { await leave(); }
});

test("a late Tutor answer never lands on an edited teach-back", async () => {
  const late = Promise.withResolvers();
  const { asks, dialog, ask, leave } = await teachBack([late.promise]);
  try {
    await ask();
    await click(button(dialog, t("Edit explanation")));
    await act(async () => { dialog.querySelector(".fold-teach-back form").requestSubmit(); });
    await act(async () => { late.resolve(verdict); await asks[0].reply; });
    await act(async () => {});
    assert.ok(dialog.querySelector(".fold-teach-report"), "the new local result shows");
    assert.equal(dialog.querySelectorAll(".fold-teach-ai").length, 0);
  } finally { await leave(); }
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

