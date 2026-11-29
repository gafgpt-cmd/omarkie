import { markdownElements } from "../../../shared/element-model.mjs";
import { NUMBER_GAP } from "../../../shared/fold-check.mjs";
import type { EstudioSheet, Evidence } from "../../../shared/fold-format.mjs";
import { sha256 } from "../../../shared/fold-units.mjs";
import cardLimits from "../../../shared/srs-card-limits.json" with { type: "json" };
import type { ExamItem } from "../ExamPanel";

const prefix = "estudio:";
const elementIdPattern = /^([a-z-]+-[0-9a-f]{8})(?:-\d+)?$/u;
const sourcePattern = /^estudio:([a-z-]+-[0-9a-f]{8}):([0-9a-f]{16})$/u;

export interface EstudioAnchor {
  text: string;
  headings: readonly string[];
  column?: number;
  row?: readonly string[];
}
const sourceHash = (anchor: EstudioAnchor) =>
  sha256(JSON.stringify([anchor.text, anchor.headings, anchor.column, anchor.row])).slice(0, 16);

const fact = (text: string) => !!text.trim() && !text.includes(NUMBER_GAP);

export interface FoldStudyCard { magnet: string; source: string; front: string; back: string }

export function foldStudyCard(kind: "estudio" | "recall", elementId: string, anchor: EstudioAnchor, front: string, back: string): FoldStudyCard | null {
  const id = elementIdPattern.exec(elementId)?.[1];
  if (!id) return null;
  const source = `${prefix}${id}:${sourceHash(anchor)}`;
  const magnet = `${kind}-${sha256(JSON.stringify([source, front, back])).slice(0, 32)}`;
  return { magnet, source, front, back };
}

export function estudioCard(card: EstudioSheet["cards"][number], grounded: (entry: Evidence) => EstudioAnchor | undefined) {
  if (card.q.trim().length > cardLimits.frontLimit || card.a.length > cardLimits.backLimit || !fact(card.q) || !fact(card.a)) return null;
  const answer = card.a.normalize("NFC").trim();
  let selectedId = "", selectedAnchor: EstudioAnchor | undefined, best = -1;
  for (const evidence of card.evidence) {
    const anchor = grounded(evidence);
    if (!anchor) return null;
    const quote = evidence.quote.normalize("NFC").trim();
    const rank = quote === answer ? 2 : quote.includes(answer) ? 1 : 0;
    if (rank > best || (rank === best && evidence.elementId < selectedId)) {
      selectedId = evidence.elementId;
      selectedAnchor = anchor;
      best = rank;
    }
  }
  return selectedAnchor ? foldStudyCard("estudio", selectedId, selectedAnchor, card.q, card.a) : null;
}

export function isEstudioSource(source: string) {
  return sourcePattern.test(source);
}

export function estudioSource(content: string, source: string) {
  const match = sourcePattern.exec(source);
  if (!match) return;
  const [, id, hash] = match, repeated = `${id}-`;
  // Both editor modes use LF offsets, including when the file on disk uses CRLF.
  const elements = markdownElements(content.replace(/\r\n?/g, "\n"));
  const rows = new Map<number, string[]>();
  if (id.startsWith("table-cell-")) for (const element of elements) {
    if (element.kind !== "table-cell") continue;
    const row = rows.get(element.line);
    if (row) row.push(element.text);
    else rows.set(element.line, [element.text]);
  }
  let target: (typeof elements)[number] | undefined;
  for (const element of elements) {
    if (element.id !== id && !element.id.startsWith(repeated)) continue;
    if (sourceHash({ text: element.text, headings: element.headings, column: element.column, row: rows.get(element.line) }) !== hash) continue;
    if (target) return; // Identical context cannot prove which source was selected.
    target = element;
  }
  return target;
}

export function estudioExam(sheet: EstudioSheet, grounded: (entry: Evidence) => boolean, marked: (entry: Evidence) => boolean,
  labels: { value: string; consequence: string }): ExamItem[] {
  const items: ExamItem[] = [];
  function add(id: string, cue: string, answer: string, evidence: readonly Evidence[], starred: boolean) {
    if (!fact(cue) || !fact(answer) || !evidence.length || !evidence.every(grounded)) return;
    items.push({ id, cue, answer, kind: "cell", marked: starred || evidence.some(marked) });
  }
  sheet.vs.forEach((table, tableIndex) => table.rows.forEach((row, rowIndex) => row.cells.forEach((cell, column) => {
    add(`vs-${tableIndex}-${rowIndex}-${column}`, `${table.title} · ${row.label} · ${table.columns[column]}`, cell.text, cell.evidence, row.stars > 0);
  })));
  sheet.numeros.forEach((row, index) => {
    const value = row.value.trim(), unit = row.unit.trim();
    if (value) add(`number-${index}-value`, `${row.label} · ${labels.value}`, unit ? `${value} ${unit}` : value, row.evidence, row.stars > 0);
    add(`number-${index}-effect`, `${row.label} · ${labels.consequence}`, row.consequence, row.evidence, row.stars > 0);
  });
  return items;
}
