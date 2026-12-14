export interface FoldRowState { route: string; age: "fresh" | "stale"; state: "local" | "writing" | "stale"; done: number; total: number }
export function foldRowState(ladder: {
  supported?: boolean; busy?: boolean;
  state?: { stale?: number; running?: boolean; route?: { route?: string } } | null;
  run?: { running?: boolean; done?: number; total?: number } | null;
} | null | undefined): FoldRowState;
