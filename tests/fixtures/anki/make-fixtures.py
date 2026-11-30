"""Rebuilds the Anki fixtures with Anki's own library, so the packages are what Anki itself writes.

    uv run --with anki python tests/fixtures/anki/make-fixtures.py

Writes legacy.apkg (collection.anki2/.anki21, plain media), latest.apkg (zstd collection.anki21b)
and collection.colpkg next to this file. Ids follow the clock; the tests find cards by their text.
"""
import base64
import os
import tempfile
from datetime import datetime, timezone

from anki.collection import Collection, ExportAnkiPackageOptions

HERE = os.path.dirname(os.path.abspath(__file__))
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def ms(text):
    return int(datetime.fromisoformat(text).replace(tzinfo=timezone.utc).timestamp() * 1000)


def build(col):
    col.media.write_data("mu receptor.png", PNG)
    col.media.write_data("beep.mp3", b"ID3\x03\x00\x00\x00\x00\x00\x00")
    opioids = col.decks.id("Pharma::Opioids")
    airway = col.decks.id("Airway")

    def add(model, deck, **fields):
        note = col.new_note(col.models.by_name(model))
        for name, value in fields.items():
            note[name] = value
        col.add_note(note, deck)
        return [card.id for card in note.cards()]

    (morphine,) = add("Basic", opioids, Front="Morphine: main receptor?",
                      Back='<div>&mu;-opioid agonist</div><div><img src="mu receptor.png"></div>')
    naloxone, reversed_card = add("Basic (and reversed card)", opioids, Front="Naloxone", Back="Opioid antagonist")
    fentanyl, potency = add("Cloze", opioids,
                            Text="{{c1::Fentanyl}} is about {{c2::100::how many}} times more potent than morphine.",
                            **{"Back Extra": "Lipophilic"})
    (mallampati,) = add("Basic", airway, Front="Mallampati <b>III</b> shows?<br>[sound:beep.mp3]",
                        Back="<ul><li>Soft palate</li><li>Base of uvula</li></ul>")
    (cormack,) = add("Basic", airway, Front="Cormack-Lehane grade 1?", Back="Full view of the glottis")
    # Image occlusion asks with a picture mask, not text.
    add("Cloze", airway, Text="{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2}}", **{"Back Extra": ""})

    # id (ms), card, usn, ease, interval, last interval, factor, time (ms), type
    # type: 0 learn, 1 review, 2 relearn, 3 cram, 4 manual
    log = [
        (ms("2026-01-05T10:00:00"), morphine, 1, -60, -60, 0, 9000, 0),
        (ms("2026-01-05T10:10:00"), morphine, 3, 1, -600, 2500, 7000, 0),
        (ms("2026-01-06T10:00:00"), morphine, 3, 4, 1, 2500, 6000, 1),
        (ms("2026-01-10T10:00:00"), morphine, 4, 12, 4, 2650, 4000, 1),
        (ms("2026-01-05T10:20:00"), naloxone, 3, 1, -600, 2500, 5000, 0),
        (ms("2026-01-05T10:30:00"), fentanyl, 3, 1, -600, 2500, 5000, 0),
        (ms("2026-01-06T10:05:00"), fentanyl, 1, -600, 1, 2300, 12000, 1),
        (ms("2026-01-06T10:06:00"), fentanyl, 0, 30, 1, 2300, 0, 4),
        (ms("2026-01-06T10:15:00"), fentanyl, 3, 1, -600, 2300, 3000, 2),
        (ms("2026-01-07T09:00:00"), mallampati, 3, 0, 0, 0, 2000, 3),
        # Answered, then forgotten on purpose (manual, factor 0), then learned again.
        (ms("2026-01-05T11:00:00"), cormack, 3, 1, -600, 2500, 4000, 0),
        (ms("2026-01-07T11:00:00"), cormack, 0, 0, 1, 0, 0, 4),
        (ms("2026-01-08T08:00:00"), cormack, 2, -600, -60, 0, 5000, 0),
    ]
    for at, card, ease, interval, last, factor, time, kind in log:
        col.db.execute("insert into revlog values (?,?,-1,?,?,?,?,?,?)", at, card, ease, interval, last, factor, time, kind)
    today = col.sched.today
    col.db.execute("update cards set type=2, queue=2, ivl=12, due=?, factor=2650, reps=4 where id=?", today + 7, morphine)
    col.db.execute("update cards set type=2, queue=-1, ivl=1, due=?, factor=2500, reps=1 where id=?", today, naloxone)
    col.db.execute("update cards set type=2, queue=2, ivl=1, due=?, factor=2300, reps=3, lapses=1 where id=?", today, fentanyl)
    col.db.execute("update cards set type=1, queue=1, due=?, reps=2 where id=?", ms("2026-01-08T08:10:00") // 1000, cormack)
    # A card pulled into a filtered deck still belongs to its home deck.
    cram = col.decks.new_filtered("Cram")
    col.db.execute("update cards set odid=did, odue=due, did=? where id=?", cram, morphine)
    del reversed_card, potency


def main():
    with tempfile.TemporaryDirectory() as folder:
        col = Collection(os.path.join(folder, "collection.anki2"))
        build(col)
        for name, legacy in (("legacy.apkg", True), ("latest.apkg", False)):
            options = ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=False, with_media=True, legacy=legacy)
            col.export_anki_package(out_path=os.path.join(HERE, name), options=options, limit=None)
        col.export_collection_package(os.path.join(HERE, "collection.colpkg"), include_media=True, legacy=False)


main()
