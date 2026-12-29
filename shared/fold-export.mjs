import { NUMBER_GAP } from "./fold-check.mjs";
import { leftOutByPart, leftOutOf } from "./fold-choice.mjs";
import { estudioElements, filledColumns, isRuleExceptionTable, lineParts } from "./fold-estudio.mjs";
import { foldTopic } from "./fold-topic.mjs";
import { clockLabel } from "./voice.mjs";

const inline = value => value.trim().replace(/\s+/gu, " ").replace(/&/g, "&amp;").replace(/[\\`*_[\]<>!#|~]/g, "\\$&")
  .replace(/^(?:[+-]|\d{1,9}[.)](?= |$))/, marker => `${marker.slice(0, -1)}\\${marker.at(-1)}`);
// Mermaid 12 draws numeric codes (#34;) as written and only turns #lt; #gt; #amp; back into signs, so a straight quote,
// which would end the label, becomes a curly one and a backtick an apostrophe. Every other sign stays the note's own.
const mermaidLabel = value => value.trim().replace(/\s+/gu, " ").replace(/"/g, "”").replace(/`/g, "'").replace(/&(?=#?\w+;)/g, "#amp;").replace(/<(?=[\p{L}/!?])/gu, "#lt;");
const blockNames = {
  presentation: "Presentation", causes: "Causes", mechanism: "Mechanism", uses: "Uses", dx: "Diagnosis", tx: "Treatment",
  monitoring: "Monitoring", complications: "Complications", pitfall: "Pitfalls", prognosis: "Prognosis",
  rules: "Rules", exceptions: "Exceptions", scope: "Scope", criteria: "Criteria", points: "Key points",
};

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

/** The nodes of a flow that is one unbranched path, each with the label of the edge into it; null when it branches or breaks. */
function flowPath({ nodes, edges }) {
  if (edges.length !== nodes.length - 1) return null;
  const into = new Map(edges.map(edge => [edge.to, edge])), from = new Map(edges.map(edge => [edge.from, edge]));
  const first = nodes.filter(node => !into.has(node.id));
  if (into.size !== edges.length || from.size !== edges.length || first.length !== 1) return null;
  const byId = new Map(nodes.map(node => [node.id, node])), path = [];
  for (let node = first[0], label = ""; node;) {
    path.push({ node, label });
    const next = from.get(node.id);
    node = byId.get(next?.to); label = next?.label ?? "";
  }
  return path.length === nodes.length ? path : null;
}

export function estudioMarkdown(title, { estudio: sheet, meta }, stale, { slides = false, canvasLabel, t, units = [] } = {}) {
  const label = canvasLabel ?? t ?? (key => key);
  // A slide and a canvas card lay out one source line per bullet.
  const flat = slides || !!canvasLabel;
  const blocks = [`# ${inline(title)} · ${label("Estudio")}`, `> ${label("AI")} · ${inline(meta.agent ?? "Payload")} · ${inline(meta.model)}${stale ? ` · ${label("Some sections changed")}` : ""}`];
  const notes = new Map();
  const cite = (key, quotes) => {
    if (!notes.has(key)) notes.set(key, { id: `e${notes.size + 1}`, quotes });
    const { id } = notes.get(key);
    return slides ? ` (${id})` : `[^${id}]`;
  };
  const sources = entries => entries.map(({ elementId, start, end, quote }) => cite(JSON.stringify([elementId, start, end, quote]), [quote])).join("");
  const fact = (text, item) => `${text}${item.stars ? ` ${"★".repeat(item.stars)}` : ""}${sources(item.evidence)}`;
  const list = (heading, items, itemLine) => {
    if (items.length) blocks.push(`## ${heading}`, items.map(item => `- ${itemLine(item)}`).join("\n"));
  };
  const table = (header, rows) => {
    const row = cells => `| ${cells.join(" | ")} |`;
    blocks.push([row(header), row(header.map(() => "---")), ...rows.map(row)].join("\n"));
  };

  if (sheet.oneLiner) blocks.push(fact(inline(sheet.oneLiner.text), sheet.oneLiner));
  list(label("Typical case"), sheet.caso, item => fact(`**${inline(item.entity)}:** ${inline(item.text)}`, item));
  for (const comparison of sheet.vs) {
    const title = inline(comparison.title);
    const ruleTable = isRuleExceptionTable(comparison), shown = filledColumns(comparison);
    blocks.push(`## ${ruleTable ? title : label("{{title}} (vs)").replace("{{title}}", () => title)}`);
    table([label(ruleTable ? "Action" : "Name"), ...shown.map(at => inline(comparison.columns[at]))], comparison.rows.map(row => [
      `${inline(row.label)}${row.stars ? ` ${"★".repeat(row.stars)}` : ""}`,
      ...shown.map(at => fact(inline(row.cells[at].text), row.cells[at])),
    ]));
  }
  const stepText = node => (node.text === NUMBER_GAP ? label("A step is missing here: read it in the note") : node.text);
  for (const flow of sheet.flujo) {
    if (canvasLabel) {
      const byId = new Map(flow.nodes.map(node => [node.id, node]));
      const connected = new Set();
      const steps = flow.edges.map(edge => {
        const from = byId.get(edge.from), to = byId.get(edge.to);
        connected.add(from.id); connected.add(to.id);
        return `${fact(inline(stepText(from)), from)} → ${fact(inline(stepText(to)), to)}${edge.label ? ` · ${inline(edge.label)}` : ""}`;
      });
      for (const node of flow.nodes) if (!connected.has(node.id)) steps.push(fact(inline(stepText(node)), node));
      if (steps.length) blocks.push(`## ${label("Flow")} · ${inline(flow.title)}`, steps.map(step => `- ${step}`).join("\n"));
      continue;
    }
    blocks.push(`## ${label("Flow")} · ${inline(flow.title)}`);
    if (slides) {
      const unseen = new Map(flow.nodes.map(node => [node.id, node]));
      const labels = new Map(flow.nodes.map(node => [node.id, inline(stepText(node))]));
      const step = id => {
        const node = unseen.get(id);
        unseen.delete(id);
        return node ? fact(labels.get(id), node) : labels.get(id);
      };
      const steps = flow.edges.map(edge => `- ${step(edge.from)} → ${edge.label ? `**${inline(edge.label)}** → ` : ""}${step(edge.to)}`);
      for (const id of [...unseen.keys()]) steps.push(`- ${step(id)}`);
      blocks.push(steps.join("\n"));
    } else if (flowPath(flow)) {
      blocks.push(flowPath(flow).map(({ node, label }, index) => `${index + 1}. ${label ? `**${inline(label)}** → ` : ""}${fact(inline(stepText(node)), node)}`).join("\n"));
    } else {
      const ids = new Map(flow.nodes.map((node, index) => [node.id, `n${index + 1}`]));
      const code = ["```mermaid", "flowchart TD"];
      for (const node of flow.nodes) code.push(`  ${ids.get(node.id)}["${mermaidLabel(stepText(node))}"]`);
      for (const edge of flow.edges) {
        const label = edge.label ? `|"${mermaidLabel(edge.label)}"|` : "";
        code.push(`  ${ids.get(edge.from)} -->${label} ${ids.get(edge.to)}`);
      }
      code.push("```");
      // Mermaid text cannot hold a footnote, so one line under the diagram carries its steps' sources, in step order.
      blocks.push(code.join("\n"), `${label("Flow evidence")}: ${sources(flow.nodes.flatMap(node => node.evidence))}`);
    }
  }
  list(`⚠ ${label("Never", { context: "estudio" })}`, sheet.nunca, item => fact([`**${inline(item.text)}**`, inline(item.why)].filter(Boolean).join(" · "), item));
  for (const block of sheet.bloques) list(label(blockNames[block.kind]), block.bullets, item => fact((flat ? [item.text] : lineParts(item.text)).map(inline).join("\\\n  "), item));
  if (sheet.numeros.length) {
    blocks.push(`## ${label("Numbers")}`);
    const effects = sheet.numeros.some(item => item.consequence);
    table([label("Numbers"), label("Value"), ...(effects ? [label("Consequence")] : [])], sheet.numeros.map(item => {
      const value = inline([item.value, item.unit].filter(Boolean).join(" "));
      return [fact(inline(item.label), item), item.decisive ? `**${value}**` : value, ...(effects ? [inline(item.consequence)] : [])];
    }));
  }
  for (const item of sheet.mnemonics) list(`${label("Mnemonic")} · ${inline(item.label)}: ${inline(item.word)}`, item.items, part => fact(`**${inline(part.letter)}** → ${inline(part.text)}`, part));
  list(label("Buzzwords"), sheet.buzzwords, item => fact(`**${inline(item.term)}** → ${inline(item.concept)}`, item));
  list(label("Source gaps"), sheet.gaps, item => fact(inline(item.text), item));
  // One source per part, its quotes together: a long note leaves out hundreds. On a page the parts share one line, so
  // what the sheet does not show takes no more room than one thing it does; a slide breaks between bullets only.
  const left = leftOutByPart(leftOutOf(sheet), units, estudioElements(units)).map(({ heading, line, count, evidence }) =>
    `${inline(heading ?? label("From line {{line}}").replace("{{line}}", () => line))} (${count})${cite(`left:${line}`, evidence.map(entry => entry.quote))}`);
  list(label("Left out of this sheet"), slides || !left.length ? left : [left.join(" · ")], line => line);
  list(label("Study cards"), sheet.cards, item => fact(`**${inline(item.q)}** → ${inline(item.a)}`, item));
  if (notes.size) {
    if (slides) blocks.push(`## ${label("Evidence")}`);
    // A slide breaks between bullets only, so there each quote has its own.
    blocks.push([...notes.values()].flatMap(({ id, quotes }) =>
      slides ? quotes.map(quote => `- **${id}:** ${inline(quote)}`) : `[^${id}]: ${quotes.map(inline).join(" … ")}`).join("\n"));
  }
  return `${blocks.join("\n\n")}\n`;
}
