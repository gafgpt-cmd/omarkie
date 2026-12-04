import type { Capability } from "./ports/capabilities.ts";
import type { PluginContext } from "./runtime.ts";
export type PluginFactory = (context: PluginContext) => unknown;
/** `origin: "obsidian"` marks a first-party port of an Obsidian plugin; it reaches notes only through `capabilities`. */
export interface PluginDefinition { id: string; name: string; description: string; config: Record<string, unknown>; builtin?: boolean; renderer?: boolean; load?: () => Promise<PluginFactory>; factory?: PluginFactory; url?: string; origin?: "obsidian"; capabilities?: readonly Capability[] }
export interface PluginState { enabled: boolean; status: "disabled" | "loading" | "ready" | "error"; error?: string }
export interface PluginPreference { enabled: boolean; config?: Record<string, unknown> }
export type PluginPreferences = Record<string, PluginPreference>;
export interface PluginAction { value: string; name: string; disabled: boolean; checked?: boolean }
