import type { Dispatch, SetStateAction } from "react";

// Takes the marks that go out of a list on the page, and answers with the way back for a delete the store refuses.
// Each comes back before the mark that followed it, so overlapping marks keep their paint order.
export function takeOut<T extends { id: string }>(set: Dispatch<SetStateAction<T[]>>, goes: (item: T) => boolean) {
  let before: readonly T[] = [];
  set(current => {
    before = current;
    return current.some(goes) ? current.filter(item => !goes(item)) : current;
  });
  return () => set(current => {
    const next = [...current];
    for (const [index, item] of [...before.entries()].reverse()) {
      // A reload that came first has already put it back.
      if (!goes(item) || next.some(other => other.id === item.id)) continue;
      const follower = before.slice(index + 1).find(other => next.some(({ id }) => id === other.id));
      next.splice(follower ? next.findIndex(({ id }) => id === follower.id) : next.length, 0, item);
    }
    return next.length === current.length ? current : next;
  });
}
