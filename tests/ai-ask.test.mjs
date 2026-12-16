import assert from "node:assert/strict";
import { test } from "node:test";
import tutorBridge from "../shared/tutor-bridge.cjs";
import { buildAskPrompt } from "../electron/tutor-agents.mjs";
import { payloadInputBytes } from "../shared/payload-endpoint.mjs";

// The tray Ask sends verb "summarize": a selection, or the whole note after a yes (block = note head, quote = note name).
function broker() {
  const events = [];
  let next = 0;
  const bridge = tutorBridge(() => `ask-${++next}`, (_window, event) => events.push(event),
    target => ({ hash: "h1", line: target.line, headings: target.headings, quote: target.quote }), () => Date.now() + 60_000);
  bridge.bind(1, "map.md");
  const call = message => new Promise(resolve => bridge.client(message, resolve));
  return { bridge, events, call };
}

test("the bridge takes a summarize ask for a selection and hands it to the agent with its verb", async () => {
  const { bridge, events, call } = broker();
  const asked = bridge.submit(1, { verb: "summarize", question: "Summarize", origin: "bubble",
    target: { block: "Closely spaced contour lines indicate a steep slope.", quote: "contour lines", headings: ["Maps"], line: 3 } });
  assert.equal(asked.id, "ask-1");
  const { ask } = await call({ op: "poll", owner: "Test agent" });
  assert.equal(ask.verb, "summarize");
  assert.equal(ask.quote, "contour lines");
  assert.equal((await call({ op: "reply", id: ask.id, text: "Tight lines -> steep" })).status, "done");
  assert.deepEqual(events.filter(event => event.type === "reply").map(event => event.text), ["Tight lines -> steep"]);
});

test("a whole-note summarize ask fits the bridge at the Tutor input cap", async () => {
  const { bridge, call } = broker();
  const note = "# Maps\n\n" + "Slope rises. ".repeat(4000);
  const head = note.slice(0, payloadInputBytes);
  assert.equal(new TextEncoder().encode(head).length <= payloadInputBytes, true);
  const asked = bridge.submit(1, { verb: "summarize", question: "Summarize", origin: "bubble", target: { block: head, quote: "map", headings: [], line: 1 } });
  assert.equal(asked.error, undefined);
  const { ask } = await call({ op: "poll", owner: "Test agent" });
  assert.equal(ask.paragraph, head);
  assert.equal(ask.verb, "summarize");
});

test("an unknown verb is still refused, so summarize is an explicit verb", () => {
  const { bridge } = broker();
  assert.match(bridge.submit(1, { verb: "summarise", question: "Summarize", target: { block: "Text.", quote: "Text", headings: [], line: 1 } }).error, /Select a paragraph/);
});

test("a launched agent gets the summarize task and the cue-style rule", () => {
  const prompt = buildAskPrompt({ doc: "map.md", headings: [], quote: "map", paragraph: "# Maps\n\nSlope rises.", question: "Summarize", verb: "summarize", origin: "bubble" });
  assert.match(prompt, /Task: Summarize the quoted text/);
  assert.match(prompt, /when the quote is only the note's name, summarize the whole Paragraph/);
  assert.match(prompt, /cue-style answer/);
});
