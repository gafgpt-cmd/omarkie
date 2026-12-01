// A study-deck card's twin in the FSRS queue: its source and its magnet, stable per deck card id.
// No dependencies: the renderer loads this through shared/fold-course.mjs.
export const deckSource = "deck";

// Two FNV-1a passes, 64 bits: an id too long for a magnet still maps to one short, stable name.
function fnv(text, seed) {
  let hash = seed;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

export function deckMagnet(id) {
  const magnet = `deck-${id}`;
  return /^[\w.:-]+$/.test(id) && magnet.length <= 64 ? magnet : `deck-${fnv(id, 2166136261)}${fnv(id, 3735928559)}`;
}
