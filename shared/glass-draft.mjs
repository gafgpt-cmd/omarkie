// Draft marks: one `proposed` flag on any magnet (cards had it first), plus who made it, the run it
// came from and, for anything found online, a source credit. Drafts stay out of review queues,
// exports and boards until the user accepts them. No new layer: a draft lives on its kind's layer.
import { magnetLayerOf } from "./glass-layers.mjs";

const draftFields = ["proposed", "by", "run", "credit", "gap"];
const runPattern = /^[A-Za-z0-9_-]{4,64}$/;
const byPattern = /^[\p{L}\p{N} ._-]{1,40}$/u;

export function validRunId(value) {
  return typeof value === "string" && runPattern.test(value);
}

const clean = (value, limit) => typeof value === "string" ? value.replace(/\p{Cc}/gu, " ").trim().slice(0, limit) : "";

// A source chip: where a found thing came from. Only http(s) links; a title or a link is required.
export function creditOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const url = typeof value.url === "string" && /^https?:\/\/\S+$/i.test(value.url.trim()) ? value.url.trim().slice(0, 2_048) : "";
  const title = clean(value.title, 300), date = clean(value.date, 40), licence = clean(value.licence, 120);
  if (!url && !title) return null;
  return { ...(url ? { url } : {}), ...(title ? { title } : {}), ...(date ? { date } : {}), ...(licence ? { licence } : {}) };
}

// Pull the draft fields off a write before the kind validates the rest. Throws on a bad value.
export function splitDraftFields(fields) {
  if (!fields || typeof fields !== "object") return { draft: {}, rest: fields };
  const rest = { ...fields }, draft = {};
  for (const name of draftFields) {
    if (!Object.hasOwn(rest, name)) continue;
    const value = rest[name];
    delete rest[name];
    if (name === "proposed") {
      if (typeof value !== "boolean") throw new Error("A mark's proposed flag must be true or false.");
      draft.proposed = value;
    } else if (name === "by") {
      if (typeof value !== "string" || !byPattern.test(value.trim())) throw new Error("A mark's maker is 1-40 letters, digits, spaces, . _ or -.");
      draft.by = value.trim();
    } else if (name === "run") {
      if (!validRunId(value)) throw new Error("A run id is 4-64 letters, digits, _ or -.");
      draft.run = value;
    } else if (name === "gap") {
      const term = clean(value, 120);
      if (!term) throw new Error("A gap names the missing term in 1-120 characters.");
      draft.gap = term;
    } else {
      const credit = creditOf(value);
      if (!credit) throw new Error("A source credit needs an http(s) link or a title.");
      draft.credit = credit;
    }
  }
  return { draft, rest };
}

export function isDraft(magnet) {
  return magnet?.fields?.proposed === true;
}

export function withoutDrafts(magnets) {
  return magnets.filter(magnet => !isDraft(magnet));
}

// One row per draft for the review tray: what it is, which layer row and run it belongs to.
export function draftRows(magnets, saved) {
  const rows = [];
  for (const magnet of magnets) {
    if (!isDraft(magnet) || magnet.deleted) continue;
    const fields = magnet.fields ?? {};
    const credit = creditOf(fields.credit);
    rows.push({ id: magnet.id, kind: String(fields.kind ?? magnet.kind ?? ""), layer: magnetLayerOf(magnet, saved) ?? "notes",
      run: validRunId(fields.run) ? fields.run : null, by: typeof fields.by === "string" ? fields.by : null, ...(credit ? { credit } : {}) });
  }
  return rows;
}

// What is missing: one row per gap mark (draft or kept), fixed once a card for the same term exists.
export function gapRows(magnets) {
  const live = magnets.filter(magnet => !magnet.deleted && typeof magnet.fields?.gap === "string");
  const fixed = new Set(live.filter(magnet => magnet.fields.kind === "card").map(magnet => magnet.fields.gap.toLowerCase()));
  const rows = [], seen = new Set();
  for (const magnet of live) {
    const term = magnet.fields.gap, key = term.toLowerCase();
    if (magnet.fields.kind === "card" || seen.has(key)) continue;
    seen.add(key);
    rows.push({ id: magnet.id, term, anchor: magnet.fields.anchor, run: validRunId(magnet.fields.run) ? magnet.fields.run : null, fixed: fixed.has(key) });
  }
  return rows;
}

// Runs newest first by their first-seen order in the list, each with its draft ids.
export function draftRuns(rows) {
  const runs = new Map();
  for (const row of rows) {
    const key = row.run ?? "";
    if (!runs.has(key)) runs.set(key, { run: row.run, by: row.by, ids: [] });
    runs.get(key).ids.push(row.id);
  }
  return [...runs.values()].reverse();
}

// Draft stickies are proposed at fixed spots beside their paragraph, so neighbours land on each other. Drawn, never
// stored: each untouched draft goes beside the text it cites when the page has room there, else under it, then
// slides down until no other note is in the way. notes: {id, x, y, w, h, cited: {x, y, w, h}} on the page.
export function spreadNotes(notes, taken, page, rtl = false, gap = 8) {
  // Each draft wears its accept and reject buttons above it: that strip counts as part of the note.
  const lift = 28;
  const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h + lift && b.y < a.y + a.h + lift;
  const placed = [...taken], spots = new Map();
  for (const note of [...notes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const box = { x: Math.max(0, Math.min(note.x, page - note.w)), y: note.y, w: note.w, h: note.h }, cited = note.cited;
    if (meets(box, cited)) {
      const side = rtl ? cited.x - gap - box.w : cited.x + cited.w + gap;
      if (side >= 0 && side + box.w <= page) box.x = side;
      else box.y = cited.y + cited.h + lift;
    }
    for (let hit = placed.find(other => meets(box, other)); hit; hit = placed.find(other => meets(box, other))) box.y = hit.y + hit.h + lift;
    placed.push(box);
    spots.set(note.id, { x: box.x, y: box.y });
  }
  return spots;
}
