import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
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

// Only the active tab carries text, so the toolbar title still reads as the active note; the others draw their name in CSS.
export function NoteTabs({ documents, activeId, select }: { documents: readonly OpenNote[]; activeId: string | null; select(id: string): void }) {
  if (documents.length < 2) return null;
  return <div className="note-tabs" role="tablist" aria-label={t("Open notes")}>
    {documents.map(doc => <button key={doc.id} type="button" role="tab" data-note-tab={doc.id} aria-selected={doc.id === activeId}
      title={doc.name} aria-label={doc.name} data-tab-label={doc.id === activeId ? undefined : doc.name} onClick={() => select(doc.id)}>{doc.id === activeId ? doc.name : null}</button>)}
  </div>;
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
      <span className="right-panel-actions">{side.toggle}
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
