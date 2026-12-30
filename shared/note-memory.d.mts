export declare const STRIP_STORE: "omarkie-fold-strip:";
export declare const BOARD_LAYER_STORE: "omarkie:board-layer:";
export declare const LIVE_PREVIEW_STORE: "omarkie:live-preview:";

export declare function moveNoteMemory(fromPath: string, toPath: string, storage?: Storage): boolean;
export declare function migrateVaultMemory(fromVault: string, toVault: string, prefix: string, storage?: Storage): boolean;
