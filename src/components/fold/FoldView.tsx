import { startTransition, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { Brain, FileText, GripVertical, Square, Volume2 } from "lucide-react";
import { foldLineAnswer } from "../../../shared/fold-ask.mjs";
import { growthAt, growthCounts } from "../../../shared/fold-growth.mjs";
import { unitKeys } from "../../../shared/fold-personal.mjs";
import { unitAtLine } from "../../../shared/fold-project.mjs";
import { keeps, keptPayload, markGroup, markPins, readChoice, redFlags, setKeep, stripGroups } from "../../../shared/fold-strip.mjs";
import { worthFolding } from "../../../shared/fold-text.mjs";
import { foldTopic } from "../../../shared/fold-topic.mjs";
import { extractUnits, foldDocumentLadder, type FoldDocumentLadder, type FoldPin } from "../../../shared/fold-units.mjs";
import { centroid, classifyGesture, gestureDefaults } from "../../../shared/glass-gestures.mjs";
import type { SheetColour } from "../../../shared/reading-store.ts";
import { embedURL, speechText } from "../../editor/markdown";
import { renderDiagrams } from "../../editor/diagrams";
import { renderMath } from "../../editor/math";
import { host } from "../../host";
import { t } from "../../i18n";
import { HighlightSwatches } from "../HighlightSwatches";
import { useOneStep } from "../../app-history";
import type { Preferences } from "../../preferences";
import { speech } from "../../speech";
import CompareSlider from "../CompareSlider";
import type { LiveTutor } from "../tutor-live";
import type { StudySnapshot } from "../study-canvas";
import type { StudyMark } from "../learning-overlays";
import { BeforeCommit } from "./BeforeCommit";
import { compareEditions } from "./edition";
import { FoldAsk } from "./FoldAsk";
import { FoldAudio } from "./FoldAudio";
import { FoldBar } from "./FoldBar";
import { FoldExtras } from "./FoldExtras";
import { foldDragType, foldPayload, readFoldTransfer, writeFoldTransfer, type FoldOut, type FoldPayload, type FoldTarget } from "./drag";
import { EditionPicker, FoldEdition, projectEdition, type EditionSource, type EditionSources, type EditionStatus } from "./FoldEdition";
import { FoldEstudio, projectEstudio } from "./FoldEstudio";
import { FoldEvidence, FoldLens } from "./FoldEvidence";
import { FoldGrowth, type GrowthScrub, type GrowthView } from "./FoldGrowth";
import { FoldLadder, ModelText, projectLadder, TopicModelLines } from "./FoldLadder";
import { FoldPatient } from "./FoldPatient";
import { FoldRecall } from "./FoldRecall";
import type { FoldGrowth as GrowthData, FoldMark, FoldMarks } from "./fold-marks";
import { FoldTopic, saveTopicView, savedTopicView, warmTopic, type TopicView } from "./FoldTopic";
import { buildInSlices, FoldEngine, sameLadder, showing, type FoldUnitView, type WordUnit } from "./morph";
import { useFoldSqueeze } from "./FoldSqueeze";
import { READ_DWELL, usePersonal } from "./personal";
import { PreFoldStrip } from "./PreFoldStrip";
import { readGlassTiles } from "../../glass/tile-model";
import { tileRiders } from "./tiles";
import { FoldRails, markKind, quoteOf, visibleRun, type RailHints } from "./rails";
import { FoldSendMenu, FoldSentNote, type FoldNotice } from "./FoldSend";
import { STOPS, snapStop, stepStop, stopLabel, type FoldStart, type FoldStop } from "./stops";
import { useEstudio } from "./useEstudio";
import type { LadderState } from "./useLadder";
import "./fold.css";
import "./fold-tiles.css";

const WHEEL_STEP = 60;
// Sections count as opened when their author words rest on screen at Key or wider.
const READ_STOP = STOPS.indexOf("key");
const NO_WEAK: ReadonlyMap<number, number> = new Map();
// Pen press-and-hold for Rayos X: still for this long, within this many px.
const HOLD_MS = 450;
const HOLD_SLOP = 8;
const TOAST_MS = 6000;
const NOTICE_MS = 8000;
// What the strip keeps, per note: `{ seen, keep }` with only the reader's overrides.
const STRIP_STORE = "omarkie-fold-strip:";
// Cómo creció playback: one moment per beat.
const PLAY_MS = 450;

// Where a build lands. `y` is the line's top on screen, `strip` the strip's height while it was in view (the lines then
// follow it), `scroll` where the page stood when the last build went away, `rest` where the landing put the line: still
// there, the reader has not moved.
interface Place { line: number; y?: number; focus?: boolean; strip?: number; scroll?: number; rest?: { root: HTMLElement; top: number; index: number } }
// One card under a line: its evidence (Enter) or the Tutor's why-this-line answer (? or a pen circle, OM-125).
interface Peek { unit: FoldUnitView; host: HTMLElement; y: number; mode: "evidence" | "ask" }
// Nueva edición: the picked earlier edition, its text once read, and the fold of what changed.
interface EditionMode { source: EditionSource; old: string | null; status: EditionStatus }
interface Lens { unit: FoldUnitView; x: number; y: number }
// Author words picked for a highlight, and where the colour choice opens.
interface Pick { unit: WordUnit; quote: string; x: number; y: number }
interface Deck { marks: readonly FoldMark[]; label: string; chip: HTMLElement; x: number; y: number }
interface Grip { unit: FoldUnitView; top: number; left: number }
interface Menu { from: HTMLElement; payload: FoldPayload; x: number; y: number; targets: FoldTarget[] }
type Growth = GrowthScrub & { items: GrowthData["items"] };
const failure = (error: unknown) => error instanceof Error ? error.message : String(error);

// Fold replaces the rendered page with local author words or the grounded Estudio sheet.
// A level with a few words on it never reads as none.
const share = (shown: number, total: number) => Math.round(shown / total * 100) || (shown ? "<1" : 0);

export default function FoldView({ id, title, name, memory, draftKey = memory, content, askNote, saved, stop, setStop, reportTooShort, reportPercents, close, start, leave, reveal, marks, note, vault, savedContent, canWrite, preferences, out, editions, recallJudge, openPalace, ladderModel, searchQuery }: {
  id: string;
  /** Note name, the Topic title when the note has no single leading H1. */
  title: string;
  // The note's name for what the reader chose to keep (its vault path, else its id).
  memory: string;
  draftKey?: string;
  // The note's file name: the edition picker ranks look-alike names first.
  name: string;
  content: string;
  // Vault-relative path when the note lives in the open folder; a model answer reads the saved file.
  askNote: string | undefined;
  saved: boolean;
  stop: FoldStop;
  setStop(stop: FoldStop): void;
  reportTooShort(tooShort: boolean): void;
  // The share of words each stop keeps, as the slider shows it; null when the view goes.
  reportPercents?(percents: (number | string)[] | null): void;
  close(): void;
  start: FoldStart;
  leave(line: number, focused: boolean): void;
  // Open the source in the editor with this line at viewport y.
  reveal(line: number, y: number, estudioCase?: FoldStart["estudioCase"], audio?: FoldStart["audio"]): void;
  // Study marks and Glass magnets, projected here, never copied; writes go through the publisher.
  marks: FoldMarks;
  // Vault-relative path ("" while unsaved): the way back a dragged line carries, with the title.
  note: string;
  vault: string | null;
  savedContent: string;
  canWrite: boolean;
  preferences: Preferences;
  // Where a line can go: study sheets, the loose tray, a card on the page. Null while Learning mode is not ready.
  out(): FoldOut | null;
  // Notes that can stand as this note's earlier edition.
  editions?: EditionSources;
  recallJudge?: LiveTutor["send"];
  openPalace?(sheet: StudySnapshot, trigger: HTMLButtonElement): void;
  ladderModel: LadderState;
  // The editor's current search: what the Hits mode keeps first.
  searchQuery?(): string;
}) {
  const feed = useSyncExternalStore(marks.subscribe, marks.get);
  const units = useMemo(() => extractUnits(content), [content]), flags = useMemo(() => redFlags(units), [units]);
  const [loadedChoiceMemory, setLoadedChoiceMemory] = useState(memory);
  const [choice, setChoice] = useState(() => readChoice(localStorage.getItem(STRIP_STORE + memory)));
  if (loadedChoiceMemory !== memory) {
    setLoadedChoiceMemory(memory);
    setChoice(readChoice(localStorage.getItem(STRIP_STORE + memory)));
  }
  useEffect(() => { if (choice.seen) localStorage.setItem(STRIP_STORE + memory, JSON.stringify(choice)); }, [choice, memory]);
  const groups = useMemo(() => stripGroups(feed.marks, flags), [feed.marks, flags]);
  // Kept groups pin their marks' sentences, red flags their own: they reach Takeaway in the author's words.
  const ownPins = useMemo(() => markPins(feed.marks, choice), [feed.marks, choice]);
  const pinKey = JSON.stringify([ownPins, keeps(choice, "redflag")]);
  const previous = useRef<FoldDocumentLadder | null>(null);
  const pins = useMemo(() => { const [own, flagged] = JSON.parse(pinKey) as [FoldPin[], boolean]; return flagged ? [...own, ...flags] : own; }, [pinKey, flags]);
  const ladder = useMemo(() => {
    const next = foldDocumentLadder(content, { pins, units }), last = previous.current;
    // Same lines at every stop: keep the built page (and the reader's place) as it is.
    return previous.current = last && sameLadder(last, next) ? last : next;
  }, [content, units, pins]);
  const topic = useMemo(() => foldTopic(ladder), [ladder]);
  const hasDiagrams = useMemo(() => ladder.units.some(u => u.raw === "code" && /^(mermaid|sequence|flow)$/.test(u.language ?? "")), [ladder]);
  const modelState = ladderModel.offline ? null : ladderModel.state;
  const failedUnits = ladderModel.run?.failedUnits;
  const modelLines = useMemo(() => projectLadder(modelState, units, failedUnits), [modelState, units, failedUnits]);
  // Tu pliegue: ⚡ weak spots, doubts and unread sections, ranked here at render from local stores only.
  const personal = usePersonal({ note, vault, memory, content, units: ladder.units, topic, feed });
  const signals = personal.spots.length + personal.doubts.length > 0;
  const [edition, setEdition] = useState<EditionMode | null>(null), [choosing, setChoosing] = useState(false);
  const folded = edition?.status.state === "ready" ? edition.status.edition : null;
  const short = useMemo(() => !worthFolding(content, ladder.stops.topic.text), [content, ladder]);
  useLayoutEffect(() => { reportTooShort(short && !edition); }, [short, edition, reportTooShort]);
  // The edition view folds only what changed, so even a short note has stops there.
  const estudio = useEstudio(note, savedContent, preferences, saved, vault), sheet = estudio.state?.fold?.estudio ?? null;
  const estudioShown = stop === "estudio" && !edition && !short, localLast = STOPS.length - 1;
  const caseResume = useRef(start.estudioCase);
  useLayoutEffect(() => { if (estudioShown) caseResume.current = undefined; }, [estudioShown]);
  const estudioAvailable = !edition && !short && (estudioShown || signals || !!(sheet || estudio.state?.route.ready || estudio.busy));
  const studyRoute = estudio.state?.route;
  const estudioReason = short && !edition ? t("Too short to fold") : !estudio.supported ? t("Save the note to write a study sheet")
    : (studyRoute?.code !== "FOLD_ROUTE_LOCAL" && studyRoute?.message) || t("Estudio needs a model");
  const personalEvidence = useMemo(() => [...personal.spots, ...personal.doubts].flatMap(entry => entry.evidence), [personal.spots, personal.doubts]);
  const index = short && !edition ? 0 : stop === "estudio" ? localLast : STOPS.indexOf(stop);
  const percents = useMemo(() => STOPS.map(level => folded ? (folded.total ? share(folded.shown[level], folded.total) : 0)
    : ladder.total ? share(ladder.stops[level].shown, ladder.total) : 100), [ladder, folded]);
  useLayoutEffect(() => { reportPercents?.(percents); }, [percents, reportPercents]);
  useLayoutEffect(() => () => reportPercents?.(null), [reportPercents]);
  // Brief that keeps every word of Full is one stop, not two.
  const merged = !folded && ladder.stops.brief.shown === ladder.stops.full.shown ? STOPS.indexOf("brief") : -1;
  useEffect(() => { if (stop === "brief" && merged >= 0 && !short) setStop("full"); }, [stop, merged, short, setStop]);
  const section = useRef<HTMLElement>(null), scroller = useRef<HTMLDivElement>(null), article = useRef<HTMLElement>(null), engine = useRef<FoldEngine | null>(null);
  const tabLine = useRef<HTMLElement | null>(null);
  const rails = useRef<FoldRails | null>(null), [, setPainted] = useState(0), [ticks, setTicks] = useState<{ shown: number; total: number }[]>();
  const [hint, setHint] = useState(true), [stripOpen, setStripOpen] = useState(false);
  // Glass tiles ride Fold as panes on every unit; the setting is the Glass toggle, read once per open.
  const [tiles] = useState(readGlassTiles);
  const [recall, setRecall] = useState<{ ladder: FoldDocumentLadder; content: string } | null>(null);
  const extrasGroup = useRef<HTMLDivElement>(null), [patient, setPatient] = useState(false);
  const openPatient = () => { player.current?.pause(); setPatient(true); };
  const openRecall = () => { player.current?.pause(); setRecall({ ladder, content }); };
  // The strip rides inside the page, above the first fold line; it outlives rebuilds so its focus does too.
  const [strip] = useState(() => Object.assign(document.createElement("div"), { className: "fold-strip" }));
  const showStrip = !short && (groups.length > 0 || feed.uncarded > 0 || signals);
  // Open once per note when there's something to show, then remember the choice.
  if (showStrip && !choice.seen) {
    setStripOpen(true);
    setChoice({ ...choice, seen: true });
  }
  const [peek, setPeekState] = useState<Peek | null>(null), peekRef = useRef<Peek | null>(null);
  const [lens, setLens] = useState<Lens | null>(null), refreshLens = useRef(() => {});
  const [cut, setCut] = useState(false), [cutValue, setCutValue] = useState(50), cutRef = useRef(cutValue);
  const [picking, setPicking] = useState<Pick | null>(null), [deck, setDeck] = useState<Deck | null>(null), [tray, setTray] = useState(false), [toast, setToast] = useState(false);
  // Cómo creció: the fold shows the marks standing at one past moment instead of the live ones.
  const [growth, setGrowth] = useState<Growth | Exclude<GrowthView, GrowthScrub> | null>(null);
  const moment = growth && typeof growth === "object" ? growth : null;
  const at = moment?.points[moment.index], items = moment?.items;
  const shown = useMemo(() => items && at !== undefined ? growthAt(items, at) : feed.marks, [items, at, feed.marks]);
  // Estudio counts the marks the fold shows: today's, or the past moment's while Cómo creció replays.
  const estudioProjection = useMemo(() => projectEstudio(sheet, units, estudioAvailable ? shown : [], personalEvidence),
    [sheet, units, shown, estudioAvailable, personalEvidence]);
  // Post-fold hints: ★ for the reader's own pins (and what they keep), ⚑ for suggested red flags, Keep for marks let fold,
  // ⚡ where this reader forgets (beside ★, never instead; today's weights, so not over a past moment).
  const hints = useMemo<RailHints>(() => ({
    starred: new Set(ownPins.map(pin => unitAtLine(ladder.units, pin.line))),
    kept: keptPayload(ladder, ownPins),
    keepable: mark => { const group = mark.line === null ? null : markGroup(mark); return !!group && !keeps(choice, group); },
    weak: items ? NO_WEAK : personal.weak,
  }), [ladder, ownPins, choice, personal.weak, items]);
  const focusAfter = useRef<FoldMark | null>(null);
  cutRef.current = cutValue;
  const [grip, setGrip] = useState<Grip | null>(null), [menu, setMenu] = useState<Menu | null>(null), [notice, setNotice] = useState<FoldNotice | null>(null);
  const [exporting, setExporting] = useState(false);
  const dragged = useRef<FoldUnitView | null>(null);
  const player = useRef<HTMLAudioElement>(null);
  const lecture = topic.audio;
  const lectureSrc = lecture && embedURL(lecture.target, id);
  const resumeLecture = useRef(start.audio);
  const [speaking, setSpeaking] = useState(false);
  const stopKeySpeech = useRef<() => void>(undefined);
  const canListen = !!window.desktop?.readAloud && index === READ_STOP && !short && !edition && !choosing && !recall;
  const keyMarkdown = ladder.stops.key.text;
  useLayoutEffect(() => () => stopKeySpeech.current?.(), [canListen, id, content, keyMarkdown]);
  const [view, setView] = useState<TopicView>(savedTopicView);
  // Topic shows as cards or a map; while the reader scrubs, the morphing page shows through instead.
  const [scrubbing, setScrubbing] = useState(false);
  const topicShown = !short && STOPS[index] === "topic" && !scrubbing && !edition && !estudioShown;
  // A Topic card or map node opened at Key: the unit to land on and the viewport y it was clicked at.
  const landing = useRef<{ unit: string; top: number } | null>(null);
  const ink = useRef<SVGPolylineElement>(null);
  // Opened at Topic, the page under the cards is collapsed and holds no place: the opening line stands until the reader moves.
  const covered = useRef<{ line: number; y?: number } | null>(null);
  const latest = useRef({ index, leave, togglePeek, openAsk, feed, shown, hints });
  latest.current = { index, leave, togglePeek, openAsk, feed, shown, hints };
  // Where the next build lands. It stays out of `latest`: a build in slices lets other renders in before it reads this.
  const place = useRef<Place>(start);
  const setPeek = (next: Peek | null) => { peekRef.current = next; setPeekState(next); };
  // The last build's rendered HTML: a rebuild for new pins re-renders only the units they changed.
  const rendered = useRef<ReadonlyMap<string, string>>(undefined);
  // The engine once its units are built: a long note builds them in slices after the fold shell paints.
  const [ready, setReady] = useState<FoldEngine | null>(null);
  useLayoutEffect(() => () => {
    const view = engine.current;
    latest.current.leave(covered.current?.line ?? (view ? view.topLine() : place.current.line), !!section.current?.contains(document.activeElement));
  }, []);
  // A rebuild (new pins) reopens at the same line, same height, same focus. A choice can hide that very line, or leave the
  // page too short to hold it there, so until the reader moves the place they had stands and an undo returns to it.
  const keepPlace = () => {
    const view = engine.current, page = scroller.current;
    if (!view || !page || covered.current) return;
    // The browser makes up for the strip's new height on some layouts and not on others: the landing alone does it.
    page.style.overflowAnchor = "none";
    const active = document.activeElement, own = section.current?.contains(active) ? view.unitOf(active) : undefined;
    const focused = own && showing(own) ? own : undefined, { rest } = place.current, scroll = page.scrollTop;
    if (rest && rest.index === index && (!focused || focused.root === rest.root) && Math.abs(rest.root.getBoundingClientRect().top - rest.top) < 1) {
      place.current = { ...place.current, focus: !!focused, scroll };
      return;
    }
    const kept = focused ?? view.unitAtLine(view.topLine()), above = strip.getBoundingClientRect();
    place.current = !kept ? { line: view.topLine(), scroll } : {
      line: kept.unit.line, y: kept.root.getBoundingClientRect().top, focus: !!focused, scroll,
      strip: above.bottom > page.getBoundingClientRect().top ? above.height : undefined,
    };
  };
  useLayoutEffect(() => {
    const root = article.current!, page = scroller.current!;
    const pane = section.current;
    if (strip.parentNode !== root) root.prepend(strip);
    let view: FoldEngine | null = null, glass: FoldRails | null = null, sliced = false;
    // A workspace key pressed just before the Scratchpad opens Fold under it: letters still go to its box.
    const held = () => strip.contains(document.activeElement) || !!document.activeElement?.closest("[data-scratchpad]");
    const cancel = buildInSlices(ladder, id, rendered.current, built => {
      const opening = !rendered.current, { line, focus, strip: above, scroll } = place.current;
      let { y } = place.current;
      // The reader may have scrolled while the build waited. A page cut short under them is not their scroll.
      const now = page.scrollTop, cut = scroll !== undefined && now < scroll && now >= page.scrollHeight - page.clientHeight - 1;
      const moved = scroll === undefined || cut ? 0 : now - scroll;
      if (y !== undefined) y += (above === undefined ? 0 : strip.getBoundingClientRect().height - above) - moved;
      // A rebuild keeps the last build's units on the page until the new ones are whole.
      while (root.lastChild && root.lastChild !== strip) root.lastChild.remove();
      const engineView = view = new FoldEngine(page, root, ladder, id, rendered.current, built);
      rendered.current = engineView.rendered;
      const rail = glass = new FoldRails(engineView, root, ladder, () => { setPainted(count => count + 1); squeezeLatest.current?.paintHits(); });
      rail.setHints(latest.current.hints);
      rail.setMarks(latest.current.shown);
      engine.current = engineView; rails.current = rail; engineView.riders = tiles ? tileRiders(rail, () => engineView.units) : rail;
      setTicks(rail.ticks());
      engineView.jump(latest.current.index);
      if (STOPS[latest.current.index] === "topic") covered.current ??= { line, y };
      const unit = engineView.scrollToLine(line, y === undefined ? 0 : y - page.getBoundingClientRect().top);
      setTabLine((unit ?? engineView.units.find(item => !item.root.classList.contains("fold-off")))?.root);
      // Opening on the first line opens at the top, the strip above it in view.
      if (opening && unit === engineView.units.find(showing)) page.scrollTop = 0;
      place.current = { ...place.current, scroll: undefined, rest: unit && y !== undefined && !moved ? { root: unit.root, top: unit.root.getBoundingClientRect().top, index: latest.current.index } : undefined };
      page.style.overflowAnchor = "";
      // Built in slices, the reader may have moved on meanwhile: only the page's own focus moves to the unit.
      const active = document.activeElement, waiting = active === root || active === document.body;
      if (!held() && (!sliced || waiting)) (focus && unit ? unit.root : root).focus({ preventScroll: true });
      void renderMath(root).catch(() => {});
      if (root.querySelector(".mermaid-block")) void renderDiagrams(root).catch(() => {});
      setReady(engineView);
    });
    sliced = true;
    // Keys reach the page while its units build.
    if (!view && !held()) root.focus({ preventScroll: true });
    // A caret left behind in the hidden editor is still the page selection, and the browser re-walks that whole
    // hidden page for it on every frame.
    const caret = getSelection();
    if (caret?.anchorNode && !held() && !pane?.contains(caret.anchorNode)) caret.removeAllRanges();
    return () => {
      cancel();
      const built = view as FoldEngine | null;
      if (built && glass) {
        (glass as FoldRails).dispose();
        built.dispose();
      }
      engine.current = null; rails.current = null;
      tabLine.current = null;
      setReady(null);
      setPeek(null); setLens(null); setCut(false); setPicking(null); setDeck(null); setGrip(null); setMenu(null);
    };
  }, [ladder, id, strip, tiles]);
  const dropHiddenPeek = (view: FoldEngine) => {
    const open = peekRef.current;
    if (open && !showing(open.unit)) {
      const inside = open.host.contains(document.activeElement);
      open.host.remove(); view.peek = null; setPeek(null);
      if (inside && !topicShown) article.current?.focus({ preventScroll: true });
    }
    const active = document.activeElement, activeUnit = view.unitOf(active);
    if (!topicShown && activeUnit && !showing(activeUnit) && article.current?.contains(active)) article.current.focus({ preventScroll: true });
  };
  const squeezed = useFoldSqueeze({
    engine, scroller, article, ladder, id, marks: shown, off: short, locked: cut || !!growth || topicShown || !!edition || estudioShown, searchQuery,
    notify: message => setNotice({ message }),
    onSqueeze: () => {
      if (engine.current) dropHiddenPeek(engine.current);
      setDeck(null); setPicking(null); setGrip(null); setMenu(null); setLens(null);
    },
    onEnterMode: () => { if (topicShown) { setHint(false); setStop("key"); } },
  });
  const squeezeLatest = useRef(squeezed);
  squeezeLatest.current = squeezed;
  useEffect(() => {
    const view = engine.current, glass = rails.current;
    if (view && glass && glass.setHints(hints)) view.reflow(() => glass.paint());
  }, [hints]);
  const applyMarks = useEffectEvent(() => {
    const view = engine.current, glass = rails.current;
    if (!view || !glass || glass.marks === shown) return;
    glass.setMarks(shown);
    setTicks(glass.ticks());
    // A growth step repaints in place: measuring every piece twice for a glide costs most of the 50 ms budget.
    if (moment) glass.paint();
    else view.reflow(() => glass.paint());
  });
  useEffect(() => { applyMarks(); }, [shown]);
  const editing = !!edition, wasEditing = useRef(false);
  const playing = moment?.playing;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setGrowth(current => {
      if (!current || typeof current !== "object") return current;
      const next = current.index + 1, last = current.points.length - 1;
      return next >= last ? { ...current, index: last, playing: false } : { ...current, index: next };
    }), PLAY_MS);
    return () => clearInterval(timer);
  }, [playing]);
  const landOnStop = useEffectEvent(() => {
    // Edition mode has its own page: the fold page waits, then lands straight on the stop picked there.
    if (editing || estudioShown) { wasEditing.current = true; squeezeLatest.current.clear(false); return; }
    const view = engine.current, target = landing.current, mark = focusAfter.current;
    landing.current = null; focusAfter.current = null;
    if (!view) return;
    if (target || mark) covered.current = null;
    const uncover = () => {
      const kept = covered.current;
      if (!kept) return;
      covered.current = null;
      view.scrollToLine(kept.line, kept.y === undefined ? 0 : kept.y - scroller.current!.getBoundingClientRect().top);
    };
    setDeck(null); setPicking(null); setGrip(null); squeezeLatest.current.clear(false);
    // Topic has its own projection. Keep the covered reading page at its current stop and scroll position.
    if (!target && topicShown) return;
    const active = document.activeElement;
    if (wasEditing.current) {
      wasEditing.current = false;
      view.jump(index);
      if (hasDiagrams) queueMicrotask(() => { if (article.current) void renderDiagrams(article.current).catch(() => {}); });
      syncTabLine(view, active);
      if (!target && !mark) { uncover(); dropHiddenPeek(view); article.current?.focus({ preventScroll: true }); return; }
    }
    if (!target) {
      view.switchTo(index);
      uncover();
      if (hasDiagrams) setTimeout(() => { if (article.current) void renderDiagrams(article.current).catch(() => {}); }, 0);
      syncTabLine(view, active);
      dropHiddenPeek(view);
      // Out of fold: the jump lands on the first mark it brought back.
      const glass = rails.current, unit = mark && glass ? view.units[glass.unitOf(mark)] : undefined;
      if (unit && showing(unit)) { view.scrollToLine(unit.unit.line); unit.root.focus({ preventScroll: true }); unit.root.scrollIntoView({ block: "center" }); }
      return;
    }
    const landed = view.reveal(index, target.unit, target.top);
    if (hasDiagrams) setTimeout(() => { if (article.current) void renderDiagrams(article.current).catch(() => {}); }, 0);
    syncTabLine(view, active);
    dropHiddenPeek(view);
    if (!landed) return;
    landed.focus({ preventScroll: true });
    landed.classList.add("fold-landed");
    // Covering the page pauses CSS animation clocks; release its landing highlight first.
    const highlight = landed.getAnimations().find(animation => "animationName" in animation && animation.animationName === "fold-landed");
    const clearLanding = () => {
      landed.removeEventListener("animationend", clearLanding);
      landed.classList.remove("fold-landed");
      highlight?.cancel();
    };
    landed.addEventListener("animationend", clearLanding, { once: true });
    return clearLanding;
  });
  useEffect(() => landOnStop(), [index, editing, estudioShown]);
  // ◌ read tracking: units on screen for READ_DWELL at Key or wider mark their sections opened. Topic, Estudio and the
  // edition view cover the page, so nothing counts while they show.
  const sectionKeys = useMemo(() => unitKeys(ladder.units), [ladder]);
  const settleRead = useRef(() => {});
  const recordRead = useEffectEvent((found: readonly string[]) => { if (!topicShown && !estudioShown && !editing) personal.read(found); });
  useEffect(() => {
    const view = ready, frame = scroller.current;
    if (!view || !frame) return;
    const seen = new Set<Element>();
    let timer = 0;
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const found = new Set<string>();
        view.units.forEach((unit, at) => {
          if (seen.has(unit.root) && showing(unit) && view.stopOf(unit) <= READ_STOP) found.add(sectionKeys[at]);
        });
        if (found.size) recordRead([...found]);
      }, READ_DWELL);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) seen.add(entry.target); else seen.delete(entry.target);
      settle();
    }, { root: frame });
    for (const unit of view.units) observer.observe(unit.root);
    settleRead.current = settle;
    return () => { observer.disconnect(); window.clearTimeout(timer); settleRead.current = () => {}; };
  }, [ready, sectionKeys]);
  useEffect(() => settleRead.current(), [index, topicShown, estudioShown, editing]);
  useEffect(() => short ? undefined : warmTopic(topic, id), [topic, id, short]);
  // Follow-along: the paragraph being heard carries data-speaking, found by its start second.
  useEffect(() => {
    const element = player.current;
    if (!lecture || !element) return;
    const times = [...lecture.times].sort((a, b) => a.time - b.time);
    let speaking: HTMLElement | undefined;
    const follow = () => {
      let low = 0, high = times.length;
      while (low < high) { const middle = (low + high) >> 1; if (times[middle].time <= element.currentTime + 0.05) low = middle + 1; else high = middle; }
      const unit = low && (element.currentTime > 0 || !element.paused) ? times[low - 1].unitId : null;
      const root = unit ? engine.current?.units.find(item => item.unit.elementId === unit)?.root : undefined;
      if (root === speaking) return;
      delete speaking?.dataset.speaking;
      speaking = root;
      if (root) root.dataset.speaking = "";
    };
    const events = ["timeupdate", "seeked", "play"] as const;
    for (const name of events) element.addEventListener(name, follow);
    return () => { for (const name of events) element.removeEventListener(name, follow); delete speaking?.dataset.speaking; };
  }, [lecture, ladder]);
  // Leaving the Topic overlay by key or bar removes the focused card; focus returns to the page.
  useLayoutEffect(() => {
    if (!topicShown && (!document.activeElement || document.activeElement === document.body)) article.current?.focus({ preventScroll: true });
  }, [topicShown]);
  const hadUndos = useRef(0);
  useEffect(() => {
    // Undo (menu, Ctrl+Z, or the toast) took the mark back: the toast goes with it.
    const undone = feed.undos < hadUndos.current;
    hadUndos.current = feed.undos;
    if (!toast) return;
    if (undone) { setToast(false); return; }
    const timer = window.setTimeout(() => setToast(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast, feed]);
  // The fold of what changed reruns when this note or its marks change; the earlier edition was read once.
  const editionOld = edition?.old ?? null;
  useEffect(() => {
    if (editionOld === null) return;
    let live = true;
    const settle = (status: EditionStatus) => { if (live) setEdition(current => current?.old === editionOld ? { ...current, status } : current); };
    compareEditions(editionOld, content, pins).then(result => settle({ state: "ready", edition: result }), () => settle({ state: "error" }));
    return () => { live = false; };
  }, [editionOld, content, pins]);
  const editionKey = edition?.source.key;
  // The picker's filter caret is the page selection; when the field goes, it lands beside the folded page and the
  // browser re-walks that whole page for it on focus and on every frame. Cleared before paint and before focus moves.
  useLayoutEffect(() => {
    if (!editionKey) return;
    getSelection()?.removeAllRanges();
    section.current?.querySelector<HTMLElement>(".fold-edition")?.focus({ preventScroll: true });
  }, [editionKey]);
  const editionTicks = useMemo(() => folded && feed.marks.length ? STOPS.map((_, at) => projectEdition(folded, feed.marks, at).at.ticks) : undefined, [folded, feed.marks]);
  const syncWheelTabLine = useEffectEvent((view: FoldEngine, active: Element | null) => syncTabLine(view, active));
  useEffect(() => {
    const element = section.current!;
    let pending = 0, target: FoldUnitView | null = null, timer = 0;
    // Pinch (Ctrl+wheel): on a unit it folds that unit only; on the page margin or Topic cards it drives the slider.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || short || estudioShown || edition) return;
      event.preventDefault();
      const view = engine.current;
      if (!view || view.cutting) return;
      const unit = view.units.find(item => item.root.contains(event.target as Node)) ?? null;
      if (unit) {
        if (unit !== target) { target = unit; pending = 0; }
        pending += event.deltaY;
        if (Math.abs(pending) < WHEEL_STEP) return;
        // Pinching apart beside a seam opens only the hidden neighbours; otherwise the unit unfolds a stop.
        if (pending < 0 && squeezeLatest.current.spread(unit)) { pending = 0; return; }
        const dir = pending > 0 ? 1 : -1;
        const next = Math.max(0, Math.min(STOPS.length - 1, stepStop(view.stopOf(unit), dir, merged)));
        pending = 0;
        const active = document.activeElement;
        view.switchTo(next, unit);
        syncWheelTabLine(view, active);
        if (!showing(unit)) squeezeLatest.current.clear(false);
        return;
      }
      target = null;
      setScrubbing(true);
      const from = !timer && event.target instanceof Element && event.target.closest(".fold-topic") ? STOPS.length - 1 : view.value;
      view.scrub(Math.max(0, Math.min(STOPS.length - 1, from + event.deltaY / (WHEEL_STEP * 2))));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        const active = document.activeElement, settled = snapStop(view.value, merged);
        view.release(settled);
        syncWheelTabLine(view, active);
        setScrubbing(false); setHint(false); squeezeLatest.current.clear(STOPS[settled] === "topic"); setStop(STOPS[settled]);
      }, 160);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { element.removeEventListener("wheel", wheel); window.clearTimeout(timer); };
  }, [short, estudioShown, edition, merged, setStop]);
  // Rayos X: hold Alt (pointer line, else the focused line) or press-and-hold the pen. A pen circle round a line asks the Tutor why it is there.
  useEffect(() => {
    const element = scroller.current!;
    let pointer: { x: number; y: number } | null = null, alt = false, suppressed = false;
    let pen: { id: number; x: number; y: number; timer: number; on: boolean } | null = null;
    let stroke: { id: number; points: [number, number][]; inking: boolean } | null = null;
    const at = (x: number, y: number): Lens | null => {
      const unit = engine.current?.unitOf(document.elementFromPoint(x, y));
      return unit ? { unit, x, y } : null;
    };
    const target = (): Lens | null => {
      if (pen?.on) return at(pen.x, pen.y);
      const hit = pointer && at(pointer.x, pointer.y);
      if (hit) return hit;
      const unit = engine.current?.unitOf(document.activeElement);
      if (!unit || !showing(unit)) return null;
      const rect = unit.root.getBoundingClientRect();
      return { unit, x: rect.left + Math.min(rect.width / 2, 120), y: rect.top + 72 };
    };
    let retry = 0;
    const update = () => {
      const held = (alt && !suppressed) || !!pen?.on, hit = held ? target() : null;
      setLens(hit);
      // Held with no line under it yet (a rebuild or the layout in flight): look again each frame until one is there.
      cancelAnimationFrame(retry);
      retry = held && !hit ? requestAnimationFrame(update) : 0;
    };
    const outside = (event: Event) => event.target instanceof Element && !!event.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]');
    const down = (event: KeyboardEvent) => {
      // A repeat still counts when the first press could not: the page was hidden then, or this view was not there yet.
      if (event.key !== "Alt" || (event.repeat && alt) || outside(event)) return;
      if (scroller.current?.inert || scroller.current?.hidden) return;
      // Alt is held even when no line is under it yet (a rebuild or the layout in flight): the lens shows once a line is there.
      alt = true; suppressed = false;
      if (target()) event.preventDefault();
      update();
    };
    refreshLens.current = () => { if (alt || pen?.on) update(); };
    const up = (event: KeyboardEvent) => { if (event.key === "Alt") { alt = false; update(); } };
    const cancelPen = () => { if (!pen) return; window.clearTimeout(pen.timer); const was = pen.on; pen = null; if (was) update(); };
    const blur = () => { alt = false; cancelPen(); update(); };
    // The pen's trail, drawn once it leaves the hold slop; the page selection it would make is dropped.
    const trace = (event: PointerEvent, current: NonNullable<typeof stroke>) => {
      const points = current.points, last = points[points.length - 1];
      if (Math.hypot(event.clientX - last[0], event.clientY - last[1]) < 2) return;
      points.push([event.clientX, event.clientY]);
      if (!current.inking && Math.hypot(event.clientX - points[0][0], event.clientY - points[0][1]) <= HOLD_SLOP) return;
      current.inking = true;
      getSelection()?.removeAllRanges();
      const box = section.current!.getBoundingClientRect();
      ink.current?.setAttribute("points", points.map(([x, y]) => `${Math.round(x - box.left)},${Math.round(y - box.top)}`).join(" "));
    };
    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      pointer = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom ? { x: event.clientX, y: event.clientY } : null;
      // The menu bar or the compositor can swallow Alt's keyup: the pointer says whether Alt is still held.
      if (alt && !event.altKey) { alt = false; update(); }
      if (stroke?.id === event.pointerId && !pen?.on) trace(event, stroke);
      if (pen && event.pointerId === pen.id) {
        if (!pen.on) { if (Math.hypot(event.clientX - pen.x, event.clientY - pen.y) > HOLD_SLOP) cancelPen(); return; }
        event.preventDefault();
        pen.x = event.clientX; pen.y = event.clientY;
      }
      if (alt || pen?.on) update();
    };
    const press = (event: PointerEvent) => {
      if (event.pointerType !== "pen" || event.button !== 0 || (event.target as Element).closest(".fold-peek")) return;
      stroke = { id: event.pointerId, points: [[event.clientX, event.clientY]], inking: false };
      if (!engine.current?.unitOf(event.target as Element)) return;
      cancelPen();
      const hold = { id: event.pointerId, x: event.clientX, y: event.clientY, on: false, timer: 0 };
      hold.timer = window.setTimeout(() => { hold.on = true; getSelection()?.removeAllRanges(); update(); }, HOLD_MS);
      pen = hold;
    };
    const release = (event: PointerEvent) => {
      const held = pen?.id === event.pointerId && pen.on;
      if (pen?.id === event.pointerId) cancelPen();
      const done = stroke?.id === event.pointerId ? stroke : null;
      if (!done) return;
      stroke = null;
      ink.current?.removeAttribute("points");
      if (held || event.type !== "pointerup" || !done.inking) return;
      // Same recogniser and confidence bar as Glass smart ink (G17): a loose loop or a scribble asks nothing.
      const gesture = classifyGesture(done.points);
      if (gesture.kind !== "circle" || gesture.confidence < gestureDefaults.confident) return;
      const centre = centroid(done.points), view = engine.current;
      const unit = view?.unitOf(document.elementFromPoint(centre.x, centre.y)) ?? view?.unitOf(document.elementFromPoint(done.points[0][0], done.points[0][1]));
      if (!unit || !showing(unit)) return;
      getSelection()?.removeAllRanges();
      latest.current.openAsk(unit);
    };
    const click = (event: MouseEvent) => {
      if (!event.altKey) return;
      const unit = engine.current?.unitOf(event.target as Element);
      if (!unit || (event.target as Element).closest(".fold-peek")) return;
      event.preventDefault();
      suppressed = true; update();
      latest.current.togglePeek(unit);
    };
    const scroll = () => { if (alt || pen?.on) update(); };
    // The page settling (first layout, a strip opening, fonts) moves lines under a still pointer: a held Alt or pen follows them.
    const settled = new ResizeObserver(() => refreshLens.current());
    settled.observe(article.current!);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    element.addEventListener("pointerdown", press);
    element.addEventListener("click", click);
    element.addEventListener("scroll", scroll, { passive: true });
    return () => {
      cancelPen();
      cancelAnimationFrame(retry);
      stroke = null;
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      element.removeEventListener("pointerdown", press);
      element.removeEventListener("click", click);
      element.removeEventListener("scroll", scroll);
      settled.disconnect();
      refreshLens.current = () => {};
    };
  }, []);
  // A rebuild (new pins) drops the lens with the old units: a held Alt or pen brings it back on the new ones.
  useEffect(() => { if (ready) refreshLens.current(); }, [ready]);
  // One drag grip for the whole page, beside the hovered or focused line.
  useEffect(() => {
    const element = scroller.current!;
    const at = (unit: FoldUnitView): Grip => {
      const box = element.getBoundingClientRect(), rect = unit.root.getBoundingClientRect();
      // The grip stands left of the line's start rail, so it never covers the line's ★ or other start marks.
      const rail = unit.root.querySelector(":scope > .fold-rail-start")?.getBoundingClientRect(), start = rail?.width ? Math.min(rect.left, rail.left - 4) : rect.left;
      return { unit, top: Math.round(rect.top - box.top + element.scrollTop), left: Math.max(4, Math.round(start - box.left + element.scrollLeft - 28)) };
    };
    const place = (target: EventTarget | null) => {
      const unit = target instanceof Element ? engine.current?.unitOf(target) : undefined;
      if (!unit || !showing(unit)) return;
      const next = at(unit);
      setGrip(current => current?.unit === unit && current.top === next.top && current.left === next.left ? current : next);
    };
    // The column moves when a side panel opens (the tray shows on dragstart): the grip follows its line.
    const resized = new ResizeObserver(() => setGrip(current => current?.unit.root.isConnected && showing(current.unit) ? at(current.unit) : null));
    resized.observe(element);
    const over = (event: PointerEvent) => place(event.target);
    const focus = (event: FocusEvent) => place(event.target);
    element.addEventListener("pointerover", over);
    element.addEventListener("focusin", focus);
    // The page may have focused its line before this listener existed.
    if (element.contains(document.activeElement)) place(document.activeElement);
    return () => { element.removeEventListener("pointerover", over); element.removeEventListener("focusin", focus); resized.disconnect(); };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => { if (!(event.target instanceof Element && event.target.closest(".fold-send"))) setMenu(null); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [menu]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => dismissNotice(notice), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  // Tick counts make the bar a row taller: it is measured at that commit, not when a frame next reports the resize.
  const ticked = (edition ? editionTicks : ticks)?.some(tick => tick.total);
  // What the floating bar covers of the fold bottom (0 when it sits in flow): focused lines, the Corte divider, Estudio and edition stop above it.
  useLayoutEffect(() => {
    const root = section.current!, bar = root.querySelector<HTMLElement>(".fold-bar")!;
    const column = root.querySelector<HTMLElement>(editing ? ".fold-edition-head" : topicShown ? ".fold-topic-page" : estudioShown ? ".fold-estudio-page" : ".fold-document");
    const measure = () => {
      const frame = root.getBoundingClientRect(), barBox = bar.getBoundingClientRect();
      const floating = getComputedStyle(bar).position === "absolute";
      // Help and Close sit beside a floating bar when the fold has room, else on its top corner.
      const corner = bar.querySelector<HTMLElement>(".fold-corner"), gutter = floating ? 12 : 8, halfBar = barBox.width / 2;
      const room = frame.width - halfBar - gutter - (corner ? corner.offsetWidth + 6 : 0);
      let center: number | null = null;
      if (column) {
        const box = column.getBoundingClientRect(), style = getComputedStyle(column);
        center = box.left - frame.left + (box.width + (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)) / 2;
      }
      // Beside only while the bar keeps its text centre; a wide bar moves the corner on top instead of off-centre.
      const side = floating && !!corner && room >= Math.max(halfBar + gutter, center ?? 0);
      bar.dataset.corner = side ? "side" : "top";
      if (center !== null) root.style.setProperty("--fold-text-center", `${Math.max(halfBar + gutter, Math.min(side ? room : frame.width - halfBar - gutter, center))}px`);
      const top = side || !corner ? barBox.top : Math.min(barBox.top, corner.getBoundingClientRect().top);
      const inset = Math.max(0, frame.bottom - top);
      root.style.setProperty("--fold-bar-inset", `${inset}px`);
      root.style.setProperty("--fold-bar-clear", `${floating && inset ? Math.round(inset) + 8 : 0}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root); observer.observe(bar);
    if (column) observer.observe(column);
    measure();
    return () => observer.disconnect();
  }, [topicShown, estudioShown, editing, ticked]);
  // Corte geometry follows the page width.
  useEffect(() => {
    if (!cut) return;
    const observer = new ResizeObserver(() => { const view = engine.current; if (view?.cutting) { view.cutAt(cutRef.current / 100); view.remeasureCut(); } });
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, [cut]);
  const lensMarks = useMemo(() => {
    if (!lens) return [];
    const found: StudyMark[] = [];
    for (let line = lens.unit.unit.line; line <= lens.unit.unit.endLine; line++) found.push(...feed.study.get(line) ?? []);
    return found;
  }, [lens, feed.study]);
  // The Tutor's local answer for the asked line at the stop it shows; recomputed when the stop changes.
  const ask = useMemo(() => {
    const view = engine.current;
    if (peek?.mode !== "ask" || !view) return null;
    // An engine built from an older ladder is rebuilt after this render; its lines are not this ladder's.
    const at = view.units.indexOf(peek.unit), entry = ladder.byUnit[at];
    if (entry?.unit !== peek.unit.unit) return null;
    // The engine takes a new stop after this render, and that clears the line's own override.
    const stop = STOPS[view.stop === index ? view.stopOf(peek.unit) : index];
    return { answer: foldLineAnswer(ladder, at, stop), shown: entry.stops[stop] ?? "" };
  }, [peek, index, ladder]);
  function pick(next: number) {
    if (short && !edition) {
      if (next === STOPS.length) setNotice({ message: estudioReason });
      return;
    }
    setHint(false);
    if (next === STOPS.length) {
      if (estudioAvailable) {
        if (cut) toggleCut();
        if (growth) setGrowth(null);
        squeezed.clear(false);
        if (peekRef.current) closePeek(false);
        setLens(null); setPicking(null); setDeck(null); setTray(false); setGrip(null); setMenu(null);
        setStop("estudio");
      } else setNotice({ message: estudioReason });
      return;
    }
    if (notice?.message === estudioReason && !notice.undo && !notice.show) setNotice(null);
    if (cut && (next === 0 || next === localLast)) toggleCut();
    squeezed.clear(STOPS[next] === "topic");
    if (next === index && !edition && !estudioShown && !topicShown && engine.current) {
      const active = document.activeElement;
      engine.current.switchTo(next);
      syncTabLine(engine.current, active);
    }
    // Edition reprojection runs outside the key handler.
    if (edition) startTransition(() => setStop(STOPS[next]));
    else setStop(STOPS[next]);
  }
  function openAt(unit: string, top: number, time: number | null) {
    landing.current = { unit, top };
    setHint(false);
    setStop("key");
    const element = player.current;
    if (time === null || !element) return;
    element.currentTime = time;
    void element.play().catch(() => {});
  }
  function sourceTime(line: number) {
    const source = units[unitAtLine(units, line)];
    return source && lecture?.times.find(entry => entry.unitId === source.elementId)?.time;
  }
  function seekSource(line: number) {
    const time = sourceTime(line);
    if (time !== undefined && player.current) player.current.currentTime = time;
  }
  function chooseView(next: TopicView) {
    saveTopicView(next);
    setView(next);
  }
  // E: the picker opens; the picked note is the earlier edition and this one the new.
  function toggleEdition() {
    if (edition) { leaveEdition(); return; }
    if (!editions) return;
    if (cut) toggleCut();
    if (growth) setGrowth(null);
    squeezed.clear(false);
    setPicking(null); setDeck(null); setTray(false);
    if (choosing) closePicker(); else startTransition(() => setChoosing(true));
  }
  function closePicker() {
    setChoosing(false);
    article.current?.focus({ preventScroll: true });
    getSelection()?.removeAllRanges();
  }
  function leaveEdition() {
    setEdition(null);
  }
  async function chooseEdition(source: EditionSource) {
    startTransition(() => { setChoosing(false); setEdition({ source, old: null, status: { state: "loading" } }); });
    const old = await editions!.read(source.key).catch(() => null);
    setEdition(current => current?.source.key !== source.key ? current : old === null ? { ...current, status: { state: "error" } } : { ...current, old });
  }
  function setTabLine(next?: HTMLElement) {
    const previous = tabLine.current;
    if (previous === next) return;
    if (previous) previous.tabIndex = -1;
    if (next) next.tabIndex = 0;
    tabLine.current = next ?? null;
  }
  function syncTabLine(view: FoldEngine, active: Element | null) {
    const previous = tabLine.current;
    if (previous && !previous.classList.contains("fold-off")) return;
    const next = view.units.find(unit => !unit.root.classList.contains("fold-off"))?.root;
    setTabLine(next);
    if (previous && previous.contains(active)) next?.focus({ preventScroll: true });
  }
  function moveFocus(delta: number) {
    const view = engine.current;
    if (!view) return;
    // Shown lines and the seams between them, in page order.
    const lines = [...article.current?.querySelectorAll<HTMLElement>(":scope > .fold-unit:not(.fold-off, .fold-squeezed), :scope > .fold-seam") ?? []];
    const current = lines.findIndex(line => line.contains(document.activeElement));
    const next = lines[current < 0 ? (delta > 0 ? 0 : lines.length - 1) : Math.max(0, Math.min(lines.length - 1, current + delta))];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
  }
  // One card at a time, under its line. Never touches the stop. The other mode on the same line swaps the card in place.
  function togglePeek(unit: FoldUnitView, mode: Peek["mode"] = "evidence") {
    const view = engine.current, open = peekRef.current;
    if (!view) return;
    if (open?.unit === unit && open.mode !== mode) {
      // The button that swapped the card goes with it; focus returns to the line so Esc and `?` still reach the view.
      const inside = open.host.contains(document.activeElement);
      view.reflow(() => { flushSync(() => setPeek({ ...open, mode })); showPeek(unit, open.host); });
      if (inside) unit.root.focus({ preventScroll: true });
      return;
    }
    if (open) closePeek(open.unit === unit);
    if (open?.unit === unit) return;
    const host = document.createElement("div");
    host.className = "fold-peek";
    const y = unit.root.getBoundingClientRect().top;
    view.reflow(() => { unit.root.append(host); view.peek = host; flushSync(() => setPeek({ unit, host, y, mode })); showPeek(unit, host); });
  }
  // A card that opens under the floating bar or below the screen comes into view; its line never leaves the top for it.
  function showPeek(unit: FoldUnitView, host: HTMLElement) {
    const frame = scroller.current!, box = frame.getBoundingClientRect();
    const over = host.getBoundingClientRect().bottom - box.bottom + (parseFloat(getComputedStyle(frame).scrollPaddingBottom) || 0);
    if (over > 0) frame.scrollTop += Math.max(0, Math.min(over, unit.root.getBoundingClientRect().top - box.top));
    engine.current?.keep(unit);
  }
  // A pen circle opens the answer; circling the same line again keeps it open.
  function openAsk(unit: FoldUnitView) {
    const open = peekRef.current;
    if (open?.unit !== unit || open.mode !== "ask") togglePeek(unit, "ask");
  }
  // Closing puts the line back at the y it had when the peek opened.
  function closePeek(restore: boolean) {
    const view = engine.current, open = peekRef.current, frame = scroller.current;
    if (!view || !open || !frame) return;
    const visible = restore && showing(open.unit);
    view.reflow(() => {
      flushSync(() => setPeek(null));
      open.host.remove(); view.peek = null;
      if (visible) frame.scrollTop += open.unit.root.getBoundingClientRect().top - open.y;
    });
    if (visible) open.unit.root.focus({ preventScroll: true });
  }
  function toggleCut() {
    const view = engine.current;
    if (!view || short || !view.cutting && (index === 0 || topicShown || estudioShown || edition)) return;
    const next = !view.cutting, inside = !!section.current?.querySelector(".glass-compare")?.contains(document.activeElement);
    if (next) { setGrowth(null); squeezed.clear(false); view.cutAt(cutValue / 100); }
    view.setCut(next);
    setCut(next);
    if (next) requestAnimationFrame(() => section.current?.querySelector<HTMLElement>("[data-compare-handle]")?.focus({ preventScroll: true }));
    else if (inside) article.current?.focus({ preventScroll: true });
  }
  const moveCut = (value: number) => { setCutValue(value); engine.current?.cutAt(value / 100); };
  // Cómo creció is read-only: no highlight, no Corte; it reads the history once and scrubs that snapshot.
  async function toggleGrowth() {
    if (growth) { closeGrowth(); return; }
    if (short) return;
    if (engine.current?.cutting) toggleCut();
    setPicking(null); setDeck(null); squeezed.clear(true); getSelection()?.removeAllRanges();
    setGrowth("loading");
    const data = await marks.get().growth().catch(() => null);
    setGrowth(current => current !== "loading" ? current : !data ? "error"
      : data.points.length ? { items: data.items, points: data.points, index: data.points.length - 1, playing: false } : "empty");
  }
  function closeGrowth() {
    const inside = !!section.current?.querySelector(".fold-growth")?.contains(document.activeElement);
    setGrowth(null);
    if (inside) article.current?.focus({ preventScroll: true });
  }
  const seekGrowth = (next: number) => setGrowth(current => current && typeof current === "object" ? { ...current, index: next, playing: false } : current);
  const playGrowth = () => setGrowth(current => current && typeof current === "object"
    ? { ...current, playing: !current.playing, index: !current.playing && current.index >= current.points.length - 1 ? 0 : current.index } : current);
  // Mouse: a selection inside one line's shown author words opens the colour choice under it.
  function selectFromPage() {
    const view = engine.current, selection = getSelection();
    if (!view || view.cutting || growth || !selection || selection.isCollapsed || !selection.rangeCount) { setPicking(null); return; }
    const range = selection.getRangeAt(0), element = (node: Node) => node instanceof Element ? node : node.parentElement;
    const unit = view.unitOf(element(range.startContainer));
    if (!unit || unit !== view.unitOf(element(range.endContainer)) || unit.kind !== "words") { setPicking(null); return; }
    const shown = (token: HTMLElement) => !token.classList.contains("fold-added") && !token.classList.contains("fold-off");
    const first = unit.tokens.findIndex(token => shown(token) && range.intersectsNode(token));
    if (first >= 0) choose(unit, visibleRun(unit, first, token => range.intersectsNode(token)), range.getBoundingClientRect(), false);
  }
  // Keyboard: `h` on a line picks its first shown words.
  function selectLine(unit: WordUnit) {
    const first = unit.tokens.findIndex(token => !token.classList.contains("fold-added") && !token.classList.contains("fold-off"));
    if (first < 0) return;
    const run = visibleRun(unit, first), range = document.createRange(), selection = getSelection();
    range.setStartBefore(unit.tokens[run[0]]); range.setEndAfter(unit.tokens[run[run.length - 1]]);
    selection?.removeAllRanges(); selection?.addRange(range);
    choose(unit, run, range.getBoundingClientRect(), true);
  }
  function choose(unit: WordUnit, run: readonly number[], rect: DOMRect, focus: boolean) {
    const quote = run.length ? quoteOf(unit, run) : "", frame = section.current?.getBoundingClientRect();
    if (!quote || !frame) { setPicking(null); return; }
    setDeck(null);
    flushSync(() => setPicking({ unit, quote, x: Math.max(8, rect.left - frame.left), y: rect.bottom - frame.top + 6 }));
    if (focus) section.current?.querySelector<HTMLElement>(".fold-pick button")?.focus();
  }
  async function highlight(colour: SheetColour) {
    const current = picking;
    if (!current) return;
    setPicking(null);
    getSelection()?.removeAllRanges();
    current.unit.root.focus({ preventScroll: true });
    if (await marks.get().highlight(current.unit.unit.line, current.unit.unit.endLine, current.quote, colour)) setToast(true);
  }
  function undo() { setToast(false); void marks.get().undo(); }
  // A rider chip: out of fold jumps to the stop that shows those marks, the deck lists, the glyph re-expands, your words open.
  function railAction(chip: HTMLElement) {
    const view = engine.current, glass = rails.current, projection = glass?.projection, at = Number(chip.dataset.unit);
    if (!view || !glass || !projection) return;
    const unit = view.units[at], action = chip.dataset.action;
    if (action === "out") {
      const list = projection.out.get(at) ?? [];
      focusAfter.current = list[0] ?? null;
      pick(glass.reach(list, index));
    } else if (action === "deck" || action === "cards") {
      const rect = chip.getBoundingClientRect(), frame = section.current!.getBoundingClientRect();
      const list = action === "deck" ? projection.decks.get(at) ?? [] : (projection.own.get(at) ?? []).filter(mark => mark.kind === "card");
      setPicking(null);
      setDeck(deck?.chip === chip ? null : { marks: list, label: chip.getAttribute("aria-label") ?? "", chip, x: rect.right - frame.left, y: rect.bottom - frame.top + 4 });
    } else if (action === "ink") {
      view.switchTo(0, unit);
      unit.root.focus({ preventScroll: true });
    } else if (action === "words") {
      const list = projection.words.get(at) ?? [], opened = list.some(mark => glass.open.has(mark.id));
      for (const mark of list) if (opened) glass.open.delete(mark.id); else glass.open.add(mark.id);
      view.reflow(() => glass.paint());
    } else if (action === "keep") {
      // Keep these marks' groups from now on; the rebuilt page brings them back at this stop.
      const kept = new Set((projection.out.get(at) ?? []).filter(hints.keepable).flatMap(mark => markGroup(mark) ?? []));
      unit.root.focus({ preventScroll: true });
      setChoice(setKeep(choice, [...kept], true));
    }
  }
  function jumpTo(mark: FoldMark) {
    const view = engine.current, glass = rails.current, unit = view && glass ? view.units[glass.unitOf(mark)] : undefined;
    setDeck(null); setTray(false);
    if (!view || !unit || !showing(unit)) return;
    covered.current = null;
    view.scrollToLine(unit.unit.line);
    unit.root.focus({ preventScroll: true });
    unit.root.scrollIntoView({ block: "center" });
  }
  useEffect(() => { if (deck) section.current?.querySelector<HTMLElement>(".fold-deck-pop button")?.focus(); }, [deck]);
  function listenToKey() {
    if (speaking) { stopKeySpeech.current?.(); return; }
    const text = speechText(keyMarkdown);
    player.current?.pause();
    setSpeaking(true);
    stopKeySpeech.current = speech.play(text, error => {
      stopKeySpeech.current = undefined;
      setSpeaking(false);
      if (error !== undefined) setNotice({ message: t(failure(error)), error: true });
    });
  }

  const exportLevel = estudioShown ? "estudio" : STOPS[index];
  const exportDisabled = exporting || !note || content !== savedContent || !!edition || (estudioShown && !sheet?.checks.lines);
  const exportReason = !note || content !== savedContent ? t("Save the note first.") : edition ? t("Close the edition comparison first.") : estudioShown && !sheet?.checks.lines ? t("Nothing to export at Estudio yet.") : undefined;
  async function exportStop(mode: "fold" | "slides") {
    if (exporting || !host.exportGlass) return;
    setExporting(true);
    try {
      const saved = await host.exportGlass({ note, ...(vault ? { vault } : {}), mode, stop: exportLevel });
      if (saved) setNotice({ message: mode === "slides" ? t("Marp slides exported.") : t("{{format}} 已导出。", { format: "Markdown" }) });
    } catch (error) { setNotice({ message: t(failure(error)), error: true }); }
    finally { setExporting(false); }
  }
  // The line as it reads at its stop, and the unit's Full author words behind it.
  function payloadOf(unit: FoldUnitView) {
    const view = engine.current!, entry = ladder.byUnit[view.units.indexOf(unit)], at = STOPS[view.stopOf(unit)];
    return foldPayload({ note, title, stop: at, by: "author", line: unit.unit.line, endLine: unit.unit.endLine, headings: unit.unit.headings,
      text: entry.stops[at] || entry.stops.full, quote: entry.stops.full });
  }
  async function send(from: HTMLElement, target: FoldTarget, payload: FoldPayload) {
    const api = out();
    if (!api) return;
    try {
      const sent = await api.send(payload, target);
      const undo = sent.undo && (async () => { try { await sent.undo!(); } catch (error) { setNotice({ message: failure(error), error: true }); } });
      const show = sent.line === undefined ? undefined : () => reveal(sent.line!, from.isConnected ? from.getBoundingClientRect().top : 0);
      setNotice({ message: sent.message, undo, show, from });
    } catch (error) { setNotice({ message: failure(error), error: true }); }
  }
  function openMenu(from: HTMLElement, payload: FoldPayload) {
    const rect = from.getBoundingClientRect(), box = section.current!.getBoundingClientRect();
    setMenu({ from, payload, x: Math.round(Math.max(8, Math.min(rect.left - box.left, box.width - 268))), y: Math.round(rect.bottom - box.top + 4), targets: out()?.targets() ?? [] });
  }
  function closeMenu() {
    const open = menu;
    setMenu(null);
    if (open?.from.isConnected) open.from.focus({ preventScroll: true });
  }
  useOneStep("send-fold", notice?.undo && notice, () => { const undo = notice?.undo; if (notice) dismissNotice(notice); return undo?.(); });
  function dismissNotice(notice: FoldNotice) {
    const root = section.current, from = notice.from;
    const focused = root?.querySelector(".fold-sent")?.contains(document.activeElement);
    setNotice(null);
    if (!focused) return;
    const target = from?.isConnected && !from.closest(".fold-off, [inert], [hidden]") ? from
      : root?.querySelector<HTMLElement>(".fold-estudio-pane") ?? article.current;
    target?.focus({ preventScroll: true });
  }
  function copyLine(payload: FoldPayload) {
    // execCommand fires copy at the selection, or at the body when there is none; the document sees it either way.
    const write = (event: ClipboardEvent) => { if (event.clipboardData) { writeFoldTransfer(event.clipboardData, payload); event.preventDefault(); } };
    document.addEventListener("copy", write, true);
    const copied = document.execCommand("copy");
    document.removeEventListener("copy", write, true);
    closeMenu();
    setNotice(copied ? { message: t("Linked excerpt copied") } : { message: t("Could not copy the line."), error: true });
  }
  function dragStart(event: ReactDragEvent, unit: FoldUnitView, payload: FoldPayload = payloadOf(unit)) {
    writeFoldTransfer(event.dataTransfer, payload);
    event.dataTransfer.effectAllowed = "copy";
    const ghost = document.createElement("div");
    ghost.className = "fold-drag-ghost";
    ghost.textContent = payload.text.length > 90 ? `${payload.text.slice(0, 89)}…` : payload.text;
    document.body.append(ghost);
    event.dataTransfer.setDragImage(ghost, 14, 14);
    setTimeout(() => ghost.remove());
    dragged.current = unit;
    section.current!.dataset.dragging = "true";
    setMenu(null);
  }
  function dragEnd() {
    dragged.current = null;
    delete section.current?.dataset.dragging;
  }
  // Dropped back on the page (not on its own line): a card pinned at the evidence.
  const pageTarget = (event: ReactDragEvent) => {
    const source = dragged.current;
    return source && event.dataTransfer.types.includes(foldDragType) && engine.current?.unitOf(event.target as Element) !== source
      && !(event.target as Element).closest(".fold-bar") ? source : null;
  };
  // Dropped on a study sheet row or the loose tray (Learning mode marks them data-fold-drop).
  const zoneTarget = (event: DragEvent) => {
    const zone = dragged.current && event.target instanceof Element ? event.target.closest<HTMLElement>("[data-fold-drop]") : null;
    const kind = zone?.dataset.foldDrop, sheet = zone?.dataset.sheet;
    return zone ? out()?.targets().find(target => target.kind === kind && (kind !== "sheet" || target.id === sheet)) ?? null : null;
  };
  const zoneOver = useEffectEvent((event: DragEvent) => {
    if (!zoneTarget(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = "copy";
  });
  const zoneDrop = useEffectEvent((event: DragEvent) => {
    const target = zoneTarget(event), source = dragged.current;
    if (!target || !source) return;
    event.preventDefault(); event.stopPropagation();
    const payload = readFoldTransfer(event.dataTransfer);
    dragEnd();
    if (payload) void send(source.root, target, payload);
  });
  useEffect(() => {
    const over = (event: DragEvent) => zoneOver(event), drop = (event: DragEvent) => zoneDrop(event);
    document.addEventListener("dragover", over, true);
    document.addEventListener("drop", drop, true);
    return () => { document.removeEventListener("dragover", over, true); document.removeEventListener("drop", drop, true); };
  }, []);
  const level = stopLabel(STOPS[index]);
  const orphans = rails.current?.projection?.orphans ?? [], checks = shown.filter(mark => mark.check), trayCount = orphans.length + checks.length;
  // Topic shows no margin chips: the marks it folds away are counted once in its header, in line order.
  const topicOut = topicShown ? [...rails.current?.marks ?? shown].sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity)) : [];
  const markLine = (mark: FoldMark) => <><span className="fold-pop-kind">{markKind(mark)}</span>{(mark.quote || mark.text) && <span className="fold-pop-text">{mark.quote || mark.text}</span>}</>;
  const listenLabel = speaking ? t("停止朗读") : t("Listen to Key");
  return <section ref={section} className="fold-view" aria-label={t("Fold view")} data-stop={estudioShown ? "estudio" : STOPS[index]} data-cut={cut || undefined} data-growth={moment ? "" : undefined} data-tiles={tiles ? "on" : undefined} data-ready={ready ? "true" : undefined}
    onBlurCapture={event => {
      if (deck && event.relatedTarget !== deck.chip && !event.currentTarget.querySelector(".fold-deck-pop")?.contains(event.relatedTarget))
        setDeck(null);
    }}
    style={cut ? { "--cut-at": `${cutValue}%` } as React.CSSProperties : undefined}
    onDragEnd={dragEnd}
    onDragOver={event => { if (!pageTarget(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
    onDrop={event => {
      const source = pageTarget(event), payload = readFoldTransfer(event.dataTransfer);
      const page = source && payload && out()?.targets().find(target => target.kind === "page");
      if (!source) return;
      event.preventDefault(); event.stopPropagation();
      dragEnd();
      // With tiles on, a line dropped on another unit's tile pins its card to that tile.
      const tile = tiles ? engine.current?.unitOf(event.target as Element) : undefined;
      if (page && payload) void send(source.root, tile ? { ...page, at: { line: tile.unit.line, endLine: tile.unit.endLine } } : page, payload);
      else setNotice({ message: t("Open Layers on a saved note to keep this line."), error: true });
    }}
    onCopy={event => {
      const unit = engine.current?.unitOf(document.activeElement), selection = getSelection();
      const payload = unit && document.activeElement === unit.root && (!selection || selection.isCollapsed) ? payloadOf(unit) : null;
      if (!payload) return;
      writeFoldTransfer(event.clipboardData, payload);
      event.preventDefault();
    }}
    onPointerUp={event => {
      // A press on bare page, bar padding or Topic background leaves focus on the body, where the view's keys do not reach.
      // Handed back here, not in a timer: pointerup is dispatched before any later key, a timer can run after it.
      if ((event.target as Element).closest('[role="dialog"]') || document.activeElement !== document.body) return;
      (section.current?.querySelector<HTMLElement>('.fold-topic :is(.fold-card, .fold-map-node)[tabindex="0"]') ?? article.current)?.focus({ preventScroll: true });
    }}
    onKeyDown={event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || (event.target as Element).closest(".fold-send")) return;
    const key = event.key, target = event.target as HTMLElement, unit = engine.current?.unitOf(target), inPopup = !!target.closest(".fold-pop, .fold-pick, .fold-strip"), onButton = !!target.closest("button:not(.fold-seam)");
    let handled = true;
    if (key === "Escape") {
      if (picking) { setPicking(null); getSelection()?.removeAllRanges(); picking.unit.root.focus({ preventScroll: true }); }
      else if (edition) leaveEdition();
      else if (deck) { setDeck(null); deck.chip.focus({ preventScroll: true }); }
      else if (tray) setTray(false);
      else if (stripOpen && strip.contains(target)) { setStripOpen(false); strip.querySelector<HTMLElement>(".fold-strip-adjust")?.focus(); }
      else if (peekRef.current) closePeek(true); else if (growth) closeGrowth(); else if (cut) toggleCut(); else if (!squeezed.escape()) close();
    }
    else if (inPopup) handled = false;
    else if (key === "Enter" && event.shiftKey && unit) reveal(unit.unit.line, unit.root.getBoundingClientRect().top);
    else if (key === "Enter" && !event.shiftKey && unit && target === unit.root) togglePeek(unit);
    else if ((key === "h" || key === "H") && unit?.kind === "words" && target === unit.root && !cut && !growth) selectLine(unit);
    else if ((key === "e" || key === "E") && editions && !estudioShown) toggleEdition();
    else if ((key === "p" || key === "P") && !edition && !choosing && !onButton && !target.closest("input,textarea,select")) openPatient();
    else if ((key === "q" || key === "Q") && !edition && !choosing && !short && !onButton && !target.closest("input,textarea,select")) openRecall();
    else if (key === "?" && !edition && !estudioShown && !topicShown) { const asked = unit ?? engine.current?.unitAtLine(engine.current.topLine()); if (asked) togglePeek(asked, "ask"); }
    else if ((key === "c" || key === "C") && !edition && !estudioShown && !topicShown && !target.closest("button:not([data-compare-handle]):not(.fold-seam)")) toggleCut();
    else if ((key === "t" || key === "T") && !edition && !estudioShown && !topicShown && !onButton) void toggleGrowth();
    else if (key === "[") pick(estudioShown ? localLast : Math.max(0, stepStop(index, -1, merged)));
    else if (key === "]") pick(Math.min(localLast + Number(estudioAvailable), stepStop(index, 1, merged)));
    else if (/^[1-6]$/.test(key)) pick(Number(key) - 1);
    // On the page itself, left and right step the level like the slider does.
    else if ((key === "ArrowLeft" || key === "ArrowRight") && !edition && !estudioShown && (target === article.current || target === unit?.root || target.classList.contains("fold-seam")))
      pick(key === "ArrowLeft" ? Math.max(0, stepStop(index, -1, merged)) : Math.min(localLast, stepStop(index, 1, merged)));
    else if ((key === "r" || key === "R") && unit && target === unit.root && !cut && !growth) squeezed.pick(unit);
    else if ((key === "+" || key === "=") && unit && target === unit.root && !cut && !growth) squeezed.spread(unit);
    else if ((key === "m" || key === "M") && !edition && !estudioShown && !growth && !onButton && (squeezed.marked || squeezed.mode === "marks")) squeezed.toggle("marks");
    else if (key === "/" && !edition && !estudioShown && !growth) squeezed.toggle("hits");
    else if ((key === "d" || key === "D" || key === "ContextMenu" || (key === "F10" && event.shiftKey)) && unit && target === unit.root) openMenu(unit.root, payloadOf(unit));
    else if ((key === "ArrowDown" || key === "ArrowUp") && !edition && !estudioShown && !target.closest('[role="slider"],.fold-topic,input')) moveFocus(key === "ArrowDown" ? 1 : -1);
    else handled = false;
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  }}>
    {topicShown && <TopicModelLines.Provider value={modelLines}><FoldTopic topic={topic} title={title} documentId={id} view={view} setView={chooseView}
      reading={() => engine.current?.topLine() ?? place.current.line} open={openAt} unread={personal.unread}
      out={topicOut.map(mark => mark.id)} showOut={() => {
        const glass = rails.current; if (!glass) return;
        const located = topicOut.filter(mark => glass.unitOf(mark) >= 0);
        if (located.length) { focusAfter.current = located[0]; pick(glass.reach(located, index)); }
        if (located.length < topicOut.length) setTray(true);
      }} /></TopicModelLines.Provider>}
    {estudioShown && <FoldEstudio title={title} units={units} study={estudio} projection={estudioProjection} saved={content === savedContent}
      note={note} vault={vault} canWrite={canWrite} reason={estudioReason} reveal={(line, y, resume) => {
        const time = sourceTime(line);
        reveal(line, y, resume, lectureSrc && time !== undefined ? { src: lectureSrc, time } : undefined);
      }} personal={personal} openPalace={openPalace}
      seekSource={seekSource} dragSource={(event, source, text, quote) => {
        const unit = engine.current?.units[source.unit];
        if (!unit) { event.preventDefault(); return; }
        dragStart(event, unit, foldPayload({ note, title, stop: "estudio", by: "model", line: source.line,
          endLine: unit.unit.endLine, headings: [...source.headings], text, quote }));
      }}
      sendSource={(button, source, text, quote) => {
        const unit = engine.current?.units[source.unit];
        if (unit) openMenu(button, foldPayload({ note, title, stop: "estudio", by: "model", line: source.line,
          endLine: unit.unit.endLine, headings: [...source.headings], text, quote }));
      }}
      resumeCase={caseResume.current} source={start.focus && !start.estudioCase ? start : undefined}
      openFull={mark => { focusAfter.current = mark ?? null; pick(0); if (!mark) setTray(true); }} />}
    <BeforeCommit on={ladder} run={keepPlace} />
    <div ref={scroller} className="fold-scroller" hidden={editing} inert={estudioShown || topicShown || undefined}
      onPointerUp={() => requestAnimationFrame(selectFromPage)} onClick={event => {
        const chip = (event.target as Element).closest<HTMLElement>("button[data-action]");
        if (chip && article.current?.contains(chip)) railAction(chip); else setDeck(null);
      }}>
      <article ref={article} className="rich-document fold-document" tabIndex={-1} aria-label={t("Fold view")} data-marks={shown.length ? "" : undefined}
        onFocusCapture={event => {
          const unit = engine.current?.unitOf(event.target);
          if (unit?.root === event.target) setTabLine(unit.root);
        }} />
      {!edition && !cut && !moment && (stop === "key" || stop === "takeaway") && modelLines.size > 0 && engine.current?.units.flatMap(unit => {
        const model = modelLines.get(unit.unit.elementId);
        return model && unit.root.isConnected ? [createPortal(<ModelText model={model} stop={stop} />, unit.root, unit.unit.elementId)] : [];
      })}
      {grip && grip.unit.root.isConnected && showing(grip.unit) && <button type="button" className="fold-grip" draggable tabIndex={-1} style={{ top: grip.top, left: grip.left }}
        aria-label={t("Drag this line out · D")} title={t("Drag this line out · D")}
        onDragStart={event => dragStart(event, grip.unit)} onClick={() => openMenu(grip.unit.root, payloadOf(grip.unit))}><GripVertical size={14} aria-hidden="true" /></button>}
      {showStrip && createPortal(<PreFoldStrip groups={groups} choice={choice} setChoice={setChoice} open={stripOpen} setOpen={setStripOpen}
        uncarded={feed.uncarded} makeCards={feed.makeCards}
        personal={{ weak: personal.spots.length, doubts: personal.doubts.length, study: () => pick(STOPS.length) }} />, strip)}
    </div>
    {edition && <FoldEdition status={edition.status} name={edition.source.name} documentId={id} stop={STOPS[index]} marks={feed.marks} reveal={reveal} leave={leaveEdition} />}
    {choosing && editions && <EditionPicker sources={editions} current={name} vault={vault} pick={source => void chooseEdition(source)} close={closePicker} />}
    {peek && engine.current && createPortal(peek.mode === "ask" && ask
      ? <FoldAsk key={`${ask.answer.elementId}:${ask.answer.stop}`} answer={ask.answer} shown={ask.shown} note={askNote} vault={vault} saved={saved}
          open={() => reveal(peek.unit.unit.line, peek.unit.root.getBoundingClientRect().top)} />
      : <FoldEvidence html={engine.current.source(peek.unit)} line={peek.unit.unit.line} redFlag={flags.some(flag => flag.line === peek.unit.unit.line)} role={modelLines.get(peek.unit.unit.elementId)?.entry.role}
          open={() => reveal(peek.unit.unit.line, peek.unit.root.getBoundingClientRect().top)} ask={() => togglePeek(peek.unit, "ask")} />, peek.host)}
    <svg className="fold-pen-trail" aria-hidden="true"><polyline ref={ink} /></svg>
    {lens && engine.current && section.current && showing(lens.unit) && <FoldLens frame={section.current} root={lens.unit.root} html={engine.current.source(lens.unit)} marks={lensMarks} x={lens.x} y={lens.y} />}
    {cut && index > 0 && !topicShown && !estudioShown && <CompareSlider overlay value={cutValue} direction="horizontal" before={t("Full")} after={level}
      label={t("Divider between Full and {{level}}", { level })} valueText={value => t("{{percent}}% shows Full", { percent: value })}
      onChange={moveCut} onCommit={moveCut} />}
    {menu && <FoldSendMenu x={menu.x} y={menu.y} targets={menu.targets} close={closeMenu} copy={() => copyLine(menu.payload)}
      pick={target => { closeMenu(); void send(menu.from, target, menu.payload); }} />}
    {notice && <FoldSentNote notice={notice} dismiss={() => dismissNotice(notice)} />}
    {picking && <div className="fold-pick" role="group" aria-label={t("选区操作")} style={{ left: picking.x, top: picking.y }}>
      <div role="group" aria-label={t("高亮")}><HighlightSwatches look="fold" hint=" · Enter" pick={colour => void highlight(colour)} /></div>
    </div>}
    {deck && <div className="fold-pop fold-deck-pop" role="dialog" aria-label={deck.label}
      style={{ right: `calc(100% - ${deck.x}px)`, top: deck.y }}>
      <ul>{deck.marks.map(mark => <li key={mark.id}><button type="button" onClick={() => jumpTo(mark)}>{markLine(mark)}</button></li>)}</ul>
    </div>}
    {trayCount > 0 && !cut && !edition && !estudioShown && <div className="fold-tray">
      <button type="button" className="fold-tray-chip" aria-expanded={tray} onClick={() => { setDeck(null); setTray(!tray); }}>{t("Re-anchor tray · {{n}}", { n: trayCount })}</button>
      {tray && <div className="fold-pop fold-tray-pop" role="dialog" aria-label={t("Re-anchor tray")}>
        {orphans.length > 0 && <><p className="fold-pop-head">{t("Without a line")}</p><ul>{orphans.map(mark => <li key={mark.id}>{markLine(mark)}</li>)}</ul></>}
        {checks.length > 0 && <><p className="fold-pop-head">{t("Placement to check")}</p>
          <ul>{checks.map(mark => <li key={mark.id}><button type="button" onClick={() => jumpTo(mark)}>{markLine(mark)}</button></li>)}</ul></>}
        <button type="button" className="fold-pop-open" onClick={close}>{t("Open on the page")}</button>
      </div>}
    </div>}
    {toast && <div className="fold-toast" role="status">{t("Highlight added")}
      {feed.undos > 0 && <button type="button" onClick={undo}>{t("Undo")}</button>}</div>}
    <FoldBar index={estudioShown ? STOPS.length : index} percents={percents} merged={merged} ticks={edition ? editionTicks : ticks} disabled={short && !edition} hint={hint && !edition} pick={pick} close={close}
      study={{ available: estudioAvailable, reason: estudioReason, shown: shown.length - estudioProjection.missing.length, total: shown.length }}
      modes={squeezed.buttons(editing || estudioShown || !!growth)} player={lecture && <FoldAudio audio={player} />}
      listen={canListen && <button type="button" className="fold-stop fold-play fold-listen" data-playing={speaking || undefined}
        aria-label={listenLabel} title={`${listenLabel} · Enter`} onClick={listenToKey}>
        {speaking ? <Square size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
      </button>}
      extras={<FoldExtras group={extrasGroup} index={estudioShown ? STOPS.length : index} disabled={short && !edition}
        cut={cut} toggleCut={toggleCut} growing={!!growth} toggleGrowth={() => void toggleGrowth()}
        edition={editing} toggleEdition={editions ? toggleEdition : undefined}
        exportFold={window.desktop?.exportGlass ? { disabled: exportDisabled, reason: exportReason, run: () => void exportStop("fold") } : undefined}
        exportSlides={window.desktop?.exportGlass && (exportLevel === "key" || exportLevel === "estudio")
          ? { disabled: exportDisabled || short, reason: exportReason ?? (short ? t("Too short to fold") : undefined), run: () => void exportStop("slides") } : undefined}
        recall={!edition && !choosing && !short && <button type="button" className="fold-recall-toggle fold-recall-open" aria-haspopup="dialog"
          aria-keyshortcuts="Q" aria-label={t("Memory fold")} title={t("Memory fold · Q")} onClick={openRecall}>
          <Brain size={15} aria-hidden="true" /><span>{t("Recall")}</span></button>}
        patient={!edition && !choosing && <button type="button" className="fold-recall-toggle fold-patient-open" aria-haspopup="dialog"
          aria-keyshortcuts="P" aria-label={t("Patient handout")} title={t("Patient handout · P")} onClick={openPatient}>
          <FileText size={15} aria-hidden="true" /><span>{t("Handout")}</span></button>} />}
      scrub={value => { if (!edition) { setScrubbing(true); engine.current?.scrub(Math.min(localLast, value)); } }}
      release={value => {
        const settled = snapStop(value, merged);
        if (!edition) engine.current?.release(Math.min(localLast, settled));
        pick(settled);
        // The page committed in this task; Topic, if the slider settled there, mounts in one of its own.
        window.setTimeout(() => setScrubbing(false));
      }}>
      {growth ? <FoldGrowth growth={moment ?? growth as Exclude<GrowthView, GrowthScrub>} counts={growthCounts(shown)} seek={seekGrowth} play={playGrowth} close={closeGrowth} />
        : (!edition && !estudioShown && !topicShown && squeezed.row)
        || (!edition && !short && !estudioShown && ladderModel.state?.route.route !== "local" && ladderModel.supported &&
        (ladderModel.state || ladderModel.error) ? <FoldLadder ladder={ladderModel} /> : undefined)}
    </FoldBar>
    {recall && <FoldRecall memory={draftKey} ladder={recall.ladder} title={title} note={note} vault={vault} judge={recallJudge}
      canAccept={!!note && !!window.desktop?.glass && canWrite && content === savedContent && recall.content === content}
      close={() => { setRecall(null); requestAnimationFrame(() => extrasGroup.current?.querySelector<HTMLElement>(".fold-recall-open")?.focus({ preventScroll: true })); }} />}
    {patient && <FoldPatient memory={draftKey} content={content} units={units}
      close={() => { setPatient(false); requestAnimationFrame(() => extrasGroup.current?.querySelector<HTMLElement>(".fold-patient-open")?.focus({ preventScroll: true })); }} />}
    {lectureSrc && <audio ref={player} preload="metadata" src={lectureSrc} onLoadedMetadata={event => {
      const position = resumeLecture.current;
      resumeLecture.current = undefined;
      if (position?.src === lectureSrc) event.currentTarget.currentTime = position.time;
    }} onPlay={event => {
      if (!event.currentTarget.paused) stopKeySpeech.current?.();
    }} />}
  </section>;
}
