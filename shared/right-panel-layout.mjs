// Pure width and state transitions for right-side panels (normal, wide, collapsed).

export const RIGHT_PANEL_MIN = 240;
export const PAGE_MIN = 360;

export function normalRightPanelMax(innerWidth, beside) {
  return Math.max(
    RIGHT_PANEL_MIN,
    Math.min(Math.round(innerWidth * 0.6), Math.floor(innerWidth - beside - PAGE_MIN)),
  );
}

export function wideRightPanelWidth(innerWidth, beside) {
  return Math.max(
    RIGHT_PANEL_MIN,
    Math.min(Math.round(innerWidth * 0.8), Math.floor(innerWidth - beside - PAGE_MIN)),
  );
}

export function nextRightPanelState(state, action) {
  const current = {
    width: typeof state?.width === "number" && Number.isFinite(state.width) ? Math.round(state.width) : undefined,
    collapsed: state?.collapsed === true,
    wide: state?.wide === true,
  };
  if (action.type === "toggle-collapse") {
    const collapsed = !current.collapsed;
    return { ...current, collapsed, ...(collapsed ? { wide: false } : {}) };
  }
  if (action.type === "toggle-wide") {
    const wide = !current.wide;
    return { ...current, collapsed: false, wide };
  }
  if (action.type === "set-wide") {
    return { ...current, collapsed: false, wide: Boolean(action.wide) };
  }
  if (action.type === "resize") {
    return { width: Math.round(action.width), collapsed: false, wide: false };
  }
  if (action.type === "reset") {
    return { width: undefined, collapsed: current.collapsed, wide: false };
  }
  return current;
}
