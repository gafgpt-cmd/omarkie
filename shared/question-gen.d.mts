// D3: Local deterministic question generation (cloze, short, MCQ) + mimic exam from past exam text.

export interface GeneratedQuestion {
  kind: "cloze" | "short" | "mcq";
  front: string;
  back: string;
  choices?: string[];
  answerIndex?: number;
  anchor: {
    block: string;
    headings: string[];
    line: number;
    quote: string;
  };
}

export interface PastExamProfile {
  count: number;
  mcqRatio: number;
  shortRatio: number;
  keywords: string[];
}

export function generateQuestions(
  markdown: string,
  options?: { limit?: number; placeholder?: string; prefer?: ("cloze" | "short" | "mcq")[]; ask?: (heading: string) => string }
): GeneratedQuestion[];

export function parsePastExam(text: string): PastExamProfile;

export function mimicExam(
  noteMarkdown: string,
  pastExamText: string,
  options?: { limit?: number; placeholder?: string; ask?: (heading: string) => string }
): { profile: PastExamProfile; questions: GeneratedQuestion[] };

export interface NoteBlock { raw: string; text: string; line: number; headings: string[] }
export interface NoteTable { headers: string[]; rows: { cells: string[]; line: number; raw: string }[]; headings: string[]; line: number }
export function parseBlocks(markdown: string): { blocks: NoteBlock[]; tables: NoteTable[] };
export const DOSE_RE: RegExp;
export function sentencesOf(text: string): string[];
