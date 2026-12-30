// Tu pliegue: this reader's signals for one note, all local. FSRS cards come from the read-only `srs-note` Glass
// action; exam misses and the sections already opened live in this machine's localStorage. Ranking is the pure
// shared/fold-personal.mjs at render: nothing here reaches fold.json, the chunk key, the pins or an export.
import { useEffect, useMemo, useState } from "react";
import {
  MISS_STORE, READ_STORE, addRead, dudas, gradeMiss, readKeys, readMisses, unreadSections, weakSpots, weakUnits,
  type Duda, type ExamMiss, type PersonalQuote, type RecallCard, type WeakSpot,
} from "../../../shared/fold-personal.mjs";
import type { FoldTopic } from "../../../shared/fold-topic.mjs";
import type { DocumentUnit } from "../../../shared/fold-units.mjs";
import type { SrsGrade } from "../../glass/srs-model";
import { estudioSources, isEstudioSource } from "./estudio-study";
import { needsRescue } from "../../../shared/leech-rescue.mjs";
import type { FoldMarksState } from "./fold-marks";

// A view must rest this long before the sections it shows count as opened.
export const READ_DWELL = 1000;
const SRS_ACTIONS: Record<string, true> = { "srs-card": true, "srs-answer": true, "srs-review": true, "srs-rescue": true };
const emptyCards: readonly RecallCard[] = [];

export interface Personal {
  spots: readonly WeakSpot[];
  leeches: ReadonlySet<string>;
  // ⚡ weight per unit index.
  weak: ReadonlyMap<number, number>;
  doubts: readonly Duda[];
  // Topic section ids never opened.
  unread: ReadonlySet<string>;
  // Magnets this note already studies as cards: a quiz miss is offered as a card only once.
  carded: ReadonlySet<string>;
  read(keys: readonly string[]): void;
  grade(item: { cue: string; answer: string; evidence: readonly PersonalQuote[] }, grade: SrsGrade): void;
}

/** Records sections as opened for a note; true when any was new. */
export function markRead(memory: string, keys: readonly string[]) {
  const raw = addRead(readKeys(localStorage.getItem(READ_STORE + memory)), keys);
  if (raw) {
    localStorage.setItem(READ_STORE + memory, raw);
    window.dispatchEvent(new Event("omarkie:study-progress"));
  }
  return !!raw;
}

export function usePersonal({ note, vault, memory, content, units, topic, feed }: {
  note: string; vault?: string | null; memory: string; content: string; units: readonly DocumentUnit[]; topic: FoldTopic; feed: FoldMarksState;
}): Personal {
  const [loadedCards, setCards] = useState<{ note: string; vault?: string | null; cards: readonly RecallCard[] }>();
  const cards = loadedCards?.note === note && loadedCards?.vault === vault ? loadedCards.cards : emptyCards;
  const [loadedMemory, setLoadedMemory] = useState(memory);
  const [misses, setMisses] = useState<readonly ExamMiss[]>(() => readMisses(localStorage.getItem(MISS_STORE + memory)));
  const [read, setRead] = useState<ReadonlySet<string>>(() => readKeys(localStorage.getItem(READ_STORE + memory)));
  if (loadedMemory !== memory) {
    setLoadedMemory(memory);
    setMisses(readMisses(localStorage.getItem(MISS_STORE + memory)));
    setRead(readKeys(localStorage.getItem(READ_STORE + memory)));
  }
  useEffect(() => {
    const api = window.desktop?.glass;
    if (!note || !api) return;
    let live = true, serial = 0;
    const load = () => {
      const at = ++serial;
      api<{ ok?: boolean; value?: { cards?: RecallCard[] } } | null>({ action: "srs-note", note, ...(vault ? { vault } : {}) }).then(reply => {
        if (live && at === serial && reply?.ok) setCards({ note, vault, cards: reply.value?.cards ?? emptyCards });
      }, () => { /* Glass is off: ⚡ falls back to exam misses */ });
    };
    load();
    window.addEventListener("omarkie:study-changed", load);
    const stop = window.desktop?.onGlassChanged?.((event: { action?: string; vault?: string } | undefined) => {
      if (event?.vault && vault && event.vault !== vault) return;
      if (event?.action && SRS_ACTIONS[event.action]) load();
    });
    return () => { live = false; window.removeEventListener("omarkie:study-changed", load); stop?.(); };
  }, [note, vault]);
  // Cards accepted from Estudio name their source element by id and context hash; one parse resolves them all.
  const sourced = useMemo(() => {
    if (!cards.some(card => isEstudioSource(card.source))) return cards;
    const find = estudioSources(content);
    return cards.map(card => isEstudioSource(card.source) ? { ...card, element: find(card.source)?.id ?? null } : card);
  }, [cards, content]);
  const spots = useMemo(() => weakSpots({ units, cards: sourced, misses, marks: feed.marks }), [units, sourced, misses, feed.marks]);
  // ⚡ keeps its identity while its weights hold: every srs-note reply is a fresh array, and new hints reflow the rails
  // (a whole-page fade under reduced motion) with nothing to show.
  const weakKey = useMemo(() => JSON.stringify([...weakUnits(spots)]), [spots]);
  const weak = useMemo<ReadonlyMap<number, number>>(() => new Map(JSON.parse(weakKey)), [weakKey]);
  const doubts = useMemo(() => dudas({ units, doubts: feed.doubts, marks: feed.marks }), [units, feed.doubts, feed.marks]);
  const unread = useMemo(() => unreadSections(topic, units, read), [topic, units, read]);
  const carded = useMemo(() => new Set(cards.map(card => card.magnet)), [cards]);
  return {
    spots, weak, doubts, unread, carded, leeches: new Set(cards.filter(needsRescue).map(card => `card:${card.id}`)),
    // Sections the reader rested on in the fold page or opened from Topic.
    read(keys: readonly string[]) {
      if (markRead(memory, keys)) setRead(readKeys(localStorage.getItem(READ_STORE + memory)));
    },
    // An Estudio exam grade: Again is a miss (⚡), Good or Easy clears it.
    grade(item: { cue: string; answer: string; evidence: readonly PersonalQuote[] }, grade: SrsGrade) {
      const next = gradeMiss(misses, item, grade);
      if (!next) return;
      localStorage.setItem(MISS_STORE + memory, JSON.stringify(next));
      setMisses(next);
      window.dispatchEvent(new Event("omarkie:study-progress"));
    },
  };
}
