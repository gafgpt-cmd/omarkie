import { RenderedHtml } from "./RenderedHtml";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, BookMarked, Calculator, Check, ChevronDown, CircleHelp, ExternalLink, FoldVertical, GitBranch, ListChecks, Sparkles, Trash2 } from "lucide-react";
import { findIdentifiers } from "../../shared/bubble-context.mjs";
import { cardDefaults, cardTitle, foldLineIsEvidence, noteHeadings, type CardKind } from "../../shared/glass-cards.mjs";
import { anchorOf } from "../glass/glass-model";
import { captureAnchor, type GlassBlock } from "../glass/anchor-map";
import { newCardId, cardBlock, cardMaxWidth, cardMinWidth, type GlassCard } from "../glass/card-model";
import { vaultFiles, vaultNotes } from "../editor/embeds";
import { assertCalcDefinition, CalcError, calcLimits, normalizeCalcInputs, type CalcInput } from "../../shared/calc-model.mjs";
import { flowOutline, parseFlowOutline } from "../../shared/flow-model.mjs";
import srsLimits from "../../shared/srs-card-limits.json";
import { heldText, holdText, OverLimit, useHeld } from "./GlassHeld";
import { CalcCardBody, FlowCardBody, type CalcValues } from "./GlassLiveCard";
import { renderPayload } from "./payload-controls";
import { Dialog } from "./Dialog";
import type { LiveTutor } from "./tutor-live";
import { t } from "../i18n";
import { stopLabel } from "./fold/stops";
import MoveToLayer from "./MoveToLayer";

interface Place { x: number; y: number; width: number }
interface StaticState { status: "ok" | "empty" | "section-missing" | "missing" | "invalid" | "error"; markdown?: string; target?: string | null; section?: string | null; message?: string }

const kindLabel = (kind: CardKind) => kind === "ai" ? t("AI") : kind === "menu" ? t("Menu")
  : kind === "calc" ? t("Calculator") : kind === "flow" ? t("Decision flow") : kind === "fold" ? t("Fold line")
  : kind === "prompt" ? t("Review prompt") : t("Section");
const KindIcon = ({ kind, size = 14 }: { kind: CardKind; size?: number }) =>
  kind === "ai" ? <Sparkles size={size} aria-hidden="true" /> : kind === "menu" ? <ListChecks size={size} aria-hidden="true" />
  : kind === "calc" ? <Calculator size={size} aria-hidden="true" /> : kind === "flow" ? <GitBranch size={size} aria-hidden="true" />
  : kind === "fold" ? <FoldVertical size={size} aria-hidden="true" />
  : kind === "prompt" ? <CircleHelp size={size} aria-hidden="true" />
  : <BookMarked size={size} aria-hidden="true" />;

function brokenText(state: StaticState) {
  if (state.status === "missing") return t("Note not found: {{name}}", { name: state.target });
  if (state.status === "section-missing") return t("Section not found: {{name}}", { name: state.section });
  if (state.status === "invalid") return t("This link is not a note or section link.");
  if (state.status === "empty") return t("That section is empty.");
  if (state.status === "error") return state.message || t("The linked note could not be read.");
  return "";
}

// G9: a card is a pill on the glass; unfolding stays on the glass and never reflows the page.
// The pill is the card's handle: drag it anywhere, click it to open. A free card sits where it was put.
// The wrapper stays mounted across fold/unfold, so keyboard focus survives; the body's state only exists while open.
function GlassCardView({ card, place, note, vault, live, fresh, locked, onToggle, onCached, onDelete, onMerge, onMark, onAccept, onLayer, onTitle, onMove, onResize }: {
  card: GlassCard; place: Place; note: string; vault?: string | null; live?: LiveTutor; fresh?: boolean; locked?: boolean;
  onToggle(): void; onCached(answer: string, answerAt: string): Promise<unknown>; onDelete(): void; onMerge(): void; onMark(marked: boolean): void; onAccept(): void; onLayer(layer: string): void;
  onTitle(title: string): void; onMove(left: number, top: number): void; onResize(width: number): void;
}) {
  // Inputs stay in the session, not the journal; folding the card must not wipe what was typed.
  const [calcValues, setCalcValues] = useState<CalcValues>({});
  const wrapper = useRef<HTMLDivElement>(null);
  const press = useRef<{ pointer: number; x: number; y: number; moved: boolean }>(undefined);
  const dragged = useRef(false);
  // A card made without a title is named the way a reload names it (an AI card by its question).
  const title = cardTitle(card);
  // Opening a card clears the page element selection, as a comment bubble does, so its pill never covers the card.
  const toggle = () => {
    if (card.folded) window.dispatchEvent(new CustomEvent("omarkie:element-dismiss"));
    onToggle();
  };
  const drop = (left: number, top: number) => {
    const element = wrapper.current;
    if (element) { element.style.left = `${left}px`; element.style.top = `${top}px`; }
    onMove(left, top);
  };
  const grab = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || locked) return;
    press.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = press.current, element = wrapper.current;
    if (!start || start.pointer !== event.pointerId || !element) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    start.moved = true;
    element.classList.add("is-lifting");
    element.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  };
  const release = (event: React.PointerEvent<HTMLButtonElement>, cancel = false) => {
    const start = press.current, element = wrapper.current;
    if (!start || start.pointer !== event.pointerId) return;
    press.current = undefined;
    if (!start.moved || !element) return;
    element.classList.remove("is-lifting");
    element.style.removeProperty("transform");
    if (cancel) return;
    dragged.current = true;
    drop(place.x + event.clientX - start.x, place.y + event.clientY - start.y);
  };
  return <div className="glass-card" ref={wrapper} data-card={card.id} data-card-kind={card.card} data-card-layer="ai-cards" data-glass-layer="cards"
    data-folded={card.folded || undefined} data-free={card.free || undefined} data-compact={place.width === 24 || undefined}
    style={{ left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px` }}
    tabIndex={0} role="group" aria-label={t("{{kind}} card: {{title}}", { kind: kindLabel(card.card), title })}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement, typing = !!target.closest("input, textarea, select, [contenteditable='true']");
      // Folding removes the body; focus inside it goes back to the pill that opened it.
      if (event.key === "Escape" && !card.folded) {
        event.preventDefault(); event.stopPropagation();
        if (target !== event.currentTarget) event.currentTarget.querySelector<HTMLElement>("[data-card-pill]")?.focus();
        onToggle(); return;
      }
      if (!typing && (event.key === "f" || event.key === "F")) { event.preventDefault(); toggle(); return; }
      if (event.target !== event.currentTarget) return;
      const step = event.shiftKey ? 32 : 8, arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (arrows[event.key] && !locked) { event.preventDefault(); drop(place.x + arrows[event.key][0], place.y + arrows[event.key][1]); }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); }
      else if (!typing && (event.key === "Delete" || event.key === "Backspace")) { event.preventDefault(); onDelete(); }
    }}>
    <button type="button" className="glass-card-pill" data-card-pill aria-expanded={!card.folded}
      title={locked ? `${title} · ${kindLabel(card.card)}` : t("{{title}} · {{kind}}. Click to open, drag to move.", { title, kind: kindLabel(card.card) })}
      aria-label={`${title} · ${kindLabel(card.card)}`}
      onPointerDown={grab} onPointerMove={drag} onPointerUp={event => release(event)} onPointerCancel={event => release(event, true)}
      onClick={() => { if (dragged.current) { dragged.current = false; return; } toggle(); }}>
      <KindIcon kind={card.card} />
      <span className="glass-card-title">{title}</span>
      <small className="glass-card-kind">{kindLabel(card.card)}</small>
      {card.marked && <span className="glass-card-marked" data-card-marked aria-label={t("Marked for exam")}>★</span>}
      {card.proposed && <small className="glass-card-proposal-badge" data-card-proposal-badge>{t("Proposal")}</small>}
      <ChevronDown size={12} className="glass-card-chevron" aria-hidden="true" />
    </button>
    {!card.folded && <CardBody card={card} note={note} vault={vault} live={live} fresh={fresh} onCached={onCached} onDelete={onDelete} onMerge={onMerge} onMark={onMark}
      onAccept={onAccept} onLayer={onLayer} onTitle={onTitle} calcValues={calcValues} onCalcChange={setCalcValues} />}
    {!card.folded && card.free && !locked && <ResizeGrip width={place.width} onResize={onResize} />}
  </div>;
}

// Card callbacks only close over the card id, so a fold or cache patch must not re-render the other pills.
export default memo(GlassCardView, (previous, next) =>
  previous.card === next.card && previous.note === next.note && previous.vault === next.vault && previous.live === next.live
  && previous.fresh === next.fresh && previous.locked === next.locked
  && previous.place.x === next.place.x && previous.place.y === next.place.y && previous.place.width === next.place.width);

// The right edge of an open free card: drag to make it wider or narrower.
function ResizeGrip({ width, onResize }: { width: number; onResize(width: number): void }) {
  const press = useRef<{ pointer: number; x: number }>(undefined);
  const clamp = (value: number) => Math.round(Math.max(cardMinWidth, Math.min(cardMaxWidth, value)));
  return <span className="glass-card-grip" data-card-grip role="separator" aria-orientation="vertical" title={t("Drag to resize the card")}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      press.current = { pointer: event.pointerId, x: event.clientX };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const card = event.currentTarget.parentElement;
      if (press.current?.pointer !== event.pointerId || !card) return;
      card.style.width = `${clamp(width + event.clientX - press.current.x)}px`;
    }}
    onPointerUp={event => {
      const start = press.current;
      press.current = undefined;
      if (start?.pointer !== event.pointerId) return;
      const next = clamp(width + event.clientX - start.x);
      if (next !== width) onResize(next);
    }}
    onPointerCancel={event => { press.current = undefined; const card = event.currentTarget.parentElement; if (card) card.style.width = `${width}px`; }} />;
}

// The card's name, typed over in place; Enter or leaving the field keeps it, Escape puts the old one back.
// The title reads as wrapped text; a click (or a new card) turns it into a field.
function TitleField({ id, title, named, fresh, onTitle }: { id: string; title: string; named: string; fresh?: boolean; onTitle(title: string): void }) {
  const held = `title-${id}`, limit = cardDefaults.titleLimit;
  const [draft, setDraft] = useState(() => heldText(held) ?? title);
  const [editing, setEditing] = useState(() => !!fresh || heldText(held) !== null);
  useEffect(() => { holdText(held, draft.length > limit ? draft : null); }, [held, draft, limit]);
  const field = useRef<HTMLInputElement>(null);
  const kept = useRef(false);
  // A new title from outside (undo, redo) or a card turned fresh resets the field during render.
  const [seen, setSeen] = useState({ title, fresh });
  if (seen.title !== title || seen.fresh !== fresh) {
    setSeen({ title, fresh });
    if (seen.title !== title) setDraft(title);
    if (fresh && !seen.fresh) setEditing(true);
  }
  useEffect(() => { if (editing) { field.current?.focus(); field.current?.select(); } }, [editing]);
  if (!editing) return <button type="button" className="glass-card-title-text" data-card-title-show data-empty={!draft && !named || undefined}
    title={t("Card title: click to rename")} onClick={() => setEditing(true)}>{draft || named || t("Name this card")}</button>;
  const done = (value: string) => { if (value.length > limit) return; onTitle(value); setEditing(false); };
  return <><input ref={field} className="glass-card-title-edit" data-card-title-edit value={draft}
    aria-label={t("Card title")} title={t("Card title: type to rename")} placeholder={named || t("Name this card")}
    onChange={event => setDraft(event.target.value)}
    onFocus={() => { kept.current = false; }}
    onBlur={() => { if (!kept.current) done(draft.trim()); }}
    onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); kept.current = draft.trim().length <= limit; done(draft.trim()); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); kept.current = true; setDraft(title); done(title); }
    }} />
    <OverLimit text={draft} limit={limit} /></>;
}

function CardBody({ card, note, vault, live, fresh, onCached, onDelete, onMerge, onMark, onAccept, onLayer, onTitle, calcValues, onCalcChange }: {
  card: GlassCard; note: string; vault?: string | null; live?: LiveTutor; fresh?: boolean; onCached(answer: string, answerAt: string): Promise<unknown>; onDelete(): void; onMerge(): void; onMark(marked: boolean): void;
  onAccept(): void; onLayer(layer: string): void; onTitle(title: string): void; calcValues: CalcValues; onCalcChange(values: CalcValues): void;
}) {
  const [staticState, setStaticState] = useState<StaticState>({ status: "ok" });
  const [choice, setChoice] = useState<number>();
  const [asking, setAsking] = useState(false), [error, setError] = useState(""), [page, setPage] = useState("");
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const block = cardBlock(card);
  const flags = useMemo(() => card.card === "ai" ? findIdentifiers(`${card.question}\n${block?.block ?? ""}`, { limit: 6 }) : [], [card.card, card.question, block?.block]);
  const blocked = flags.filter(flag => !confirmed.has(flag.signature));
  const mounted = useRef(true);
  const panel = useRef<HTMLElement>(null);
  // Keep the whole card in the window: slide it up over the pill when it would run under the toolbar.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const fit = () => {
      const tray = document.querySelector<HTMLElement>("[data-glass-tray]")?.getBoundingClientRect();
      const limit = Math.min(window.innerHeight - 12, tray ? tray.top - 8 : window.innerHeight - 72);
      const wrapper = element.parentElement!, box = wrapper.getBoundingClientRect(), top = box.top;
      // A free card opens under its pill, or over it when the window has no room below; never over the pill itself.
      if (wrapper.dataset.free) {
        const pill = wrapper.querySelector<HTMLElement>("[data-card-pill]")?.offsetHeight ?? 0;
        const below = limit - (top + pill + 4), above = top - 12;
        const down = below >= Math.min(220, element.scrollHeight) || below >= above;
        element.style.maxHeight = `${Math.max(48, down ? below : above)}px`;
        element.style.top = down ? `${pill + 4}px` : `${-Math.min(element.offsetHeight, above) - 4}px`;
        const width = element.offsetWidth;
        const shift = Math.max(8 - box.left, Math.min(0, window.innerWidth - 12 - box.left - width));
        element.style.left = `${shift}px`;
        const grip = wrapper.querySelector<HTMLElement>("[data-card-grip]");
        if (grip) { grip.style.transform = `translateX(${shift}px)`; grip.style.top = element.style.top; }
        return;
      }
      element.style.maxHeight = `${Math.max(48, limit - 8)}px`;
      const height = element.offsetHeight;
      element.style.top = `${Math.max(8, Math.min(top, limit - height)) - top}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    const tray = document.querySelector<HTMLElement>("[data-glass-tray]");
    if (tray) observer.observe(tray);
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", fit); window.removeEventListener("scroll", fit, true); };
  }, [card.id, card.card]);
  useEffect(() => () => { mounted.current = false; }, []);

  const resolve = useCallback(async () => {
    const api = window.desktop?.glass;
    if (!api || !note) return;
    return api({ action: "card", mode: "resolve", note, ...(vault ? { vault } : {}), magnet: card.id }).then((reply: { ok?: boolean; value?: unknown; error?: string } | null) => {
      if (!reply?.ok) { if (mounted.current) setStaticState({ status: "error", message: reply?.error ?? "" }); return; }
      const value = reply.value as StaticState;
      if (!mounted.current) return;
      setStaticState(previous => previous.markdown === value.markdown && previous.status === value.status
        && previous.target === value.target && previous.section === value.section ? previous : value);
    }).catch((failure: unknown) => {
      if (mounted.current) setStaticState({ status: "error", message: failure instanceof Error ? failure.message : String(failure) });
    });
  }, [card.id, note, vault]);

  // The source section can change in another app; an open static card asks again on focus and on a slow timer.
  useEffect(() => {
    if (card.card !== "static") return;
    void resolve();
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void resolve(); }, 1500);
    const focus = () => void resolve();
    window.addEventListener("focus", focus);
    return () => { clearInterval(timer); window.removeEventListener("focus", focus); };
  }, [card.card, resolve]);

  async function ask() {
    if (!live || asking || !card.question.trim() || blocked.length) return;
    setAsking(true); setError("");
    const reply = await live.send({ anchor: { block: block?.block ?? "", quote: (block?.block ?? "").slice(0, 240),
      line: block?.line ?? 0, headings: block?.headings ?? [] }, verb: "answer", context: undefined }, card.question, "bubble");
    if (!mounted.current) return;
    if (reply) {
      await onCached(reply.body, new Date().toISOString());
      if (!mounted.current) return;
    } else setError(t("No agent replied. The cached answer stays."));
    setAsking(false);
  }

  async function openPage() {
    const api = window.desktop?.glass;
    if (!api || !note) return;
    setError("");
    try {
      const reply = await api({ action: "card", mode: "page", note, ...(vault ? { vault } : {}), magnet: card.id });
      if (!reply?.ok) { setError(reply?.error ?? t("Could not write the page.")); return; }
      const value = reply.value as { path?: string };
      setPage(value.path ?? "");
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  }

  const answer = card.answer.trim();
  const title = cardTitle(card);
  const heading = card.card === "fold" && title === cardTitle({ card: "fold", question: card.question })
    ? kindLabel(card.card) : title;
  return <section className="glass-card-panel" data-card-panel ref={panel}>
    <header className="glass-card-head">
      {card.card === "fold" || card.card === "prompt"
        ? <span className="glass-card-heading"><KindIcon kind={card.card} size={13} />{heading}</span>
        : <span className="glass-card-heading"><KindIcon kind={card.card} size={13} /><TitleField id={card.id} title={card.title} named={title} fresh={fresh} onTitle={onTitle} /></span>}
      <div className="glass-card-actions">
        <button type="button" data-card-mark aria-label={t("Mark for exam")} title={card.marked ? t("Marked for exam") : t("Mark for exam")}
          aria-pressed={card.marked} onClick={() => onMark(!card.marked)}>★</button>
        <button type="button" data-card-open-page title={t("Open as its own note")} onClick={() => void openPage()}>
          <ExternalLink size={13} aria-hidden="true" /><span>{t("Open as page")}</span>
        </button>
        {card.card !== "calc" && card.card !== "flow" && card.card !== "fold"
          && <button type="button" data-card-merge={card.id} aria-label={t("Merge down into the page")} title={t("Merge down into the page")} onClick={onMerge}>
            <ArrowDownToLine size={13} aria-hidden="true" />
          </button>}
        <MoveToLayer magnet={card.id} home="cards" onMove={onLayer} />
        <button type="button" data-card-delete aria-label={t("Move card to trash")} title={t("Move to trash")} onClick={onDelete}>
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </div>
    </header>
    {card.proposed && <section className="glass-card-proposal" data-card-proposal>
      <p><strong>{t("Proposed by an agent")}</strong> {t("Review the formula and citation, then accept.")}</p>
      <div className="glass-card-proposal-actions">
        <button type="button" className="glass-card-accept" data-card-accept onClick={onAccept}><Check size={12} aria-hidden="true" />{t("Accept")}</button>
        <button type="button" data-card-dismiss onClick={onDelete}>{t("Dismiss")}</button>
      </div>
    </section>}
    {card.card === "calc" && (card.proposed
      ? <LivePreview card={card} />
      : <CalcCardBody card={card} values={calcValues} onChange={onCalcChange} />)}
    {card.card === "flow" && (card.proposed
      ? <LivePreview card={card} />
      : <FlowCardBody card={card} />)}
    {card.card === "static" && <>
      <p className="glass-card-source" data-card-source title={card.link || undefined}>
        {card.link ? card.link.replace(/^\[\[|\]\]$/g, "").replace(/^#/, "").replace(/#/g, " › ") : t("No link")}</p>
      {staticState.status === "ok"
        ? <RenderedHtml className="payload-result" data-card-content html={renderPayload(staticState.markdown ?? "")} />
        : <p className="glass-card-broken" role="status" data-card-broken>{brokenText(staticState)}</p>}
    </>}
    {card.card === "fold" && <>
      {!foldLineIsEvidence(card) && <p className="glass-card-fold-line" data-card-fold-line>{card.question}</p>}
      <p className="glass-card-source" data-card-source>
        {card.stop && <span className="glass-card-stop">{card.stop === "estudio" ? t("Estudio") : stopLabel(card.stop)}</span>}
        {t("Evidence")}{card.link ? ` · ${card.link}` : ""}
      </p>
      <RenderedHtml as="blockquote" className="payload-result glass-card-evidence" data-card-evidence html={renderPayload(card.answer)} />
    </>}
    {card.card === "ai" && <>
      <p className="glass-card-question" data-card-question>{card.question}</p>
      {answer
        ? <RenderedHtml className="payload-result" data-card-answer html={renderPayload(card.answer)} />
        : <p className="glass-card-empty" data-card-empty>{t("No cached answer yet.")}</p>}
      {flags.length > 0 && <div className="glass-card-flags" role="alert">
        <p>{t("Identifiers found; confirm before sending")}:</p>
        <ul>{flags.map(flag => <li key={flag.signature}>
          <code title={flag.value}>{flag.value}</code>
          <label><input type="checkbox" checked={confirmed.has(flag.signature)} onChange={event => setConfirmed(values => {
            const next = new Set(values);
            if (event.target.checked) next.add(flag.signature); else next.delete(flag.signature);
            return next;
          })} />{t("Not identifying")}</label>
        </li>)}</ul>
      </div>}
      <div className="glass-card-foot">
        <button type="button" className="glass-card-ask" data-card-ask disabled={!live || asking || blocked.length > 0 || !card.question.trim()}
          onClick={() => void ask()}>{asking ? t("Waiting for the agent…") : answer ? t("Regenerate") : t("Ask Tutor")}</button>
        <span className="glass-card-cache" data-card-cache>{live ? t("Cached after one ask") : t("Tutor offline: the cached answer stays")}</span>
      </div>
    </>}
    {card.card === "menu" && <div className="glass-card-menu" data-card-menu>
      {card.choices.map((item, index) => <div key={`${item.label}:${index}`} className="glass-card-choice" data-card-choice={index}>
        <button type="button" aria-expanded={choice === index} onClick={() => setChoice(current => current === index ? undefined : index)}>
          <span>{item.label}</span><ChevronDown size={12} aria-hidden="true" />
        </button>
        {choice === index && <RenderedHtml className="payload-result" data-card-choice-body html={renderPayload(item.body || item.label)} />}
      </div>)}
    </div>}
    {page && <p className="glass-card-page" role="status" data-card-page>{t("Saved as {{path}}", { path: page })}</p>}
    {error && <p className="glass-card-error" role="alert">{error}</p>}
  </section>;
}

// A proposal shows what would go live, but nothing evaluates until the person accepts.
function LivePreview({ card }: { card: GlassCard }) {
  return <div className="glass-card-preview" data-card-preview>
    {card.card === "calc" && <>
      <p className="glass-card-formula" data-card-formula><span>{t("Formula")}</span> <code>{card.formula}</code> → <strong>{card.unit}</strong></p>
      <ul className="glass-card-preview-inputs">{card.inputs.map(input => <li key={input.key}>{input.label || input.key} ({input.unit})</li>)}</ul>
    </>}
    {card.card === "flow" && card.flow && <pre className="glass-card-flow-outline" data-card-flow-outline>{flowOutline(card.flow).join("\n")}</pre>}
    <p className="glass-card-citation" data-card-citation><span>{t("Citation")}</span> {card.citation}</p>
  </div>;
}

// Input lines: key | label | unit | min | max; empty range cells mean no bound.
function parseCalcInputLines(source: string): CalcInput[] {
  return source.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((line, index) => {
    const parts = line.split("|").map(part => part.trim());
    if (parts.length !== 5) throw new Error(`Input line ${index + 1}: use key | label | unit | min | max.`);
    const [key, label, unit, min, max] = parts;
    return { key, label, unit, min: min === "" ? null : Number(min), max: max === "" ? null : Number(max) };
  });
}

type LinkOption = { link: string; label: string; detail: string; note?: string };
const noteName = (relative: string) => relative.replace(/\.md$/i, "");

// Picks what a section card shows: a heading in this note, another note, or a heading inside it.
// Plain labels first; the raw [[link]] stays under "Link text" for people who want to type it.
function LinkPicker({ note, markdown, link, setLink }: { note: string; markdown(): string; link: string; setLink(link: string): void }) {
  const [query, setQuery] = useState("");
  const [browse, setBrowse] = useState<{ relative: string; headings: string[] }>();
  const [active, setActive] = useState(0);
  const here = useMemo(() => noteHeadings(markdown()).map(({ text }) => text), [markdown]);
  const files = useMemo(() => vaultFiles().map(file => file.relative)
    .filter(relative => /\.md$/i.test(relative) && relative !== note).sort((a, b) => a.localeCompare(b)), [note]);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (value: string) => words.every(word => value.toLowerCase().includes(word));
  const options: LinkOption[] = browse
    ? [{ link: `[[${noteName(browse.relative)}]]`, label: t("Whole note"), detail: noteName(browse.relative) },
      ...browse.headings.filter(fits).map(heading => ({ link: `[[${noteName(browse.relative)}#${heading}]]`, label: heading, detail: noteName(browse.relative) }))]
    : [...here.filter(fits).map(heading => ({ link: `[[#${heading}]]`, label: heading, detail: t("This note") })),
      ...files.filter(relative => fits(noteName(relative))).slice(0, 60)
        .map(relative => ({ link: `[[${noteName(relative)}]]`, label: noteName(relative).split("/").pop()!, detail: noteName(relative), note: relative }))];
  const shown = options.slice(0, 80);
  const [shownFor, setShownFor] = useState({ query, browse });
  if (shownFor.query !== query || shownFor.browse !== browse) { setShownFor({ query, browse }); setActive(0); }
  async function open(relative: string) {
    const [found] = await vaultNotes([relative]);
    setQuery("");
    setBrowse({ relative, headings: found ? noteHeadings(found.content).map(({ text }) => text) : [] });
  }
  const choose = (option: LinkOption) => setLink(option.link);
  const picked = options.find(option => option.link === link);
  return <div className="glass-card-picker" data-card-new-picker>
    <span className="glass-card-picker-label">{t("What should the card show?")}</span>
    {browse && <button type="button" className="glass-card-picker-back" data-card-new-link-back title={t("Back to all notes")}
      onClick={() => { setBrowse(undefined); setQuery(""); }}>{t("‹ All notes")} · {noteName(browse.relative)}</button>}
    <input type="search" value={query} placeholder={browse ? t("Search headings in this note") : t("Search headings and notes")}
      aria-label={t("Search headings and notes")} data-card-new-link-search aria-controls="glass-card-picker-list"
      onChange={event => setQuery(event.target.value)}
      onKeyDown={event => {
        if (event.key === "ArrowDown") { event.preventDefault(); setActive(Math.min(shown.length - 1, active + 1)); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(0, active - 1)); }
        else if (event.key === "Enter" && shown[active]) { event.preventDefault(); choose(shown[active]); }
        else if (event.key === "ArrowRight" && shown[active]?.note) { event.preventDefault(); void open(shown[active].note!); }
      }} />
    <ul className="glass-card-picker-list" id="glass-card-picker-list" aria-label={t("Headings and notes")}>
      {shown.map((option, index) => <li key={option.link} data-picked={option.link === link || undefined}
        data-active={index === active || undefined}>
        <button type="button" data-card-new-link-option={option.link} aria-pressed={option.link === link} title={t("Show this in the card")}
          onClick={() => choose(option)} onMouseEnter={() => setActive(index)}>
          <span>{option.label}</span><small>{option.detail}</small>
        </button>
        {option.note && <button type="button" className="glass-card-picker-open" data-card-new-link-browse={option.note}
          title={t("Pick a heading inside this note")} aria-label={t("Headings in {{note}}", { note: option.label })} onClick={() => void open(option.note!)}>›</button>}
      </li>)}
      {!shown.length && <li className="glass-card-picker-empty">{t("Nothing matches. Type the link below.")}</li>}
    </ul>
    {link && <p className="glass-card-picker-picked" data-card-new-link-picked>{t("Shows: {{target}}", { target: picked ? `${picked.detail} › ${picked.label}` : link.replace(/^\[\[|\]\]$/g, "") })}</p>}
  </div>;
}

// Creation stays explicit: one dialog for the kinds; the card lands where the reader clicked or dropped it.
// The title is typed on the card itself once it is on the page.
export function NewCardDialog({ blocks, block, note, markdown, close, create }: {
  blocks(): GlassBlock[]; block: GlassBlock; note: string; markdown(): string;
  close(): void; create(card: GlassCard): void | Promise<boolean>;
}) {
  const held = (field: string) => `card-${note}-${field}`;
  const [kind, setKind] = useState<CardKind>(() => (heldText(held("kind")) as CardKind | null) ?? "static");
  const questionLimit = kind === "prompt" ? srsLimits.frontLimit : cardDefaults.questionLimit;
  const [link, setLink] = useHeld(held("link"), cardDefaults.linkLimit), [question, setQuestion] = useHeld(held("question"), questionLimit);
  const [answer, setAnswer] = useHeld(held("answer"), srsLimits.backLimit);
  const [choiceText, setChoiceText] = useState("");
  const [citation, setCitation] = useHeld(held("citation"), cardDefaults.citationLimit), [formula, setFormula] = useHeld(held("formula"), calcLimits.formula);
  const [outputUnit, setOutputUnit] = useHeld(held("unit"), calcLimits.unit);
  const [inputsText, setInputsText] = useState(""), [flowText, setFlowText] = useState(""), [precision, setPrecision] = useState("2");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const anchorBlock = block;
  const choices = choiceText.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const at = line.indexOf("|");
    return at < 0 ? { label: line, body: "" } : { label: line.slice(0, at).trim(), body: line.slice(at + 1).trim() };
  }).filter(choice => choice.label);
  const over = ([["static", link, cardDefaults.linkLimit], ["ai", question, questionLimit], ["prompt", question, questionLimit], ["prompt", answer, srsLimits.backLimit],
    ["calc", formula, calcLimits.formula], ["calc", outputUnit, calcLimits.unit], ["calc", citation, cardDefaults.citationLimit], ["flow", citation, cardDefaults.citationLimit]] as const)
    .some(([owner, value, limit]) => owner === kind && value.length > limit);
  useEffect(() => { holdText(held("kind"), over ? kind : null); });
  const valid = over ? false : kind === "static" ? !!link.trim()
    : kind === "ai" ? !!question.trim()
    : kind === "prompt" ? !!(question.trim() && answer.trim())
    : kind === "menu" ? choices.length > 0
    : kind === "calc" ? !!(formula.trim() && outputUnit.trim() && inputsText.trim() && citation.trim())
    : !!(flowText.trim() && citation.trim());

  async function submit(event: { preventDefault(): void }) {
    event.preventDefault();
    if (!valid || !anchorBlock || pending.current) return;
    pending.current = true;
    setError("");
    try {
      let inputs: CalcInput[] = [], flow;
      if (kind === "calc") {
        inputs = normalizeCalcInputs(parseCalcInputLines(inputsText));
        await assertCalcDefinition({ formula: formula.trim(), inputs, unit: outputUnit.trim() });
      }
      if (kind === "flow") flow = parseFlowOutline(flowText);
      const result = create({
        id: newCardId(), card: kind, title: "",
        link: kind === "static" ? link.trim() : "", question: kind === "ai" || kind === "prompt" ? question.trim() : "",
        answer: kind === "prompt" ? answer.trim() : "", answerAt: "", choices: kind === "menu" ? choices : [],
        formula: kind === "calc" ? formula.trim() : "", inputs, unit: kind === "calc" ? outputUnit.trim() : "",
        citation: kind === "calc" || kind === "flow" ? citation.trim() : "", precision: Number(precision) || 0, flow, proposed: false,
        anchor: kind === "prompt" ? captureAnchor(anchorBlock, blocks()) : anchorOf(anchorBlock),
        x: 0, y: 0, w: 300, folded: kind === "prompt", marked: false,
      });
      if (result) {
        setSaving(true);
        if (!await result) { setError(t("Could not save the prompt.")); return; }
      }
      close();
    } catch (failure) {
      setError(failure instanceof CalcError ? t(failure.key, failure.values) : t(failure instanceof Error ? failure.message : String(failure)));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <Dialog title={t("New card")} close={close}>
    <form className="glass-card-new" data-card-new onSubmit={submit}>
      <div className="glass-card-kinds" role="group" aria-label={t("Card kind")}>
        {(["static", "ai", "menu", "calc", "flow", "prompt"] as const).map(value => <button type="button" key={value} data-card-new-kind={value}
          disabled={saving} aria-pressed={kind === value} onClick={() => setKind(value)}><KindIcon kind={value} /><span>{kindLabel(value)}</span></button>)}
      </div>
      {kind === "static" && <>
        <LinkPicker note={note} markdown={markdown} link={link} setLink={setLink} />
        <details className="glass-card-link-raw">
          <summary title={t("Type the link yourself, e.g. [[Note#Section]]")}>{t("Link text (advanced)")}</summary>
          <input value={link} placeholder="[[Note#Section]]" aria-label={t("Link text")}
            onChange={event => setLink(event.target.value)} data-card-new-link />
          <OverLimit text={link} limit={cardDefaults.linkLimit} />
        </details>
      </>}
      {kind === "ai" && <label>{t("Question")}<textarea value={question} rows={2} placeholder={t("Ask one thing; the answer is cached")}
        onChange={event => setQuestion(event.target.value)} data-card-new-question required /><OverLimit text={question} limit={questionLimit} /></label>}
      {kind === "prompt" && <>
        <label>{t("Question")}<textarea value={question} rows={2} readOnly={saving}
          onChange={event => setQuestion(event.target.value)} data-card-new-question required /><OverLimit text={question} limit={questionLimit} /></label>
        <label>{t("Answer")}<textarea value={answer} rows={3} readOnly={saving}
          onChange={event => setAnswer(event.target.value)} required /><OverLimit text={answer} limit={srsLimits.backLimit} /></label>
      </>}
      {kind === "menu" && <label>{t("Choices, one per line as Label | content")}<textarea value={choiceText} rows={4}
        placeholder={t("What is kerma? | Energy released per unit mass")}
        onChange={event => setChoiceText(event.target.value)} data-card-new-choices required /></label>}
      {kind === "calc" && <>
        <label>{t("Formula (input keys, e.g. dose * weight)")}<input value={formula} placeholder="dose * weight"
          onChange={event => setFormula(event.target.value)} data-card-new-formula required /><OverLimit text={formula} limit={calcLimits.formula} /></label>
        <div className="glass-card-new-row">
          <label>{t("Output unit")}<input value={outputUnit} placeholder="mg"
            onChange={event => setOutputUnit(event.target.value)} data-card-new-unit required /><OverLimit text={outputUnit} limit={calcLimits.unit} /></label>
          <label>{t("Precision")}<input type="number" min={0} max={6} value={precision}
            onChange={event => setPrecision(event.target.value)} data-card-new-precision /></label>
        </div>
        <label>{t("Inputs, one line each: key | label | unit | min | max")}<textarea value={inputsText} rows={4}
          placeholder={"weight | Weight | kg | 0 | 200\ndose | Dose | mg/kg | 0 | 10"}
          onChange={event => setInputsText(event.target.value)} data-card-new-inputs required /></label>
        <label>{t("Citation (protocol, section or source). Required.")}<input value={citation} placeholder={t("Local protocol §4.2 (2026)")}
          onChange={event => setCitation(event.target.value)} data-card-new-citation required /><OverLimit text={citation} limit={cardDefaults.citationLimit} /></label>
      </>}
      {kind === "flow" && <>
        <label>{t("Flow steps")}<textarea value={flowText} rows={7}
          placeholder={"Question: Is the patient stable?\n- Yes\n  Result: Follow the protocol\n- No\n  Question: Allergic to the drug?\n  - Yes\n    Result: Use the alternative\n  - No\n    Result: Give the loading dose"}
          onChange={event => setFlowText(event.target.value)} data-card-new-flow required /></label>
        <label>{t("Citation (protocol, section or source). Required.")}<input value={citation} placeholder={t("Local guideline (2026)")}
          onChange={event => setCitation(event.target.value)} data-card-new-citation required /><OverLimit text={citation} limit={cardDefaults.citationLimit} /></label>
      </>}
      {error && <p className="glass-card-error" role="alert" data-card-new-error>{error}</p>}
      <p className="glass-card-note">{t("The card goes where you clicked, next to: {{block}}", { block: (anchorBlock?.block ?? "").slice(0, 90) })}</p>
      <div className="glass-card-new-actions">
        <button type="button" onClick={close}>{t("Cancel")}</button>
        <button type="submit" className="primary-button" data-card-new-submit disabled={!valid || !anchorBlock || saving}>{saving ? t("Saving…") : t("Add card")}</button>
      </div>
    </form>
  </Dialog>;
}
