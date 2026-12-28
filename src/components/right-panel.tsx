import { useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Maximize2, Minimize2, PanelRightClose, PanelRightOpen } from "lucide-react";
import { nextRightPanelState, normalRightPanelMax, PAGE_MIN, RIGHT_PANEL_MIN, wideRightPanelWidth, type RightPanelState } from "../../shared/right-panel-layout.mjs";
import { t } from "../i18n";
import "./payload.css";
import "./right-panel.css";

// Side panels reflow the page: a grip sets the width, a toggle folds a right panel to a strip. Both are kept per panel.
// The page keeps a readable width: panels shrink first, then a right panel folds to its strip.
export const rightPanelMin = RIGHT_PANEL_MIN;
export const pageMin = PAGE_MIN;
// Below 264px the longest left-column rows no longer fit.
const sidebarMin = 264, sidebarMax = 560;
type Side = "left" | "right";
const minFor = (side: Side) => side === "right" ? rightPanelMin : sidebarMin;
// A right panel yields to the left column; the left column keeps room for at least a minimum right panel.
const maxFor = (side: Side, beside: number) => side === "right"
  ? normalRightPanelMax(window.innerWidth, beside)
  : Math.max(sidebarMin, Math.min(sidebarMax, Math.floor(window.innerWidth - pageMin - Math.max(rightPanelMin, beside))));
const laidOutMax = (side: Side) => maxFor(side, side === "right" ? leftRoom() : 0);
const wideMax = () => wideRightPanelWidth(window.innerWidth, leftRoom());
const clampWidth = (side: Side, width: number) => {
  const max = maxFor(side, side === "right" ? leftRoom() : rightRoom());
  return Math.round(Math.min(max, Math.max(minFor(side), width)));
};
const storeKey = (side: Side, name: string) => `omarkie:${side}-panel:${name}`;

function read(side: Side, name: string): RightPanelState {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(side, name)) || "null") as { width?: unknown; collapsed?: unknown; wide?: unknown } | null;
    return {
      width: typeof saved?.width === "number" && Number.isFinite(saved.width) ? Math.round(saved.width) : undefined,
      collapsed: saved?.collapsed === true,
      wide: side === "right" && saved?.wide === true,
    };
  } catch { return { width: undefined, collapsed: false, wide: false }; }
}
// The room the left column takes now: zero when it is hidden or an overlay drawer.
const leftRoom = () => {
  const sidebar = document.querySelector(".app-shell > .sidebar");
  if (!sidebar) return 0;
  const style = getComputedStyle(sidebar);
  return style.visibility === "hidden" || style.position === "absolute" || style.position === "fixed" ? 0 : sidebar.getBoundingClientRect().width;
};
// A panel the layout stacks under the page (--right-panel-stacked: 1) takes no width from it.
const stacked = (panel: Element) => getComputedStyle(panel).getPropertyValue("--right-panel-stacked").trim() === "1";
const rightRoom = () => [...document.querySelectorAll(".app-shell [data-right-panel]")]
  .reduce((room, panel) => stacked(panel) ? room : room + panel.getBoundingClientRect().width, 0);
const cramped = () => window.innerWidth - leftRoom() - rightPanelMin < pageMin;
const onResize = (change: () => void) => { window.addEventListener("resize", change); return () => window.removeEventListener("resize", change); };

function usePanelGrip(side: Side, name: string) {
  const [state, setState] = useState(() => read(side, name));
  const min = minFor(side);
  const max = useSyncExternalStore(onResize, () => laidOutMax(side));
  // No saved width: the separator still reports the panel's laid-out width.
  const [laidOut, setLaidOut] = useState<number>();
  const measure = (edge: HTMLDivElement | null) => {
    const panel = side === "right" ? edge?.parentElement : edge?.closest(".app-shell")?.querySelector(":scope > .sidebar");
    const width = panel ? Math.round(panel.getBoundingClientRect().width) : 0;
    if (width && width !== laidOut) setLaidOut(width);
  };
  const save = (next: RightPanelState) => {
    setState(next);
    try { localStorage.setItem(storeKey(side, name), JSON.stringify(next)); } catch { /* storage full or off: the panel still works */ }
  };
  const resize = (width: number) => save(nextRightPanelState(state, { type: "resize", width: clampWidth(side, width) }));
  // A grip pulled toward the page widens its panel: leftward for a right panel, rightward for the left one.
  const grows = (from: number, to: number, rtl: boolean) => (side === "right") !== rtl ? from - to : to - from;
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const panel = side === "right" ? event.currentTarget.parentElement : event.currentTarget.closest<HTMLElement>(".app-shell")?.querySelector<HTMLElement>(":scope > .sidebar");
    const holder = side === "right" ? panel : event.currentTarget.closest<HTMLElement>(".app-shell");
    if (!panel || !holder) return;
    event.preventDefault();
    const handle = event.currentTarget, startX = event.clientX, start = panel.getBoundingClientRect().width;
    const rtl = getComputedStyle(panel).direction === "rtl";
    handle.setPointerCapture(event.pointerId);
    let width = start;
    const variable = side === "right" ? "--right-panel-width" : "--sidebar-width";
    const move = (next: globalThis.PointerEvent) => {
      width = clampWidth(side, start + grows(startX, next.clientX, rtl));
      holder.style.setProperty(variable, `${width}px`);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      if (width !== start) resize(width);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 64 : 16;
    const current = width ?? laidOut ?? min;
    const wider = side === "right" ? "ArrowLeft" : "ArrowRight", narrower = side === "right" ? "ArrowRight" : "ArrowLeft";
    if (side === "right" && event.shiftKey && event.key === "End") save(nextRightPanelState(state, { type: "set-wide", wide: true }));
    else if (side === "right" && event.shiftKey && event.key === "Home") save(nextRightPanelState(state, { type: "set-wide", wide: false }));
    else if (event.key === wider) resize(current + step);
    else if (event.key === narrower) resize(current - step);
    else if (event.key === "Home") resize(min);
    else if (event.key === "End") resize(Infinity);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const width = state.width === undefined ? undefined : Math.min(max, Math.max(min, state.width));
  const grip = <div ref={measure} className={side === "right" ? "right-panel-edge" : "sidebar-edge"} role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={t("Resize panel")} title={t("Resize panel")} aria-valuemin={min} aria-valuemax={max} aria-valuenow={width ?? laidOut ?? min}
    onPointerDown={drag} onKeyDown={keys} onDoubleClick={() => save(nextRightPanelState(state, { type: "reset" }))} />;
  return { state, save, width, max, grip };
}

export function useRightPanel(name: string) {
  const { state, save, width, max, grip } = usePanelGrip("right", name);
  const wideWidth = useSyncExternalStore(onResize, wideMax);
  // Too narrow for the page and an open panel: the panel shows as its strip until the window grows again.
  const squeezed = useSyncExternalStore(onResize, () => {
    const panel = document.querySelector(`[data-right-panel="${name}"]`);
    return !(panel && stacked(panel)) && cramped();
  });
  const collapsed = state.collapsed || squeezed;
  const wide = !collapsed && state.wide;
  const toggle = () => save(nextRightPanelState(state, { type: "toggle-collapse" }));
  const toggleWide = () => save(nextRightPanelState(state, { type: "toggle-wide" }));
  const effectiveWidth = wide ? wideWidth : width;
  const effectiveMax = wide ? wideWidth : max;
  return {
    collapsed,
    folded: state.collapsed,
    wide,
    unfold: () => { if (state.collapsed) save({ ...state, collapsed: false }); },
    attributes: {
      "data-right-panel": name,
      "data-collapsed": collapsed || undefined,
      "data-wide": wide || undefined,
      style: { "--right-panel-max": `${effectiveMax}px`, ...effectiveWidth ? { "--right-panel-width": `${effectiveWidth}px` } : {} } as CSSProperties,
    },
    edge: !collapsed && grip,
    wideToggle: !collapsed && <button type="button" className="icon-button right-panel-wide" aria-pressed={wide} disabled={squeezed}
      aria-label={t(wide ? "Restore panel width" : "Wide panel")} title={t(wide ? "Restore panel width" : "Wide panel")} onClick={toggleWide}>
      {wide ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
    </button>,
    toggle: <button type="button" className="icon-button right-panel-toggle" aria-expanded={!collapsed} disabled={squeezed}
      aria-label={t(collapsed ? "Expand panel" : "Collapse panel")} title={t(squeezed ? "The window is too narrow for this panel" : collapsed ? "Expand panel" : "Collapse panel")} onClick={toggle}>
      {collapsed ? <PanelRightOpen size={16} aria-hidden="true" /> : <PanelRightClose size={16} aria-hidden="true" />}
    </button>,
  };
}

// The left column (files, outline, Layers): its width rides on the shell as --sidebar-width.
export function useSidebarGrip() {
  const { width, grip } = usePanelGrip("left", "sidebar");
  return { style: width ? { "--sidebar-width": `${width}px` } as CSSProperties : undefined, grip };
}
