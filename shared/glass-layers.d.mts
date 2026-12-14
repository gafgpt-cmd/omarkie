export declare const glassLayerIds: readonly ["ink", "notes", "media", "cards", "comments"];
export declare const glassLayerNames: Record<string, string>;
export declare const glassLayerDefaults: { readonly visible: true; readonly locked: false; readonly opacity: 100 };
export type GlassLayerId = (typeof glassLayerIds)[number];
export interface GlassLayerState { visible: boolean; locked: boolean; opacity: number }
export type GlassLayerStates = Record<GlassLayerId, GlassLayerState> & Record<string, GlassLayerState>;
export interface GlassLayerMeta { name: string; order: number; removed: boolean }
export interface GlassStackEntry extends GlassLayerMeta { id: string; manual: boolean }
export interface ManualLayer extends GlassLayerMeta, GlassLayerState { id: string }
export interface GlassLayerPatch extends Partial<GlassLayerState> { name?: string; order?: number; removed?: boolean }

export declare function glassLayerOf(kind: unknown): GlassLayerId | null;
export declare const studySheetLayers: Record<string, GlassLayerId>;
export declare function studySheetLayer(sheet: string): GlassLayerId;
export declare function validGlassLayer(value: unknown): value is GlassLayerId;
export declare function manualLayerId(value: unknown): value is string;
export declare function validLayerId(value: unknown): value is string;
export declare function newManualLayerId(): string;
export declare function layerMeta(saved: unknown, layer: string): GlassLayerMeta;
export declare function manualLayers(saved: unknown): ManualLayer[];
export declare function layerStack(saved?: unknown): GlassStackEntry[];
export declare function magnetLayerOf(magnet: { kind?: unknown; fields?: { kind?: unknown; layer?: unknown } } | null | undefined, saved?: unknown): string | null;
export declare function layerMembers(magnets: readonly { id?: unknown; kind?: unknown; fields?: { kind?: unknown; layer?: unknown } }[], saved?: unknown): Record<string, string>;
export declare function savedLayerField(saved: unknown, layer: string, name: string): unknown;
export declare function layerState(saved: unknown, layer: string): GlassLayerState;
export declare function layerStates(saved?: unknown): GlassLayerStates;
export declare function layerPatch(input: unknown): GlassLayerPatch;
export declare function layerCounts(magnets: readonly { kind?: unknown; fields?: { kind?: unknown; layer?: unknown } }[], saved?: unknown): Record<GlassLayerId, number> & Record<string, number>;
export declare function layerCreated(layer: string, state: GlassLayerState, count: number, studyCount?: number): boolean;
