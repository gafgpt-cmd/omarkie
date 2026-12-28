// Spatial recall: a review card that also sits on its note's board is asked "where was it?".
// The scene is the card and its nearest neighbours, framed by their bounds; groups stay out.
import { cardLink } from "./board-links.mjs";
import { allOpen, isScrap, openNote, shownCard } from "./board-notes.mjs";
import { canvasNodes, nodeBounds } from "./json-canvas.mjs";

const center = node => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });

// The board card for a review card: same note, and the Glass element it was sent from. A card in Scraps has no place to ask for.
export function recallCard(canvas, { note, magnet }) {
  if (!note || !magnet) return null;
  return canvasNodes(allOpen(canvas)).find(node => {
    const link = cardLink(node);
    return link && link.file === note && link.id === magnet && !isScrap(node);
  }) ?? null;
}

export function recallScene(board, review, neighbours = 8) {
  const found = recallCard(board, review);
  if (!found) return null;
  // Inside a closed note, the card's place is the one it has once that note opens.
  const canvas = openNote(board, shownCard(board, found.id).id, { reading: true }), target = recallCard(canvas, review);
  const at = center(target);
  const near = canvasNodes(canvas).filter(node => node.id !== target.id && node.type !== "group" && !isScrap(node))
    .map(node => ({ node, distance: Math.hypot(center(node).x - at.x, center(node).y - at.y) }))
    .sort((a, b) => a.distance - b.distance).slice(0, neighbours).map(item => item.node);
  const bounds = nodeBounds([target, ...near]);
  const pad = Math.max(40, Math.round(Math.max(bounds.width, bounds.height) * 0.06));
  return { target, neighbours: near, frame: { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + pad * 2, height: bounds.height + pad * 2 } };
}
