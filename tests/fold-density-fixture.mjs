import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estudioElements } from "../shared/fold-estudio.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

const KINDS = ["oneLiner", "caso", "vs", "numeros", "flujo", "bloques", "nunca", "buzzwords", "mnemonics", "cards", "gaps"];
const empty = () => ({ oneLiner: null, ...Object.fromEntries(KINDS.slice(1).map(kind => [kind, []])) });

// Quotes belong to the smallest author unit or table cell containing their unchanged recorded words.
export function recorded(id, record = "estudio-reply.json") {
  const directory = new URL(`./fixtures/fold/${id}/`, import.meta.url);
  const markdown = readFileSync(new URL("input.md", directory), "utf8");
  const elements = [...estudioElements(extractUnits(markdown))].map(([elementId, element]) => ({ elementId, text: element.text }));
  const ground = value => (Array.isArray(value) ? value.map(ground)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "evidence"
      ? item.map(entry => {
        const owner = elements.filter(element => element.text.includes(entry.quote)).sort((a, b) => a.text.length - b.text.length)[0];
        assert.ok(owner, `${id}: recorded quote is not in the note: ${entry.quote}`);
        return { elementId: owner.elementId, quote: entry.quote };
      })
      : ground(item)]))
      : value);
  const reply = ground(JSON.parse(readFileSync(new URL(record, directory), "utf8")));
  const ids = value => (JSON.stringify(value).match(/"elementId":"[^"]+"/g) ?? []).map(match => match.slice(13, -1));
  const items = [];
  const add = (kind, value, needle, wrap) => items.push({ kind, needle, value, ids: ids(value), place: reply => wrap(reply) });
  if (reply.oneLiner) add("oneLiner", reply.oneLiner, reply.oneLiner.text, out => { out.oneLiner = reply.oneLiner; });
  for (const kind of KINDS.filter(kind => kind !== "oneLiner" && kind !== "bloques")) for (const item of reply[kind]) {
    const needle = kind === "vs" ? item.rows[0].label : kind === "numeros" ? item.label : kind === "flujo" ? item.nodes[0].text
      : kind === "buzzwords" ? item.term : kind === "mnemonics" ? item.items[0].text : kind === "cards" ? item.q : item.text;
    add(kind, item, needle, out => out[kind].push(item));
  }
  for (const bloque of reply.bloques) for (const bullet of bloque.bullets) add("bloques", bullet, bullet.text, out => out.bloques.push({ kind: bloque.kind, bullets: [bullet] }));
  // This is an established negative golden, not a valid Numbers claim or a waiver of the checker.
  const refusals = [];
  if (id === "04-beta-blockers" && record === "estudio-reply-v1.json") {
    const item = items.find(item => item.kind === "numeros" && item.needle === "Taper after abrupt withdrawal");
    assert.ok(item, "the recorded unsupported after label remains unchanged");
    item.refused = 0;
    const { label, value, unit, consequence, evidence } = item.value;
    refusals.push({ block: "numeros", text: [label, value, unit, consequence].join("; "), added: ["after"], evidence });
  }
  return { markdown, items, reply, refusals };
}

export function stageRecordedChunk(current, { units, slot, retry }) {
  assert.equal(slot, "estudio", "only the Estudio slot is routed to the stub");
  assert.ok(current, "a model call arrived with no fixture staged");
  const key = JSON.stringify(units.map(unit => unit.elementId));
  const previous = current.chunks.findIndex(chunk => chunk.key === key);
  if (retry) {
    assert.ok(previous >= 0, "a retry must refer to a chunk already served");
    assert.ok(Array.isArray(retry) && retry.length, "a retry names the refused items");
    current.retries.push({ chunk: previous, retry });
    // No new model answer is recorded. Decline rather than rewrite facts or resend already accepted items.
    return empty();
  }
  assert.equal(previous, -1, "a source chunk's first response is served exactly once");
  const sent = new Set(units.flatMap(unit => [unit.elementId, ...(unit.cells ?? []).map(cell => cell.elementId)]));
  const chunk = current.chunks.length, reply = empty();
  current.chunks.push({ key, units: units.length });
  for (const item of current.items) if (item.ids.every(id => sent.has(id))) {
    item.chunks.push(chunk);
    item.place(reply);
  }
  return reply;
}
