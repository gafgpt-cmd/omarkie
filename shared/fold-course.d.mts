import type { RawClass } from "./fold-format.mjs";
import type { ReadingEntry } from "./reading-store.ts";

export interface CourseCell {
  kind: RawClass | "excerpt" | "passage";
  text: string;
  section: string;
  line: number;
}

export interface CourseNote { title: string; line: number; cells: CourseCell[] }
export interface CourseCard { id: string; note: string; front: string; back: string; misses: number; source?: string; line?: number; magnet?: string }

export declare function foldCourseNote(markdown: string): CourseNote;
export declare function courseNotes<T extends { relative: string; name: string; isDirectory?: string }>(files: readonly T[], folder: string): T[];
export declare function courseReadingCards(entries: readonly ReadingEntry[], names: ReadonlySet<string>): CourseCard[];
export declare function mergeCourseCards(fsrs: readonly CourseCard[], reading: readonly CourseCard[]): CourseCard[];
export declare function compareCourseCards(left: CourseCard, right: CourseCard): number;
