// Several notes on one board. An open note is a group holding its parts; a closed one is a plain note card with the
// same id that keeps the parts under one extra key, so other apps show a card and every link has a card to hold to.
import { addEdge, CanvasError, canvasEdges, canvasIds, canvasLimits, canvasNodes, groupMembers, inspectCanvas, newCanvasId, nodeBounds, setGeometry } from "./json-canvas.mjs";
import { claimLedger, searchMatches, stringOrder, tidyLayout } from "./board-powers.mjs";

export const noteKey = "x-omarkie-note";
export const closedKey = "x-omarkie-closed";
// On a link that ends on a closed note: the part each end belongs to.
export const heldKey = "x-omarkie-held";
// On an open note: the cards that made room for it, with their places before and after.
export const madeRoomKey = "x-omarkie-made-room";
// On an open note whose card was not the usual size: the size it closes back to.
const cardKey = "x-omarkie-card";
const scrapsKey = "x-omarkie-scraps";
const scrapKey = "x-omarkie-scrap";
export const closedSize = { width: 240, height: 100 };
const notePadding = { side: 40, top: 60, bottom: 40 };
const gap = canvasLimits.grid * 2;

const record = value => !!value && typeof value === "object" && !Array.isArray(value);
export const isScraps = node => node?.type === "group" && node[scrapsKey] === true;
export const isScrap = node => isScraps(node) || node?.[scrapKey] === true;
export const isOpenNote = node => node?.type === "group" && typeof node[noteKey] === "string";

const checked = new WeakMap();
/** What a closed note keeps, or null for any other card and for a record another app damaged. */
export function closedNote(node) {
  if (node?.type !== "file" || !record(node[closedKey])) return null;
  if (!checked.has(node)) {
    const kept = node[closedKey];
    const box = { id: "box", type: "group", x: kept.x, y: kept.y, width: kept.width, height: kept.height, label: kept.label };
    checked.set(node, Array.isArray(kept.nodes) && Array.isArray(kept.edges) && kept.edges.every(record)
      && inspectCanvas({ nodes: [box] }).editable && inspectCanvas({ nodes: kept.nodes }).editable ? kept : null);
  }
  return checked.get(node);
}
/** The note a card on the board opens into, open or closed; undefined for any other card. */
export const noteOf = node => isOpenNote(node) ? node[noteKey] : closedNote(node) ? node.file : undefined;

const inside = (inner, outer) => inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
export const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const rect = ({ x, y, width, height }) => ({ x, y, width, height });
const same = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

// Moves and sizes cards. A long note is taller than the size a card can be dragged to, so its box is not cut to that.
function place(canvas, changes) {
  let changed = false;
  const nodes = canvasNodes(canvas).map(node => {
    const next = { ...node, ...changes[node.id] };
    if (same(node, next)) return node;
    changed = true;
    return { ...next, x: Math.round(next.x), y: Math.round(next.y) };
  });
  return changed ? { ...canvas, nodes } : canvas;
}

/** Sizes a card the reader dragged by its edge. An open note keeps the length its parts need. */
export function resizeCard(canvas, id, box) {
  const size = value => Math.max(canvasLimits.minSize, value), wanted = { ...box, width: size(box.width), height: size(box.height) };
  return isOpenNote(canvasNodes(canvas).find(node => node.id === id)) ? place(canvas, { [id]: wanted }) : setGeometry(canvas, { [id]: wanted });
}

const owned = new WeakMap();
/** The open note each card is inside of, by card id. A card inside two belongs to the smaller; a note is never another's part. */
export function noteOwners(canvas) {
  if (!owned.has(canvas)) {
    const nodes = canvasNodes(canvas), notes = nodes.filter(isOpenNote).sort((a, b) => a.width * a.height - b.width * b.height), owners = new Map();
    if (notes.length) for (const node of nodes) {
      if (noteOf(node) !== undefined || isScrap(node)) continue;
      const note = notes.find(item => inside(node, item));
      if (note) owners.set(node.id, note.id);
    }
    owned.set(canvas, owners);
  }
  return owned.get(canvas);
}
export const noteMembers = (canvas, id) => [...noteOwners(canvas)].flatMap(([card, note]) => note === id ? [card] : []);
/** What moves with a group: an open note takes its own parts, any other group what it holds. A part never leaves its
    note because a group crosses the note. */
export function travellers(canvas, id) {
  const node = canvasNodes(canvas).find(item => item.id === id);
  if (isOpenNote(node)) return noteMembers(canvas, id);
  const inGroup = new Set(groupMembers(canvas, id)), owners = noteOwners(canvas);
  const held = [...inGroup].filter(card => !owners.has(card) || inGroup.has(owners.get(card))), all = new Set(held);
  for (const card of held) for (const part of noteMembers(canvas, card)) all.add(part);
  return [...all];
}

/** Moves cards, each open note and group with what travels with it. */
export function moveCards(canvas, ids, dx, dy) {
  const byId = new Map(canvasNodes(canvas).map(node => [node.id, node])), moved = new Set(ids);
  for (const id of ids) if (byId.get(id)?.type === "group") for (const member of travellers(canvas, id)) moved.add(member);
  return place(canvas, Object.fromEntries([...moved].flatMap(id => byId.has(id) ? [[id, { x: byId.get(id).x + dx, y: byId.get(id).y + dy }]] : [])));
}

// Every other card's place: when it is unchanged since a note opened or closed, turning it back puts each card back exactly.
function surroundings(canvas, id, parts = new Set()) {
  let hash = 0x811c9dc5;
  for (const node of canvasNodes(canvas)) if (node.id !== id && !parts.has(node.id) && !isScrap(node))
    for (const char of `${node.id}:${node.x},${node.y},${node.width},${node.height};`) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** Links whose remembered part is on the board again end on that part. */
export function release(canvas) {
  if (!canvasEdges(canvas).some(edge => record(edge[heldKey]))) return canvas;
  const ids = new Set(canvasNodes(canvas).map(node => node.id)), back = held => record(held) && (ids.has(held.from) || ids.has(held.to));
  if (!canvasEdges(canvas).some(edge => back(edge[heldKey]))) return canvas;
  return { ...canvas, edges: canvasEdges(canvas).map(edge => {
    const held = edge[heldKey];
    if (!back(held)) return edge;
    const next = { ...edge }, left = { ...held };
    if (ids.has(held.from)) { next.fromNode = held.from; delete left.from; }
    if (ids.has(held.to)) { next.toNode = held.to; delete left.to; }
    if (Object.keys(left).length) next[heldKey] = left; else delete next[heldKey];
    return next;
  }) };
}

// Folds `members` into the note's card. `kept` carries what the last closing recorded about the cards around it.
function fold(canvas, id, members, size, kept = {}) {
  const hidden = new Set(members), group = canvasNodes(canvas).find(node => node.id === id), nodes = [], edges = [], stored = [];
  const { type: _type, label, width, height, x, y, [noteKey]: file, [madeRoomKey]: _room, [cardKey]: _card, ...extras } = group;
  const parts = canvasNodes(canvas).filter(node => hidden.has(node.id));
  for (const edge of canvasEdges(canvas)) {
    const from = hidden.has(edge.fromNode), to = hidden.has(edge.toNode);
    if (!from && !to) { edges.push(edge); continue; }
    if ((from || edge.fromNode === id) && (to || edge.toNode === id)) { stored.push(edge); continue; }
    const held = { ...(record(edge[heldKey]) ? edge[heldKey] : {}), ...(from ? { from: edge.fromNode } : { to: edge.toNode }) };
    edges.push({ ...edge, ...(from ? { fromNode: id } : { toNode: id }), [heldKey]: held });
  }
  const closed = { ...extras, id, type: "file", file, x, y, ...size, [closedKey]: { ...(label === undefined ? {} : { label }), x, y, width, height, nodes: parts, edges: stored, ...kept } };
  for (const node of canvasNodes(canvas)) if (node.id === id) nodes.push(closed); else if (!hidden.has(node.id)) nodes.push(node);
  return { ...canvas, nodes, edges };
}

// Puts a closed note's parts back where its card is now, moving no other card. A board can keep more in its closed notes
// than it may show at once, and reading it must still work, so the limit is held where a note opens or is added.
function unfold(canvas, id) {
  const card = canvasNodes(canvas).find(node => node.id === id), kept = closedNote(card);
  if (!kept) return canvas;
  const dx = card.x - kept.x, dy = card.y - kept.y, taken = canvasIds(canvas), renamed = new Map();
  // Another app can have used a stored id for a new card.
  for (const item of [...kept.nodes, ...kept.edges]) if (taken.has(item.id)) { const fresh = newCanvasId(taken); taken.add(fresh); renamed.set(item.id, fresh); }
  const now = value => renamed.get(value) ?? value;
  const { type: _type, file, [closedKey]: _closed, ...extras } = card;
  const group = { ...extras, type: "group", ...(kept.label === undefined ? {} : { label: kept.label }), width: kept.width, height: kept.height, [noteKey]: file, ...(card.width === closedSize.width && card.height === closedSize.height ? {} : { [cardKey]: { width: card.width, height: card.height } }) };
  const parts = kept.nodes.map(node => ({ ...node, id: now(node.id), x: node.x + dx, y: node.y + dy }));
  const present = new Set([...canvasNodes(canvas), ...parts].map(node => node.id));
  const back = kept.edges.map(edge => ({ ...edge, id: now(edge.id), fromNode: now(edge.fromNode), toNode: now(edge.toNode) }))
    .filter(edge => present.has(edge.fromNode) && present.has(edge.toNode));
  const edges = canvasEdges(canvas).map(edge => {
    const held = edge[heldKey];
    if (!renamed.size || !record(held)) return edge;
    return { ...edge, [heldKey]: { ...held, ...(edge.fromNode === id && held.from ? { from: now(held.from) } : {}), ...(edge.toNode === id && held.to ? { to: now(held.to) } : {}) } };
  });
  return release({ ...canvas, nodes: canvasNodes(canvas).flatMap(node => node.id === id ? [group, ...parts] : [node]), edges: [...edges, ...back] });
}

/** Runs `change` with the notes' parts on the board, then closes again those that were closed. Nothing else moves. */
export function withNotesOpen(canvas, change, wanted = () => true) {
  const closed = canvasNodes(canvas).filter(node => closedNote(node) && wanted(node));
  if (!closed.length) return change(canvas);
  const opened = closed.reduce((next, node) => unfold(next, node.id), canvas), before = new Set(canvasNodes(opened).map(node => node.id));
  const changed = change(opened);
  if (changed === opened) return canvas;
  return closed.reduce((next, node) => {
    const group = canvasNodes(next).find(item => item.id === node.id), kept = node[closedKey];
    if (!isOpenNote(group)) return next;
    const start = canvasNodes(opened).findIndex(item => item.id === node.id) + 1;
    const own = new Set(canvasNodes(opened).slice(start, start + kept.nodes.length).map(item => item.id));
    const members = canvasNodes(next).filter(item => own.has(item.id) || !before.has(item.id) && noteOf(item) === undefined && !isScrap(item) && inside(item, group)).map(item => item.id);
    // A note that moved or grew while closed has to look for room again when it opens.
    const still = same(group, { ...kept, x: node.x, y: node.y }) && node.x === kept.x && node.y === kept.y;
    return fold(next, node.id, members, { width: node.width, height: node.height }, still ? { ...(kept.around ? { around: kept.around } : {}), ...(kept.seen ? { seen: kept.seen } : {}) } : {});
  }, changed);
}
/** The board with every note's parts on it, for reading: order, search, sources. */
export function allOpen(canvas) {
  let whole = canvas;
  withNotesOpen(canvas, opened => whole = opened);
  return whole;
}
/** The card that shows `id` on the board now: itself, or the closed note keeping it. */
export function shownCard(canvas, id) {
  const nodes = canvasNodes(canvas);
  return nodes.find(node => node.id === id) ?? nodes.find(node => closedNote(node)?.nodes.some(part => part.id === id));
}

// What stands on the board as one piece: a group with what it holds, an open note with its parts, or a card.
function pieces(nodes) {
  const canvas = { nodes }, groups = nodes.filter(node => node.type === "group").sort((a, b) => b.width * b.height - a.width * a.height);
  const placed = new Set(), list = [];
  for (const node of [...groups, ...nodes]) {
    if (placed.has(node.id) || isScrap(node)) continue;
    const ids = [node.id, ...(node.type === "group" ? travellers(canvas, node.id) : [])].filter(id => !placed.has(id));
    for (const id of ids) placed.add(id);
    list.push({ ids, box: rect(node), dx: 0, dy: 0 });
  }
  return list;
}
const upToGrid = value => Math.ceil(value / canvasLimits.grid) * canvasLimits.grid;
// `box` grew from `was`: what it now covers moves right when it was to the right, else down, and moves on what it meets.
// What already lay on `was` stays, unless the note is opening: that card would become one of its parts.
function shove(list, was, box, opening) {
  const grown = { box }, queue = [grown], away = new Map();
  for (let turns = 0; queue.length && turns < 20_000; turns++) {
    const by = queue.shift();
    for (const piece of list) {
      if (piece === by || !overlaps(piece.box, by.box) || !opening && by === grown && overlaps(piece.box, was)) continue;
      if (!away.has(piece)) away.set(piece, piece.box.x >= was.x + was.width);
      const right = away.get(piece), dx = right ? upToGrid(by.box.x + by.box.width + gap - piece.box.x) : 0, dy = right ? 0 : upToGrid(by.box.y + by.box.height + gap - piece.box.y);
      piece.dx += dx; piece.dy += dy;
      piece.box = { ...piece.box, x: piece.box.x + dx, y: piece.box.y + dy };
      if (!queue.includes(piece)) queue.push(piece);
    }
  }
}

/** Makes room for a note whose card or box was `was`: what it now covers moves aside and groups around it grow.
    `parts` names the parts of a note that is opening, since a card its box now covers is not one of them. */
function makeRoom(canvas, id, was, parts) {
  const nodes = canvasNodes(canvas), byId = new Map(nodes.map(node => [node.id, node])), own = new Set([id, ...parts ?? noteMembers(canvas, id)]), changes = {};
  const around = nodes.filter(node => node.type === "group" && !own.has(node.id) && !isScrap(node) && !isOpenNote(node) && inside(was, node))
    .sort((a, b) => a.width * a.height - b.width * b.height);
  const skip = new Set([...own, ...around.map(node => node.id)]), list = pieces(nodes.filter(node => !skip.has(node.id)));
  const opened = rect(byId.get(id));
  let box = opened, before = was;
  for (const group of [...around, null]) {
    const level = list.filter(piece => !piece.done && (!group || inside(piece.box, group)));
    for (const piece of level) piece.done = true;
    // A card across a group's edge is outside the group and can still lie under the note opening in it.
    if (parts) shove(level, was, opened, true);
    if (!parts || box !== opened) shove(level, before, box, false);
    for (const piece of level) if (piece.dx || piece.dy) for (const card of piece.ids) { const { x, y } = byId.get(card); changes[card] = { x: x + piece.dx, y: y + piece.dy }; }
    if (!group) break;
    const holds = nodeBounds([box, ...level.map(piece => piece.box)]);
    const right = Math.max(group.x + group.width, upToGrid(holds.x + holds.width + gap)), bottom = Math.max(group.y + group.height, upToGrid(holds.y + holds.height + gap));
    before = rect(group);
    box = inside(holds, group) ? before : { x: group.x, y: group.y, width: right - group.x, height: bottom - group.y };
    if (!same(before, box)) changes[group.id] = box;
  }
  return place(canvas, changes);
}
const placesOf = canvas => new Map(canvasNodes(canvas).map(node => [node.id, rect(node)]));

const tooLarge = () => new CanvasError("The board has too many cards or connections.", "CANVAS_TOO_LARGE");
/** Opens a closed note where its card is. Cards in the way make room, and go back when it closes. `reading` opens it only
    to look at, never to save, so a board at its limit can still be played and recalled. */
export function openNote(canvas, id, { reading = false } = {}) {
  const card = canvasNodes(canvas).find(node => node.id === id), kept = closedNote(card);
  if (!kept) return canvas;
  if (!reading && (canvasNodes(canvas).length + kept.nodes.length > canvasLimits.nodes || canvasEdges(canvas).length + kept.edges.length > canvasLimits.edges)) throw tooLarge();
  const there = new Set(canvasNodes(canvas).map(node => node.id)), opened = unfold(canvas, id), before = placesOf(opened);
  const parts = new Set(canvasNodes(opened).filter(node => !there.has(node.id)).map(node => node.id));
  const again = kept.seen !== undefined && card.x === kept.x && card.y === kept.y && kept.seen === surroundings(canvas, id);
  const next = again ? place(opened, Object.fromEntries((Array.isArray(kept.around) ? kept.around : []).filter(item => record(item?.open) && before.has(item.id)).map(item => [item.id, item.open])))
    : makeRoom(opened, id, rect(card), [...parts]);
  const moved = canvasNodes(next).flatMap(node => same(before.get(node.id), node) ? [] : [{ id: node.id, shut: before.get(node.id), open: rect(node) }]);
  if (moved.length) moved.push({ id, shut: rect(card), open: rect(before.get(id)), seen: surroundings(next, id, parts) });
  return moved.length ? { ...next, nodes: canvasNodes(next).map(node => node.id === id ? { ...node, [madeRoomKey]: moved } : node) } : next;
}

// The cards that made room and still stand there go back. If the board changed since, none does when one of them would
// leave its group or land on another card.
function giveBack(canvas, id, room) {
  const now = placesOf(canvas), self = room.find(item => item?.id === id), stayed = record(self?.shut) && same(self.shut, now.get(id));
  const back = room.filter(item => item?.id !== id && record(item?.shut) && record(item?.open) && now.has(item.id) && same(now.get(item.id), item.open));
  if (!back.length) return { canvas, around: [] };
  const next = place(canvas, Object.fromEntries(back.map(item => [item.id, item.shut]))), moved = new Set(back.map(item => item.id)), after = placesOf(next);
  if (stayed && self.seen === surroundings(canvas, id)) return { canvas: next, around: back };
  const cards = canvasNodes(canvas).filter(node => !isScrap(node));
  for (const card of cards) if (moved.has(card.id)) for (const other of cards) {
    // A card that lay on the closed note before it opened goes back there.
    if (card === other || stayed && (card.id === id || other.id === id)) continue;
    const [here, there] = [after.get(card.id), after.get(other.id)];
    if (other.type === "group" && inside(card, other) !== inside(here, there) || card.type === "group" && inside(other, card) !== inside(there, here)) return { canvas, around: [] };
    if (overlaps(here, there) && !overlaps(card, other)) return { canvas, around: [] };
  }
  return { canvas: next, around: back };
}

/** Closes an open note into a plain note card. Its parts, their places and their links are kept on the card. */
export function closeNote(canvas, id) {
  const group = canvasNodes(canvas).find(node => node.id === id);
  if (!isOpenNote(group)) return canvas;
  const card = group[cardKey], sized = value => Number.isFinite(value) && value >= canvasLimits.minSize && value <= canvasLimits.maxSize;
  const size = record(card) && sized(card.width) && sized(card.height) ? { width: card.width, height: card.height } : closedSize;
  const folded = fold(canvas, id, noteMembers(canvas, id), size), { canvas: next, around } = giveBack(folded, id, Array.isArray(group[madeRoomKey]) ? group[madeRoomKey] : []);
  const seen = surroundings(next, id);
  return { ...next, nodes: canvasNodes(next).map(node => node.id === id ? { ...node, [closedKey]: { ...node[closedKey], ...(around.length ? { around } : {}), seen } } : node) };
}

/** The box an open note needs to hold these cards. */
export function noteBox(cards) {
  const bounds = nodeBounds(cards) ?? { x: 0, y: 0, width: closedSize.width, height: 0 };
  return { x: bounds.x - notePadding.side, y: bounds.y - notePadding.top, width: bounds.width + notePadding.side * 2, height: bounds.height + notePadding.top + notePadding.bottom };
}
/** Puts loose parts of a note into one open note. A plain card for the note itself stays as it is. */
export function wrapNote(canvas, ids, { file, label, id = newCanvasId(canvasIds(canvas)) }) {
  const chosen = new Set(ids), nodes = canvasNodes(canvas), parts = nodes.filter(node => chosen.has(node.id)), at = nodes.findIndex(node => chosen.has(node.id));
  const group = { id, type: "group", label: label.slice(0, canvasLimits.label), ...noteBox(parts), [noteKey]: file };
  const rest = nodes.filter(node => !chosen.has(node.id)), first = nodes.slice(0, Math.max(0, at)).filter(node => !chosen.has(node.id)).length;
  return { ...canvas, nodes: [...rest.slice(0, first), group, ...parts, ...rest.slice(first)] };
}
/** Grows an open note over its new parts: the ones not already inside it go in a column under the rest. */
export function tuckIn(canvas, id, fresh, room = true) {
  const group = canvasNodes(canvas).find(node => node.id === id), added = new Set(fresh), changes = {};
  const held = canvasNodes(canvas).filter(node => !added.has(node.id) && noteOwners(canvas).get(node.id) === id);
  const loose = canvasNodes(canvas).filter(node => added.has(node.id) && (!inside(node, group) || held.some(card => overlaps(card, node))));
  if (!loose.length) return canvas;
  const inner = canvasNodes(canvas).filter(node => !loose.includes(node) && inside(node, group) && noteOf(node) === undefined && !isScrap(node));
  const bounds = nodeBounds(inner);
  let y = bounds ? bounds.y + bounds.height + gap : group.y + notePadding.top;
  const x = bounds ? bounds.x : group.x + notePadding.side;
  for (const card of loose) { changes[card.id] = { x, y }; y += card.height + gap; }
  const wide = Math.max(...loose.map(card => card.width));
  changes[id] = { width: Math.max(group.width, x + wide + notePadding.side - group.x), height: Math.max(group.height, y - gap + notePadding.bottom - group.y) };
  const next = place(canvas, changes);
  return room ? makeRoom(next, id, rect(group)) : next;
}
/** A part let go over a note goes fully inside it, so it is plainly in or out. The note grows for one larger than itself. */
export function settleInNote(canvas, ids) {
  const nodes = canvasNodes(canvas), notes = nodes.filter(isOpenNote), changes = {}, grown = new Map();
  for (const node of nodes) {
    if (!ids.includes(node.id) || node.type === "group" || noteOf(node) !== undefined || isScrap(node)) continue;
    const x = node.x + node.width / 2, y = node.y + node.height / 2;
    const note = notes.find(item => x > item.x && x < item.x + item.width && y > item.y && y < item.y + item.height);
    if (!note || inside(node, note)) continue;
    const box = grown.get(note.id) ?? rect(note), pad = canvasLimits.grid;
    const wide = Math.max(box.width, node.width + pad * 2), high = Math.max(box.height, node.height + notePadding.top + pad);
    grown.set(note.id, { ...box, width: wide, height: high });
    changes[node.id] = { x: Math.min(Math.max(node.x, box.x + pad), box.x + wide - pad - node.width), y: Math.min(Math.max(node.y, box.y + notePadding.top), box.y + high - pad - node.height) };
  }
  let next = place(canvas, changes);
  for (const [id, box] of grown) { const was = rect(nodes.find(node => node.id === id)); if (!same(was, box)) next = makeRoom(place(next, { [id]: box }), id, was); }
  return next;
}
/** A closed note made from its parts alone, ready to be put on a board. */
export function closedFrom(parts, { file, label }) {
  const whole = wrapNote(parts, canvasNodes(parts).map(node => node.id), { file, label }), id = canvasNodes(whole).find(isOpenNote).id;
  return canvasNodes(fold(whole, id, canvasNodes(parts).map(node => node.id), closedSize))[0];
}
/** Puts cards on the board side by side, in rows when there are many, right of everything already there. What closed notes
    keep counts too, so that all of them can be open at once. */
export function addSideBySide(canvas, cards) {
  const nodes = [...canvasNodes(canvas), ...cards], count = (own, list) => nodes.reduce((sum, node) => sum + (closedNote(node)?.[list].length ?? 0), own);
  if (count(nodes.length, "nodes") > canvasLimits.nodes || count(canvasEdges(canvas).length, "edges") > canvasLimits.edges) throw tooLarge();
  const bounds = nodeBounds(canvasNodes(canvas).filter(node => !isScrap(node))), columns = cards.length > 3 ? Math.ceil(Math.sqrt(cards.length)) : cards.length;
  const left = bounds ? upToGrid(bounds.x + bounds.width + gap * 2) : 0, top = bounds ? upToGrid(bounds.y) : 0;
  const wide = Math.max(...cards.map(card => card.width)) + gap * 1.5, high = Math.max(...cards.map(card => card.height)) + gap * 1.5;
  return { ...canvas, nodes: [...canvasNodes(canvas), ...cards.map((card, index) => ({ ...card, x: left + index % columns * wide, y: top + Math.floor(index / columns) * high }))] };
}

/** The sides a line between two cards leaves from and arrives at. */
export function nearestSides(from, to) {
  const dx = to.x + to.width / 2 - from.x - from.width / 2, dy = to.y + to.height / 2 - from.y - from.height / 2;
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? ["right", "left"] : ["left", "right"]) : (dy >= 0 ? ["bottom", "top"] : ["top", "bottom"]);
}
/** Links two cards into the chain, parts of closed notes included: the link then holds to the note's card and remembers
    the part. Without sides it takes the nearest ones. The same board comes back when the two are already linked that way
    round, or one of them is not on the board or is a scrap. */
export function linkParts(canvas, { from, to, ...edge }) {
  const [a, b] = [from, to].map(id => shownCard(canvas, id));
  if (!a || !b || from === to || isScrap(a) || isScrap(b)) return canvas;
  const [fromSide, toSide] = nearestSides(a, b);
  return withNotesOpen(canvas, open => canvasEdges(open).some(item => item.fromNode === from && item.toNode === to) ? open
    : addEdge(open, { id: newCanvasId(canvasIds(open)), fromSide, toSide, ...edge, fromNode: from, toNode: to }));
}

/** The board without its scraps, for reading it: order, search, sources, outline. */
export const withoutScraps = canvas => ({ nodes: canvasNodes(canvas).filter(node => !isScrap(node)), edges: canvasEdges(canvas) });
/** The chain's cards in Play's order, parts of closed notes included and scraps left out. A linked open note is a card too. */
export function chainOrder(canvas, startId) {
  const board = withoutScraps(allOpen(canvas)), linked = new Set(board.edges.flatMap(edge => [edge.fromNode, edge.toNode]));
  const whole = { ...board, nodes: board.nodes.map(node => isOpenNote(node) && linked.has(node.id) ? { ...node, type: "file" } : node) }, order = stringOrder(whole);
  if (!startId || order[0] === startId) return order;
  // Play started on a note begins at its first linked part.
  const holder = closedNote(canvasNodes(canvas).find(node => node.id === startId)), own = new Set(holder ? holder.nodes.map(node => node.id) : noteMembers(canvas, startId));
  const start = order.includes(startId) ? startId : order.find(id => own.has(id));
  return start ? stringOrder(whole, start) : order;
}
/** Places in the chain as a card has room for them: three or more in a row become one range, such as "1–12, 15". */
export function shortPlaces(places) {
  const runs = [];
  for (const place of places.split(", ").map(Number)) if (place === runs.at(-1)?.at(-1) + 1) runs.at(-1).push(place); else runs.push([place]);
  return runs.map(run => run.length > 2 ? `${run[0]}–${run.at(-1)}` : run.join(", ")).join(", ");
}
/** Search over the board: a closed note matches when a part in it does. Scraps are left out. */
export function boardMatches(canvas, query) {
  const found = searchMatches(withoutScraps(canvas), query);
  if (found) for (const node of canvasNodes(canvas)) if (closedNote(node) && searchMatches({ nodes: closedNote(node).nodes }, query).size) found.add(node.id);
  return found;
}
export const boardLedger = canvas => claimLedger(withoutScraps(allOpen(canvas)));
/** Tidy with each open note as one card: it moves with its parts, which keep their places in it. */
export function tidyBoard(canvas, { root, mode } = {}) {
  const owners = noteOwners(canvas), at = id => owners.get(id) ?? id, byId = new Map(canvasNodes(canvas).map(node => [node.id, node]));
  const changes = tidyLayout({
    nodes: canvasNodes(canvas).filter(node => !isScrap(node) && !owners.has(node.id)).map(node => isOpenNote(node) ? { ...node, type: "file" } : node),
    edges: canvasEdges(canvas).map(edge => ({ ...edge, fromNode: at(edge.fromNode), toNode: at(edge.toNode) })),
  }, { root: root && at(root), mode });
  for (const [part, note] of owners) if (changes[note]) {
    const card = byId.get(part), from = byId.get(note);
    changes[part] = { x: card.x + changes[note].x - from.x, y: card.y + changes[note].y - from.y };
  }
  return place(canvas, changes);
}

/** Every scrap, in the order they were put there. */
export const scrapCards = canvas => canvasNodes(canvas).filter(node => isScrap(node) && !isScraps(node));
export const canScrap = node => node.type !== "group" && noteOf(node) === undefined && !isScrap(node);
// Scraps stand left of the board, since notes open to the right and down. They move only when a card is in their way.
function layScraps(canvas) {
  const nodes = canvasNodes(canvas), held = scrapCards(canvas), old = nodes.find(isScraps);
  if (!held.length) return old ? { ...canvas, nodes: nodes.filter(node => node !== old) } : canvas;
  const others = nodes.filter(node => !isScrap(node)), bounds = nodeBounds(others), wide = Math.max(...held.map(card => card.width)) + gap * 2;
  let box = old ? rect(old) : { x: bounds ? bounds.x - wide - gap * 2 : 0, y: bounds ? bounds.y : 0, width: wide, height: notePadding.top };
  const placed = new Map(held.map(card => [card.id, rect(card)])), kept = old ? held.filter(card => inside(card, old)) : [];
  let bottom = kept.length ? Math.max(...kept.map(card => card.y + card.height)) + gap / 2 : box.y + notePadding.top;
  for (const card of held) if (!kept.includes(card)) { placed.set(card.id, { ...rect(card), x: box.x + gap, y: bottom }); bottom += card.height + gap / 2; }
  const right = Math.max(...[...placed.values()].map(card => card.x + card.width));
  box = { ...box, width: Math.max(box.width, right + gap - box.x), height: Math.max(box.height, bottom + gap / 2 - box.y) };
  if (others.some(card => overlaps(card, box))) {
    const dx = bounds.x - box.width - gap * 2 - box.x, dy = bounds.y - box.y;
    box = { ...box, x: box.x + dx, y: box.y + dy };
    for (const [id, card] of placed) placed.set(id, { ...card, x: card.x + dx, y: card.y + dy });
  }
  if (old && same(old, box) && held.every(card => same(card, placed.get(card.id)))) return canvas;
  const group = { ...(old ?? { id: newCanvasId(canvasIds(canvas)), type: "group", label: "Scraps", [scrapsKey]: true }), ...box };
  return { ...canvas, nodes: [...others, group, ...held.map(card => ({ ...card, ...placed.get(card.id) }))] };
}
/** Brings a board into order after a change: links end on parts that are back, and Scraps stands clear of the board. */
export const settleBoard = canvas => layScraps(release(canvas));
/** Reads Scraps as another app left it: what lies in the group is a scrap, what was taken out is not. */
export function readScraps(canvas) {
  const groups = canvasNodes(canvas).filter(isScraps), box = groups[0];
  let changed = false;
  const nodes = canvasNodes(canvas).map(node => {
    if (node === box) return node;
    const held = !!box && node.type !== "group" && noteOf(node) === undefined && inside(node, box);
    const key = node.type === "group" ? scrapsKey : scrapKey;
    if (node.type === "group" ? node[key] === undefined : (node[key] === true) === held) return node;
    changed = true;
    const { [key]: _mark, ...plain } = node;
    return held ? { ...plain, [scrapKey]: true } : plain;
  });
  return changed ? settleBoard({ ...canvas, nodes }) : canvas;
}
/** Moves cards to Scraps. Notes and groups stay on the board. */
export function toScraps(canvas, ids) {
  const chosen = new Set(ids), moved = canvasNodes(canvas).filter(node => chosen.has(node.id) && canScrap(node));
  if (!moved.length) return canvas;
  // Out of the Scraps group whatever its old place was, so it is stacked under the ones already there.
  const box = canvasNodes(canvas).find(isScraps), y = box ? box.y + box.height + gap : 0;
  return settleBoard({ ...canvas, nodes: [...canvasNodes(canvas).filter(node => !moved.includes(node)), ...moved.map(node => ({ ...node, ...(box ? { y } : {}), [scrapKey]: true }))] });
}
export function addScrap(canvas, node) {
  if (canvasNodes(canvas).length + 2 > canvasLimits.nodes) throw tooLarge();
  return toScraps({ ...canvas, nodes: [...canvasNodes(canvas), node] }, [node.id]);
}
/** Puts a scrap on the board at `spot`. */
export function fromScraps(canvas, id, { x, y }) {
  if (!scrapCards(canvas).some(node => node.id === id)) return canvas;
  return settleBoard({ ...canvas, nodes: canvasNodes(canvas).map(node => { if (node.id !== id) return node; const { [scrapKey]: _mark, ...card } = node; return { ...card, x: Math.round(x), y: Math.round(y) }; }) });
}
