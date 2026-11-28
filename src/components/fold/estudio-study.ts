import { elementById, markdownElements } from "../../../shared/element-model.mjs";
import { NUMBER_GAP } from "../../../shared/fold-check.mjs";
import type { EstudioSheet, Evidence } from "../../../shared/fold-format.mjs";
import { sha256 } from "../../../shared/fold-units.mjs";
import type { ExamItem } from "../ExamPanel";

const prefix = "estudio:";
const fact = (text: string) => !!text.trim() && !text.includes(NUMBER_GAP);

export interface FoldStudyCard { magnet: string; source: string; front: string; back: string }

export function foldStudyCard(kind: "estudio" | "recall", elementId: string, front: string, back: string): FoldStudyCard {
  const source = prefix + elementId;
  const magnet = `${kind}-${sha256(JSON.stringify([source, front, back])).slice(0, 32)}`;
  return { magnet, source, front, back };
}

export function estudioCard(card: EstudioSheet["cards"][number], grounded: (entry: Evidence) => boolean) {
  if (!fact(card.q) || !fact(card.a) || !card.evidence.length || !card.evidence.every(grounded)) return null;
  const answer = card.a.normalize("NFC").trim();
  const evidence = card.evidence.find(entry => entry.quote.normalize("NFC").trim() === answer)
    ?? card.evidence.find(entry => entry.quote.normalize("NFC").includes(answer)) ?? card.evidence[0];
  return foldStudyCard("estudio", evidence.elementId, card.q, card.a);
}

export function estudioSourceId(source: string) {
  return source.startsWith(prefix) ? source.slice(prefix.length) : "";
}

export function estudioSource(content: string, source: string) {
  const id = estudioSourceId(source);
  if (!id) return;
  // Both editor modes use LF offsets, including when the file on disk uses CRLF.
  return elementById(markdownElements(content.replace(/\r\n?/g, "\n")), id);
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
    add(`number-${index}-value`, `${row.label} · ${labels.value}`, [row.value, row.unit].filter(Boolean).join(" "), row.evidence, row.stars > 0);
    add(`number-${index}-effect`, `${row.label} · ${labels.consequence}`, row.consequence, row.evidence, row.stars > 0);
  });
  return items;
}
