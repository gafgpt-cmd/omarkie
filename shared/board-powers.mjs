// Board powers: walk, search, tidy, story order, ledger and ink-to-SVG for JSON Canvas boards.
// Pure functions, no DOM: the board view and tests share them. Custom keys use the x-omarkie- prefix,
// so Obsidian keeps them and ignores them.
import { inkPath } from "./ink-core.mjs";
import { canvasEdges, canvasLimits, canvasNodes, snapToGrid } from "./json-canvas.mjs";

export const pinKey = "x-omarkie-pin";
export const kindKey = "x-omarkie-kind";
export const captionKey = "x-omarkie-caption";
export const relationKey = "x-omarkie-relation";
export const weightKey = "x-omarkie-weight";
export const relations = ["supports", "contradicts"];
export const cardKinds = ["sticky", "ink", "sketch", "photo"];
export const imageFile = /\.(png|jpe?g|gif|webp|svg)$/i;
// Keys that tie a text card to where it came from: a clip, a Glass element, a study sheet.
const sourceKeys = ["x-omarkie-clip", "x-omarkie-link", "x-omarkie-estudio"];
// A citation, wikilink, Markdown link or bare URL in the card text also counts as a source.
const citedText = /\[\[[^\]]+\]\]|\[@[^\]]+\]|\]\([^)]+\)|https?:\/\/\S+/;

const center = node => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });
const cards = canvas => canvasNodes(canvas).filter(node => node.type !== "group" && [node.x, node.y, node.width, node.height].every(Number.isFinite));
const byPosition = (a, b) => a.y - b.y || a.x - b.x;

export const pinned = node => node?.[pinKey] === true;
export const cardKind = node => cardKinds.includes(node?.[kindKey]) ? node[kindKey] : null;
export const edgeRelation = edge => relations.includes(edge?.[relationKey]) ? edge[relationKey] : null;
export const edgeWeight = edge => [1, 2, 3].includes(edge?.[weightKey]) ? edge[weightKey] : 1;

function neighbours(canvas) {
  const ids = new Set(cards(canvas).map(node => node.id)), links = new Map([...ids].map(id => [id, new Set()]));
  for (const edge of canvasEdges(canvas)) {
    if (!ids.has(edge.fromNode) || !ids.has(edge.toNode) || edge.fromNode === edge.toNode) continue;
    links.get(edge.fromNode).add(edge.toNode);
    links.get(edge.toNode).add(edge.fromNode);
  }
  return links;
}

// Follow the string: the connected card that lies in the arrow's direction, nearest along it first.
export function followString(canvas, fromId, direction) {
  const byId = new Map(cards(canvas).map(node => [node.id, node])), from = byId.get(fromId);
  const axis = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[direction];
  if (!from || !axis) return null;
  const origin = center(from);
  let best = null, bestScore = Infinity;
  for (const id of neighbours(canvas).get(fromId) ?? []) {
    const point = center(byId.get(id)), dx = point.x - origin.x, dy = point.y - origin.y;
    const along = dx * axis[0] + dy * axis[1], across = Math.abs(dx * axis[1] - dy * axis[0]);
    if (along <= 0) continue;
    const score = along + 2 * across;
    if (score < bestScore) { best = id; bestScore = score; }
  }
  return best;
}

const fold = text => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Search: the ids whose words match; null for an empty query (nothing dims).
export function searchMatches(canvas, query) {
  const wanted = fold(query).trim();
  if (!wanted) return null;
  const terms = wanted.split(/\s+/);
  return new Set(canvasNodes(canvas).filter(node => {
    const words = fold([node.text, node.label, node.file, node.url, node[captionKey]].filter(value => typeof value === "string").join(" "));
    return terms.every(term => words.includes(term));
  }).map(node => node.id));
}

// The pieces of the board, each a list of connected cards; the biggest hub of each is its root.
function components(canvas, links, rootId) {
  const list = cards(canvas).sort(byPosition), seen = new Set(), parts = [];
  const order = rootId && links.has(rootId) ? [list.find(node => node.id === rootId), ...list.filter(node => node.id !== rootId)] : list;
  for (const start of order) {
    if (seen.has(start.id)) continue;
    const part = [], queue = [start.id];
    seen.add(start.id);
    while (queue.length) {
      const id = queue.shift();
      part.push(id);
      for (const next of links.get(id)) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
    parts.push(part);
  }
  return parts.map((part, index) => {
    if (index === 0 && rootId && part.includes(rootId)) return { part, root: rootId };
    const root = part.reduce((best, id) => links.get(id).size > links.get(best).size ? id : best, part[0]);
    return { part, root };
  });
}

function spanningTree(root, links, inside) {
  const children = new Map([[root, []]]), depth = new Map([[root, 0]]), queue = [root];
  while (queue.length) {
    const id = queue.shift();
    for (const next of [...links.get(id)].sort()) if (inside.has(next) && !depth.has(next)) {
      depth.set(next, depth.get(id) + 1);
      children.get(id).push(next);
      children.set(next, []);
      queue.push(next);
    }
  }
  return { children, depth };
}

// Tidy: lay connected cards out as a tree (left to right) or a mindmap (rings round the root).
// The root keeps its place, pinned cards never move, and the result is one setGeometry change set.
export function tidyLayout(canvas, { root: rootId, mode = "tree", gap = 2 * canvasLimits.grid } = {}) {
  const links = neighbours(canvas), byId = new Map(cards(canvas).map(node => [node.id, node])), changes = {};
  let below = -Infinity;
  for (const { part, root } of components(canvas, links, rootId)) {
    if (part.length < 2) continue;
    const { children } = spanningTree(root, links, new Set(part)), anchor = byId.get(root);
    const width = Math.max(...part.map(id => byId.get(id).width)), place = {};
    if (mode === "radial") {
      const leaves = new Map(), count = id => leaves.get(id) ?? (leaves.set(id, children.get(id).length ? children.get(id).reduce((sum, child) => sum + count(child), 0) : 1), leaves.get(id));
      count(root);
      const ring = Math.max(...part.map(id => Math.max(byId.get(id).width, byId.get(id).height))) + gap * 2, middle = center(anchor);
      const spread = (id, start, end, level) => {
        let at = start;
        for (const child of children.get(id)) {
          const share = (end - start) * leaves.get(child) / leaves.get(id), angle = at + share / 2, node = byId.get(child);
          place[child] = { x: middle.x + Math.cos(angle) * ring * level - node.width / 2, y: middle.y + Math.sin(angle) * ring * level - node.height / 2 };
          spread(child, at, at + share, level + 1);
          at += share;
        }
      };
      place[root] = { x: anchor.x, y: anchor.y };
      spread(root, -Math.PI / 2, Math.PI * 1.5, 1);
    } else {
      let row = anchor.y;
      const lay = (id, level) => {
        const node = byId.get(id), kids = children.get(id), x = anchor.x + level * (width + gap * 2);
        if (!kids.length) { place[id] = { x, y: row }; row += node.height + gap; return place[id].y + node.height / 2; }
        const middles = kids.map(child => lay(child, level + 1));
        const middle = (middles[0] + middles.at(-1)) / 2;
        place[id] = { x, y: middle - node.height / 2 };
        return middle;
      };
      lay(root, 0);
      const lift = place[root].y - anchor.y;
      for (const id of part) place[id].y -= lift;
    }
    // A second piece of the board goes below the first, never on top of it.
    const top = Math.min(...part.map(id => place[id].y)), shift = Number.isFinite(below) && top < below ? below - top : 0;
    for (const id of part) {
      const node = byId.get(id);
      if (id === root || pinned(node)) continue;
      changes[id] = { x: snapToGrid(place[id].x), y: snapToGrid(place[id].y + shift) };
    }
    below = Math.max(below, ...part.map(id => (changes[id]?.y ?? byId.get(id).y) + byId.get(id).height + gap * 2));
  }
  return changes;
}

// Story order: follow the arrows from where the string starts, nearer cards first, then any card left.
export function stringOrder(canvas, startId) {
  const list = cards(canvas).sort(byPosition), ids = new Set(list.map(node => node.id)), byId = new Map(list.map(node => [node.id, node]));
  const out = new Map(list.map(node => [node.id, []])), incoming = new Map(list.map(node => [node.id, 0]));
  for (const edge of canvasEdges(canvas)) {
    if (!ids.has(edge.fromNode) || !ids.has(edge.toNode) || edge.fromNode === edge.toNode) continue;
    out.get(edge.fromNode).push(edge.toNode);
    incoming.set(edge.toNode, incoming.get(edge.toNode) + 1);
  }
  const order = [], seen = new Set();
  const walk = id => {
    if (seen.has(id)) return;
    seen.add(id);
    order.push(id);
    for (const next of out.get(id).sort((a, b) => byPosition(byId.get(a), byId.get(b)))) walk(next);
  };
  if (startId && ids.has(startId)) walk(startId);
  for (const node of list) if (!incoming.get(node.id) && out.get(node.id).length) walk(node.id);
  for (const node of list) if (out.get(node.id).length || incoming.get(node.id)) walk(node.id);
  return order;
}

// Claim ledger: contradicting pairs, and claim cards (plain text cards, not stickies) with nothing to back them.
export function claimLedger(canvas) {
  const byId = new Map(cards(canvas).map(node => [node.id, node]));
  const contradictions = canvasEdges(canvas).filter(edge => edgeRelation(edge) === "contradicts" && byId.has(edge.fromNode) && byId.has(edge.toNode))
    .map(edge => ({ edge: edge.id, from: edge.fromNode, to: edge.toNode }));
  const unsourced = [...byId.values()].filter(node => node.type === "text" && !cardKind(node)
    && !sourceKeys.some(key => node[key]) && !citedText.test(String(node.text ?? ""))).sort(byPosition).map(node => node.id);
  return { contradictions, unsourced };
}

const round = value => Math.round(value * 10) / 10;
// Pen strokes (board units) to a standalone SVG file and the card box that holds it where it was drawn.
// arrow: a straight shaft from the first point to the last, with a head.
export function inkSvg(points, { color = "#b42318", size = 4, arrow = false } = {}) {
  if (!Array.isArray(points) || !points.length) return null;
  const line = arrow ? [points[0], points.at(-1)] : points;
  const head = arrow ? Math.max(14, size * 4) : 0, pad = size * 2 + head;
  const xs = line.map(point => point[0]), ys = line.map(point => point[1]);
  let left = Math.min(...xs) - pad, top = Math.min(...ys) - pad, right = Math.max(...xs) + pad, bottom = Math.max(...ys) + pad;
  for (const [low, high, set] of [[left, right, (a, b) => { left = a; right = b; }], [top, bottom, (a, b) => { top = a; bottom = b; }]])
    if (high - low < canvasLimits.minSize) { const grow = (canvasLimits.minSize - (high - low)) / 2; set(low - grow, high + grow); }
  left = Math.floor(left); top = Math.floor(top);
  const width = Math.ceil(right - left), height = Math.ceil(bottom - top);
  const local = line.map(([x, y, pressure]) => [round(x - left), round(y - top), pressure ?? 0.5]);
  let body;
  if (arrow) {
    const [[x1, y1], [x2, y2]] = local, angle = Math.atan2(y2 - y1, x2 - x1);
    const wing = side => `${round(x2 - head * Math.cos(angle + side * 0.45))} ${round(y2 - head * Math.sin(angle + side * 0.45))}`;
    body = `<path d="M ${x1} ${y1} L ${x2} ${y2} M ${wing(1)} L ${x2} ${y2} L ${wing(-1)}" fill="none" stroke="${color}" stroke-width="${size}" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else body = `<path d="${inkPath(local, { tool: "pen", size })}" fill="${color}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>\n`;
  return { svg, x: left, y: top, width, height };
}
