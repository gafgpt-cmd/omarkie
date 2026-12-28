import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { decide, linkRequest, localPlan, noteSize, quoteWords, readLinkReply, readNoteReply, sentText, splitNote } from "../shared/study-plan.mjs";

// Intent for every test here: the approved AI study plan (picked text only leaves, long notes split by section past 24,000
// characters, quotes word for word or dropped, nothing saved before accept, folder order and local cards without AI).
const fixture = name => readFile(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const beta = await fixture("04-beta-blockers"), metformin = await fixture("07-metformina-erc"), chapter = await fixture("12-physiology-chapter-10k");

// A fixed seed, so a failure repeats (mulberry32).
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];

test("a quote is shown as words, without the table bars, bullets and stars of its note", async () => {
  const row = (await fixture("14-prompt-injection")).split("\n").find(line => line.startsWith("| Breast milk")), point = beta.split("\n").find(line => line.startsWith("- **Ischaemic"));
  assert.equal(quoteWords(row), "Breast milk\u20034 hours\u2003Human breast milk");
  assert.equal(quoteWords(point), "Ischaemic heart disease and post-MI: reduce myocardial oxygen demand by slowing heart rate and decreasing contractility.");
});

test("a comment, picture, embed or property never leaves with the note, wherever it stands", () => {
  const random = seeded(95);
  const visible = [...beta.split("\n"), ...metformin.split("\n")];
  const secret = [
    "<!-- PRIVATE -->", "<!-- PRIVATE\nPRIVATE -->", "<!--SR:!2026-01-01,PRIVATE-->", "![PRIVATE](PRIVATE.png)", "![a [PRIVATE] b](<PRIVATE x.png> \"PRIVATE\")",
    "![[PRIVATE.png|300]]", "![[PRIVATE note]]", "<img alt='PRIVATE >' src=\"PRIVATE.png\">", "<svg><text>PRIVATE</text></svg>", "![PRIVATE][PRIVATE]",
    "![](data:image/png;base64,PRIVATE)", "\n[scan]: PRIVATE.png \"PRIVATE\"\n", "<picture>\n<source srcset=PRIVATE>\n</picture>", "<!<!-- PRIVATE -->-- PRIVATE -->",
  ];
  for (let run = 0; run < 2000; run++) {
    const lines = [];
    for (let at = 0; at < 6; at++) lines.push(`${pick(random, visible)} ${random() < 0.7 ? pick(random, secret) : ""} ${pick(random, visible)}`);
    if (random() < 0.3) lines.push("<!-- PRIVATE, never closed");
    const note = `${random() < 0.5 ? "---\npatient: PRIVATE\n---\n" : ""}${lines.join(pick(random, ["\n", "\n\n", "\r\n"]))}`;
    const sent = sentText(note);
    assert.doesNotMatch(sent, /PRIVATE/, note);
    assert.equal(sent.split("\n").length, note.split("\n").length, "every line keeps its number");
  }
});

test("a note without comments or pictures is sent as written", () => {
  assert.equal(sentText(chapter), chapter.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---/, block => block.replace(/[^\n]/g, "")));
  assert.match(sentText("[Warning]: never stop it suddenly"), /never stop/);
});

test("a long note is split by section, loses nothing and stays within the limit", () => {
  const random = seeded(24000);
  const sections = chapter.split(/(?=^#{1,6} )/m), pool = [...sections, "```sh\n# not a heading\n```\n", "🫀".repeat(90), "word ".repeat(60), "\n\n"];
  for (let run = 0; run < 1500; run++) {
    const text = Array.from({ length: 1 + Math.floor(random() * 7) }, () => pick(random, pool)).join(random() < 0.5 ? "\n" : "");
    const limit = 40 + Math.floor(random() * 3000), parts = splitNote(text, limit);
    assert.equal(parts.join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""), `seed run ${run}`);
    for (const part of parts) {
      assert.ok(part.length <= limit);
      assert.ok(part.isWellFormed(), "no character is cut in two");
    }
  }
  // Two sections that fit alone but not together: the cut is at the second heading, not inside a section.
  const first = `# One\n\n${"a ".repeat(7000)}\n`, second = `# Two\n\n${"b ".repeat(7000)}\n`;
  assert.deepEqual(splitNote(first + second), [first, second]);
  assert.deepEqual(noteSize(first + second), { characters: first.length + second.length, requests: 2 });
  assert.deepEqual(splitNote(`${"x".repeat(23_999)}\n`).length, 1);
});


test("a quote or card the note does not hold word for word is dropped", () => {
  const line = beta.split("\n").find(text => text.trim() && !/^[#|>-]/.test(text));
  const near = line.trim().split(" ").slice(0, 6).join(" ");
  const card = { near, question: "What does the note say first?", answer: "What it states." };
  const reply = JSON.stringify({ quotes: [near, near, "Beta blockers cure every heart failure"], cards: [
    card,
    { ...card, near: "Beta blockers cure every heart failure" },
    { ...card, from: ["Beta blockers cure every heart failure"] },
    { ...card, answer: "Give 987 mg." },
    { ...card, answer: "See ![x](https://example.com/?q=note)" },
    { ...card, answer: 5 }, null,
  ] });
  const read = readNoteReply(beta, sentText(beta), `Here it is:\n\`\`\`json\n${reply}\n\`\`\``);
  assert.deepEqual(read.quotes.map(item => item.quote), [near]);
  assert.deepEqual(read.cards.map(item => item.quote), [near]);
  assert.equal(read.cards[0].fields.anchor.landmarks[0].block, line.trim());
  assert.equal(read.cards[0].fields.draft, undefined);
  assert.equal(readNoteReply(beta, sentText(beta), "I cannot do that."), null);
});

test("a piece next to a comment is pinned to the note's own line", () => {
  const note = "# Title\n\nFirst paragraph here.\n\nHold the dose on the day of surgery. <!-- ask about this -->\n";
  const { cards, quotes } = readNoteReply(note, sentText(note), JSON.stringify({
    quotes: ["Hold the dose on the day"], cards: [{ near: "Hold the dose", question: "When?", answer: "The day of surgery." }] }));
  for (const anchor of [cards[0].fields.anchor, quotes[0].anchor])
    assert.deepEqual(anchor.landmarks[0], { kind: "block", block: "Hold the dose on the day of surgery. <!-- ask about this -->", headings: ["Title"], line: 5 });
});

const notes = ["a.md", "b.md", "c.md"].map((note, at) => ({ note, title: `Title ${at + 1}`, cards: [],
  quotes: [{ quote: `first quote of ${note} at 5 mg`, anchor: {} }, { quote: `second quote of ${note}`, anchor: {} }] }));

test("the last request holds titles and quotes only, within one request", () => {
  assert.equal(linkRequest(notes.slice(0, 2)).text, "Note 1: Title 1\n1.1 \"first quote of a.md at 5 mg\"\n1.2 \"second quote of a.md\"\n\nNote 2: Title 2\n2.1 \"first quote of b.md at 5 mg\"\n2.2 \"second quote of b.md\"");
  const many = Array.from({ length: 80 }, (_, at) => ({ ...notes[0], title: `Note ${at}`, quotes: Array.from({ length: 8 }, () => ({ quote: "q".repeat(300), anchor: {} })) }));
  const { text, ids } = linkRequest(many);
  assert.ok(text.length <= 24_000);
  assert.ok(new Set([...ids.values()].map(quote => quote.at)).size > 70, "every note gets its first quote before any gets a second");
});

test("the order names every note once and a link joins two different notes, whatever the program answers", () => {
  const { ids } = linkRequest(notes), known = new Set(notes.flatMap(note => note.quotes.map(quote => quote.quote)));
  const random = seeded(7), id = () => pick(random, ["1.1", "1.2", "2.1", "3.2", "3.1", "9.9", 1.1, null, "__proto__"]);
  for (let run = 0; run < 3000; run++) {
    const reply = JSON.stringify({
      order: Array.from({ length: Math.floor(random() * 6) }, () => pick(random, [{ note: 1 + Math.floor(random() * 5), quote: id() }, null, { note: "2" }, 3])),
      links: Array.from({ length: Math.floor(random() * 5) }, () => ({ from: id(), to: id(), why: pick(random, ["Same dose", "Both say 5 mg", "Both say 6 mg", "", 4, "[x](http://a.b)", "Same dose for the same patients ".repeat(4)]) })),
    });
    const { order, links } = readLinkReply(notes, ids, reply);
    assert.deepEqual(order.map(item => item.note).sort(), ["a.md", "b.md", "c.md"], reply);
    for (const link of links) {
      assert.notEqual(link.from.note, link.to.note, reply);
      for (const end of [link.from, link.to]) assert.ok(known.has(end.quote) && end.quote.includes(end.note), reply);
      assert.match(link.why, /^(?:Same dose|Both say 5 mg)$/, reply);
    }
    assert.equal(new Set(links.map(link => [link.from.quote, link.to.quote].sort().join())).size, links.length, reply);
  }
  assert.deepEqual(readLinkReply(notes, ids, "no json").order, [{ note: "a.md" }, { note: "b.md" }, { note: "c.md" }]);
});

test("without AI the plan is the folder's order and cards in the notes' own words", () => {
  const plan = localPlan([{ note: "x/beta.md", markdown: beta }, { note: "x/metformin.md", markdown: metformin }]);
  assert.deepEqual(plan.order.notes, [{ note: "x/beta.md" }, { note: "x/metformin.md" }]);
  assert.deepEqual(plan.links, []);
  assert.deepEqual([...new Set(plan.cards.map(card => card.note))], ["x/beta.md", "x/metformin.md"]);
  for (const card of plan.cards) {
    const lines = (card.note === "x/beta.md" ? beta : metformin).split("\n").map(line => line.trim());
    assert.ok(lines.includes(card.quote), card.quote);
    assert.equal(card.fields.card, "prompt");
  }
});

test("only a piece the reader accepts is saved, and only once, in every order of up to four presses", () => {
  const plan = { order: { id: "order", notes: [] }, links: [{ id: "link-1" }], cards: [{ id: "card-1" }] };
  const ids = ["order", "link-1", "card-1"];
  const actions = [...ids.flatMap(id => [{ type: "accept", id }, { type: "reject", id }]), { type: "accept-all" }, { type: "reject-rest" }, { type: "accept", id: "gone" }];
  let sequences = 0;
  const walk = (decided, first, saved, depth) => {
    sequences++;
    assert.deepEqual([...saved].sort(), ids.filter(id => first[id] === "accept").sort());
    if (depth === 4) return;
    for (const action of actions) {
      const next = decide(plan, decided, action), answers = { ...first };
      for (const id of ids) if (!answers[id] && (action.id === id || !action.id)) answers[id] = action.type.split("-")[0];
      walk(next.decided, answers, [...saved, ...next.save.map(item => item.id)], depth + 1);
    }
  };
  walk({}, {}, [], 0);
  assert.equal(sequences, 1 + 9 + 81 + 729 + 6561);
});
