import { language } from "./i18n.ts";
import { backgroundDefaults } from "./background.ts";
import { defaultFonts, fontIds, type FontPreferences } from "./fonts.ts";
import { defaultFoldSlots, foldAutoRouteKey, foldRoute, foldSlotsFrom, type FoldSlots } from "../shared/fold-route.mjs";
import { LEVEL_IDS, type LevelId } from "../shared/fold-format.mjs";
import { smartStyles, type SmartStyle } from "./editor/smartPunctuation.ts";
import { rememberHighlight } from "../shared/highlight-colours.mjs";
export const standaloneImageScales = [1, 1.5, 2] as const;
export const focusScopes = ["line", "sentence", "paragraph"] as const;
type FocusScope = (typeof focusScopes)[number];
export interface Preferences extends FontPreferences {
  imageUploader: string; imageAutoUpload: boolean;
  remoteImages: boolean; imageFolder: string; imagePrefix: boolean; imageEscape: boolean;
  standaloneImageScale: (typeof standaloneImageScales)[number];
  pdfPaper: "a4" | "letter"; pdfMargin: number; pdfHeader: string; pdfFooter: string;
  readingSpeed: number;
  payloadBaseUrl: string; payloadModel: string;
  payloadAllowedOrigins: string[]; payloadModernLimit: boolean;
  /** Fold model route per slot; local by default (no model call). */
  foldSlots: FoldSlots;
  foldDefaultStop: LevelId;
  foldAutoRefold: Record<string, string>;
  lineHeight: number; editorColumns: number; toolbarTransparency: number; sourceLineNumbers: boolean; codeLineNumbers: boolean;
  fontSize: number; tabSize: number; spellcheck: boolean; spellcheckLanguages: string[]; autoPair: boolean;
  grammarUrl?: string; grammarOrigin?: string;
  backgroundOpacity: number; backgroundBlur: number;
  backgroundPosition: "center" | "top" | "bottom" | "left" | "right";
  backgroundSize: "cover" | "contain" | "repeat";
  highlight: boolean; subscript: boolean; superscript: boolean; emoji: boolean; inlineMath: boolean;
  looseMediaButtons: boolean;
  smartPunctuation: SmartStyle;
  /** What Focus mode keeps bright around the caret. */
  focusScope: FocusScope;
  /** Custom highlight colours from the picker, most recent first. */
  highlightSwatches: string[];
}
export const defaultPreferences: Preferences = { ...backgroundDefaults, ...defaultFonts, imageUploader: "http://127.0.0.1:36677/upload", imageAutoUpload: false, remoteImages: false, imageFolder: ".assets", imagePrefix: false, imageEscape: true, pdfPaper: "a4", pdfMargin: 36, pdfHeader: "", pdfFooter: "", readingSpeed: 200, fontSize: 16, lineHeight: 1.6, editorColumns: 80, toolbarTransparency: 8, sourceLineNumbers: false, codeLineNumbers: false, tabSize: 2, spellcheck: true, spellcheckLanguages: [...new Set([({ en: "en-US", es: "es-ES", ca: "ca", ro: "ro-RO", zh: "zh-CN" } as Record<string,string>)[language] || "en-US", "en-US"])], autoPair: true, highlight: true, subscript: true, superscript: true, emoji: true, inlineMath: true, looseMediaButtons: false, smartPunctuation: "off", focusScope: "line",
  standaloneImageScale: 2,
  payloadBaseUrl: "http://127.0.0.1:11434/v1", payloadModel: "", payloadAllowedOrigins: [], payloadModernLimit: false,
  foldSlots: defaultFoldSlots(), foldDefaultStop: "key", foldAutoRefold: {}, highlightSwatches: [] };
const storedPreferences = () => JSON.parse(globalThis.window?.desktop?.loadPreferences?.() ?? localStorage.getItem("omarkie-preferences") ?? "{}");
// The Simple / Student / Research dial is gone: every control shows for everyone, and the next save drops the stored choice.
const retiredKeys = ["level"];
export function loadPreferences(): Preferences { return readPreferences().preferences; }
export function readPreferences(): { preferences: Preferences; retired: boolean } {
  try {
    const saved = storedPreferences();
    const retired = !!saved && typeof saved === "object" && retiredKeys.some(key => Object.hasOwn(saved, key));
    const next = { ...defaultPreferences, foldSlots: foldSlotsFrom(saved.foldSlots) };
    next.foldDefaultStop = LEVEL_IDS.find(stop => stop === saved.foldDefaultStop) ?? next.foldDefaultStop;
    if (Number.isFinite(saved.backgroundOpacity)) next.backgroundOpacity = Math.max(0,Math.min(100,saved.backgroundOpacity));
    if (Number.isFinite(saved.backgroundBlur)) next.backgroundBlur = Math.max(0,Math.min(30,saved.backgroundBlur));
    if (["center","top","bottom","left","right"].includes(saved.backgroundPosition)) next.backgroundPosition = saved.backgroundPosition;
    if (["cover","contain","repeat"].includes(saved.backgroundSize)) next.backgroundSize = saved.backgroundSize;
    for (const key of ["imageAutoUpload", "remoteImages", "imagePrefix", "imageEscape", "sourceLineNumbers", "codeLineNumbers", "spellcheck", "autoPair", "highlight", "subscript", "superscript", "emoji", "inlineMath", "looseMediaButtons"] as const) if (typeof saved[key] === "boolean") next[key] = saved[key];
    for (const key of ["imageUploader", "imageFolder", "pdfHeader", "pdfFooter"] as const) if (typeof saved[key] === "string" && saved[key].length <= 500) next[key] = saved[key];
    if (typeof saved.payloadModernLimit === "boolean") next.payloadModernLimit = saved.payloadModernLimit;
    if (typeof saved.payloadBaseUrl === "string" && saved.payloadBaseUrl.length <= 2048) next.payloadBaseUrl = saved.payloadBaseUrl;
    if (typeof saved.payloadModel === "string" && saved.payloadModel.length <= 256) next.payloadModel = saved.payloadModel;
    if (Array.isArray(saved.highlightSwatches)) next.highlightSwatches = rememberHighlight(saved.highlightSwatches, null);
    if (Array.isArray(saved.payloadAllowedOrigins)) next.payloadAllowedOrigins = saved.payloadAllowedOrigins.filter((origin: unknown) => typeof origin === "string" && origin.length <= 2048).slice(0, 50);
    const routeKey = foldAutoRouteKey(foldRoute({ slot: "ladder", preferences: next }));
    if (routeKey && saved.foldAutoRefold && typeof saved.foldAutoRefold === "object" && !Array.isArray(saved.foldAutoRefold))
      next.foldAutoRefold = Object.fromEntries(Object.entries(saved.foldAutoRefold)
        .filter((entry): entry is [string, string] => entry[0].startsWith('["') && entry[1] === routeKey));
    if (Array.isArray(saved.spellcheckLanguages)) next.spellcheckLanguages = [...new Set<string>(saved.spellcheckLanguages.filter((code: unknown) => typeof code === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(code)))].slice(0, 100);
    next.standaloneImageScale = standaloneImageScales.find(scale => scale === saved.standaloneImageScale) ?? next.standaloneImageScale;
    if (typeof saved.grammarUrl === "string" && saved.grammarUrl.length <= 500) next.grammarUrl = saved.grammarUrl;
    if (typeof saved.grammarOrigin === "string" && saved.grammarOrigin.length <= 500) next.grammarOrigin = saved.grammarOrigin;
    if (saved.pdfPaper === "letter") next.pdfPaper = "letter";
    next.smartPunctuation = smartStyles.find(style => style === saved.smartPunctuation) ?? "off";
    next.focusScope = focusScopes.find(scope => scope === saved.focusScope) ?? next.focusScope;
    if (Number.isFinite(saved.pdfMargin)) next.pdfMargin = Math.max(18, Math.min(100, saved.pdfMargin));
    if (Number.isFinite(saved.readingSpeed)) next.readingSpeed = Math.max(50, Math.min(1000, saved.readingSpeed));
    if (Number.isFinite(saved.fontSize)) next.fontSize = Math.max(12, Math.min(28, saved.fontSize));
    if (Number.isFinite(saved.lineHeight)) next.lineHeight = Math.max(1, Math.min(2.5, saved.lineHeight));
    if (Number.isFinite(saved.editorColumns)) next.editorColumns = Math.max(40, Math.min(160, Math.round(saved.editorColumns)));
    if (Number.isFinite(saved.toolbarTransparency)) next.toolbarTransparency = Math.max(0, Math.min(40, Math.round(saved.toolbarTransparency)));
    if ([2, 4].includes(saved.tabSize)) next.tabSize = saved.tabSize;
    for (const key of ["documentFont", "headingFont", "codeFont", "interfaceFont"] as const) if (fontIds.includes(saved[key])) next[key] = saved[key];
    return { preferences: next, retired };
  } catch { return { preferences: { ...defaultPreferences }, retired: false }; }
}
