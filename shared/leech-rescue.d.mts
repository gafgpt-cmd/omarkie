export type RescueKind = "split" | "rewrite" | "mnemonic";
export interface RescueText { front: string; back: string }
export interface RescueProposal { kind: RescueKind; cards: RescueText[] }
export declare const leechThreshold: 3;
export declare function needsRescue(card: { lapses: number; rescueLapses?: number }): boolean;
export declare function rescueProposals(card: RescueText): RescueProposal[];
