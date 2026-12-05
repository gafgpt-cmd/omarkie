import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

process.env.OMARKIE_LANGUAGE = "en";

// A review session over a study store that, like the real one, lists only the cards still due:
// a graded card leaves the list.
const previous = new Map();
let server, dom, SrsPanel, store;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  const { window } = dom;
  // jsdom has no modal dialogs; opening one is all the rescue sheet asks of it.
  window.HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute("open", ""); };
  window.desktop = {
    async glass(request) {
      store.requests.push(request);
      if (request.action === "srs-due") {
        if (store.offline) return { ok: false, error: "Study storage refused the change." };
        return { ok: true, value: { due: store.cards.map(card => ({ ...card })), count: store.cards.length, total: store.total, learning: 0 } };
      }
      if (request.action === "srs-review") { store.cards = store.cards.filter(card => card.id !== request.id); return { ok: true, value: {} }; }
      if (request.action === "srs-rescue") return { ok: true, value: { card: store.cards.find(card => card.id === request.id), proposals: [], version: "1", vault: "/vault" } };
      return { ok: false, error: "Unexpected request." };
    },
  };
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage", "CustomEvent", "KeyboardEvent"]) expose(key, window[key]);
  expose("getComputedStyle", window.getComputedStyle.bind(window));
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  SrsPanel = (await server.ssrLoadModule("/src/components/SrsPanel.tsx")).default;
});
after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

// One topic, most overdue first: the session asks them in this order.
const card = (id, front, overdue, lapses = 0) => ({
  id, note: "Cardiology.md", noteId: "note-1", front, back: `${front} answer`, dueIn: -overdue, stability: 1, answerMs: 30_000,
  source: "manual", lapses,
});

async function openReview(t, cards) {
  const { createRoot } = await import("react-dom/client");
  store = { cards, total: cards.length, requests: [], offline: false };
  const root = createRoot(document.getElementById("root"));
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(SrsPanel, { close() {}, async openSource() {} })));
  const find = selector => document.querySelector(selector);
  const click = selector => act(async () => { assert.ok(find(selector), selector); find(selector).click(); });
  return {
    click,
    front: () => find("[data-srs-front]")?.textContent ?? null,
    count: () => find("[data-srs-count]").textContent,
    // The first press shows the answer, the second writes the grade. The grade flashes on the panel until its
    // feedback timer clears it; waiting for that leaves every run with the same timers.
    async answer(grade) {
      await click(`[data-srs-grade=${grade}]`); await click(`[data-srs-grade=${grade}]`);
      while (find("[data-srs-panel]").dataset.feedback) await act(() => new Promise(resolve => window.requestAnimationFrame(resolve)));
    },
    async rescueThenCancel() {
      await click("[data-srs-rescue]");
      assert.ok(find("[data-leech-rescue]"), "the rescue sheet opened");
      const cancel = [...find("[data-leech-rescue]").querySelectorAll("button")].find(button => button.textContent === "Cancel");
      await act(async () => cancel.click());
      assert.equal(find("[data-leech-rescue]"), null, "the rescue sheet closed");
    },
  };
}

test("cancelling a rescue after answering a card stays on the card under review", async t => {
  const review = await openReview(t, [card("a", "Atrium", 3000), card("b", "Bundle of His", 2000, 3), card("c", "Chordae", 1000)]);
  assert.equal(review.front(), "Atrium");
  assert.equal(review.count(), "1 / 3");
  await review.answer("good");
  assert.equal(review.front(), "Bundle of His");
  await review.rescueThenCancel();
  assert.equal(review.front(), "Bundle of His", "nothing was answered or skipped by cancelling");
  // The answered card is no longer due, so two cards are left and this is the first of them.
  assert.equal(review.count(), "1 / 2");
  await review.answer("good");
  assert.equal(review.front(), "Chordae");
  await review.answer("good");
  assert.equal(review.front(), null);
  assert.equal(review.count(), "Session finished");
  assert.deepEqual(store.requests.filter(request => request.action === "srs-review").map(request => request.id), ["a", "b", "c"]);
});

test("cancelling a rescue on the last card does not end the session", async t => {
  const review = await openReview(t, [card("a", "Atrium", 3000), card("b", "Bundle of His", 2000, 3)]);
  await review.answer("good");
  await review.rescueThenCancel();
  assert.equal(review.front(), "Bundle of His");
  assert.equal(review.count(), "1 / 1");
});

test("cancelling a rescue on the first card changes nothing", async t => {
  const review = await openReview(t, [card("b", "Bundle of His", 3000, 3), card("c", "Chordae", 1000)]);
  await review.rescueThenCancel();
  assert.equal(review.front(), "Bundle of His");
  assert.equal(review.count(), "1 / 2");
});

test("a session keeps its place when the due cards cannot be read again", async t => {
  const review = await openReview(t, [card("a", "Atrium", 3000), card("b", "Bundle of His", 2000, 3), card("c", "Chordae", 1000)]);
  await review.answer("good");
  store.offline = true;
  await review.rescueThenCancel();
  assert.equal(review.front(), "Bundle of His");
  assert.equal(review.count(), "2 / 3");
  assert.equal(document.querySelector(".srs-error").textContent, "Study storage refused the change.");
});

test("cancelling a rescue does not bring a skipped card back", async t => {
  const review = await openReview(t, [card("a", "Atrium", 3000), card("b", "Bundle of His", 2000, 3), card("c", "Chordae", 1000)]);
  await review.click("[data-srs-next]");
  assert.equal(review.front(), "Bundle of His");
  await review.rescueThenCancel();
  // The skipped card is still due, so it keeps its place ahead of this one.
  assert.equal(review.front(), "Bundle of His");
  assert.equal(review.count(), "2 / 3");
});
