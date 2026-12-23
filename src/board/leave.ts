// Boards whose work may not be on disk yet. Quitting, closing and switching folder or tile all ask here first:
// leave() writes what is pending and resolves false when the board has to stay on screen; close() then takes it away.
export interface BoardGuard { unsaved(): boolean; leave(): Promise<boolean>; close?(): void }
const guards = new Set<BoardGuard>(), listeners = new Set<() => void>();

export const boardsOpen = () => guards.size > 0;
export const boardsUnsaved = () => [...guards].some(guard => guard.unsaved());
export const boardsChanged = () => { for (const listener of listeners) listener(); };
export function watchBoards(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function guardBoard(guard: BoardGuard) {
  guards.add(guard);
  boardsChanged();
  return () => { guards.delete(guard); boardsChanged(); };
}
export async function leaveBoards() {
  for (const guard of [...guards]) if (!await guard.leave()) return false;
  return true;
}
export async function closeBoards() {
  const open = [...guards];
  if (!await leaveBoards()) return false;
  for (const guard of open) guard.close?.();
  return true;
}
// A save that never answers must not hold the window open for good: resolves false after the deadline.
export const answered = (work: Promise<unknown>, deadline = 10_000) => new Promise<boolean>(resolve => {
  const timer = setTimeout(() => resolve(false), deadline);
  void work.finally(() => { clearTimeout(timer); resolve(true); });
});
