import { markdownElements } from "../../../shared/element-model.mjs";
import { NUMBER_GAP, type EstudioSheet, type Evidence } from "../../../shared/fold-format.mjs";
import type { PersonalQuote } from "../../../shared/fold-personal.mjs";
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

// A cell the note does not answer holds a dash: it is shown, never asked.
const fact = (text: string) => /[\p{L}\p{N}]/u.test(text) && !text.includes(NUMBER_GAP);

export interface FoldStudyCard { magnet: string; source: string; front: string; back: string }

/** An exam question with the author words it was asked from: a miss keeps them for ⚡. */
export type EstudioExamItem = ExamItem & { evidence: readonly Evidence[] };

export function foldStudyCard(kind: "estudio" | "recall" | "plan", elementId: string, anchor: EstudioAnchor, front: string, back: string): FoldStudyCard | null {
  const id = elementIdPattern.exec(elementId)?.[1];
  if (!id) return null;
  const source = `${prefix}${id}:${sourceHash(anchor)}`;
  const magnet = `${kind}-${sha256(JSON.stringify([source, front, back])).slice(0, 32)}`;
  return { magnet, source, front, back };
}

// A sheet card, or a quiz miss offered as one: both carry author evidence.
export function estudioCard(card: { q: string; a: string; evidence: readonly PersonalQuote[] }, grounded: (entry: PersonalQuote) => EstudioAnchor | undefined) {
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

// Resolves card sources against one parse of `content`.
export function estudioSources(content: string) {
  // Both editor modes use LF offsets, including when the file on disk uses CRLF.
  const elements = markdownElements(content.replace(/\r\n?/g, "\n"));
  let rows: Map<number, string[]> | undefined;
  return (source: string) => {
    const match = sourcePattern.exec(source);
    if (!match) return;
    const [, id, hash] = match, repeated = `${id}-`, cell = id.startsWith("table-cell-");
    if (cell && !rows) {
      rows = new Map();
      for (const element of elements) {
        if (element.kind !== "table-cell") continue;
        const row = rows.get(element.line);
        if (row) row.push(element.text);
        else rows.set(element.line, [element.text]);
      }
    }
    let target: (typeof elements)[number] | undefined;
    for (const element of elements) {
      if (element.id !== id && !element.id.startsWith(repeated)) continue;
      if (sourceHash({ text: element.text, headings: element.headings, column: element.column, row: cell ? rows!.get(element.line) : undefined }) !== hash) continue;
      if (target) return; // Identical context cannot prove which source was selected.
      target = element;
    }
    return target;
  };
}

export function estudioSource(content: string, source: string) {
  return estudioSources(content)(source);
}

export function estudioExam(sheet: EstudioSheet, grounded: (entry: Evidence) => boolean, marked: (entry: Evidence) => boolean,
  labels: { value: string; consequence: string }): EstudioExamItem[] {
  const items: EstudioExamItem[] = [];
  function add(id: string, cue: string, answer: string, evidence: readonly Evidence[], starred: boolean) {
    if (!fact(cue) || !fact(answer) || !evidence.length || !evidence.every(grounded)) return;
    items.push({ id, cue, answer, kind: "cell", marked: starred || evidence.some(marked), evidence });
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

const caseKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim().replace(/[.!?。！？]+$/u, "");
const caseWords = (text: string) => caseKey(text).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
function namesOption(text: string, names: readonly string[]) {
  const words = caseWords(text);
  return names.some(name => /\p{Script=Han}/u.test(name) ? words.includes(name) : ` ${words} `.includes(` ${name} `));
}

export function estudioCases(sheet: EstudioSheet, grounded: (entry: Evidence) => boolean, marked: (entry: Evidence) => boolean): EstudioExamItem[] {
  const supported = (entries: readonly Evidence[]) => entries.length > 0 && entries.every(grounded);
  const profiles = new Map(sheet.caso.map(profile => [caseKey(profile.entity), profile]));
  const result: EstudioExamItem[] = [];
  sheet.vs.forEach(({ rows, columns }, table) => {
    const rowLabels = rows.map(row => row.label);
    const hasProfile = (labels: readonly string[]) => labels.some(label => profiles.has(caseKey(label)));
    const byRow = hasProfile(rowLabels);
    // Both orientations are valid Estudio tables; a case entity must identify just one axis.
    if (byRow === hasProfile(columns)) return;
    const labels = byRow ? rowLabels : columns, features = byRow ? columns : rowLabels;
    const keys = labels.map(caseKey), names = labels.map(caseWords).filter(Boolean);
    const options = [...keys.entries()].filter(([at, key]) => key && fact(labels[at]) && keys.indexOf(key) === keys.lastIndexOf(key));
    for (const [at, key] of options) {
      const profile = profiles.get(key);
      if (!profile || !fact(profile.text) || !supported(profile.evidence) || namesOption(profile.text, names)) continue;
      let question: { clue: string; peers: string[]; evidence: readonly Evidence[]; starred: boolean } | undefined;
      const cell = (other: number, feature: number) => byRow ? rows[other].cells[feature] : rows[feature].cells[other];
      for (const [feature, label] of features.entries()) {
        const target = cell(at, feature);
        if (!target || !fact(label) || !fact(target.text) || !supported(target.evidence)) continue;
        const clue = `${label}: ${target.text}`;
        if (namesOption(clue, names)) continue;
        const targetKey = caseKey(target.text);
        const peers: string[] = [];
        for (const [other] of options) {
          if (other === at) continue;
          const alternate = cell(other, feature);
          if (!alternate || !fact(alternate.text) || caseKey(alternate.text) === targetKey || !supported(alternate.evidence)) continue;
          peers.push(labels[other]);
          if (peers.length === 4) break;
        }
        if (peers.length > (question?.peers.length ?? 0)) {
          question = { clue, peers, evidence: target.evidence, starred: rows[byRow ? at : feature].stars > 0 };
          if (peers.length === 4) break;
        }
      }
      if (!question) continue;
      const answer = labels[at], { clue, peers, starred } = question;
      const evidence = [...profile.evidence, ...question.evidence];
      peers.splice(result.length % (peers.length + 1), 0, answer);
      const id = `case-${table}-${at}-${sha256(JSON.stringify([profile.text, clue, answer, peers])).slice(0, 16)}`;
      result.push({ id, kind: "case", cue: profile.text, clue, answer, choices: peers,
        marked: profile.stars > 0 || starred || evidence.some(marked), evidence });
    }
  });
  return result;
}
