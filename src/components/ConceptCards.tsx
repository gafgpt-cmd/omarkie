import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { conceptMatcher, type ConceptMatcher } from "../../shared/concepts.mjs";
import { speechText } from "../editor/markdown";
import { host } from "../host";
import { t } from "../i18n";
import "./concept-cards.css";

interface Source { path: string; line: number }
interface Card { term: string; definitions: (Source & { element: string; definition: string })[]; backlinks: (Source & { text: string })[]; x: number; y: number }

export function ConceptCards({ vault, note, open, error }: { vault: string; note: string; open(source: Source): Promise<void>; error(message: string): void }) {
  const [card, setCard] = useState<Card | null>(null);
  const callbacks = useRef({ open, error });
  useLayoutEffect(() => { callbacks.current = { open, error }; }, [open, error]);
  const popup = useRef<HTMLElement>(null);
  const dismiss = useRef<(restore?: boolean) => void>(() => {});
  const keyboard = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { if (card && keyboard.current) { popup.current?.focus(); keyboard.current = false; } }, [card]);
  useEffect(() => {
    let alive = true, revision = 0, current = "", focusing = false;
    let timer: number | undefined;
    let catalog: Promise<ConceptMatcher> | undefined;
    const cancel = () => { window.clearTimeout(timer); };
    const close = (restore = true) => {
      cancel(); revision++; current = "";
      const back = opener.current; opener.current = null;
      const held = popup.current?.contains(document.activeElement);
      setCard(null);
      if (restore && held) back?.focus();
    };
    dismiss.current = close;
    close();
    function accepts(node: Node) {
      const element = node instanceof Element ? node : node.parentElement;
      return element && element.closest(".rich-document, .cm-content, .fold-view, .clean-layer") && !element.closest("code,pre,script,style,textarea,input,button,.concept-card") ? element : null;
    }
    async function show(node: Node, offset: number, x: number, y: number, focus = false) {
      const element = accepts(node);
      if (!element) return;
      const block = element.closest("p,li,td,th,h1,h2,h3,h4,h5,h6,.cm-line") ?? element;
      const range = document.createRange();
      range.selectNodeContents(block);
      try { range.setEnd(node, offset); } catch { return; }
      const at = range.toString().length, text = block.textContent ?? "", turn = ++revision;
      try {
        const match = (await (catalog ??= host.glass!<{ terms: string[] }>({ action: "concepts" }).then(value => conceptMatcher(value.terms))))(text, at);
        if (!alive || turn !== revision) return;
        if (!match) { close(); return; }
        const claim = () => { if (focus && !opener.current && document.activeElement instanceof HTMLElement && !popup.current?.contains(document.activeElement)) opener.current = document.activeElement; };
        if (current === match) { if (focus) { claim(); if (popup.current) popup.current.focus(); else keyboard.current = true; } return; }
        const value = await host.glass!<Pick<Card, "definitions" | "backlinks">>({ action: "concepts", term: match });
        if (!alive || turn !== revision || !value.definitions.length) return;
        claim(); current = match; keyboard.current = focus;
        setCard({ term: match, ...value, x: Math.max(8, Math.min(x, innerWidth - 368)), y: Math.max(8, Math.min(y + 18, innerHeight - 320)) });
      } catch (failure) {
        catalog = undefined;
        if (focus && alive && turn === revision) callbacks.current.error(String(failure));
      }
    }
    function move(event: PointerEvent) {
      if (focusing) return;
      if (popup.current?.contains(event.target as Node)) { cancel(); return; }
      cancel(); revision++;
      const range = document.caretRangeFromPoint(event.clientX, event.clientY);
      if (!range || !range.startContainer.parentElement?.closest(".rich-document, .cm-content, .fold-view, .clean-layer")) {
        timer = window.setTimeout(() => close(), 220); return;
      }
      timer = window.setTimeout(() => void show(range.startContainer, range.startOffset, event.clientX, event.clientY), 250);
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") close();
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyD") {
        const selection = window.getSelection();
        if (!selection?.anchorNode || !selection.rangeCount || !accepts(selection.anchorNode)) return;
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        event.preventDefault(); cancel(); focusing = true;
        void show(selection.anchorNode, selection.anchorOffset, rect.left, rect.bottom, true).finally(() => { focusing = false; });
      }
    }
    // The watcher broadcasts index progress and external note edits; invalidate only the lazy catalog.
    const unsubscribe = host.onGlassStorage?.(() => { catalog = undefined; });
    window.addEventListener("pointermove", move);
    const scroll = (event: Event) => { if (!popup.current?.contains(event.target as Node)) close(); };
    window.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    return () => { alive = false; cancel(); unsubscribe?.(); window.removeEventListener("pointermove", move); window.removeEventListener("keydown", key); window.removeEventListener("scroll", scroll, true); };
  }, [vault, note]);
  if (!card) return null;
  async function navigate(source: Source) { dismiss.current(false); try { await callbacks.current.open(source); } catch (failure) { callbacks.current.error(String(failure)); } }
  return <aside ref={popup} tabIndex={-1} className="concept-card" role="dialog" aria-label={t("Concept card")} style={{ left: card.x, top: card.y }}>
    <header><strong>{card.term}</strong><button type="button" aria-label={t("关闭")} onClick={() => dismiss.current()}>×</button></header>
    {card.definitions.map(source => <section key={`${source.path}:${source.element}`}>
      <p className="concept-definition">{source.definition}</p>
      <button type="button" className="concept-source" onClick={() => void navigate(source)}>{source.path}:{source.line}</button>
    </section>)}
    <h3>{t("反向链接")}</h3>
    {card.backlinks.length ? <ul>{card.backlinks.map(source => <li key={`${source.path}:${source.line}`}><button type="button" onClick={() => void navigate(source)}>{source.path}:{source.line}</button><p>{speechText(source.text)}</p></li>)}</ul> : <p>{t("No backlinks")}</p>}
  </aside>;
}
