import { foldTopic } from "./fold-topic.mjs";
import { clockLabel } from "./voice.mjs";

const inline = value => value.trim().replace(/\s+/gu, " ").replace(/&/g, "&amp;").replace(/[\\`*_[\]<>!#|~]/g, "\\$&")
  .replace(/^(?:[+-]|\d{1,9}[.)](?= |$))/, marker => `${marker.slice(0, -1)}\\${marker.at(-1)}`);
const mermaidLabel = value => value.trim().replace(/\s+/gu, " ").replace(/["#&%|`<>\\]/g, char => `#${char.charCodeAt(0)};`);
const blockNames = { mechanism: "Mechanism", dx: "Diagnosis", tx: "Treatment", monitoring: "Monitoring", pitfall: "Pitfalls", prognosis: "Prognosis" };

export function topicMarkdown(title, ladder) {
  const topic = foldTopic(ladder);
  const raw = new Map(ladder.stops.topic.entries.filter(entry => entry.raw).map(entry => [entry.elementId, entry.text]));
  const blocks = [`# ${topic.title?.markdown || inline(title)}`];
  const indent = Number(topic.sections.some(section => section.level === 1));
  if (topic.audio) blocks.push(raw.get(topic.audio.unitId));
  for (const section of topic.sections) {
    if (section.heading) blocks.push(`${"#".repeat(Math.min(6, section.level + indent))} ${section.heading}`);
    for (const item of section.items) {
      if (item.kind === "raw") blocks.push(raw.get(item.unitId));
      else {
        if (item.time !== null) blocks.push(`**${clockLabel(item.time * 1000)}**`);
        blocks.push(item.markdown);
      }
    }
  }
  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}

export function estudioMarkdown(title, { estudio: sheet, meta }, stale, { slides = false } = {}) {
  const blocks = [`# ${inline(title)} · Estudio`, `> AI · ${inline(meta.agent ?? "Payload")} · ${inline(meta.model)}${stale ? " · Some sections changed" : ""}`];
  const notes = new Map();
  const sources = entries => entries.map(({ elementId, start, end, quote }) => {
    const key = JSON.stringify([elementId, start, end, quote]);
    if (!notes.has(key)) notes.set(key, { id: `e${notes.size + 1}`, quote });
    const id = notes.get(key).id;
    return slides ? ` (${id})` : `[^${id}]`;
  }).join("");
  const fact = (text, item) => `${text}${item.stars ? ` ${"★".repeat(item.stars)}` : ""}${sources(item.evidence)}`;
  const list = (heading, items, itemLine) => {
    if (items.length) blocks.push(`## ${heading}`, items.map(item => `- ${itemLine(item)}`).join("\n"));
  };
  const table = (header, rows) => {
    const row = cells => `| ${cells.join(" | ")} |`;
    blocks.push([row(header), row(header.map(() => "---")), ...rows.map(row)].join("\n"));
  };

  if (sheet.oneLiner) blocks.push(fact(inline(sheet.oneLiner.text), sheet.oneLiner));
  list("Typical case", sheet.caso, item => fact(`**${inline(item.entity)}:** ${inline(item.text)}`, item));
  for (const flow of sheet.flujo) {
    blocks.push(`## Flow · ${inline(flow.title)}`);
    if (slides) {
      const labels = new Map(flow.nodes.map(node => [node.id, inline(node.text)]));
      if (flow.edges.length) blocks.push(flow.edges.map(edge =>
        `- ${labels.get(edge.from)} → ${edge.label ? `**${inline(edge.label)}** → ` : ""}${labels.get(edge.to)}`).join("\n"));
    } else {
      const ids = new Map(flow.nodes.map((node, index) => [node.id, `n${index + 1}`]));
      const code = ["```mermaid", "flowchart TD"];
      for (const node of flow.nodes) code.push(`  ${ids.get(node.id)}["${mermaidLabel(node.text)}"]`);
      for (const edge of flow.edges) {
        const label = edge.label ? `|"${mermaidLabel(edge.label)}"|` : "";
        code.push(`  ${ids.get(edge.from)} -->${label} ${ids.get(edge.to)}`);
      }
      code.push("```");
      blocks.push(code.join("\n"));
    }
    list("Flow evidence", flow.nodes, node => fact(inline(node.text), node));
  }
  list("⚠ Never", sheet.nunca, item => fact(`**${inline(item.text)}** · ${inline(item.why)}`, item));
  for (const block of sheet.bloques) list(blockNames[block.kind], block.bullets, item => fact(inline(item.text), item));
  for (const comparison of sheet.vs) {
    blocks.push(`## ${inline(comparison.title)} (vs)`);
    table([inline(comparison.title), ...comparison.columns.map(inline)], comparison.rows.map(row => [
      `${inline(row.label)}${row.stars ? ` ${"★".repeat(row.stars)}` : ""}`,
      ...row.cells.map(cell => fact(inline(cell.text), cell)),
    ]));
  }
  if (sheet.numeros.length) {
    blocks.push("## Numbers");
    table(["Number", "Value", "Consequence"], sheet.numeros.map(item => {
      const value = inline([item.value, item.unit].filter(Boolean).join(" "));
      return [fact(inline(item.label), item), item.decisive ? `**${value}**` : value, inline(item.consequence)];
    }));
  }
  for (const item of sheet.mnemonics) list(`Mnemonic · ${inline(item.label)}: ${inline(item.word)}`, item.items, part => fact(`**${inline(part.letter)}** → ${inline(part.text)}`, part));
  list("Buzzwords", sheet.buzzwords, item => fact(`**${inline(item.term)}** → ${inline(item.concept)}`, item));
  list("Source gaps", [...sheet.gaps, ...sheet.checks.dropped], item => fact(inline(item.text ?? "Not shown by checks"), item));
  list("Study cards", sheet.cards, item => fact(`**${inline(item.q)}** → ${inline(item.a)}`, item));
  if (notes.size) {
    if (slides) blocks.push("## Evidence");
    blocks.push([...notes.values()].map(({ id, quote }) =>
      slides ? `- **${id}:** ${inline(quote)}` : `[^${id}]: ${inline(quote)}`).join("\n"));
  }
  return `${blocks.join("\n\n")}\n`;
}
