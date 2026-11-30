import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { mergeEstudio } from "../shared/fold-estudio.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

let server, projectEstudio, FoldEstudio;
before(async () => {
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  ({ projectEstudio, FoldEstudio } = await server.ssrLoadModule("/src/components/fold/FoldEstudio.tsx"));
});
after(() => server?.close());

function fixture(markdown, selected, quote, startAt = 0) {
  const units = extractUnits(markdown), [unit] = units;
  const start = unit.text.indexOf(quote, startAt);
  assert.notEqual(start, -1);
  const evidence = { elementId: unit.elementId, quote, sentence: 0, start, end: start + quote.length };
  const sheet = mergeEstudio([{ oneLiner: { text: quote, stars: 0, evidence: [evidence] } }]);
  const mark = { id: "saved-highlight", kind: "highlight", line: unit.line, quote: selected };
  return { units, sheet, mark, evidence };
}

test("Estudio does not project a 1 mg highlight onto evidence for 11 mg", () => {
  const { units, sheet, mark, evidence } = fixture("Use 1 mg initially, not 11 mg.", "1 mg", "11 mg");
  const result = projectEstudio(sheet, units, [mark], []);
  assert.deepEqual(result.missing, [mark]);
  assert.equal(result.marks.has(evidence), false);
});

test("Estudio projects highlights that partially overlap an evidence span", () => {
  const { units, sheet, mark, evidence } = fixture("Start now, not later.", "Start now", "now, not later");
  const result = projectEstudio(sheet, units, [mark], []);
  assert.deepEqual(result.marks.get(evidence), [mark]);
  assert.deepEqual(result.missing, []);
});

test("Estudio uses the stored occurrence when an evidence quote appears twice", () => {
  const { units, sheet, mark, evidence } = fixture("Wait, then measure after; measure daily.", "then measure after", "measure", 25);
  const result = projectEstudio(sheet, units, [mark], []);
  assert.equal(result.marks.has(evidence), false);
});

test("Estudio keeps a pending write and its failure visible across a preference refresh", async t => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => {
    dom.window.close();
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) delete globalThis[key];
  });
  const route = { slot: "estudio", ready: true };
  const initial = { noteId: "fixture", running: false, stale: 0, route, chunks: [], fold: null };
  const ok = value => ({ ok: true, value });
  const refresh = Promise.withResolvers(), write = Promise.withResolvers();
  let calls = 0, progress, reads = 0;
  dom.window.desktop = {
    foldGet: async () => ++reads === 2 ? refresh.promise : ok(initial),
    foldRun: () => { calls++; return write.promise; },
    onFoldProgress(listener) { progress = listener; return () => { progress = undefined; }; },
  };
  const { createRoot } = await import("react-dom/client");
  const { useEstudio } = await server.ssrLoadModule("/src/components/fold/useEstudio.ts");
  const container = document.getElementById("root"), root = createRoot(container);
  const projection = projectEstudio(null, [], [], []);
  function Panel({ preferences }) {
    return createElement(FoldEstudio, { study: useEstudio("case.md", "Saved note.", preferences, true, "vault"), projection, saved: true, personal: { spots: [], doubts: [], carded: new Set(), leeches: new Set() } });
  }
  const render = preferences => act(async () => root.render(createElement(Panel, { preferences })));
  try {
    await render({ editorColumns: 80 });
    await act(async () => container.querySelector(".fold-estudio-state button").click());
    assert.equal(calls, 1);
    assert.ok(container.querySelector("[role='status']"));
    await render({ editorColumns: 100 });
    assert.ok(container.querySelector("[role='status']"), "A refresh must not reenable Write during a pending run");
    await act(async () => {
      progress({ noteId: "fixture", slot: "estudio", phase: "error", error: { message: "Study write failed" } });
      refresh.resolve(ok(initial));
      write.resolve(ok({ noteId: "fixture" }));
    });
    assert.equal(container.querySelector("[role='alert']")?.textContent, "Study write failed");
  } finally {
    await act(async () => root.unmount());
  }
});
