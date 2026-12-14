// Fold layer row status: route badge, age dot and state, from the ladder's saved state and live run.
// Pure: the Layers panel renders it; the words are the view's.

/**
 * @param {{ supported?: boolean, busy?: boolean, state?: { stale?: number, running?: boolean, route?: { route?: string } } | null, run?: { running?: boolean, done?: number, total?: number } | null }} ladder
 */
export function foldRowState(ladder) {
  const route = ladder?.supported && ladder.state?.route?.route || "local";
  const stale = !!ladder?.state?.stale;
  const run = ladder?.run;
  const writing = !!(ladder?.busy || run?.running || ladder?.state?.running);
  const state = writing ? "writing" : stale ? "stale" : "local";
  return { route, age: stale ? "stale" : "fresh", state, done: writing ? run?.done ?? 0 : 0, total: writing ? run?.total ?? 0 : 0 };
}
