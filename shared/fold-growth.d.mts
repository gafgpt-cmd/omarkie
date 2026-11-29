export type Life = readonly [number, number | null];
export interface GrowthCard { id: string; magnet: string; front: string; born: number; weak: number | null }
export interface GrowthItem<M> { mark: M; lives: readonly Life[]; weak?: number | null }
export interface GrowthStudy {
  cards: ReadonlyMap<string, { id: string; noteId: string; magnet: string; front: string; created: string }>;
  reviews: readonly { id: string; rating: string; at: string; preview?: boolean }[];
}
export declare function cardGrowth(study: GrowthStudy, noteId: string): GrowthCard[];
export declare function growthPoints(items: readonly GrowthItem<unknown>[]): number[];
export declare function growthAt<M extends object>(items: readonly GrowthItem<M>[], at: number): M[];
export declare function growthCounts(marks: readonly { kind: string; weak?: boolean }[]): { marks: number; cards: number; weak: number };
