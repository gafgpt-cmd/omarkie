import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { t } from "../i18n";
import "./right-panel.css";

// Right panels reflow the page: a drag edge sets the width, a toggle folds the panel to a strip. Both are kept per panel.
export const rightPanelMin = 240;
const rightPanelMax = () => Math.max(rightPanelMin, Math.round(window.innerWidth * 0.6));
const clampWidth = (width: number) => Math.round(Math.min(rightPanelMax(), Math.max(rightPanelMin, width)));
const storeKey = (name: string) => `omarkie:right-panel:${name}`;

function read(name: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(name)) || "null") as { width?: unknown; collapsed?: unknown } | null;
    return { width: typeof saved?.width === "number" && Number.isFinite(saved.width) ? clampWidth(saved.width) : undefined, collapsed: saved?.collapsed === true };
  } catch { return { width: undefined, collapsed: false }; }
}

export function useRightPanel(name: string) {
  const [state, setState] = useState(() => read(name));
  // No saved width: the separator still reports the panel's laid-out width.
  const [laidOut, setLaidOut] = useState<number>();
  const measure = (edge: HTMLDivElement | null) => {
    const width = edge?.parentElement ? Math.round(edge.parentElement.getBoundingClientRect().width) : 0;
    if (width && width !== laidOut) setLaidOut(width);
  };
  const save = (next: { width: number | undefined; collapsed: boolean }) => {
    setState(next);
    try { localStorage.setItem(storeKey(name), JSON.stringify(next)); } catch { /* storage full or off: the panel still works */ }
  };
  const resize = (width: number) => save({ width: clampWidth(width), collapsed: false });
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const panel = event.currentTarget.parentElement;
    if (!panel) return;
    event.preventDefault();
    const handle = event.currentTarget, startX = event.clientX, start = panel.getBoundingClientRect().width;
    const rtl = getComputedStyle(panel).direction === "rtl";
    handle.setPointerCapture(event.pointerId);
    let width = start;
    const move = (next: globalThis.PointerEvent) => {
      width = clampWidth(start + (rtl ? next.clientX - startX : startX - next.clientX));
      panel.style.setProperty("--right-panel-width", `${width}px`);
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
    const current = event.currentTarget.parentElement?.getBoundingClientRect().width ?? rightPanelMin;
    if (event.key === "ArrowLeft") resize(current + step);
    else if (event.key === "ArrowRight") resize(current - step);
    else if (event.key === "Home") resize(rightPanelMin);
    else if (event.key === "End") resize(rightPanelMax());
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const toggle = () => save({ ...state, collapsed: !state.collapsed });
  return {
    collapsed: state.collapsed,
    attributes: {
      "data-right-panel": name,
      "data-collapsed": state.collapsed || undefined,
      style: state.width ? { "--right-panel-width": `${state.width}px` } as CSSProperties : undefined,
    },
    edge: !state.collapsed && <div ref={measure} className="right-panel-edge" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={t("Resize panel")} title={t("Resize panel")} aria-valuemin={rightPanelMin} aria-valuenow={state.width ?? laidOut ?? rightPanelMin}
      onPointerDown={drag} onKeyDown={keys} onDoubleClick={() => save({ width: undefined, collapsed: state.collapsed })} />,
    toggle: <button type="button" className="icon-button right-panel-toggle" aria-expanded={!state.collapsed}
      aria-label={t(state.collapsed ? "Expand panel" : "Collapse panel")} title={t(state.collapsed ? "Expand panel" : "Collapse panel")} onClick={toggle}>
      {state.collapsed ? <PanelRightOpen size={16} aria-hidden="true" /> : <PanelRightClose size={16} aria-hidden="true" />}
    </button>,
  };
}
