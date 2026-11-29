import test from "node:test";
import assert from "node:assert/strict";
import { checkSheetVerification, sheetNumberClaims, sheetVerificationJob } from "../shared/fold-verify.mjs";

const sheet = fields => ({ oneLiner: null, caso: [], vs: [], numeros: [], flujo: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], cards: [], gaps: [], ...fields });
const source = (quote, extra) => ({ pmid: "987654321", title: "Synthetic study A", quote, retrieved: "2025-01-01", ...extra });

test("every numeric Estudio surface gets a stable cell id; gaps and unsupported numerals never get sent", () => {
  const claims = sheetNumberClaims(sheet({
    oneLiner: { text: "Wait five minutes." }, caso: [{ entity: "Tray", text: "21 g" }],
    vs: [{ title: "Test at 35 °C", columns: ["Group 1"], rows: [{ label: "Trial 2", cells: [{ text: "7 g" }] }] }],
    numeros: [{ label: "Limit 1", value: "≥5", unit: "cm", consequence: "Write after 2 min", decisive: true }],
    flujo: [{ title: "Stage 2", nodes: [{ id: "a", text: "2 kg" }, { id: "b", text: "Done" }], edges: [{ from: "a", to: "b", label: "After 9 h" }] }],
    bloques: [{ kind: "exam", bullets: [{ text: "Over 11 g" }] }], nunca: [{ text: "No", why: "3 m" }],
    buzzwords: [{ term: "Width", concept: "10 cm" }], mnemonics: [{ label: "Run", word: "R2", items: [{ letter: "R", text: "5 m" }] }],
    cards: [{ q: "How wide?", a: "٣ cm" }], gaps: [{ text: "Missing: —?" }],
  }));
  assert.deepEqual([...claims.keys()], ["lead", "case-0", "vs-0-title", "vs-0-column-0", "vs-0-0-label", "vs-0-0-0", "number-0-label", "number-0-value", "number-0-effect",
    "flow-0-title", "flow-0-node-a", "flow-0-edge-0-1", "block-0-0", "never-0", "buzz-0", "mnemonic-0-title", "mnemonic-0-0", "card-0", "gap-0"]);
  const job = sheetVerificationJob(claims);
  assert.deepEqual([...claims.keys()].filter(id => !job.claims.some(cell => cell.id === id)), ["mnemonic-0-title", "card-0", "gap-0"]);
  assert.deepEqual(job.claims.find(cell => cell.id === "number-0-value"), { id: "number-0-value", text: "≥5 cm", context: "Limit 1: Write after 2 min", decisive: true });
  assert.ok(checkSheetVerification({ cells: [] }, claims).every(cell => !cell.supported));
});

test("only complete numeric matches count, and a decisive threshold needs two distinct publications", () => {
  const claims = sheetNumberClaims(sheet({ numeros: [{ label: "Width", value: ">3–5", unit: "cm", consequence: "Compare", decisive: true }],
    oneLiner: { text: "The sample weighed 9 g; the jar weighed 7 g." } }));
  const first = source("For the study, the width was >3–5 cm.");
  const second = source("Measured width >3–5 cm.", { pmid: undefined, doi: "10.1234/synthetic-b", title: "Synthetic study B" });
  for (const bad of [source("The width was <3–5 cm."), source("The width was >3–6 cm."), source("The width was >3–5 m.")]) {
    const cells = [{ id: "number-0-value", sources: [bad] }, { id: "lead", sources: [source("The sample weighed 9 g.")] }];
    assert.deepEqual(checkSheetVerification({ cells }, claims), ["lead", "number-0-value"].map(id => ({ id, supported: false, sources: [] })));
  }
  const report = sources => checkSheetVerification({ cells: [{ id: "number-0-value", sources }] }, claims)[1];
  assert.equal(report([first, { ...first, title: "Same paper under a second title" }]).supported, false);
  assert.equal(report([first, { ...second, title: first.title }]).supported, false);
  assert.equal(report([first, second]).supported, true);
});

test("rejects fabricated cell references, duplicate replies, malformed identifiers and invalid dates", () => {
  const claims = sheetNumberClaims(sheet({ oneLiner: { text: "Has 12 mg." } }));
  const valid = { id: "lead", sources: [source("The sample has 12 mg.")] };
  for (const cells of [[{ ...valid, id: "other" }], [valid, valid], ["url"], ...[
    { pmid: "https://pubmed.example/" }, { doi: "javascript:void(0)" }, { retrieved: "2025-02-31" }, { retrieved: "9999-01-01" },
  ].map(extra => [{ ...valid, sources: [source("12 mg", extra)] }])]) {
    assert.throws(() => checkSheetVerification({ cells }, claims), { code: "FOLD_REPLY_INVALID" });
  }
});
