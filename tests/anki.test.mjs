import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { ankiCardSides, ankiCollection, ankiFieldHtml, ankiReviews, ankiText } from "../electron/anki-format.mjs";
import { readAnkiPackage, writeAnkiPackage } from "../electron/anki-package.mjs";
import { ankiPicture, exportAnki, importAnki } from "../electron/anki.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { cardView, parseStudyText, srsDefaults } from "../shared/srs-core.mjs";

// The fixtures are written by Anki's own library: tests/fixtures/anki/make-fixtures.py.
const fixture = name => fileURLToPath(new URL(`./fixtures/anki/${name}`, import.meta.url));
const basic = { cloze: false, fields: ["Front", "Back", "Hint"], templates: [{ front: "{{Front}}", back: "{{FrontSide}}<hr id=answer>{{Back}}" }] };
const cloze = { cloze: true, fields: ["Text", "Extra"], templates: [{ front: "{{cloze:Text}}", back: "{{cloze:Text}}<br>{{Extra}}" }] };

test("a card's two sides come from its note type's templates", () => {
  assert.deepEqual(ankiCardSides(basic, 0, ["<b>Dose</b>&nbsp;of X?<br>per kg", "<div>1&ndash;2 mg</div><style>.a{}</style><script>x()</script>"]),
    { front: "Dose of X?\nper kg", back: "1–2 mg" });
  const asked = { ...basic, templates: [{ front: "{{#Hint}}Hint: {{text:Hint}}. {{/Hint}}{{^Hint}}No hint. {{/Hint}}{{Front}}{{type:Back}}", back: "{{Back}} {{hint:Hint}}" }] };
  assert.deepEqual(ankiCardSides(asked, 0, ["Q", "A", ""]), { front: "No hint. Q", back: "A" });
  assert.deepEqual(ankiCardSides(asked, 0, ["Q", "A", "<i>think</i>"]), { front: "Hint: think. Q", back: "A think" });
  assert.equal(ankiCardSides(basic, 1, ["Q", "A"]), null, "the note type has no second card");
  assert.equal(ankiCardSides(basic, 0, ["<br>", "A"]), null, "nothing to ask");
});

test("each cloze number is its own card, nested deletions and hints included", () => {
  const text = "{{c1::Paris::city}} is in {{c2::France}}; {{c1::the {{c3::Seine}} river}}";
  assert.deepEqual(ankiCardSides(cloze, 0, [text, "x"]), { front: "[city] is in France; [...]", back: "Paris is in France; the Seine river\nx" });
  assert.equal(ankiCardSides(cloze, 1, [text, ""]).front, "Paris is in [...]; the Seine river");
  assert.equal(ankiCardSides(cloze, 2, [text, ""]).front, "Paris is in France; the [...] river");
  assert.equal(ankiCardSides(cloze, 0, ["{{c1::image-occlusion:rect:left=.1:top=.2}}", ""]), null, "a picture mask is not text");
});

test("HTML fields become card text and card text becomes HTML again", () => {
  const media = name => name === "a b(1).png" || name === "say.mp3" ? `media/${encodeURIComponent(name).replace("(", "%28").replace(")", "%29")}` : null;
  assert.equal(ankiText('See <img src="a b(1).png"> and <img src=gone.png><img src="https://example.org/x.png">[sound:say.mp3]', media),
    "See\n![](media/a%20b%281%29.png)\nand\n![](https://example.org/x.png)\n[say.mp3](media/say.mp3)");
  assert.equal(ankiText("Rate \\(k = \\frac{1}{2}\\) and \\[E = mc^2\\] cost $5"), "Rate $k = \\frac{1}{2}$ and $$E = mc^2$$ cost $5");
  const packaged = target => ({ "media/a%20b%281%29.png": "a b(1).png", "media/say.mp3": "say.mp3" })[target] ?? null;
  assert.equal(ankiFieldHtml("Half-life $t_{1/2}$ of *X*?\n![](media/a%20b%281%29.png)\n[say.mp3](media/say.mp3)\n![lost](nowhere.png) costs $5 or $6", packaged),
    '<p>Half-life \\(t_{1/2}\\) of <em>X</em>?<br>\n<img src="a b(1).png"><br>\n[sound:say.mp3]<br>\nlost costs $5 or $6</p>');
});

test("Anki's answer log becomes grades; forgets, reschedules and idle cramming carry none", () => {
  const at = Date.UTC(2026, 0, 5), now = Date.UTC(2026, 5, 1), row = (minute, ease, type, factor = 2500, time = 4000) => ({ id: at + minute * 60_000, ease, type, factor, time });
  assert.deepEqual(ankiReviews({ type: 2 }, [row(2, 3, 1), row(0, 1, 0, 0, 500), row(1, 0, 4, 2300), row(3, 3, 3, 0), row(4, 4, 3, 2500, 700_000)], now), [
    { rating: "again", at: "2026-01-05T00:00:00.000Z" }, { rating: "good", at: "2026-01-05T00:02:00.000Z", durationMs: 4000 }, { rating: "easy", at: "2026-01-05T00:04:00.000Z" }]);
  assert.deepEqual(ankiReviews({ type: 1 }, [row(0, 3, 0), row(1, 0, 4, 0), row(2, 2, 0)], now).map(review => review.rating), ["hard"], "a forget starts the card over");
  assert.deepEqual(ankiReviews({ type: 0 }, [row(0, 3, 0)], now), [], "a card Anki counts as new has no history");
  assert.deepEqual(ankiReviews({ type: 2 }, [{ ...row(0, 3, 1), id: 12 }, { ...row(0, 3, 1), id: now + 2 * 86_400_000 }], now), [], "impossible dates are dropped");
});

async function content(file) {
  const pack = await readAnkiPackage(fixture(file));
  try {
    return pack.cards.map(card => {
      const note = pack.notes.get(card.nid), sides = ankiCardSides(pack.notetypes.get(note.type), card.ord, note.fields, name => pack.hasMedia(name) ? name : null);
      return [pack.decks.get(card.odid || card.did).join("::"), sides?.front ?? null, card.queue, ankiReviews(card, pack.reviews.get(card.id) ?? []).map(review => review.rating).join(" ")];
    }).sort((left, right) => String(left[1]).localeCompare(String(right[1])));
  } finally { await pack.close(); }
}

test("the three package generations Anki writes read the same", async () => {
  const latest = await content("latest.apkg");
  assert.deepEqual(latest, [
    ["Pharma::Opioids", "[...] is about 100 times more potent than morphine.", 2, "good again good"],
    ["Airway", "Cormack-Lehane grade 1?", 1, "hard"],
    ["Pharma::Opioids", "Fentanyl is about [how many] times more potent than morphine.", 0, ""],
    ["Airway", "Mallampati III shows?\n[beep.mp3](beep.mp3)", 0, ""],
    ["Pharma::Opioids", "Morphine: main receptor?", 2, "again good good easy"],
    ["Pharma::Opioids", "Naloxone", -1, "good"],
    ["Airway", null, 0, ""],
    ["Pharma::Opioids", "Opioid antagonist", 0, ""],
  ].sort((left, right) => String(left[1]).localeCompare(String(right[1]))));
  assert.deepEqual(await content("legacy.apkg"), latest);
  assert.deepEqual(await content("collection.colpkg"), latest);
  for (const file of ["legacy.apkg", "latest.apkg"]) {
    const pack = await readAnkiPackage(fixture(file));
    try {
      assert.equal((await pack.media("mu receptor.png")).toString("latin1", 1, 4), "PNG", file);
      assert.equal((await pack.media("beep.mp3")).toString("latin1", 0, 3), "ID3", file);
      assert.equal(await pack.media("missing.png"), null);
    } finally { await pack.close(); }
  }
});

async function vault(t, files = {}, passive = false) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-anki-test-")), folder = path.join(root, "vault");
  await mkdir(folder);
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
    await writeFile(path.join(folder, name), bytes);
  }
  // After the fixtures were made: Anki card ids are creation times.
  const now = Date.parse("2027-01-01T09:00:00Z");
  const service = await new GlassService({ root: folder, appData: path.join(root, "app"), device: "fixture", now: () => now }).open({ passive });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const study = async () => {
    const parsed = await service.readStudy();
    return new Map([...parsed.cards.values()].map(card => [card.front.split("\n")[0], { ...cardView(card, parsed.reviews, now), suspended: Boolean(card.suspended) }]));
  };
  return { root, folder, service, now, study };
}

test("a file that is no Anki package is refused by name, and writes nothing", async t => {
  const { root, folder, service } = await vault(t), code = file => importAnki(service, file).then(() => "imported", error => error.code);
  await writeFile(path.join(root, "text.apkg"), "not a zip at all");
  await writeFile(path.join(root, "empty.apkg"), zipSync({ "readme.txt": new Uint8Array([1]) }));
  await writeFile(path.join(root, "rows.apkg"), zipSync({ "collection.anki2": new Uint8Array(4096) }));
  await writeFile(path.join(root, "newer.apkg"), zipSync({ meta: new Uint8Array([8, 4]), "collection.anki21b": new Uint8Array(8) }));
  assert.equal(await code(path.join(root, "text.apkg")), "ANKI_INVALID");
  assert.equal(await code(path.join(root, "empty.apkg")), "ANKI_INVALID");
  assert.equal(await code(path.join(root, "rows.apkg")), "ANKI_INVALID");
  assert.equal(await code(path.join(root, "newer.apkg")), "ANKI_NEWER");
  assert.equal(await code(path.join(root, "absent.apkg")), "ENOENT");
  assert.deepEqual(await readdir(folder), [".omarkie"], "only the vault's own store is there");
});

test("import writes decks as new notes, media beside them, and cards with their history", async t => {
  const mine = "# Airway\n\nMy own note.\n";
  const { folder, service, study } = await vault(t, { "Anki/Airway.md": mine, "Anki/media/beep.mp3": "another sound" });
  const result = await importAnki(service, fixture("latest.apkg"));
  assert.deepEqual(result, { imported: 7, existing: 0, skipped: 1, notes: ["Anki/Airway (2).md", "Anki/Pharma/Opioids.md"] });
  assert.equal(await readFile(path.join(folder, "Anki/Airway.md"), "utf8"), mine, "a note that was here is not rewritten");
  assert.equal(await readFile(path.join(folder, "Anki/media/beep.mp3"), "utf8"), "another sound", "nor is a media file");
  const sound = (await readdir(path.join(folder, "Anki/media"))).find(name => /^beep-[0-9a-f]{8}\.mp3$/.test(name));
  assert.ok(sound, "the package's own sound is stored under a second name");
  assert.equal((await readFile(path.join(folder, "Anki/media/mu receptor.png"))).toString("latin1", 1, 4), "PNG");
  const airway = await readFile(path.join(folder, "Anki/Airway (2).md"), "utf8");
  assert.equal(airway, `# Airway (2)\n\nMallampati III shows?\n[beep.mp3](media/${sound})\n?\n- Soft palate\n- Base of uvula\n\nCormack-Lehane grade 1?\n?\nFull view of the glottis\n`);

  const cards = await study();
  assert.equal(cards.size, 7);
  const morphine = cards.get("Morphine: main receptor?");
  assert.equal(morphine.note, "Anki/Pharma/Opioids.md", "a card in a filtered deck goes to its home deck");
  assert.equal(morphine.back, "μ-opioid agonist\n![](../media/mu%20receptor.png)");
  assert.deepEqual([morphine.source, morphine.state, morphine.reps, morphine.created, morphine.answerMs], ["anki", "review", 4, "2026-01-05T10:00:00.000Z", 6500]);
  assert.ok(Date.parse(morphine.due) > Date.parse("2026-01-10T10:00:00Z"), "the schedule continues from the last answer");
  assert.deepEqual([cards.get("Naloxone").suspended, cards.get("Naloxone").reps, cards.get("Opioid antagonist").state], [true, 1, "new"]);
  assert.equal(cards.get("Cormack-Lehane grade 1?").reps, 1, "answers before a forget are gone");
  assert.equal(cards.get("Mallampati III shows?").back, "- Soft palate\n- Base of uvula");
  const due = await service.request({ action: "srs-due" });
  assert.deepEqual([due.total, due.count], [6, 6], "the suspended card stays out of the queue");
  assert.equal(await ankiPicture(service, { note: morphine.note, target: "../media/mu%20receptor.png" }).then(url => url.slice(0, 22)), "data:image/png;base64,");
  assert.equal(await ankiPicture(service, { note: morphine.note, target: "../../../text.png" }), null);
  assert.equal(await ankiPicture(service, { note: morphine.note, target: "Opioids.md" }), null);

  const before = [await stat(service.studyFile()).then(info => info.size), await readdir(folder, { recursive: true })];
  assert.deepEqual(await importAnki(service, fixture("legacy.apkg")), { imported: 0, existing: 7, skipped: 1, notes: [] }, "the same cards from the older format");
  assert.deepEqual([await stat(service.studyFile()).then(info => info.size), await readdir(folder, { recursive: true })], before, "a second import changes nothing");
});

test("a skipped card's picture is not stored, a kept card's is", async t => {
  const { root, folder, service } = await vault(t), png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(path.join(root, "big.png"), png);
  await writeFile(path.join(root, "small.png"), png);
  const created = "2026-01-05T10:00:00.000Z", at = (id, front, back) => ({ id, note: "Deck.md", created, suspended: false, front, back });
  const rows = ankiCollection({ cards: [
    at("a", "Too long?", `<p>${"x".repeat(srsDefaults.backLimit + 1)}<br><img src="big.png"></p>`),
    at("b", "Fits?", '<p>Yes<br><img src="small.png"></p>')], reviews: [], now: Date.parse("2027-01-01T09:00:00Z") });
  const file = path.join(root, "pack.apkg");
  await writeAnkiPackage(file, rows, [{ name: "big.png", file: path.join(root, "big.png") }, { name: "small.png", file: path.join(root, "small.png") }]);
  assert.deepEqual(await importAnki(service, file), { imported: 1, existing: 0, skipped: 1, notes: ["Anki/Deck.md"] });
  assert.deepEqual(await readdir(path.join(folder, "Anki/media")), ["small.png"]);
});

test("export is a package Omarkie reads back with the same cards, schedule and media", async t => {
  const curve = Buffer.from("89504e470d0a1a0a", "hex");
  const first = await vault(t, { "notes/kinetics.md": "# Kinetics\n", "notes/img/curve.png": curve, "notes/.hidden/secret.png": "secret" });
  await assert.rejects(exportAnki(first.service, path.join(first.root, "none.apkg")), /./, "nothing to export yet");
  await importAnki(first.service, fixture("collection.colpkg"));
  await first.service.request({ action: "srs-card", note: "notes/kinetics.md", magnet: "half-life", source: "label",
    front: "Half-life $t_{1/2}$?", back: "See the curve\n![](img/curve.png)\n![](.hidden/secret.png)\n![](../../app/x.png)" });
  await first.service.request({ action: "srs-answer", note: "notes/kinetics.md", magnet: "half-life", grade: "good" });
  const file = path.join(first.root, "out.apkg");
  await writeFile(file, "an older export");
  assert.deepEqual(await exportAnki(first.service, file), { exported: 8, decks: 3 });
  assert.deepEqual((await readdir(first.root)).filter(name => name.includes("out.apkg")), ["out.apkg"], "no partial file is left");

  const pack = await readAnkiPackage(file);
  try {
    assert.deepEqual([...pack.decks.values()].map(deck => deck.join("::")).sort(), ["Anki::Airway", "Anki::Pharma::Opioids", "Default", "notes::kinetics"]);
    const fields = [...pack.notes.values()].map(note => note.fields), kinetics = fields.find(([front]) => front.includes("Half-life"));
    assert.deepEqual(kinetics, ["<p>Half-life \\(t_{1/2}\\)?</p>", '<p>See the curve<br>\n<img src="curve.png"><br>\n<br>\n</p>'], "only a visible file of the vault is packed");
    assert.ok((await pack.media("curve.png")).equals(curve));
    assert.equal(await pack.media("secret.png"), null);
    assert.ok(fields.some(([, back]) => back.includes('<img src="mu receptor.png">')));
    assert.equal((await pack.media("mu receptor.png")).toString("latin1", 1, 4), "PNG");
    assert.ok(fields.some(([front]) => front.includes("[sound:beep.mp3]")));
    const morphine = pack.cards.find(card => pack.notes.get(card.nid).fields[0].includes("Morphine"));
    assert.deepEqual([morphine.type, morphine.queue, pack.reviews.get(morphine.id).map(row => row.ease)], [2, 2, [1, 3, 3, 4]]);
    assert.equal(pack.cards.find(card => pack.notes.get(card.nid).fields[0].includes("Naloxone")).queue, -1);
  } finally { await pack.close(); }

  const second = await vault(t);
  assert.deepEqual(await importAnki(second.service, file), { imported: 8, existing: 0, skipped: 0,
    notes: ["Anki/Anki/Airway.md", "Anki/Anki/Pharma/Opioids.md", "Anki/notes/kinetics.md"] });
  const plain = cards => [...cards].map(([front, card]) => [front, card.back.replace(/\((?:\.\.\/)*(?:media|img)\//g, "("), card.state, card.reps, card.lapses, card.due, card.created, card.suspended]).sort();
  const sent = plain(await first.study()), received = plain(await second.study());
  assert.deepEqual(received.filter(([front]) => !front.startsWith("Half-life")), sent.filter(([front]) => !front.startsWith("Half-life")));
  assert.deepEqual(received.find(([front]) => front.startsWith("Half-life")).slice(2), sent.find(([front]) => front.startsWith("Half-life")).slice(2));
  assert.equal(received.find(([front]) => front.startsWith("Half-life"))[1], "See the curve\n![](curve.png)");
});

test("a vault never studied in, opened the way the app opens it, gets its study file on the first import", async t => {
  const { folder, service } = await vault(t, {}, true), absent = path.join(folder, "absent.apkg");
  await assert.rejects(importAnki(service, absent), { code: "ENOENT" });
  assert.deepEqual(await readdir(folder), [], "a refused file does not create the store");
  await importAnki(service, fixture("legacy.apkg"));
  const parsed = parseStudyText(await readFile(service.studyFile(), "utf8"));
  assert.deepEqual([parsed.cards.size, parsed.reviews.length, parsed.invalid ?? 0], [7, 9, 0]);
});
