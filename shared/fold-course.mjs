import { extractPolarity, isRedFlag } from "./fold-check.mjs";
import { extractUnits } from "./fold-units.mjs";
import { deckMagnet, deckSource } from "./deck-magnet.mjs";

export function foldCourseNote(markdown) {
  const units = extractUnits(markdown);
  const heading = units.find(unit => unit.kind === "heading" && unit.level === 1);
  const title = heading?.headings.at(-1) ?? "";
  const cells = [], seen = new Set();
  for (const unit of units) {
    if (unit.kind === "heading" || unit.kind === "html" || unit.kind === "frontmatter") continue;
    const text = unit.text.trim(), section = unit.headings.at(-1) ?? "";
    if (!text && !unit.raw) continue;
    // Keep whole passages. A long block stays one source link, never a cut-off claim.
    const kind = unit.raw ?? (text.length <= 420 ? "excerpt" : "passage");
    const key = `${kind}\0${section}\0${kind === "excerpt" ? text : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let score = unit.raw === "table" || unit.raw === "math" ? 3 : 0;
    if (kind === "excerpt") {
      const { condition, restriction } = extractPolarity(text);
      score = (isRedFlag(text) ? 8 : 0) + (condition.length || restriction.length ? 3 : 0) + (/\p{Nd}/u.test(text) ? 2 : 0) + 1;
    }
    const entry = { line: unit.line, text: kind === "excerpt" ? text : "", section: section === title ? "" : section, kind };
    const insert = cells.findIndex(other => other.score < score);
    if (insert < 0) { if (cells.length < 3) cells.push({ entry, score }); }
    else { cells.splice(insert, 0, { entry, score }); if (cells.length > 3) cells.pop(); }
  }
  return { title, line: heading?.line ?? 1, cells: cells.map(cell => cell.entry) };
}

export function courseNotes(files, folder) {
  const prefix = folder ? `${folder}/` : "";
  return files.filter(file => file.isDirectory !== "true" && /\.(?:md|markdown|mdown)$/i.test(file.name) && file.relative.replaceAll("\\", "/").startsWith(prefix));
}

export function courseFsrsCards(study, names, notePath) {
  const cards = [], misses = new Map();
  // FSRS lapses happen on Again. Also count Again in learning, before lapses accrue.
  for (const review of study.reviews) if (review.rating === "again" && !review.preview)
    misses.set(review.id, (misses.get(review.id) ?? 0) + 1);
  for (const card of study.cards.values()) {
    const count = misses.get(card.id);
    if (!count) continue;
    const note = notePath(card.noteId);
    if (names.has(note)) cards.push({ id: `fsrs:${card.id}`, note, front: card.front, back: card.back, source: card.source, misses: count,
      ...(card.source === deckSource ? { magnet: card.magnet } : {}) });
  }
  return cards;
}

export function courseReadingCards(entries, names) {
  const cards = [], misses = new Map();
  const key = (note, id) => JSON.stringify([note, id]);
  for (const item of entries) if (item.type === "answer" && item.rating < 3 && names.has(item.document)) {
    const id = key(item.document, item.cardId);
    misses.set(id, (misses.get(id) ?? 0) + 1);
  }
  for (const item of entries) if (item.type === "card") {
    const id = key(item.document, item.id), count = misses.get(id);
    if (count) cards.push({ id: `reading:${id}`, note: item.document, front: item.front, back: item.back, line: item.anchor?.line, misses: count, magnet: deckMagnet(item.id) });
  }
  return cards;
}

// A deck card in the one FSRS queue counts there; its reading-store row only lends the source line.
// A row without a twin (the queue could not be read) still counts on its own.
export function mergeCourseCards(fsrs, reading) {
  const rows = new Map(reading.map(card => [JSON.stringify([card.note, card.magnet]), card]));
  const merged = fsrs.map(card => {
    const key = JSON.stringify([card.note, card.magnet]), row = card.magnet && rows.get(key);
    if (!row) return card;
    rows.delete(key);
    return { ...card, line: row.line };
  });
  return [...merged, ...rows.values()];
}

export function compareCourseCards(left, right) {
  return right.misses - left.misses || (left.note < right.note ? -1 : left.note > right.note ? 1 : left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
}
