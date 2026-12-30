declare module "markdown-it-task-lists" {
  const plugin: import("markdown-it").PluginWithOptions<{ enabled?: boolean; label?: boolean; labelAfter?: boolean }>;
  export default plugin;
}
declare module "*.css";
declare module "*shared/wiki-syntax.mjs" {
  export const wikiSyntax: import("markdown-it").PluginSimple;
  export function headingText(tokens: import("markdown-it").Token[]): string;
  export function headingSlug(text: string): string;
}
declare module "*shared/document-syntax.mjs" {
  export const guardBlockSize: number;
  export function imageAttributes(source: string): { source: string; width?: string; height?: string; entries: { name: string; value: string; from: number; to: number }[] } | null;
}
declare module "*shared/new-note.mjs" {
  export function newNote(name: string, now?: string): string;
  export function nextDraftName(existingNames: string[], firstName: string, numberedName: (count: number) => string): string;
  export function syncDraftTitle(text: string, draftName: string, savedName: string): string;
}
declare module "*shared/tts.mjs" { export const ttsTextLimit: number; }
declare module "*shared/frontmatter.mjs" {
  export function properties(text: string): Record<string, unknown>;
  export function setProperties(text: string, updates: Record<string, unknown>): string;
  export function makeReady(text: string, name: string): string;
  export function validateOKF(text: string, name?: string, root?: boolean): string[];
}
declare module "*shared/project-export.mjs" {
  export function projectChapters(snapshot: import("./types").VaultSnapshot, drafts: import("./types").DocumentRecord[], t: (key: string, options?: Record<string, unknown>) => string): { token: string; relative: string; line: number; body: string }[];
}
declare module "*shared/markdown.mjs" {
  export function createMarkdown(options?: import("markdown-it").MarkdownItOptions): import("markdown-it").MarkdownIt;
  export function setSyntaxOptions(md: import("markdown-it").MarkdownIt, options?: Partial<import("./preferences").Preferences>): void;
}
declare module "*shared/parser-context.mjs" {
  export function parserContext(md: import("markdown-it").MarkdownIt, source: string, environment?: Record<string, unknown>): { tokens: import("markdown-it").Token[]; environment: Record<string, unknown> };
}
declare module "*shared/image-references.mjs" {
  export function collectImages(md: import("markdown-it").MarkdownIt, source: string): import("./editor/images").ImageReference[];
}
declare module "*shared/source-lines.mjs" {
  export function sourceLines(source: string): { lines: string[]; offsets: number[] };
}
declare module "*shared/link-destination.mjs" {
  export function inlineDestination(md: import("markdown-it").MarkdownIt, text: string, open: number, max?: number): { target: string; from: number; to: number; end: number; title?: string; spaced: boolean } | null;
}
declare module "*shared/references.mjs" {
  export interface Reference { target: string; image: boolean; wiki: boolean; alias?: string; title?: string; width: string; height: string; from: number; to: number; line: number; source: string }
  export interface ReferenceHeading { title: string; id: string; line: number }
  export type ReferenceNote = import("./types").VaultNote & { references: Reference[]; tags: string[]; headings: ReferenceHeading[]; aliases: string[] };
  /** Link targets: a parsed note, or a vault asset that has neither a token nor headings. */
  export type ReferenceFile = ReferenceNote | { relative: string; token?: undefined; headings?: undefined };
  export interface ReferenceResolution { state: string; candidates: ReferenceFile[]; fragment?: string; line?: number }
  export interface ReferenceEdge extends ReferenceResolution { source: ReferenceNote; ref: Reference }
  export interface ReferenceIndex {
    notes: ReferenceNote[];
    assets: { relative: string }[];
    truncated: boolean;
    resolve(from: ReferenceNote, raw: string, wiki?: boolean): ReferenceResolution;
    edges: ReferenceEdge[];
    referencedPaths: Set<string>;
    backlinks(target: { relative: string }): ReferenceEdge[];
    tags(query: string): ReferenceNote[];
    broken: ReferenceEdge[];
    unused: { relative: string }[];
  }
  export function referenceIndex(snapshot: import("./types").VaultSnapshot, options?: Partial<import("./preferences").Preferences>): ReferenceIndex;
  export function bundlePlan(snapshot: import("./types").VaultSnapshot, date?: string, options?: Partial<import("./preferences").Preferences>, index?: ReferenceIndex): import("./types").BundlePayload;
}
declare module "markdown-it-mark" { const plugin: import("markdown-it").PluginSimple; export default plugin; }
declare module "markdown-it-sub" { const plugin: import("markdown-it").PluginSimple; export default plugin; }
declare module "markdown-it-sup" { const plugin: import("markdown-it").PluginSimple; export default plugin; }
declare module "markdown-it-emoji" { export const full: import("markdown-it").PluginWithOptions<{ shortcuts?: Record<string, string[]> }>; }
declare module "turndown" {
  export default class TurndownService {
    constructor(options?: Record<string, string>);
    use(plugin: (service: TurndownService) => void): this;
    addRule(name: string, rule: { filter: string; replacement: (content: string) => string }): this;
    turndown(html: string): string;
  }
}
declare module "turndown-plugin-gfm" { export const gfm: (service: import("turndown").default) => void; }

declare module "markdown-it-emoji/lib/data/full.mjs" { const names: Record<string, string>; export default names; }
declare module "*?typora-plugin" { const factory: import("./plugins/types").PluginFactory; export default factory; }
declare module "*shared/i18n.mjs" {
  export const languages: [string, string][];
  export function resolveLanguage(choice: string, locales?: readonly string[]): string;
  export function createTranslator(language: string): (key: string, options?: Record<string, unknown>) => string;
}
declare module "*shared/background.mjs" {
  export const maxBackgroundBytes: number;
  export function backgroundMime(bytes: Uint8Array): string;
  export function checkedBackground(value: unknown): { name: string; dataUrl: string } | null;
}

declare module "*shared/languages.mjs" {
  export const languages: [string, string][];
  export function resolveLanguage(choice: string, locales?: readonly string[]): string;
}
