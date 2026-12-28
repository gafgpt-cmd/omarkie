import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { List, X } from "lucide-react";
import { renderMarkdown } from "../editor/markdown";
import { setTimelineDock } from "../glass/side-tile";
import { t } from "../i18n";
import { RenderedHtml } from "./RenderedHtml";
import { useRightPanel } from "./right-panel";
import "./desk-manners.css";

// Desktop manners: note tabs, the one side tile beside the page, and a keyboard focus ring that walks the panes.
export type SideTileKind = "note" | "board" | "tutor" | "timeline";
export const sideTileOrder: readonly SideTileKind[] = ["note", "board", "tutor", "timeline"];
interface OpenNote { id: string; name: string; content: string }

// Which tabs a context-menu choice closes, in strip order.
export function tabsToClose(documents: readonly { id: string }[], anchor: string, choice: "close" | "others" | "right" | "all") {
  const at = documents.findIndex(doc => doc.id === anchor);
  if (at < 0) return [];
  if (choice === "close") return [anchor];
  if (choice === "others") return documents.filter(doc => doc.id !== anchor).map(doc => doc.id);
  if (choice === "right") return documents.slice(at + 1).map(doc => doc.id);
  return documents.map(doc => doc.id);
}
const tabChoices = [["close", "Close"], ["others", "Close others"], ["right", "Close to the right"], ["all", "Close all"]] as const;

// Only the active tab carries text, so the toolbar title still reads as the active note; the others draw their name in CSS.
export function NoteTabs({ documents, activeId, select, close }: {
  documents: readonly OpenNote[]; activeId: string | null; select(id: string): void; close(ids: string[], keep?: string): void;
}) {
  // A menu without an id is the list of open notes under its button.
  const [menu, setMenu] = useState<{ id: string | null; x: number; y: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null), menuRoot = useRef<HTMLDivElement>(null), listButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { strip.current?.querySelector<HTMLElement>(`[data-note-tab="${CSS.escape(activeId ?? "")}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [activeId, documents.length]);
  useEffect(() => {
    if (!menu) return;
    (menuRoot.current?.querySelector<HTMLElement>("[aria-current]") || menuRoot.current?.querySelector<HTMLElement>("[role=menuitem]"))?.focus();
    const away = (event: PointerEvent) => { if (!menuRoot.current?.contains(event.target as Node) && !(menu.id === null && listButton.current?.contains(event.target as Node))) setMenu(null); };
    const leave = () => setMenu(null);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", leave);
    return () => { document.removeEventListener("pointerdown", away, true); window.removeEventListener("blur", leave); };
  }, [menu]);
  if (documents.length < 2) return null;
  const tabFor = (id: string) => strip.current?.querySelector<HTMLElement>(`[data-note-tab="${CSS.escape(id)}"]`);
  const dismiss = (id: string | null) => { setMenu(null); (id === null ? listButton.current : tabFor(id))?.focus(); };
  const choose = (id: string, choice: (typeof tabChoices)[number][0]) => {
    setMenu(null);
    const ids = tabsToClose(documents, id, choice);
    if (ids.length) close(ids, choice === "close" || choice === "all" ? undefined : id);
  };
  return <span className="note-tabs-bar">
    <div ref={strip} className="note-tabs" role="tablist" aria-label={t("Open notes", { context: "list" })}>
      {documents.map(doc => <span key={doc.id} className="note-tab" role="presentation" data-active={doc.id === activeId || undefined}>
        <button type="button" role="tab" data-note-tab={doc.id} aria-selected={doc.id === activeId}
          title={doc.name} aria-label={doc.name} data-tab-label={doc.id === activeId ? undefined : doc.name} onClick={() => select(doc.id)}
          onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
          onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close([doc.id]); } }}
          onContextMenu={event => {
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect(), keyboard = event.clientX === 0 && event.clientY === 0;
            setMenu({ id: doc.id, x: Math.min(keyboard ? box.left : event.clientX, window.innerWidth - 220), y: keyboard ? box.bottom : event.clientY });
          }}
          onKeyDown={event => {
            if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            setMenu({ id: doc.id, x: Math.min(box.left, window.innerWidth - 220), y: box.bottom });
          }}>{doc.id === activeId ? doc.name : null}</button>
        {/* Mouse-only x: a tablist may hold only tabs; Ctrl+W and the tab menu close from the keyboard. */}
        <button type="button" className="note-tab-close" tabIndex={-1} aria-hidden="true" aria-label={t("Close tab {{name}}", { name: doc.name })} title={t("Close tab {{name}}", { name: doc.name })}
          onMouseDown={event => event.preventDefault()} onClick={() => close([doc.id])}><X size={12} aria-hidden="true" /></button>
      </span>)}
    </div>
    <button ref={listButton} type="button" className="note-tabs-list" aria-haspopup="menu" aria-expanded={menu?.id === null} aria-label={t("Show open notes")} title={t("Show open notes")}
      onClick={event => {
        const box = event.currentTarget.getBoundingClientRect();
        setMenu(menu?.id === null ? null : { id: null, x: Math.max(0, Math.min(box.left, window.innerWidth - 260)), y: box.bottom });
      }}><List size={14} aria-hidden="true" /></button>
    {menu && createPortal(<div ref={menuRoot} className="file-context-menu note-tab-menu" role="menu" aria-label={menu.id === null ? t("Open notes", { context: "list" }) : t("Tab actions")} style={{ left: menu.x, top: menu.y }}
      onKeyDown={event => {
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)")], index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); dismiss(menu.id); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }}>
      {menu.id === null
        ? documents.map(doc => <button key={doc.id} type="button" role="menuitem" data-open-note={doc.id} aria-current={doc.id === activeId || undefined}
          onClick={() => { setMenu(null); select(doc.id); }}>{doc.name}</button>)
        : tabChoices.map(([choice, label]) => <button key={choice} type="button" role="menuitem" data-tab-choice={choice}
          disabled={!tabsToClose(documents, menu.id!, choice).length} onClick={() => choose(menu.id!, choice)}>{t(label)}</button>)}
    </div>, document.body)}
  </span>;
}

// Next / previous tab, wrapping.
export function stepTab(documents: readonly OpenNote[], activeId: string | null, step: number) {
  if (documents.length < 2) return undefined;
  const at = Math.max(0, documents.findIndex(doc => doc.id === activeId));
  return documents[(at + step + documents.length) % documents.length].id;
}

const kindNames: Record<SideTileKind, string> = { note: "Second note", board: "Board", tutor: "Tutor", timeline: "Timeline" };

export function SideTile({ kind, documents, activeId, boardOpen, openBoard, close }: {
  kind: Exclude<SideTileKind, "tutor">; documents: readonly OpenNote[]; activeId: string | null; boardOpen: boolean; openBoard(): void; close(): void;
}) {
  const side = useRightPanel("side-tile");
  const others = documents.filter(doc => doc.id !== activeId);
  const [noteId, setNoteId] = useState<string>();
  const doc = others.find(item => item.id === noteId) ?? others[0];
  const html = kind === "note" && doc ? renderMarkdown(doc.content, doc.id) : "";
  const panel = useRef<HTMLElement>(null);
  // The docked board is the board dialog laid over this tile: publish the tile's box for its CSS.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || kind !== "board") return;
    const place = () => {
      const box = element.querySelector(".side-tile-body")?.getBoundingClientRect() ?? element.getBoundingClientRect();
      const root = document.documentElement.style;
      root.setProperty("--side-tile-left", `${box.left}px`); root.setProperty("--side-tile-top", `${box.top}px`);
      root.setProperty("--side-tile-width", `${box.width}px`); root.setProperty("--side-tile-height", `${box.height}px`);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  }, [kind]);
  return <aside ref={panel} className="payload-panel side-tile" data-side-tile={kind} data-focus-region="side" aria-label={t(kindNames[kind])} {...side.attributes}>
    {side.edge}
    <header>
      <h2>{t(kindNames[kind])}</h2>
      {kind === "note" && others.length > 1 && <select aria-label={t("Second note")} value={doc?.id} onChange={event => setNoteId(event.target.value)}>
        {others.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>}
      <span className="right-panel-actions">{side.wideToggle}{side.toggle}
        <button type="button" className="icon-button" aria-label={t("Close side tile")} title={t("Close side tile")} onClick={close}><X size={15} aria-hidden="true" /></button></span>
    </header>
    <div className="side-tile-body payload-body" tabIndex={0} data-side-tile-body>
      {kind === "note" && (doc ? <RenderedHtml className="rendered-document side-tile-note" data-side-note={doc.id} html={html} />
        : <p className="dialog-note">{t("Open a second note to read it here.")}</p>)}
      {kind === "board" && !boardOpen && <p className="dialog-note">{t("The board is closed.")} <button type="button" onClick={openBoard}>{t("Open board")}</button></p>}
      {kind === "timeline" && <><div ref={setTimelineDock} className="side-tile-dock" data-side-tile-dock="timeline" />
        <p className="dialog-note side-tile-empty">{t("No timeline in this note. Record a lecture with Glass to make one.")}</p></>}
    </div>
  </aside>;
}

// Panes in screen order: the file list, the page, the side tile, then the right panel. The ring marks the one that has the keys.
const regionSelector = [
  ".sidebar", ".writing-area .document-editor:not([hidden])", "aside[data-side-tile]:not([data-side-tile=\"board\"])", ".app-shell[data-side-tile=\"board\"] .board-shell",
  ".layers-right", ".tutor-panel", ".payload-panel:not([data-side-tile])",
].join(",");
function regions() {
  return [...document.querySelectorAll<HTMLElement>(regionSelector)]
    .filter(element => { const box = element.getBoundingClientRect(); return box.width > 24 && box.height > 24 && getComputedStyle(element).visibility !== "hidden"; })
    .filter((element, index, all) => !all.some((other, at) => at !== index && other.contains(element) && other !== element))
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
}
function focusInto(region: HTMLElement) {
  const target = ["[contenteditable=\"true\"]:not([hidden])", "[data-side-tile-body]", "textarea:not([disabled]), input:not([type=\"hidden\"]):not([disabled]), select, button:not([disabled]), [tabindex=\"0\"]"]
    .map(selector => region.querySelector<HTMLElement>(selector)).find(Boolean);
  if (target) { target.focus({ preventScroll: true }); return; }
  if (!region.hasAttribute("tabindex")) region.tabIndex = -1;
  region.focus({ preventScroll: true });
}
export function stepPane(step: number) {
  const list = regions();
  if (!list.length) return;
  const ringed = list.findIndex(element => element.hasAttribute("data-ring"));
  const holding = list.findIndex(element => element.contains(document.activeElement));
  const page = list.findIndex(element => element.matches(".document-editor"));
  const from = ringed >= 0 ? ringed : holding >= 0 ? holding : Math.max(0, page);
  const next = list[(from + step + list.length) % list.length];
  for (const element of document.querySelectorAll("[data-ring]")) element.removeAttribute("data-ring");
  next.setAttribute("data-ring", "");
  focusInto(next);
}
// The ring follows a click or Tab into another pane, and leaves when focus goes outside every pane.
export function useFocusRing() {
  useEffect(() => {
    const follow = (event: FocusEvent) => {
      const ringed = document.querySelector("[data-ring]");
      if (!ringed || !(event.target instanceof Element) || ringed.contains(event.target)) return;
      const region = regions().find(element => element.contains(event.target as Node));
      ringed.removeAttribute("data-ring");
      region?.setAttribute("data-ring", "");
    };
    document.addEventListener("focusin", follow);
    return () => document.removeEventListener("focusin", follow);
  }, []);
}

// Wider / narrower: the same 64 px step as Shift+Arrow on the panel's edge.
export function sizeSideTile(step: 1 | -1) {
  const edge = document.querySelector<HTMLElement>("aside[data-side-tile] .right-panel-edge, .tutor-panel .right-panel-edge");
  edge?.dispatchEvent(new KeyboardEvent("keydown", { key: step > 0 ? "ArrowLeft" : "ArrowRight", shiftKey: true, bubbles: true, cancelable: true }));
}
