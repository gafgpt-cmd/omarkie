import { canvasEdges, canvasNodes } from "./json-canvas.mjs";

const area = node => node.width * node.height;
const holds = (outer, inner) => outer.id !== inner.id && inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const reading = (a, b) => a.y - b.y || a.x - b.x;
const flat = value => String(value ?? "").replace(/\s+/g, " ").trim();

export function cardTitle(node, words = {}) {
  if (node.type === "text") {
    const line = String(node.text ?? "").split("\n").map(part => part.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*)/, "").trim()).find(Boolean);
    return flat(line) || (words.empty ?? "(empty card)");
  }
  if (node.type === "file") return flat(node.file) + (node.subpath ? flat(node.subpath) : "");
  if (node.type === "link") return flat(node.url);
  if (node.type === "group") return flat(node.label) || (words.group ?? "Group");
  return flat(node.type);
}

export function boardOutline(canvas, name = "Board", words = {}) {
  const nodes = canvasNodes(canvas), groups = nodes.filter(node => node.type === "group");
  const parent = new Map(nodes.map(node => [node.id, groups.filter(group => holds(group, node)
    && (area(group) > area(node) || nodes.indexOf(group) < nodes.indexOf(node)))
    .sort((a, b) => area(a) - area(b) || nodes.indexOf(b) - nodes.indexOf(a))[0]?.id ?? null]));
  const children = id => nodes.filter(node => parent.get(node.id) === id).sort(reading);
  const lines = [`# ${flat(name) || "Board"}`, ""];
  const walk = (id, depth) => {
    const kids = children(id), cards = kids.filter(node => node.type !== "group");
    for (const card of cards) lines.push(`- ${cardTitle(card, words)}`);
    if (cards.length) lines.push("");
    for (const group of kids.filter(node => node.type === "group")) {
      lines.push(`${"#".repeat(Math.min(6, depth))} ${cardTitle(group, words)}`, "");
      walk(group.id, depth + 1);
    }
  };
  walk(null, 2);
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = canvasEdges(canvas).filter(edge => byId.has(edge.fromNode) && byId.has(edge.toNode));
  if (links.length) {
    lines.push(`## ${words.connections ?? "Connections"}`, "");
    for (const edge of links) {
      const label = flat(edge.label);
      lines.push(`- ${cardTitle(byId.get(edge.fromNode), words)} → ${cardTitle(byId.get(edge.toNode), words)}${label ? ` (${label})` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n").replace(/\n+$/, "\n");
}
