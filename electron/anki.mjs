// Anki in and out of a vault. Import writes each deck as new notes under Anki/, the media its cards
// use beside them, and the cards with their answer history into the study queue; nothing that
// exists is rewritten, and a card imported before is not imported twice. Export packs every study
// card, its schedule and its answers as one .apkg.
import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { sanitizeTitle } from "../shared/glass-core.mjs";
import { cardId, srsDefaults } from "../shared/srs-core.mjs";
import { ankiCardSides, ankiCollection, ankiCreated, ankiFieldHtml, ankiFolder, ankiLimits, ankiMagnet, ankiMedia, ankiReviews, ankiSource, ankiTarget } from "./anki-format.mjs";
import { ankiTooLarge, readAnkiPackage, writeAnkiPackage } from "./anki-package.mjs";
import { t } from "./i18n.mjs";

// The study journal is read whole, up to 64 MiB: an import stops well short of that.
const studyBudget = 32 * 1024 * 1024, pictureBytes = 8 * 1024 * 1024;
const pictures = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };
const inside = (root, file) => file.startsWith(root + path.sep);
const decoded = target => { try { return decodeURIComponent(target); } catch { return target; } };
const tagged = (name, tag) => { const extension = path.extname(name); return `${name.slice(0, name.length - extension.length)}-${tag}${extension}`; };

// A folder of the vault for new files, made if missing. A link that leads out of the vault is refused.
async function vaultFolder(service, segments) {
  const wanted = path.join(service.root, ...segments);
  await mkdir(wanted, { recursive: true });
  const folder = await realpath(wanted);
  if (!inside(service.root, folder)) throw new Error(t("The Anki folder of this vault leads outside it."));
  return folder;
}

// A media file a card's text points at, from its note's folder: inside the vault, not hidden, not too large.
async function vaultFile(service, folder, target, limit) {
  if (/^[a-z][a-z\d+.-]*:|^[#/\\]/i.test(target)) return null;
  const file = await realpath(path.resolve(service.root, folder, target)).catch(() => null);
  if (!file || !inside(service.root, file) || path.relative(service.root, file).split(path.sep).some(part => part.startsWith("."))) return null;
  const info = await stat(file);
  return info.isFile() && info.size <= limit ? { file, size: info.size } : null;
}

// Anki keeps media flat, by name. A name that is no plain file name, or no media type, stays out.
function storedName(name) {
  if (/[\\/\0]/.test(name)) return null;
  const stored = sanitizeTitle(name);
  return ankiMedia.test(stored) ? stored : null;
}

/** Import an .apkg or .colpkg. Answers { imported, existing, skipped, notes }: cards added, cards
 *  already here from an earlier import, cards with nothing to ask as text, and the notes written. */
export async function importAnki(service, file) {
  service.assertWritable();
  const pack = await readAnkiPackage(file);
  try {
    const study = await service.readStudy(), now = service.now(), known = new Set();
    for (const card of study.cards.values()) if (card.source === ankiSource) known.add(card.magnet);
    const result = { imported: 0, existing: 0, skipped: 0, notes: [] }, decks = new Map(), media = new Map();
    let answers = 0, bytes = 0;
    for (const card of pack.cards) {
      const magnet = ankiMagnet(card.id);
      if (known.has(magnet)) { result.existing += 1; continue; }
      // A card in a filtered deck still belongs to the deck it came from.
      const home = card.odid || card.did, note = pack.notes.get(card.nid), type = note && pack.notetypes.get(note.type);
      if (!decks.has(home) && pack.decks.has(home)) decks.set(home, { path: pack.decks.get(home).map(sanitizeTitle), cards: [] });
      const deck = decks.get(home), prefix = deck && `${"../".repeat(deck.path.length - 1)}media/`;
      const used = new Map();
      const sides = deck && type ? ankiCardSides(type, card.ord, note.fields, name => {
        const stored = pack.hasMedia(name) ? storedName(name) : null;
        if (!stored) return null;
        used.set(name, stored);
        return prefix + ankiTarget(stored);
      }) : null;
      if (!sides || sides.front.length > srsDefaults.frontLimit || sides.back.length > srsDefaults.backLimit) { result.skipped += 1; continue; }
      for (const [name, stored] of used) media.set(name, stored);
      const reviews = ankiReviews(card, pack.reviews.get(card.id) ?? [], now);
      deck.cards.push({ magnet, ...sides, reviews, created: ankiCreated(card, reviews, now), suspended: card.queue === -1 });
      result.imported += 1;
      answers += reviews.length;
      bytes += 2 * Buffer.byteLength(sides.front + sides.back) + 512 + 192 * reviews.length;
    }
    if (!result.imported) return result;
    // The app opens a vault without making its store; the first card to keep makes it.
    if (!service.initialized) await service.initialize();
    service.assertWritable();
    const size = await stat(service.studyFile()).then(info => info.size, () => 0);
    if (study.cards.size + result.imported > srsDefaults.maxCards || study.reviews.length + answers > srsDefaults.maxReviews || size + bytes > studyBudget) throw ankiTooLarge();

    const mediaFolder = await vaultFolder(service, [ankiFolder, "media"]), renamed = new Map();
    for (const [name, stored] of media) {
      const content = await pack.media(name);
      if (!content) continue;
      // Same name, other picture: an earlier import owns the name, so this one is stored beside it.
      const present = await readFile(path.join(mediaFolder, stored)).catch(() => null);
      if (present?.equals(content)) continue;
      const target = present ? tagged(stored, createHash("sha1").update(content).digest("hex").slice(0, 8)) : stored;
      if (target !== stored) renamed.set(stored, target);
      const handle = await open(path.join(mediaFolder, target), "wx", 0o600).catch(error => { if (error.code === "EEXIST") return null; throw error; });
      if (handle) try { await handle.writeFile(content); } finally { await handle.close(); }
    }

    const records = [], moved = text => {
      let out = text;
      for (const [stored, target] of renamed) out = out.replaceAll(`media/${ankiTarget(stored)})`, `media/${ankiTarget(target)})`);
      return out;
    };
    for (const deck of [...decks.values()].filter(deck => deck.cards.length).sort((left, right) => left.path.join("/").localeCompare(right.path.join("/")))) {
      const folder = path.relative(service.root, await vaultFolder(service, [ankiFolder, ...deck.path.slice(0, -1)])).split(path.sep).join("/");
      for (let start = 0; start < deck.cards.length; start += ankiLimits.noteCards) {
        const cards = deck.cards.slice(start, start + ankiLimits.noteCards).map(card => renamed.size ? { ...card, front: moved(card.front), back: moved(card.back) } : card);
        const written = await service.writeCardPage(`${folder}/`, start ? `${deck.path.at(-1)} ${start / ankiLimits.noteCards + 1}` : deck.path.at(-1),
          title => `# ${title}\n\n${cards.map(card => card.back ? `${card.front}\n?\n${card.back}` : card.front).join("\n\n")}\n`);
        const note = await service.identify(written.path);
        result.notes.push(note.path);
        for (const card of cards) {
          const id = cardId(note.id, card.magnet);
          records.push({ op: "card", id, noteId: note.id, note: note.path, magnet: card.magnet, front: card.front, back: card.back, source: ankiSource, created: card.created });
          if (card.suspended) records.push({ op: "card-suspension", id, suspended: true, rev: service.clock.next() });
          for (const review of card.reviews) records.push({ op: "review", id, ...review });
        }
      }
    }
    await service.appendRecord(service.studyFile(), records);
    return result;
  } finally { await pack.close(); }
}

/** Export every study card to `file` as an .apkg. Answers { exported, decks }. */
export async function exportAnki(service, file) {
  service.assertReady();
  const study = await service.readStudy();
  // A prompt answered inside its note is not in the review queue, so it is not in the deck either.
  const cards = [...study.cards.values()].filter(card => card.source !== "inline-prompt");
  if (!cards.length) throw new Error(t("No study cards to export yet."));
  const packaged = new Map(), names = new Set(), found = new Map(), rows = [];
  let total = 0;
  for (const card of cards) {
    const note = service.currentStudyNote(card), folder = path.posix.dirname(note);
    const key = target => `${folder}\n${decoded(target)}`;
    for (const [, target] of `${card.front}\n${card.back}`.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (found.has(key(target))) continue;
      const media = ankiMedia.test(decoded(target)) ? await vaultFile(service, folder, decoded(target), ankiLimits.mediaBytes) : null;
      if (media && !packaged.has(media.file) && total + media.size <= ankiLimits.exportMediaBytes) {
        // Two folders may hold the same file name; Anki has one flat namespace, compared without case.
        let name = path.basename(media.file);
        if (names.has(name.toLowerCase())) name = tagged(name, createHash("sha1").update(path.relative(service.root, media.file)).digest("hex").slice(0, 8));
        names.add(name.toLowerCase());
        packaged.set(media.file, name);
        total += media.size;
      }
      found.set(key(target), media ? packaged.get(media.file) ?? null : null);
    }
    const media = target => found.get(key(target)) ?? null;
    rows.push({ id: card.id, note, created: card.created, suspended: Boolean(card.suspended), front: ankiFieldHtml(card.front, media), back: ankiFieldHtml(card.back, media) });
  }
  const collection = ankiCollection({ cards: rows, reviews: study.reviews, now: service.now() });
  await writeAnkiPackage(file, collection, [...packaged].map(([source, name]) => ({ name, file: source })));
  return { exported: rows.length, decks: collection.decks };
}

/** A picture an imported card shows, as a data URL: the review sheet has no open document to load it through. */
export async function ankiPicture(service, request) {
  service.assertReady();
  const target = decoded(String(request?.target ?? "")), mime = pictures[path.extname(target).slice(1).toLowerCase()];
  const picture = mime ? await vaultFile(service, path.posix.dirname(String(request?.note ?? "")), target, pictureBytes) : null;
  return picture ? `data:${mime};base64,${(await readFile(picture.file)).toString("base64")}` : null;
}
