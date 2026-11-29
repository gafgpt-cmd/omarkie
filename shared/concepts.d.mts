export interface ConceptDefinition { key: string; term: string; path: string; element: string; line: number; definition: string }
export function conceptKey(value: string): string;
export function conceptDefinitions(text: string, path: string): ConceptDefinition[];
export type ConceptMatcher = (text: string, at?: number) => string | null;
export function conceptMatcher(terms: string[]): ConceptMatcher;
export function conceptMentions(text: string, terms: string[]): { line: number; text: string }[];
export function unspacedTerm(term: string): boolean;
