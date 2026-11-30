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
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ projectEstudio, FoldEstudio } = await server.ssrLoadModule("/src/components/fold/FoldEstudio.tsx"));
});
after(() => server?.close());

test("A Never line joins its reason with a separator only when it has a reason", async t => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => {
    dom.window.close();
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) delete globalThis[key];
  });
  const bare = "Never give potassium as a bolus", reasoned = "Never stop the beta blocker abruptly", why = "rebound tachycardia follows";
  const units = extractUnits(`${bare}.\n\n${reasoned} because ${why}.\n`);
  const never = (text, reason, unit) => {
    const start = unit.text.indexOf(text);
    assert.notEqual(start, -1);
    return { text, why: reason, stars: 0, evidence: [{ elementId: unit.elementId, quote: text, sentence: 0, start, end: start + text.length }] };
  };
  const sheet = mergeEstudio([{ nunca: [never(bare, "", units[0]), never(reasoned, why, units[1])] }]);
  assert.deepEqual(sheet.nunca.map(item => item.why), ["", why]);

  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  const study = {
    state: { noteId: "fixture", running: false, stale: 0, route: { slot: "estudio", ready: true, egress: { destination: null } }, chunks: [], fold: { estudio: sheet, meta: { agent: "codex", model: "fixture" } } },
    busy: false, error: null, supported: true, verification: null,
    async run() {}, async cancel() {}, async verify() {}, cancelVerification() {},
  };
  const personal = { spots: [], doubts: [], carded: new Set(), leeches: new Set(), weak: new Map(), unread: new Set(), read() {}, grade() {} };
  try {
    await act(async () => root.render(createElement(FoldEstudio, {
      title: "Fixture", study, projection: projectEstudio(sheet, units, [], []), saved: true, note: "fixture.md", vault: null, canWrite: false,
      reason: "", openFull() {}, reveal() {}, personal,
    })));
    const lines = [...container.querySelectorAll(".fold-estudio-warning li .fold-estudio-trigger")].map(node => node.textContent);
    assert.deepEqual(lines, [bare, `${reasoned} · ${why}`]);
  } finally {
    await act(async () => root.unmount());
  }
});
