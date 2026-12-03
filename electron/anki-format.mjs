// Anki notes and Omarkie study cards, both ways. In: note types, cloze deletions and HTML fields
// become card text, the answer log becomes reviews. Out: card text, FSRS state and answers become
// the rows of a collection Anki opens. No disk here; electron/anki-package.mjs reads and writes files.
import { createHash } from "node:crypto";
import MarkdownIt from "markdown-it";
import { decodeHTML } from "entities";
import { scheduleSteps, srsDefaults, srsGrades } from "../shared/srs-core.mjs";

export const ankiSource = "anki";
export const ankiFolder = "Anki";
export const ankiLimits = {
  cards: 10_000, reviews: 200_000, noteCards: 200,
  collectionBytes: 256 * 1024 * 1024, mediaBytes: 20 * 1024 * 1024, exportMediaBytes: 512 * 1024 * 1024,
};
export const ankiMagnet = cardId => `anki-${cardId}`;
export const ankiMedia = /\.(?:png|jpe?g|gif|webp|avif|svg|mp3|wav|m4a|ogg|mp4|webm)$/i;
const ankiSound = /\.(?:mp3|wav|m4a|ogg|mp4|webm)$/i;

// Innermost deletion first: a nested one is resolved before the deletion around it.
const clozePart = /\{\{c(\d+)::((?:(?!\{\{c\d+::)[\s\S])*?)\}\}/;

function cloze(text, active, answer) {
  let out = String(text);
  for (let pass = 0; pass < 500; pass += 1) {
    const next = out.replace(clozePart, (_, number, body) => {
      const split = body.indexOf("::"), shown = split === -1 ? body : body.slice(0, split);
      return Number(number) !== active || answer ? shown : `[${split === -1 ? "..." : body.slice(split + 2)}]`;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

const bare = html => String(html).replace(/<[^>]*>/g, "");
const blank = html => /^(?:\s|&nbsp;|<\/?(?:br|div)\b[^>]*>)*$/i.test(html);

// Anki's template language as far as a card's text needs it: fields, filters, FrontSide and conditionals.
function renderTemplate(template, fields, { active = null, answer = false, front = "" }) {
  const filled = name => {
    const number = /^c(\d+)$/.exec(name);
    return number && active !== null ? Number(number[1]) === active : !blank(fields.get(name) ?? "");
  };
  let text = String(template ?? "");
  for (let pass = 0; pass < 100; pass += 1) {
    const next = text.replace(/\{\{([#^])\s*([^{}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/,
      (_, kind, name, body) => filled(name) === (kind === "#") ? body : "");
    if (next === text) break;
    text = next;
  }
  return text.replace(/\{\{[#^/][^{}]*\}\}/g, "").replace(/\{\{([^{}]+)\}\}/g, (_, tag) => {
    const filters = tag.split(":").map(part => part.trim()), name = filters.pop();
    if (name === "FrontSide") return front;
    let value = fields.get(name) ?? "";
    for (const filter of filters.reverse().map(filter => filter.toLowerCase())) {
      if (filter === "cloze") value = cloze(value, active, answer);
      else if (filter === "text") value = bare(value);
      else if (filter === "type" || filter.startsWith("tts")) value = "";
      else if (filter === "hint" && !answer) value = "";
    }
    return value;
  });
}

/** A file name as a Markdown link target: no space or bracket survives to end the link early. */
export const ankiTarget = name => encodeURIComponent(name).replace(/[()]/g, bracket => bracket === "(" ? "%28" : "%29");

/** An HTML field as card text: one line per block, pictures and sounds as Markdown links, MathJax as $…$.
 *  `media(name)` answers the Markdown target of a packaged file, or null when the package has no such file. */
export function ankiText(html, media = () => null) {
  const file = raw => {
    const name = decodeHTML(raw).trim();
    let found = media(name);
    if (found === null) try { found = media(decodeURIComponent(name)); } catch { /* a literal % in the name */ }
    return found ?? (/^https?:\/\//i.test(name) ? name.replace(/[()\s]/g, encodeURIComponent) : null);
  };
  const text = String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    // The lookahead changes no match (every tag ends in ">"); it stops unclosed "<img src=" runs from backtracking for hours.
    .replace(/<img\b(?=[^>]*>)[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi, (_, double, single, plain) => {
      const found = file(double ?? single ?? plain);
      return found ? `\n![](${found})\n` : "";
    })
    .replace(/\[sound:([^\]\n]+)\]/g, (_, name) => {
      const found = file(name);
      return found ? `\n[${decodeHTML(name).trim().replace(/[[\]]/g, "")}](${found})\n` : "";
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/?(?:div|p|tr|h[1-6]|ul|ol|li|table|blockquote|pre|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(?:td|th)\s*>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return decodeHTML(text).replace(/\u00a0/g, " ")
    .replace(/\\\(([\s\S]+?)\\\)|\[\$\]([\s\S]+?)\[\/\$\]/g, (_, mathjax, latex) => `$${(mathjax ?? latex).trim()}$`)
    .replace(/\\\[([\s\S]+?)\\\]|\[\$\$\]([\s\S]+?)\[\/\$\$\]/g, (_, mathjax, latex) => `$$${(mathjax ?? latex).trim()}$$`)
    .split("\n").map(line => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
}

/** One Anki card as an Omarkie front and back, or null when it has no text to ask (image occlusion,
 *  a template the note type lacks). The back is the answer alone: Anki repeats the question above it. */
export function ankiCardSides(notetype, ord, values, media) {
  const template = notetype.templates[notetype.cloze ? 0 : ord];
  if (!template || values.some(value => /\{\{c\d+::image-occlusion:/.test(value))) return null;
  const fields = new Map(notetype.fields.map((name, index) => [name, values[index] ?? ""]));
  const active = notetype.cloze ? ord + 1 : null, marker = "\u0000front\u0000";
  const question = renderTemplate(template.front, fields, { active });
  let answer = renderTemplate(template.back, fields, { active, answer: true, front: marker });
  const rule = /<hr\b[^>]*\bid\s*=\s*["']?answer["']?[^>]*>/i.exec(answer);
  if (rule) answer = answer.slice(rule.index + rule[0].length);
  const front = ankiText(question, media), back = ankiText(answer.replaceAll(marker, ""), media);
  return front ? { front, back } : null;
}

const sane = (at, now) => Number.isFinite(at) && at >= Date.UTC(2006, 0, 1) && at <= now + 86_400_000;

/** Anki's answer log for one card as Omarkie reviews: buttons 1-4 are Again to Easy. A forget starts
 *  the card over; reschedules and cram answers that moved no schedule carry no grade. A card Anki
 *  still counts as new keeps no history. FSRS replays these, so the schedule is Omarkie's own. */
export function ankiReviews(card, rows, now = Date.now()) {
  const reviews = [];
  if (card.type === 0) return reviews;
  for (const row of [...rows].sort((left, right) => left.id - right.id)) {
    if (row.type === 4 && row.factor === 0) { reviews.length = 0; continue; }
    if (!Number.isInteger(row.ease) || row.ease < 1 || row.ease > 4 || (row.type === 3 && row.factor === 0) || !sane(row.id, now)) continue;
    reviews.push({ rating: srsGrades[row.ease - 1], at: new Date(row.id).toISOString(),
      ...(row.time >= 1000 && row.time <= 600_000 ? { durationMs: row.time } : {}) });
  }
  return reviews;
}

/** When the card was made: its id is the creation time in Anki, unless an older answer says earlier. */
export function ankiCreated(card, reviews, now = Date.now()) {
  const first = reviews.length ? Date.parse(reviews[0].at) : Infinity;
  const at = Math.min(sane(card.id, now) ? card.id : Infinity, first);
  return new Date(Number.isFinite(at) ? at : now).toISOString();
}

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
const { escapeHtml } = markdown.utils;
markdown.renderer.rules.image = (tokens, index, _, env) => {
  const source = tokens[index].attrGet("src") ?? "", name = env.media(source);
  if (name) return `<img src="${escapeHtml(name)}">`;
  return /^https?:\/\//i.test(source) ? `<img src="${escapeHtml(source)}">` : escapeHtml(tokens[index].content);
};

/** Card text as an Anki field: Markdown rendered to HTML, $…$ as MathJax, vault pictures and sounds
 *  by their packaged name. `media(target)` answers that name, or null for a file the package leaves out. */
export function ankiFieldHtml(text, media = () => null) {
  const math = [];
  const keep = (open, close) => (_, body) => `\uE000${math.push(`${open}${escapeHtml(body)}${close}`) - 1}\uE001`;
  const source = String(text ?? "")
    .replace(/\$\$([^$]+?)\$\$/g, keep("\\[", "\\]"))
    .replace(/(?<![\\$\w])\$(?=\S)([^$\n]*?\S)\$(?![\d$])/g, keep("\\(", "\\)"))
    .replace(/(?<!!)\[([^\]\n]*)\]\(([^)\s]+)\)/g, (link, _, href) => {
      const name = media(href);
      return name && ankiSound.test(name) ? `[sound:${name}]` : link;
    });
  return markdown.render(source, { media }).trim().replace(/\uE000(\d+)\uE001/g, (_, index) => math[Number(index)]);
}

const sha1 = text => createHash("sha1").update(text, "utf8").digest();
const seconds = at => Math.floor(at / 1000);
const places = (value, digits) => Number(value.toFixed(digits));
const noteType = 1_741_000_000_141;
const css = ".card {\n  font-family: arial;\n  font-size: 20px;\n  text-align: center;\n  color: black;\n  background-color: white;\n}\n";

/** The rows of a schema-11 collection: one "Omarkie Basic" note per card, a deck per note path, the
 *  FSRS state as Anki's card state and memory state, every answer as a review-log row.
 *  `cards`: { id, note, front, back (HTML), created, suspended }. Ids and guids derive from the card,
 *  so exporting again updates the same Anki notes instead of adding copies. */
export function ankiCollection({ cards, reviews, now = Date.now() }) {
  const ordered = [...cards].sort((left, right) => left.created.localeCompare(right.created) || left.id.localeCompare(right.id));
  const epoch = new Date(Math.min(now, ordered.length ? Date.parse(ordered[0].created) : now));
  const dawn = new Date(epoch);
  dawn.setHours(4, 0, 0, 0);
  if (dawn > epoch) dawn.setDate(dawn.getDate() - 1);
  // Anki counts review days from the collection's creation, at its 4 am day start.
  const crt = seconds(dawn.getTime()), dayOf = at => Math.floor((at / 1000 - crt) / 86_400), mod = seconds(now);
  const unique = (used, start) => { let id = start; while (used.has(id)) id += 1; used.add(id); return id; };
  const deckIds = new Map(), usedDecks = new Set([1]), usedNotes = new Set(), usedLogs = new Set();
  const deckOf = note => {
    const name = String(note ?? "").replace(/\.(?:md|markdown|mdown)$/i, "").split("/").map(part => part.trim()).filter(Boolean).join("::") || "Omarkie";
    if (!deckIds.has(name)) deckIds.set(name, unique(usedDecks, 2 ** 40 + sha1(name).readUIntBE(0, 5)));
    return deckIds.get(name);
  };
  const notes = [], rows = [], revlog = [];
  let position = 0;
  for (const card of ordered) {
    const id = unique(usedNotes, Date.parse(card.created)), deck = deckOf(card.note);
    const { steps, schedule } = scheduleSteps(card, reviews), state = schedule.state, sort = bare(card.front);
    notes.push([id, sha1(card.id).toString("base64url").slice(0, 16), noteType, mod, -1, "", `${card.front}\u001f${card.back}`,
      sort, parseInt(sha1(sort).toString("hex").slice(0, 8), 16), 0, ""]);
    const stepping = state === 1 || state === 3, due = schedule.due.getTime();
    rows.push([id, id, deck, 0, mod, -1, state, card.suspended ? -1 : stepping ? 1 : state,
      state === 0 ? (position += 1) : stepping ? seconds(due) : dayOf(due),
      state === 2 || state === 3 ? Math.max(1, schedule.scheduled_days) : 0, state >= 2 ? 2500 : 0,
      schedule.reps, schedule.lapses, stepping ? 1001 : 0, 0, 0, 0,
      // Anki's FSRS reads stability, difficulty, desired retention and the last review time from here.
      state === 0 ? "" : JSON.stringify({ s: places(schedule.stability, 4), d: places(schedule.difficulty, 3), dr: srsDefaults.retention,
        ...(schedule.last_review ? { lrt: seconds(schedule.last_review.getTime()) } : {}) })]);
    for (const { review, before, after } of steps) {
      const at = Date.parse(review.at);
      const span = (stage, from) => stage.state === 2 ? Math.max(1, stage.scheduled_days)
        : stage.state === 0 ? 0 : -Math.max(1, seconds(stage.due.getTime() - from));
      revlog.push([unique(usedLogs, at), id, -1, srsGrades.indexOf(review.rating) + 1, span(after, at),
        span(before, before.last_review ? before.last_review.getTime() : at), after.state === 2 ? 2500 : 0,
        review.durationMs ?? 0, before.state === 2 ? 1 : before.state === 3 ? 2 : 0]);
    }
  }
  const today = [0, 0];
  const deck = (id, name) => ({ id, name, mod, usn: -1, lrnToday: today, revToday: today, newToday: today, timeToday: today,
    collapsed: false, browserCollapsed: false, desc: "", dyn: 0, conf: 1, extendNew: 0, extendRev: 0 });
  const field = (name, ord) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20, media: [] });
  return {
    notes, cards: rows, revlog, decks: deckIds.size,
    col: [1, crt, now, now, 11, 0, 0, 0,
      JSON.stringify({ activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true,
        curModel: noteType, nextPos: position + 1, sortType: "noteFld", sortBackwards: false, addToCur: true }),
      JSON.stringify({ [noteType]: { id: noteType, name: "Omarkie Basic", type: 0, mod, usn: -1, sortf: 0, did: 1,
        tmpls: [{ name: "Card 1", ord: 0, qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr id=\"answer\">{{Back}}", did: null, bqfmt: "", bafmt: "" }],
        flds: [field("Front", 0), field("Back", 1)], css, latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
        latexPost: "\\end{document}", latexsvg: false, req: [[0, "any", [0]]], tags: [], vers: [] } }),
      JSON.stringify(Object.fromEntries([[1, deck(1, "Default")], ...[...deckIds].map(([name, id]) => [id, deck(id, name)])])),
      JSON.stringify({ 1: { id: 1, name: "Default", mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
        new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
        rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
        lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 } } }),
      "{}"],
  };
}
