export interface RightPanelState {
  width: number | undefined;
  collapsed: boolean;
  wide: boolean;
}

export type RightPanelAction =
  | { type: "toggle-collapse" }
  | { type: "toggle-wide" }
  | { type: "set-wide"; wide: boolean }
  | { type: "resize"; width: number }
  | { type: "reset" };

export declare const RIGHT_PANEL_MIN: number;
export declare const PAGE_MIN: number;
export declare function normalRightPanelMax(innerWidth: number, beside: number): number;
export declare function wideRightPanelWidth(innerWidth: number, beside: number): number;
export declare function nextRightPanelState(state: Partial<RightPanelState> | null | undefined, action: RightPanelAction): RightPanelState;
