// Brings the study deck into the vault's one FSRS queue: shared/deck-queue.mjs decides, this writes.
import { deckQueueRecords } from "../shared/deck-queue.mjs";

/** `entries`: the reading store's deck cards and answers, vault scope. Answers { cards, reviews } written. */
export async function syncDeckQueue(service, entries) {
  service.assertReady();
  if (!entries.some(entry => entry.type === "card" || (entry.type === "mark" && !entry.deleted && typeof entry.front === "string" && entry.front.trim())) && !service.initialized) return { cards: 0, reviews: 0 };
  // The app opens a vault without making its store; the first deck card to keep makes it.
  if (!service.initialized) await service.initialize();
  if (service.readOnly) return { cards: 0, reviews: 0 };
  const rev = () => service.clock.next(),
    known = document => (service.notesByPath.get(document) ?? service.notesByPath.get(document.normalize("NFC")))?.id ?? null;
  let study = await service.readStudy(), plan = deckQueueRecords(entries, study, known, rev);
  if (plan.missing.length) {
    for (const document of plan.missing) await service.identify(document).catch(() => null);
    study = await service.readStudy();
    plan = deckQueueRecords(entries, study, known, rev);
  }
  if (plan.records.length) await service.appendRecord(service.studyFile(), plan.records);
  return { cards: plan.records.filter(record => record.op === "card").length, reviews: plan.records.filter(record => record.op === "review").length };
}
