import type { EmbedSection, EmbedSource } from "./embeds.d.mts";
export interface EmbedProblem<Base> { relative: string; line: number; target: string; result: EmbedSection | Base }
export function expandEmbeds<Base extends { markdown?: string }>(
  note: { relative: string; content: string; line?: number },
  source: { section: EmbedSource["section"]; base(note: { relative: string; content: string; base?: string }, target: string): Promise<Base> },
): Promise<{ markdown: string; problems: EmbedProblem<Base>[] }>;
