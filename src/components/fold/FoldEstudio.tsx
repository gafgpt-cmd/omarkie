import { createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { estudioMarkdown } from "../../../shared/fold-export.mjs";
import { estudioEvidence, type EstudioSheet, type Evidence } from "../../../shared/fold-format.mjs";
import { sheetNumberClaims, type SheetVerificationCell } from "../../../shared/fold-verify.mjs";
import { isWeak, weakElements, type PersonalQuote } from "../../../shared/fold-personal.mjs";
import { unitAtLine } from "../../../shared/fold-project.mjs";
import type { DocumentUnit } from "../../../shared/fold-units.mjs";
import { t } from "../../i18n";
import type { SrsGrade } from "../../glass/srs-model";
import ExamPanel from "../ExamPanel";
import type { StudySnapshot } from "../study-canvas";
import LeechRescue from "../LeechRescue";
import { Bolt } from "./Bolt";
import { estudioCase, type EstudioCaseGraph, type EstudioCaseResume, type EstudioCaseRun } from "./estudio-case";
import { estudioCard, estudioCases, estudioExam, type EstudioAnchor } from "./estudio-study";
import type { FoldMark } from "./fold-marks";
import type { Personal } from "./personal";
import { markKind } from "./rails";
import type { EstudioState } from "./useEstudio";
interface Source extends EstudioAnchor { line: number; unit: number }
// Keyed by the evidence entry itself: the sheet's evidence and the reader's own (⚡ weak spots, Dudas).
interface Projection { sources: Map<PersonalQuote, Source>; marks: Map<PersonalQuote, FoldMark[]>; missing: FoldMark[] }

function uniqueSpan(text: string, quote: string, numericEdges = false) {
  let found = -1;
  const startsNumber = numericEdges && /^\p{Nd}/u.test(quote), endsNumber = numericEdges && /\p{Nd}$/u.test(quote);
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    if (startsNumber && /\p{Nd}[.,]?$/u.test(text.slice(0, at))) continue;
    if (endsNumber && /^[.,]?\p{Nd}/u.test(text.slice(end))) continue;
    if (found !== -1) return -1;
    found = at;
  }
  return found;
}

function evidenceStart(raw: string, text: string, entry: Evidence, quote: string) {
  // Stored offsets may refer to the original, NFC, or NFD source.
  if (raw.slice(entry.start, entry.end).normalize("NFC") === quote) return raw.slice(0, entry.start).normalize("NFC").length;
  if (text.slice(entry.start, entry.end) === quote) return entry.start;
  const nfd = raw.normalize("NFD");
  if (nfd.slice(entry.start, entry.end).normalize("NFC") === quote) return nfd.slice(0, entry.start).normalize("NFC").length;
  return uniqueSpan(text, quote);
}

export function projectEstudio(sheet: EstudioSheet | null, units: readonly DocumentUnit[], marks: readonly FoldMark[], personal: readonly PersonalQuote[]): Projection {
  const sources = new Map<PersonalQuote, Source>(), decorations = new Map<PersonalQuote, FoldMark[]>();
  const byId = new Map<string, Source>(), byUnit = new Map<number, FoldMark[]>();
  units.forEach((unit, at) => {
    const { headings } = unit;
    byId.set(unit.elementId, { line: unit.line, text: unit.text, unit: at, headings });
    if (!unit.cells) return;
    const rows = new Map<number, string[]>();
    for (const cell of unit.cells) {
      let row = rows.get(cell.row);
      if (!row) { row = []; rows.set(cell.row, row); }
      row.push(cell.text);
      byId.set(cell.elementId, { line: cell.row, text: cell.text, unit: at, headings, column: cell.column, row });
    }
  });
  // The reader's own quotes are verbatim sentences of the source text, without offsets.
  for (const entry of personal) {
    const source = byId.get(entry.elementId);
    if (source?.text.normalize("NFC").includes(entry.quote.normalize("NFC"))) sources.set(entry, source);
  }
  if (!sheet) return { sources, marks: decorations, missing: [...marks] };
  for (const mark of marks) {
    if (mark.line === null) continue;
    const at = unitAtLine(units, mark.line);
    const list = byUnit.get(at);
    if (list) list.push(mark); else byUnit.set(at, [mark]);
  }
  const seen = new Set<FoldMark>();
  for (const [, entries] of estudioEvidence(sheet)) for (const entry of entries) {
    const source = byId.get(entry.elementId), quote = entry.quote.normalize("NFC");
    if (!source || !quote) continue;
    const text = source.text.normalize("NFC"), start = evidenceStart(source.text, text, entry, quote);
    if (start < 0) continue;
    sources.set(entry, source);
    const projected = byUnit.get(source.unit)?.filter(mark => {
      if (units[source.unit].raw === "table" && mark.line !== source.line) return false;
      const selected = mark.quote?.normalize("NFC");
      if (!selected) return true;
      const at = uniqueSpan(text, selected, true);
      return at >= 0 && at < start + quote.length && start < at + selected.length;
    });
    if (!projected?.length) continue;
    decorations.set(entry, projected);
    for (const mark of projected) seen.add(mark);
  }
  return { sources, marks: decorations, missing: marks.filter(mark => !seen.has(mark)) };
}

interface EvidenceControls {
  projection: Projection;
  opened: string | null;
  setOpened(id: string | null): void;
  // To the editor from cell `fact`, or from the case `run` plays.
  reveal(line: number, y: number, fact?: string, run?: EstudioCaseRun): void;
  // Quotes per element id under a ⚡ weak spot (`isWeak`).
  weak: ReadonlyMap<string, readonly string[]>;
  checks: ReadonlyMap<string, SheetVerificationCell> | undefined;
  seekSource(line: number): void;
  dragSource(event: DragEvent<HTMLButtonElement>, source: Source, text: string, quote: string): void;
  sendSource(button: HTMLButtonElement, source: Source, text: string, quote: string): void;
}
const Controls = createContext<EvidenceControls | null>(null);

function EvidenceList({ evidence, show, shortcut }: {
  evidence: readonly PersonalQuote[]; show(line: number, button: HTMLButtonElement): void; shortcut?: PersonalQuote;
}) {
  const { projection } = useContext(Controls)!;
  const entries = shortcut && shortcut !== evidence[0] ? [shortcut, ...evidence.filter(entry => entry !== shortcut)] : evidence;
  return <div className="fold-estudio-evidence" role="group" aria-label={t("Evidence")}>
    {entries.map((entry, index) => {
      const source = projection.sources.get(entry);
      return <div key={index}><q>{entry.quote}</q>
        {source ? <button type="button" title={`${t("Open in editor")} · Enter${shortcut && index === 0 ? " · ⇧↵" : ""}`} onClick={event => show(source.line, event.currentTarget)}>
          {t("Source · line {{line}}", { line: source.line })}{shortcut && index === 0 && <> <span aria-hidden="true">⇧↵</span></>}
        </button> : <small>{t("Source changed")}</small>}
      </div>;
    })}
  </div>;
}

function PublishedSources({ cells }: { cells: readonly SheetVerificationCell[] }) {
  const sources = useMemo(() => [...new Map(cells.flatMap(cell => cell.sources.map(source => [JSON.stringify(source), source] as const))).values()], [cells]);
  if (!sources.length) return null;
  return <details className="fold-estudio-sources">
    <summary>{t("Sources")} · {sources.length}</summary>
    <p>{t("Published sources reported by AI")}</p>
    <ol>{sources.map(({ pmid, doi, title, quote, retrieved }, index) => <li key={index}>
      <strong>{title}</strong>
      <p>{pmid && <a href={`https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmid)}/`} target="_blank" rel="noreferrer">PMID {pmid}</a>}
        {pmid && doi && " · "}{doi && <a href={`https://doi.org/${encodeURI(doi)}`} target="_blank" rel="noreferrer">DOI {doi}</a>}
        {retrieved && <> · <time dateTime={retrieved}>{retrieved}</time></>}</p>
      <q>{quote}</q>
    </li>)}</ol>
  </details>;
}

function Fact({ id, evidence, stars = 0, label, quote, run, children }: {
  id: string; evidence: readonly PersonalQuote[]; stars?: number; label?: string; quote?: string; run?: EstudioCaseRun; children: ReactNode;
}) {
  const { opened, setOpened, projection, reveal, weak, checks, seekSource, dragSource, sendSource } = useContext(Controls)!;
  const supported = checks?.get(id)?.supported ? t("AI reports support") : undefined;
  const forgot = evidence.some(entry => isWeak(weak, entry));
  const open = opened === id;
  const first = (quote && evidence.find(entry => entry.quote === quote && projection.sources.has(entry))) || evidence.find(entry => projection.sources.has(entry));
  const trigger = useRef<HTMLButtonElement>(null);
  const marks = new Set(evidence.flatMap(entry => projection.marks.get(entry) ?? []));
  function show(line: number) {
    if (trigger.current) reveal(line, trigger.current.getBoundingClientRect().top, id, run);
  }
  function excerpt(button: HTMLButtonElement) {
    const copy = button.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".fold-estudio-stars,.fold-estudio-weak,.fold-estudio-marks,.fold-estudio-supported").forEach(node => node.remove());
    return copy.textContent ?? "";
  }
  return <div className="fold-estudio-fact" onKeyDown={event => {
    if (event.key === "Escape" && open) { event.stopPropagation(); event.preventDefault(); setOpened(null); trigger.current?.focus(); }
    else if (event.key === "Enter" && event.shiftKey && event.target === trigger.current) {
      event.stopPropagation(); event.preventDefault(); if (first) show(projection.sources.get(first)!.line);
    }
  }}>
    <button ref={trigger} type="button" className="fold-estudio-trigger" data-fact={id}
      data-source-line={first && projection.sources.get(first)?.line} aria-label={label} aria-expanded={open}
      aria-keyshortcuts={first ? "D" : undefined}
      draggable={!!first} onDragStart={event => {
        const source = first && projection.sources.get(first);
        if (!source) { event.preventDefault(); return; }
        dragSource(event, source, excerpt(event.currentTarget), evidence.map(entry => entry.quote).join("\n"));
      }} onKeyDown={event => {
        if (!first || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (!["d", "D", "ContextMenu"].includes(event.key) && !(event.key === "F10" && event.shiftKey)) return;
        event.preventDefault(); event.stopPropagation();
        sendSource(event.currentTarget, projection.sources.get(first)!, excerpt(event.currentTarget), evidence.map(entry => entry.quote).join("\n"));
      }}
      aria-description={supported}
      title={`${evidence.map(entry => entry.quote).join("\n")} · Enter${first ? " · ⇧↵" : ""}`} onClick={() => {
        setOpened(open ? null : id);
        if (!open && first) seekSource(projection.sources.get(first)!.line);
      }}>
      {children}{stars > 0 && <span className="fold-estudio-stars" aria-label={t(stars === 2 ? "Classic" : "High yield")}>{"★".repeat(stars)}</span>}
      {supported && <span className="fold-estudio-supported" aria-hidden="true" title={supported}>✓</span>}
      {forgot && <span className="fold-estudio-weak" role="img" aria-label={t("Weak spot")}><Bolt /></span>}
      {marks.size > 0 && <span className="fold-estudio-marks">{[...marks].map(mark => <span key={mark.id}
        className="fold-estudio-mark" data-mark={mark.colour} role="img" aria-label={markKind(mark)} />)}</span>}
    </button>
    {open && <EvidenceList evidence={evidence} show={show} shortcut={first} />}
  </div>;
}

function Block({ heading, children, className = "" }: { heading: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`fold-estudio-block ${className}`}><h3>{heading}</h3>{children}</section>;
}

function CasePlayer({ graph, run, update }: {
  graph: EstudioCaseGraph; run: EstudioCaseRun; update(run: EstudioCaseRun | null): void;
}) {
  const { reveal } = useContext(Controls)!;
  const focus = useRef<HTMLHeadingElement>(null);
  const step = graph.steps.get(run.at)!;
  const choice = step.branches.find(branch => branch.to === run.choice);
  const outcome = choice && graph.steps.get(choice.to)!;
  const complete = !!outcome && !outcome.branches.length;
  useLayoutEffect(() => { focus.current?.focus(); }, [run]);

  return <section className="fold-estudio-case" aria-label={t("Interactive case")} onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault(); event.stopPropagation(); update(null);
  }}>
    <small className="fold-estudio-badge">{t("AI")} · {t("Study only")}</small>
    <h4 ref={focus} tabIndex={-1}>{t(complete ? "Case complete" : outcome ? "Case consequence" : "Choose the next step")}</h4>
    {choice && outcome ? <>
      {choice.label && <p>{t("Your choice: {{choice}}", { choice: choice.label })}</p>}
      <p className="fold-estudio-case-outcome">{outcome.node.text}</p>
      <h5>{t("Source feedback")}</h5>
      <EvidenceList evidence={outcome.node.evidence} show={(line, button) => reveal(line, button.getBoundingClientRect().top, undefined, run)} />
    </> : <>
      <Fact id={`run-${run.flow}-${step.node.id}`} evidence={step.node.evidence} run={run}>{step.node.text}</Fact>
      <div className="fold-estudio-case-choices" role="group" aria-label={t("Case choices")}>
        {step.branches.map(branch => <button key={branch.to} type="button" onClick={() => update({ ...run, choice: branch.to })}>
          {branch.label || t("Reveal next step")}
        </button>)}
      </div>
    </>}
    <div className="fold-estudio-card-actions">
      {outcome && !complete && <button type="button" onClick={() => update({ ...run, at: outcome.node.id, choice: undefined })}>{t("Continue case")}</button>}
      <button type="button" onClick={() => update({ ...run, at: graph.start, choice: undefined })}>{t("Restart case")}</button>
      <button type="button" onClick={() => update(null)}>{t("Close case")}</button>
    </div>
  </section>;
}

function Flow({ flow, index, available, run, update }: {
  flow: EstudioSheet["flujo"][number]; index: number; available: boolean; run: EstudioCaseRun | null;
  update(run: EstudioCaseRun | null): void;
}) {
  const { projection } = useContext(Controls)!;
  const graph = useMemo(() => available ? estudioCase(flow, entry => projection.sources.has(entry)) : null,
    [available, flow, projection.sources]);
  const start = useRef<HTMLButtonElement>(null), wasPlaying = useRef(false);
  const diagram = useRef<SVGSVGElement>(null), arrow = useId();
  const { routes, outgoing } = useMemo(() => {
    const positions = new Map(flow.nodes.map((node, at) => [node.id, at]));
    const routes = flow.edges.map(edge => ({ from: positions.get(edge.from)!, to: positions.get(edge.to)!, label: edge.label }));
    const outgoing = new Map<number, typeof routes>();
    for (const route of routes) {
      const list = outgoing.get(route.from);
      if (list) list.push(route); else outgoing.set(route.from, [route]);
    }
    return { routes, outgoing };
  }, [flow]);
  const playing = !!graph && run?.flow === index && run.version === graph.version;
  useLayoutEffect(() => {
    if (wasPlaying.current && !playing && !run) start.current?.focus();
    wasPlaying.current = playing;
  }, [playing, run]);
  useLayoutEffect(() => {
    const svg = diagram.current;
    if (!svg || !routes.length) return;
    const list = svg.previousElementSibling!;
    const steps = [...list.querySelectorAll<HTMLElement>(".fold-estudio-step .fold-estudio-trigger")];
    const links = svg.querySelectorAll<SVGPathElement>("path[data-edge]");
    const draw = () => {
      const bounds = svg.getBoundingClientRect();
      const centres = steps.map(step => {
        const { top, height } = step.getBoundingClientRect();
        return top - bounds.top + height / 2;
      });
      routes.forEach(({ from, to }, index) => {
        const x = bounds.width * (0.4 + 0.11 * (index % 5));
        const loop = from === to ? 4 : 0;
        links[index].setAttribute("d", `M 0 ${centres[from] - loop} H ${x} V ${centres[to] + loop} H 1`);
      });
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(list);
    for (const step of steps) observer.observe(step);
    return () => observer.disconnect();
  }, [routes, playing]);
  const heading = `${t("Flow")} · ${flow.title}`;
  if (playing) return <Block heading={heading}><CasePlayer graph={graph} run={run} update={update} /></Block>;

  return <Block heading={heading}>
    {graph && <div className="fold-estudio-card-actions">
      <button ref={start} type="button" onClick={() => update({ flow: index, version: graph.version, at: graph.start })}>{t("Start case")}</button>
    </div>}
    <div className="fold-estudio-diagram">
      <ol className="fold-estudio-flow">
        {flow.nodes.map((node, at) => <li key={node.id}>
          <div className="fold-estudio-step">
            <Fact id={`flow-${index}-node-${node.id}`} evidence={node.evidence}><span className="fold-estudio-node" aria-hidden="true">{at + 1}</span>{node.text}</Fact>
          </div>
          {outgoing.get(at)?.map(edge => {
            const to = flow.nodes[edge.to];
            return <Fact key={edge.to} id={`flow-${index}-edge-${at}-${edge.to}`} evidence={[...new Set([...node.evidence, ...to.evidence])]}
              label={`${node.text} → ${to.text}${edge.label ? ` · ${edge.label}` : ""}`}>
              <span className="fold-estudio-arrow"><span className="fold-estudio-node" aria-hidden="true">→ {edge.to + 1}</span>{edge.label}</span>
            </Fact>;
          })}
        </li>)}
      </ol>
      <svg ref={diagram} aria-hidden="true">
        <defs><marker id={arrow} viewBox="0 0 5 6" markerWidth="5" markerHeight="6" refX="5" refY="3" orient="auto">
          <path d="M0 0L5 3L0 6Z" fill="currentColor" />
        </marker></defs>
        {routes.map(({ from, to }) => <path key={`${from}-${to}`} data-edge={`${from}-${to}`} markerEnd={`url(#${arrow})`} />)}
      </svg>
    </div>
  </Block>;
}

const blockTitle = { mechanism: "Mechanism", dx: "Diagnosis", tx: "Treatment", monitoring: "Monitoring", pitfall: "Pitfalls", prognosis: "Prognosis" } as const;

export function FoldEstudio({ title, study, projection, saved, note, vault, canWrite, reason, openFull, reveal, personal, resumeCase, source, openPalace, seekSource, dragSource, sendSource }: {
  title: string; study: EstudioState; projection: Projection; saved: boolean; note: string; vault: string | null; canWrite: boolean;
  openFull(mark?: FoldMark): void; reveal(line: number, y: number, resume: EstudioCaseResume): void; resumeCase?: EstudioCaseResume;
  source?: { line: number };
  openPalace?(sheet: StudySnapshot, trigger: HTMLButtonElement): void;
  reason: string;
  // Tu pliegue: this reader's ⚡ weak spots and doubts, from local stores; the sheet never sees them.
  personal: Personal;
  seekSource: EvidenceControls["seekSource"]; dragSource: EvidenceControls["dragSource"]; sendSource: EvidenceControls["sendSource"];
}) {
  const [wide, setWide] = useState(false), [opened, setOpened] = useState<string | null>(null);
  const [caseRun, setCaseRun] = useState(resumeCase?.run ?? null);
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(() => new Set());
  const accepting = useRef(false), acceptedFrom = useRef<Element | null>(null);
  const [saving, setSaving] = useState(false), [cardError, setCardError] = useState("");
  const [undoCards, setUndoCards] = useState<typeof pending>([]);
  const undoButton = useRef<HTMLButtonElement>(null);
  const [exam, setExam] = useState<"cells" | "cases" | null>(null), [examIndex, setExamIndex] = useState(0), [markedOnly, setMarkedOnly] = useState(false);
  const [rescueId, setRescueId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const [grades, setGrades] = useState<ReadonlyMap<string, SrsGrade>>(() => new Map());
  const examButton = useRef<HTMLButtonElement>(null);
  const casesButton = useRef<HTMLButtonElement>(null);
  const verifyButton = useRef<HTMLButtonElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { pane.current?.focus({ preventScroll: true }); }, []);
  const { state, busy, error } = study, record = state?.fold, sheet = record?.estudio;
  const checked = sheet?.checks.lines ?? 0, total = checked + (sheet?.checks.dropped.length ?? 0);
  // Back from the editor: the pane at the same y and the cell that jumped focused (a playing case focuses its own step).
  const resume = useRef(resumeCase);
  useLayoutEffect(() => {
    const back = resume.current, root = pane.current;
    if (!back || !root) return;
    const trigger = back.fact === undefined ? undefined
      : [...root.querySelectorAll<HTMLElement>(".fold-estudio-trigger")].find(element => element.dataset.fact === back.fact);
    if (!trigger && !sheet) return;
    resume.current = undefined;
    root.scrollTop = back.scrollTop;
    if (!back.run) (trigger ?? root).focus({ preventScroll: true });
  });
  const linked = useRef<typeof source>(undefined);
  useLayoutEffect(() => {
    if (!source || source === linked.current || !sheet || !pane.current) return;
    linked.current = source;
    const trigger = pane.current.querySelector<HTMLButtonElement>(`[data-source-line="${source.line}"]`);
    if (!trigger) return;
    trigger.scrollIntoView({ block: "nearest" });
    trigger.focus({ preventScroll: true });
  }, [source, sheet]);
  const back: EvidenceControls["reveal"] = (line, y, fact, run) => reveal(line, y, { scrollTop: pane.current?.scrollTop ?? 0, fact, run });
  const check = study.verification;
  const checks = useMemo(() => check?.cells && new Map(check.cells.map(cell => [cell.id, cell])), [check?.cells]);
  const supported = check?.cells?.reduce((count, cell) => count + Number(cell.supported), 0) ?? 0;
  const claims = useMemo(() => sheet ? sheetNumberClaims(sheet) : new Map(), [sheet]);
  const done = state?.chunks.filter(chunk => chunk.state === "written").length ?? 0;
  const stale = !!state?.stale || !saved;
  const ready = saved && state?.route.ready;
  const api = window.desktop?.glass;
  const canAccept = !!(note && vault && api && canWrite && !stale && !busy);
  const drafts = useMemo(() => sheet?.cards.map(card => estudioCard(card, entry => projection.sources.get(entry))) ?? [], [sheet, projection]);
  const pending = [...new Map(drafts.flatMap(draft => draft && !accepted.has(draft.magnet) && !personal.carded.has(draft.magnet) ? [[draft.magnet, draft] as const] : [])).values()];
  const items = useMemo(() => sheet ? estudioExam(sheet, entry => projection.sources.has(entry), entry => projection.marks.has(entry),
    { value: t("Value"), consequence: t("Consequence") }) : [], [sheet, projection]);
  const cases = useMemo(() => sheet ? estudioCases(sheet, entry => projection.sources.has(entry), entry => projection.marks.has(entry)) : [], [sheet, projection]);
  const examItems = exam === "cases" ? cases : items;
  const weak = useMemo(() => weakElements(personal.spots), [personal.spots]);
  // A quiz miss offers itself as a card, through the same Accept as the sheet's cards.
  const proposals = useMemo(() => new Map(personal.spots.flatMap(spot => {
    const draft = spot.kind === "exam" ? estudioCard({ q: spot.cue, a: spot.answer, evidence: spot.evidence }, entry => projection.sources.get(entry)) : null;
    return draft ? [[spot.id, draft] as const] : [];
  })), [personal.spots, projection]);

  async function accept(cards: typeof pending) {
    if (!api || !canAccept || accepting.current) return;
    acceptedFrom.current = document.activeElement?.closest(".fold-estudio-card, .fold-estudio-cards") ?? null;
    accepting.current = true; setSaving(true); setCardError("");
    const added: string[] = [], reversible: typeof pending = [];
    try {
      for (const draft of cards) {
        const result = await api({ action: "srs-card", note, expectedVault: vault, ...draft, suspended: false });
        if (!result?.ok) throw new Error(t(result?.error || "Could not accept the card."));
        added.push(draft.magnet);
        if (result.value?.created || result.value?.resumed) reversible.push(draft);
      }
    } catch (failure) {
      setCardError(failure instanceof Error ? failure.message : t("Could not accept the card."));
    } finally {
      if (added.length) {
        if (reversible.length) setUndoCards(reversible);
        setAccepted(current => {
          const next = new Set(current);
          for (const magnet of added) next.add(magnet);
          return next;
        });
        window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      }
      accepting.current = false; setSaving(false);
    }
  }

  async function undoAccept() {
    if (!api || !canAccept || accepting.current) return;
    accepting.current = true; setSaving(true); setCardError("");
    const removed = new Set<string>();
    try {
      for (const draft of undoCards) {
        const result = await api({ action: "srs-card", note, expectedVault: vault, magnet: draft.magnet, suspended: true });
        if (!result?.ok) throw new Error(t(result?.error || "Could not accept the card."));
        removed.add(draft.magnet);
      }
    } catch (failure) {
      setCardError(failure instanceof Error ? failure.message : t("Could not accept the card."));
    } finally {
      if (removed.size) {
        setAccepted(current => new Set([...current].filter(magnet => !removed.has(magnet))));
        setUndoCards(current => current.filter(draft => !removed.has(draft.magnet)));
        window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      }
      accepting.current = false; setSaving(false);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) (undoButton.current ?? pane.current)?.focus({ preventScroll: true });
      });
    }
  }
  // Accept turns into Accepted (or comes back enabled after a failure): focus stays there, not on the page body.
  useLayoutEffect(() => {
    const card = acceptedFrom.current;
    if (saving) return;
    acceptedFrom.current = null;
    if (!document.activeElement || document.activeElement === document.body) {
      if (card?.isConnected) {
        const target = card.matches(".fold-estudio-card") ? card.lastElementChild : card.querySelector("h3");
        (target as HTMLElement | null)?.focus();
      } else undoButton.current?.focus();
    }
  }, [saving]);

  function startExam(mode: "cells" | "cases") {
    setExamIndex(0); setMarkedOnly(false); setRevealed(new Set()); setGrades(new Map()); setExam(mode);
  }
  return <div ref={pane} className="fold-estudio-pane" tabIndex={-1} role="region" aria-label={t("Estudio")} data-wide={wide || undefined}>
    <article className="fold-estudio-page">
      <Controls.Provider value={{ projection, opened, setOpened, reveal: back, weak, checks, seekSource, dragSource, sendSource }}>
        {record && <div className="fold-estudio-badge">{sheet && total
          ? t("AI · {{status}} {{checked}}/{{total}}", { status: sheet.checks.gapped || sheet.checks.long || sheet.checks.dropped.length ? "⚠" : "✓", checked, total })
          : t("AI")} · {record.meta.agent ?? t("Payload")} · {record.meta.model}</div>}
        <header className="fold-estudio-head">
          <h2>{title}</h2>
          <div className="fold-estudio-tools">
            {sheet?.checks.lines ? <button ref={verifyButton} type="button" disabled={stale || busy || !state?.sheetRevision || !!state.verificationUnavailable}
              aria-disabled={check?.busy || undefined} onClick={() => void study.verify()}>{t("Verify this sheet")}</button> : null}
            {items.length > 0 && <button ref={examButton} type="button" aria-haspopup="dialog" onClick={() => startExam("cells")}>{t("Quiz cells")}</button>}
            {cases.length > 0 && <button ref={casesButton} type="button" aria-haspopup="dialog" onClick={() => startExam("cases")}>{t("Practice cases")}</button>}
            <div className="fold-estudio-layout-tools">
              {openPalace && note && <button type="button" aria-haspopup="dialog" aria-label={t("Add to memory palace")} title={`${t("Add to memory palace")} · Enter`} disabled={busy || stale || !sheet?.checks.lines}
                onClick={event => {
                  if (!record || !sheet) return;
                  const text = estudioMarkdown(title, { estudio: sheet, meta: record.meta }, false,
                    { canvasLabel: key => key === "Never" ? t("Never", { context: "estudio" }) : t(key) });
                  openPalace({ file: note, text }, event.currentTarget);
                }}>{t("Memory palace")}</button>}
              <button type="button" aria-pressed={wide} onClick={() => setWide(!wide)}>{t("Wide")}</button>
            </div>
          </div>
          {sheet?.oneLiner && <div className="fold-estudio-lead"><Fact id="lead" evidence={sheet.oneLiner.evidence} stars={sheet.oneLiner.stars}>{sheet.oneLiner.text}</Fact></div>}
        </header>
        <div className="fold-estudio-state">
          {busy ? <><span role="status">{t("Writing · {{done}}/{{total}}", { done, total: state?.chunks.length ?? 0 })}</span>
            <button type="button" disabled={!state?.running} onClick={() => void study.cancel()}>{t("Cancel")}</button></>
            : ready && (!sheet || stale || error || !sheet.checks.lines) && <button type="button" onClick={() => void study.run()}>{t(error ? "Try again" : sheet && stale ? "Update study sheet" : "Write study sheet")}</button>}
          {stale && sheet && <small>{t("Some sections changed")}</small>}
          {!saved ? <small>{t("Save the note to write a study sheet")}</small> : state && !state.route.ready && <small>{reason}</small>}
          {error && <span role="alert">{error}</span>}
          {!busy && !error && !sheet?.checks.lines && <small>{t("No study facts yet")}</small>}
          {!!sheet?.checks.lines && state?.verificationUnavailable && <small>{state.verificationUnavailable}</small>}
          {!!sheet?.checks.lines && !state?.verificationUnavailable && state?.route.egress.destination && <small>
            {t("Sends numeric cells and their context to {{destination}}.", { destination: state.route.egress.destination })}
          </small>}
          {check?.busy && <>
            <span role="status">{t("Checking numbers against published sources…")}</span>
            <button type="button" onClick={() => { study.cancelVerification(); verifyButton.current?.focus(); }}>{t("Cancel check")}</button>
          </>}
          {check?.error && <span role="alert">{check.error}</span>}
          {projection.missing.length > 0 && <button type="button" onClick={() => openFull(projection.missing.find(mark => mark.line !== null))}>
            {t("Out of fold · {{n}}", { n: projection.missing.length })}</button>}
          {accepted.size > 0 && <small role="status">{t("Added to FSRS review · {{count}}", { count: accepted.size })}</small>}
          {undoCards.length > 0 && <button ref={undoButton} type="button" disabled={!canAccept || saving} onClick={() => void undoAccept()}>{t("Undo")}</button>}
          {cardError && <small role="alert">{cardError}</small>}
        </div>
        {personal.spots.length > 0 && <Block heading={<><Bolt />{t("Weak spots")}</>}><ul className="fold-estudio-weak-list">
          {personal.spots.map(spot => {
            const draft = proposals.get(spot.id), added = draft && (accepted.has(draft.magnet) || personal.carded.has(draft.magnet));
            return <li key={spot.id} className="fold-estudio-card">
              <Fact id={spot.id} evidence={spot.evidence}><strong>{spot.cue}</strong> → {spot.answer}</Fact>
              {/* Why it is ⚡, said plainly: review lapses or quiz misses, counted on this machine. */}
              <small>{spot.kind === "card" ? t("Forgot {{count}} times in review", { count: spot.weight })
                : t("Missed {{count}} times in the quiz", { count: spot.misses })}</small>
              {personal.leeches.has(spot.id) && <button type="button" disabled={!canAccept || saving}
                onClick={() => setRescueId(spot.id.slice("card:".length))}>{t("Rescue card")}</button>}
              {draft && (added ? <small tabIndex={-1}>{t("Accepted")}</small> : <button type="button" disabled={!canAccept || saving}
                aria-label={t("Accept card: {{question}}", { question: spot.cue })} onClick={() => void accept([draft])}>{t("Accept")}</button>)}
            </li>;
          })}
        </ul></Block>}
        {personal.doubts.length > 0 && <Block heading={`? ${t("Doubts")}`}><ul className="fold-estudio-dudas">
          {personal.doubts.map(doubt => <li key={doubt.id}>
            {doubt.evidence.length
              ? <Fact id={`doubt-${doubt.id}`} evidence={doubt.evidence}>{doubt.evidence[0].quote}</Fact>
              : <small>{t("Source changed")}</small>}
            {doubt.text && <p className="fold-estudio-duda-own"><span>{t("Your words")}:</span> {doubt.text}</p>}
          </li>)}
        </ul></Block>}
        {sheet && <>
          <div className="fold-estudio-grid">
              {sheet.caso.length > 0 && <Block heading={t("Typical case")}><ul>{sheet.caso.map((item, index) => <li key={index}>
                <Fact id={`case-${index}`} evidence={item.evidence} stars={item.stars}><strong>{item.entity}:</strong> {item.text}</Fact>
              </li>)}</ul></Block>}
              {sheet.flujo.map((flow, index) => <Flow key={index} flow={flow} index={index} available={!stale && !busy} run={caseRun}
                update={run => { setOpened(null); setCaseRun(run); }} />)}
              {sheet.nunca.length > 0 && <div className="fold-estudio-warning"><Block heading={`⚠ ${t("Never", { context: "estudio" })}`}><ul>{sheet.nunca.map((item, index) => <li key={index}>
                <Fact id={`never-${index}`} evidence={item.evidence} stars={item.stars}><strong>{item.text}</strong>{item.why && <> · {item.why}</>}</Fact>
              </li>)}</ul></Block></div>}
              {sheet.bloques.map((block, index) => <Block key={index} heading={t(blockTitle[block.kind])}><ul>{block.bullets.map((item, at) => <li key={at}>
                <Fact id={`block-${index}-${at}`} evidence={item.evidence} stars={item.stars}>{item.text}</Fact>
              </li>)}</ul></Block>)}
              {sheet.vs.map((table, index) => <Block key={index} heading={t("{{title}} (vs)", { title: table.title })}><div className="fold-estudio-table"><table aria-label={table.title}>
                <thead><tr><th scope="col">{t("Name")}</th>
                  {table.columns.map((column, at) => <th key={at} scope="col">{column}</th>)}</tr></thead>
                <tbody>{table.rows.map((row, at) => <tr key={at}>
                  <th scope="row"><Fact id={`vs-${index}-${at}-label`} evidence={row.cells.flatMap(cell => cell.evidence)} quote={row.label} stars={row.stars}>{row.label}</Fact></th>
                  {row.cells.map((cell, col) => <td key={col}><Fact id={`vs-${index}-${at}-${col}`} evidence={cell.evidence} quote={cell.text}>{cell.text}</Fact></td>)}
                </tr>)}</tbody>
              </table></div></Block>)}
              {sheet.numeros.length > 0 && <Block heading={t("Numbers")}><div className="fold-estudio-table"><table aria-label={t("Numbers")}>
                <thead><tr><th scope="col">{t("Label")}</th><th scope="col">{t("Value")}</th><th scope="col">{t("Consequence")}</th></tr></thead>
                <tbody>{sheet.numeros.map((item, index) => {
                  const value = [item.value, item.unit].filter(Boolean).join(" ");
                  return <tr key={index}><th scope="row"><Fact id={`number-${index}-label`} evidence={item.evidence} stars={item.stars}>{item.label}</Fact></th>
                    <td className="fold-estudio-value"><Fact id={`number-${index}-value`} evidence={item.evidence}>{item.decisive ? <mark>{value}</mark> : value}</Fact></td>
                    <td><Fact id={`number-${index}-effect`} evidence={item.evidence}>{item.consequence}</Fact></td></tr>;
                })}</tbody>
              </table></div></Block>}
              {sheet.mnemonics.map((item, index) => <Block key={index} heading={`${t("Mnemonic")} · ${item.label}: ${item.word}`}><ul>
                {item.items.map((part, at) => <li key={at}><Fact id={`mnemonic-${index}-${at}`} evidence={part.evidence}><strong>{part.letter}</strong> → {part.text}</Fact></li>)}
              </ul></Block>)}
          {sheet.buzzwords.length > 0 && <Block heading={t("Buzzwords")}><ul>{sheet.buzzwords.map((item, index) => <li key={index}>
            <Fact id={`buzz-${index}`} evidence={item.evidence}><strong>{item.term}</strong> → {item.concept}</Fact>
          </li>)}</ul></Block>}
          {(sheet.gaps.length > 0 || sheet.checks.dropped.length > 0) && <Block heading={t("Source gaps")}><ul>
            {sheet.gaps.map((item, index) => <li key={`gap-${index}`}><Fact id={`gap-${index}`} evidence={item.evidence}>{item.text}</Fact></li>)}
            {sheet.checks.dropped.map((item, index) => <li key={`dropped-${index}`}><Fact id={`dropped-${index}`} evidence={item.evidence}>{t("Not shown by checks")}</Fact></li>)}
          </ul></Block>}
          {sheet.cards.length > 0 && <section className="fold-estudio-block fold-estudio-cards">
            <h3 tabIndex={-1}>{t("Study cards")} ({sheet.cards.length})</h3>
            <div className="fold-estudio-card-actions">
              {pending.length > 0 && <button type="button" disabled={!canAccept || saving} onClick={() => void accept(pending)}>
                {t("Accept all {{count}}", { count: pending.length })}</button>}
            </div>
            <ul>{sheet.cards.map((card, index) => {
              const draft = drafts[index], added = draft && (accepted.has(draft.magnet) || personal.carded.has(draft.magnet));
              return <li key={index} className="fold-estudio-card">
                <Fact id={`card-${index}`} evidence={card.evidence}><strong>{card.q}</strong> → {card.a}</Fact>
                {added ? <small tabIndex={-1}>{t("Accepted")}</small> : <button type="button" disabled={!canAccept || saving || !draft}
                  aria-label={t("Accept card: {{question}}", { question: card.q })}
                  onClick={() => { if (draft) void accept([draft]); }}>{t("Accept")}</button>}
              </li>;
            })}</ul>
          </section>}
          </div>
        </>}
        {check?.cells && <details className="fold-estudio-verify">
          <summary>{t("Verification details")} · {check.cells.length
            ? t("AI source check: {{supported}} supported · {{unverified}} unverified", { supported, unverified: check.cells.length - supported })
            : t("No numeric claims to check")}</summary>
          <ul>{check.cells.map(cell => <li key={cell.id}>
            <span>{claims.get(cell.id)?.text ?? cell.id}</span>{" · "}
            <strong data-supported={cell.supported}>{t(cell.supported ? "AI reports support" : "Unverified")}</strong>
          </li>)}</ul>
        </details>}
        {check?.cells && <PublishedSources cells={check.cells} />}
      </Controls.Provider>
    </article>
    {rescueId && <LeechRescue id={rescueId} close={() => setRescueId(null)} />}
    {exam && <ExamPanel items={examItems} revealed={revealed} index={examIndex} markedOnly={markedOnly} cellGrades={grades} caseMode={exam === "cases"}
      onIndex={setExamIndex} onReveal={id => setRevealed(current => new Set(current).add(id))}
      onMarkedOnly={value => { setMarkedOnly(value); setExamIndex(0); }}
      onGrade={(grade, item) => {
        if (exam === "cells") setGrades(current => new Map(current).set(item.id, grade));
        const asked = examItems.find(entry => entry.id === item.id);
        if (asked) personal.grade({
          cue: asked.kind === "case" ? `${asked.cue} · ${asked.clue}` : asked.cue,
          answer: asked.answer, evidence: asked.evidence.map(({ elementId, quote }) => ({ elementId, quote })),
        }, grade);
      }}
      onClose={() => {
        setExam(null);
        const trigger = exam === "cases" ? casesButton : examButton;
        requestAnimationFrame(() => (trigger.current ?? pane.current)?.focus());
      }} />}
  </div>;
}
