// A stroke is stored when the hand lets go. A note that changes, closes or moves under the hand takes that release away,
// so whoever holds a stroke registers how it ends, and whatever takes the note away ends it first.
const held = new Set<() => unknown>();

export function holdInk(finish: () => unknown) {
  held.add(finish);
  return () => { held.delete(finish); };
}
// Runs every finish before it returns, while the page still lies as it was drawn on. Settles once a highlight's own save has answered.
export const finishInkInHand = () => Promise.allSettled([...held].map(async finish => finish()));
