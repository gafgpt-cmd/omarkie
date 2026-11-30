import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GlassService } from "../electron/glass-service.mjs";
import { needsRescue, rescueProposals } from "../shared/leech-rescue.mjs";
import { cardView, parseStudyText } from "../shared/srs-core.mjs";

const text = { front: "How do the gates move?", back: "Upper gate turns clockwise; Lower gate turns counterclockwise" };

test("three FSRS lapses trigger rescue; three more are needed after a confirmed rescue", () => {
  assert.equal(needsRescue({ lapses: 2 }), false);
  assert.equal(needsRescue({ lapses: 3 }), true);
  assert.equal(needsRescue({ lapses: 5, rescueLapses: 3 }), false);
  assert.equal(needsRescue({ lapses: 6, rescueLapses: 3 }), true);
});

test("offline proposals preserve facts and numbers, without guessing missing facts", () => {
  const proposals = rescueProposals(text);
  assert.deepEqual(proposals.map(item => item.kind), ["split", "rewrite", "mnemonic"]);
  assert.deepEqual(proposals[0].cards.map(card => card.back), ["Upper gate turns clockwise", "Lower gate turns counterclockwise"]);
  assert.equal(proposals[1].cards[0].back, text.back);
  assert.match(proposals[1].cards[0].front, /____/);
  assert.equal(proposals[2].cards[0].back, `${text.back}\n\nU · L → Upper · Lower`);
  assert.deepEqual(rescueProposals(text), proposals);
  assert.equal(rescueProposals({ front: "Dose?", back: "1.5 mg" }).some(item => item.kind === "split"), false);
  assert.deepEqual(rescueProposals({ front: "Empty?", back: "" }), []);
  assert.equal(rescueProposals({ front: "Many?", back: Array(9).fill("One fact").join(";") }).some(item => item.kind === "split"), false);
});

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-leech-")), folder = path.join(root, "vault");
  await mkdir(folder);
  const markdown = "# Gates\n\nUpper gate turns clockwise. Lower gate turns counterclockwise.\n";
  await writeFile(path.join(folder, "gates.md"), markdown, "utf8");
  let now = Date.parse("2026-01-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", now: () => now }).open({ passive: false });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const { card } = await service.request({ action: "srs-card", note: "gates.md", magnet: "gates", source: "estudio:paragraph-12345678:1234567890abcdef", ...text });
  for (let lapse = 0; lapse < 3; lapse++) {
    for (const grade of ["easy", "again"]) {
      const result = await service.request({ action: "srs-review", id: card.id, grade });
      now = Date.parse(result.card.due);
    }
  }
  return { service, card, folder, markdown };
}

for (const kind of ["split", "rewrite", "mnemonic"]) test(`confirmed ${kind} persists, preserves FSRS history and never writes Markdown`, async t => {
  const { service, card, folder, markdown } = await fixture(t);
  const before = await service.readStudy(), original = cardView(before.cards.get(card.id), before.reviews);
  const journal = await readFile(service.studyFile(), "utf8");
  const preview = await service.request({ action: "srs-rescue", id: card.id });
  assert.equal(preview.card.lapses, 3);
  assert.equal(await readFile(service.studyFile(), "utf8"), journal, "preview is read-only");
  await assert.rejects(service.request({ action: "srs-rescue", id: card.id, kind, version: preview.version, expectedVault: preview.vault }), /Confirm/);
  await assert.rejects(service.request({ action: "srs-rescue", id: card.id, kind, confirmed: true, version: "old", expectedVault: preview.vault }), /Card changed/);
  await assert.rejects(service.request({ action: "srs-rescue", id: card.id, kind, confirmed: true, version: preview.version, expectedVault: "another-vault" }), /Card changed/);
  assert.equal(await readFile(service.studyFile(), "utf8"), journal);
  const result = await service.request({ action: "srs-rescue", id: card.id, kind, confirmed: true, version: preview.version, expectedVault: preview.vault });
  assert.equal(result.cards.length, kind === "split" ? 2 : 1);
  assert.equal(result.cards[0].id, card.id);
  for (const field of ["due", "reps", "lapses", "stability", "difficulty"]) assert.equal(result.cards[0][field], original[field]);
  assert.equal(needsRescue(result.cards[0]), false);
  const after = await service.readStudy();
  assert.deepEqual(after.reviews, before.reviews);
  assert.equal(after.invalid, 0);
  assert.equal(after.cards.size, result.cards.length);
  assert.equal((await service.srsNote({ note: "gates.md" })).cards.find(item => item.id === card.id).rescueLapses, 3);
  if (kind === "split") {
    assert.equal(result.cards[1].reps, 0);
    assert.equal(result.cards[1].source, card.source);
    const saved = await readFile(service.studyFile(), "utf8"), lines = saved.trimEnd().split("\n");
    assert.equal(lines.length, journal.trimEnd().split("\n").length + 1, "one journal transaction");
    const partial = parseStudyText(lines.slice(0, -1).join("\n") + "\n" + lines.at(-1).slice(0, -10));
    assert.equal(partial.cards.size, 1, "interrupted split cannot leave half the replacement cards");
  }
  assert.equal(await readFile(path.join(folder, "gates.md"), "utf8"), markdown);
  await assert.rejects(service.request({ action: "srs-rescue", id: card.id, kind, confirmed: true, version: preview.version, expectedVault: preview.vault }), /does not need rescue/);
  const reopened = parseStudyText(await readFile(service.studyFile(), "utf8"));
  assert.equal(reopened.cards.get(card.id).rescueLapses, 3);
  assert.deepEqual(cardView(reopened.cards.get(card.id), reopened.reviews).back, result.cards[0].back);
});

test("read-only vaults allow previews, refuse confirmed edits", async t => {
  const { service, card } = await fixture(t);
  service.readOnly = true;
  const preview = await service.request({ action: "srs-rescue", id: card.id });
  await assert.rejects(service.request({ action: "srs-rescue", id: card.id, kind: "split", confirmed: true, version: preview.version, expectedVault: preview.vault }), /read-only/);
});

test("malformed rescue records leave the previous card intact", () => {
  const original = { op: "card", id: "s-note-gates", noteId: "note", magnet: "gates", source: "label", ...text, created: "2026-01-01T09:00:00Z" };
  const before = { ...text, rescueLapses: 0 };
  for (const cards of [[null], [{ ...original, back: 42 }], [original, { ...original, id: "another", noteId: "foreign" }]]) {
    const state = parseStudyText([original, { op: "rescue", id: original.id, before, lapses: 3, cards }].map(JSON.stringify).join("\n"));
    assert.equal(state.invalid, 1);
    assert.equal(state.cards.size, 1);
    assert.equal(state.cards.get(original.id).back, text.back);
  }
});

for (const kind of ["split", "rewrite", "mnemonic"]) test(`re-sent card and answer requests never undo a confirmed ${kind}`, async t => {
  const { service, card } = await fixture(t);
  const preview = await service.request({ action: "srs-rescue", id: card.id });
  const result = await service.request({ action: "srs-rescue", id: card.id, kind, confirmed: true, version: preview.version, expectedVault: preview.vault });
  const rescued = { front: result.cards[0].front, back: result.cards[0].back };
  const journal = await readFile(service.studyFile(), "utf8");
  await service.request({ action: "srs-card", note: "gates.md", magnet: "gates", source: "estudio:paragraph-12345678:1234567890abcdef", ...text });
  await service.request({ action: "srs-answer", note: "gates.md", magnet: "gates", grade: "good", source: "label", ...text });
  const study = await service.readStudy();
  assert.deepEqual({ front: study.cards.get(card.id).front, back: study.cards.get(card.id).back }, rescued);
  assert.equal(study.cards.get(card.id).rescueLapses, 3);
  assert.equal(study.cards.size, result.cards.length);
  assert.equal(study.reviews.length, parseStudyText(journal).reviews.length + 1, "answer still grades; history retained");
});

test("an intentional source edit after rescue applies and keeps FSRS history", async t => {
  const { service, card } = await fixture(t);
  const preview = await service.request({ action: "srs-rescue", id: card.id });
  await service.request({ action: "srs-rescue", id: card.id, kind: "rewrite", confirmed: true, version: preview.version, expectedVault: preview.vault });
  const before = await service.readStudy(), edit = { front: "How do the gates really move?", back: "Upper gate turns clockwise" };
  await service.request({ action: "srs-card", note: "gates.md", magnet: "gates", source: "estudio:paragraph-12345678:1234567890abcdef", ...edit });
  const after = await service.readStudy(), kept = after.cards.get(card.id);
  assert.deepEqual({ front: kept.front, back: kept.back }, edit);
  assert.equal(kept.rescueLapses, 3);
  assert.deepEqual(after.reviews, before.reviews);
  const later = { front: "Gate motion?", back: "Upper clockwise" };
  await service.request({ action: "srs-card", note: "gates.md", magnet: "gates", source: "estudio:paragraph-12345678:1234567890abcdef", ...later });
  assert.equal((await service.readStudy()).cards.get(card.id).front, later.front, "edit is the new truth; later text applies");
});

for (const kind of ["split", "rewrite"]) test(`a second ${kind} rescue survives re-sent original text`, async t => {
  const { service, card } = await fixture(t);
  const source = "estudio:paragraph-12345678:1234567890abcdef", send = body => service.request({ note: "gates.md", magnet: "gates", source, ...body });
  const first = await service.request({ action: "srs-rescue", id: card.id });
  await service.request({ action: "srs-rescue", id: card.id, kind: "rewrite", confirmed: true, version: first.version, expectedVault: first.vault });
  let now = Date.parse((await service.readStudy()).reviews.at(-1).at);
  for (let lapse = 0; lapse < 3; lapse++) for (const grade of ["easy", "again"]) {
    now += 30 * 86400000; service.now = () => now;
    await service.request({ action: "srs-review", id: card.id, grade });
  }
  const second = await service.request({ action: "srs-rescue", id: card.id });
  const done = await service.request({ action: "srs-rescue", id: card.id, kind: second.proposals.some(item => item.kind === kind) ? kind : "rewrite", confirmed: true, version: second.version, expectedVault: second.vault });
  const rescued = { front: done.cards[0].front, back: done.cards[0].back };
  await send({ action: "srs-card", ...text });
  await send({ action: "srs-answer", grade: "good", ...text });
  const study = await service.readStudy();
  assert.deepEqual({ front: study.cards.get(card.id).front, back: study.cards.get(card.id).back }, rescued);
  assert.equal(study.cards.size, done.cards.length);
});
