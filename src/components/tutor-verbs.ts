import type { ReadingTarget } from "../../shared/reading-store.ts";
import type { TutorSource } from "../types";
export type TutorVerb = "answer" | "propose" | "simplify" | "check" | "explain" | "quiz" | "grade" | "exam" | "glossary" | "study" | "summarize" | "teach";
export type TutorDraft = { anchor: ReadingTarget; verb: TutorVerb; text?: string; parent?: string; context?: { before?: string; after?: string }; run?: string };
export type TutorReply = TutorDraft & { question: string; body: string; id: string; replacement?: string; confidence?: 1 | 2 | 3; sources?: TutorSource[]; pieces?: unknown[]; points?: unknown[] };
export const tutorLabels = {
  answer: "Answer", propose: "Propose edit", simplify: "Simplify", check: "Check correction", explain: "Explain back",
  quiz: "Quiz me", grade: "Check my answer", exam: "Exam points", glossary: "Glossary", study: "Study it up", summarize: "Summarize", teach: "Teach-back",
} as const;
export function tutorReply(draft: TutorDraft, question: string, body: string): TutorReply {
  const result = { ...draft, question, body, id: crypto.randomUUID() };
  if (draft.verb === "study") {
    let data;
    try { data = JSON.parse(body.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")); } catch { throw new Error("Tutor did not return study pieces. Try again."); }
    if (!Array.isArray(data?.pieces)) throw new Error("Tutor did not return study pieces. Try again.");
    return { ...result, pieces: data.pieces.slice(0, 40) };
  }
  if (draft.verb !== "check" && draft.verb !== "grade" && draft.verb !== "teach") return result;
  let data;
  try { data = JSON.parse(body.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")); } catch { throw new Error("Tutor did not return a valid verdict. Try again."); }
  if (draft.verb === "teach") {
    if (!Array.isArray(data?.points)) throw new Error("Tutor did not return a valid verdict. Try again.");
    return { ...result, points: data.points };
  }
  if (typeof data?.feedback !== "string" || !data.feedback.trim() || data.feedback.length > 48_000 ||
      (draft.verb === "check" && data.replacement != null && typeof data.replacement !== "string") ||
      (draft.verb === "grade" && ![1, 2, 3].includes(data.confidence))) throw new Error("Tutor did not return a valid verdict. Try again.");
  return { ...result, body: data.feedback, replacement: data.replacement ?? undefined, confidence: draft.verb === "grade" ? data.confidence : undefined };
}
