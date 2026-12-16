import type { Theme } from "./themes.ts";
import { t } from "./i18n.ts";
// The live desktop's window look (Hyprland): border colours as hex, sizes in px. Absent off Omarchy.
export interface OmarchyLook { active?: string; inactive?: string; rounding?: number; gapsIn?: number; gapsOut?: number; border?: number }
export interface OmarchyPalette { mode: "dark" | "light"; colors: Record<string, string>; font: string | null; look?: OmarchyLook }
const hex = (value: string | undefined) => value && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value : undefined;
const size = (value: number | undefined, fallback: number) => Number.isFinite(value) ? Math.max(0, Math.min(64, Math.round(value!))) : fallback;
// The active ring: the focused pane, the front layer row, a picked card and a floating block wear the desktop's active border.
function lookCss(scope: string, look: OmarchyLook, accent: string) {
  const active = hex(look.active) ?? accent, inactive = hex(look.inactive) ?? "transparent", border = Math.max(1, size(look.border, 2));
  return `:root[data-theme][data-appearance]{--wm-active:${active};--wm-inactive:${inactive};--wm-border:${border}px;--wm-radius:${size(look.rounding, 0)}px;--wm-gap:${size(look.gapsIn, 5)}px;--wm-gap-out:${size(look.gapsOut, 10)}px}`
    + `${scope} :is([data-ring],.glass-layer-row[data-front],.glass-tile[data-selected],.study-scrap:focus-within,aside[data-side-tile]:focus-within){outline:${border}px solid ${active}!important;outline-offset:-${border}px}`
    + `${scope} :is(aside[data-side-tile],.note-tabs){border-color:${inactive}}`
    // Gaps follow Hyprland's inner gap: the page keeps that much air from the side tile, panels and the study rail.
    + `${scope} .app-shell>:is(.payload-panel,.tutor-panel),${scope} .layers-right{margin-inline-start:var(--wm-gap)}`;
}
// Omarchy's bundled Tokyo Night and Flexoki Light; the live theme falls back to Tokyo Night off Omarchy.
const omarchyLight: OmarchyPalette = { mode: "light", font: null, colors: { background: "#fffcf0", dark_background: "#f2efe4", lighter_background: "#e6e4d9", foreground: "#100f0f", dark_foreground: "#878580", bright_foreground: "#100f0f", accent: "#205ea6", selection: "#cecdc3", muted: "#b7b5ac", red: "#d14d41", yellow: "#d0a215", orange: "#d0772b", green: "#879a39", cyan: "#3aa99f", blue: "#205ea6", magenta: "#ce5d97" } };
const rosePine: OmarchyPalette = { mode: "dark", font: null, colors: { background: "#191724", dark_background: "#1f1d2e", lighter_background: "#26233a", foreground: "#e0def4", dark_foreground: "#6e6a86", bright_foreground: "#e0def4", accent: "#9ccfd8", selection: "#403d52", muted: "#524f67", red: "#eb6f92", yellow: "#f6c177", orange: "#ebbcba", green: "#31748f", cyan: "#ebbcba", blue: "#9ccfd8", magenta: "#c4a7e7" } };
const rosePineDawn: OmarchyPalette = { mode: "light", font: null, colors: { background: "#faf4ed", dark_background: "#ede7e1", lighter_background: "#f2e9e1", foreground: "#575279", dark_foreground: "#9893a5", bright_foreground: "#575279", accent: "#56949f", selection: "#dfdad9", muted: "#cecacd", red: "#b4637a", yellow: "#ea9d34", orange: "#cf8057", green: "#286983", cyan: "#d7827e", blue: "#56949f", magenta: "#907aa9" } };
const omarchyDefault: OmarchyPalette = { mode: "dark", font: null, colors: { background: "#1a1b26", dark_background: "#13141c", lighter_background: "#24283b", foreground: "#a9b1d6", dark_foreground: "#565f89", bright_foreground: "#c0caf5", accent: "#7aa2f7", selection: "#292e42", muted: "#414868", red: "#f7768e", yellow: "#e0af68", orange: "#eb927b", green: "#9ece6a", cyan: "#449dab", blue: "#7aa2f7", magenta: "#ad8ee6" } };
const rgb = (color: string) => /^#[0-9a-f]{6}$/i.test(color) ? [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16)) : null;
const luminance = (channels: number[]) => channels.reduce((sum, value, index) => { value /= 255; return sum + [0.2126, 0.7152, 0.0722][index] * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); }, 0);
// Keep small text readable on the page, code, sidebar and selected controls.
function readable(color: string, c: Record<string, string>, dark: boolean, minimum = 0) {
  const original = rgb(color), ink = rgb(c.foreground), page = rgb(c.background), side = rgb(c.dark_background), accent = rgb(c.accent);
  if (!original || !ink || !page || !side || !accent) return color;
  const code = rgb(c.code_background) ?? (dark ? rgb(c.lighter_background) : ink.map((value, index) => value * 0.05 + page[index] * 0.95));
  const selected = rgb(c.selected_background) ?? accent.map((value, index) => value * 0.16 + page[index] * 0.84);
  const tray = page.map((value, index) => dark ? value * 0.92 + [107, 98, 80][index] * 0.08 : value * 0.94 + [138, 122, 90][index] * 0.06);
  const surfaces = [page, side, code ?? page, selected, tray, accent.map((value, index) => value * 0.16 + tray[index] * 0.84), ink.map((value, index) => value * 0.08 + page[index] * 0.92)].map(luminance);
  for (let share = minimum; share <= 100; share++) {
    const text = luminance(original.map((value, index) => (value * (100 - share) + ink[index] * share) / 100));
    if (surfaces.every(back => (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05) >= 4.55))
      return share ? `color-mix(in srgb,${c.foreground} ${share}%,${color})` : color;
  }
  return c.foreground;
}
export function themeTextTokens(c: Record<string, string>, dark: boolean, minimumMuted = 0) {
  const accent = readable(c.accent, c, dark);
  return `--muted:${readable(c.muted || c.background, c, dark, minimumMuted)};--accent:${accent};--on-accent:${c.background};--error:${readable(c.red || (dark ? "#ffb4ab" : "#b3261e"), c, dark)};--warning:${readable(c.orange || (dark ? "#f0b35e" : "#9a5b00"), c, dark)};--success:${readable(c.green || (dark ? "#8dce9b" : "#287542"), c, dark)}`;
}
function colors(palette: OmarchyPalette) {
  const dark = palette.mode !== "light", base = (dark ? omarchyDefault : omarchyLight).colors;
  const c: Record<string, string> = { ...base, orange: palette.colors.yellow || base.orange, ...palette.colors };
  const mix = (color: string, amount: number) => `color-mix(in srgb,${color} ${amount}%,${c.background})`;
  const vars = `color-scheme:${dark ? "dark" : "light"};--paper:${c.background};--sidebar:${c.dark_background || c.background};--ink:${c.foreground};${themeTextTokens({ ...c, muted: c.background }, dark, 62)};--border:${mix(c.foreground, 14)};--heading-border:${mix(c.foreground, 14)};--code:${dark ? c.lighter_background : mix(c.foreground, 5)};--selected:${mix(c.accent, 16)};--quote:${mix(c.foreground, 18)};--selection:${mix(c.accent, 32)}`;
  return { dark, c, mix, vars };
}
export function omarchyTheme(palette: OmarchyPalette = omarchyDefault, id = "omarchy", name = t("Omarchy（自动）"), description = t("跟随 Omarchy 当前主题"), highlightStrength?: string): Theme {
  const { dark, c, mix, vars } = colors(palette);
  const mono = `${palette.font ? JSON.stringify(palette.font) + "," : ""}"JetBrainsMono Nerd Font","JetBrains Mono",ui-monospace,monospace`;
  const scope = ':root[data-theme^="omarchy"]';
  const css = `:root[data-theme][data-appearance]{${vars};--chrome-font:${mono};--document-font:${mono}${highlightStrength ? `;--highlight-strength:${highlightStrength}` : ""}}`
    + `.rich-document,.print-document{font-family:var(--document-font)}`
    + `${scope} :is(.toolbar,.sidebar,.statusbar,.quick-actions,.more-menu,.sidebar-switcher-menu,.rich-search,.cm-search,.table-tools,.table-size-picker,.toast,.focus-controls,.empty-document,.dialog-backdrop>*){font-family:var(--chrome-font)}`
    + `${scope} :is(.rich-document,.cm-content) :is(h1,h2,h3,h4,h5,h6){font-family:${mono};font-weight:700;letter-spacing:-.01em}`
    + `${scope} :is(.rich-document,.print-document) :is(code,pre,.md-fence,.md-fence *,.md-fence-opening),${scope} .source-mode .cm-scroller{font-family:${mono}!important}`
    + `${scope} .rich-document h1{color:${readable(c.red, c, dark)}}${scope} .rich-document h2{color:${readable(c.green, c, dark)}}${scope} .rich-document h3{color:${readable(c.yellow, c, dark)}}${scope} .rich-document h4{color:${readable(c.blue, c, dark)}}${scope} .rich-document :is(h5,h6){color:${readable(c.magenta, c, dark)}}`
    + `${scope} .rich-document a{color:${readable(c.blue, c, dark)}}${scope} .rich-document strong{color:${c.bright_foreground || c.foreground}}${scope} .rich-document :is(h1,h2,h3,h4,h5,h6) strong{color:inherit}${scope} .rich-document mark{background:${mix(c.yellow, 20)};color:inherit}`
    + `${scope} .rich-document :not(pre)>code{color:${readable(c.cyan, c, dark)};border-color:transparent}${scope} .rich-document .md-meta{color:var(--muted)}`
    + `${scope} .rich-document blockquote{border-left:3px solid ${c.accent};background:${mix(c.accent, 5)};padding:1px 15px}`
    + `${scope} .rich-document{caret-color:${c.accent}}${scope} .rich-document hr{height:1px}`
    + `${scope} .hljs-keyword,${scope} .hljs-selector-tag,${scope} .hljs-built_in{color:${readable(c.magenta, c, dark)}}${scope} .hljs-string{color:${readable(c.green, c, dark)}}${scope} .hljs-title{color:${readable(c.blue, c, dark)}}${scope} .hljs-number,${scope} .hljs-literal{color:${readable(c.orange, c, dark)}}${scope} .hljs-comment{color:var(--muted);font-style:italic}`
    + `${scope} *{border-radius:${size(palette.look?.rounding, 0)}px!important}${scope} :is(.glass-lens,.fold-lens-ring){border-radius:50%!important}${scope} .dirty-dot{border-radius:50%!important;background:${c.accent}}`
    + `${scope} .file-row.selected{box-shadow:inset 2px 0 ${c.accent}}${scope} .document-title{color:var(--muted)}`
    + `${scope} :is(.toast,.more-menu,.sidebar-switcher-menu,.table-tools,.table-size-picker,.about-dialog,.leave-focus,.focus-scope){border:2px solid ${c.accent};box-shadow:none}${scope} .toast{background:${c.background};color:${c.foreground}}`
    + `${scope} ::-webkit-scrollbar{width:8px;height:8px}${scope} ::-webkit-scrollbar-thumb{background:${mix(c.foreground, 18)}}${scope} ::-webkit-scrollbar-track{background:transparent}`
    + (palette.look ? lookCss(scope, palette.look, c.accent) : "");
  return { id, name, description, dark, paper: c.background, ink: c.foreground, accent: c.accent, highlightStrength, css };
}
// Omarchy colours with the classic reading fonts: Open Sans, plain headings, default chrome and corners.
export function toyporaOmarchyTheme(palette: OmarchyPalette = omarchyDefault): Theme {
  const { dark, c, vars } = colors(palette), scope = ':root[data-theme="omarchy-toypora"]';
  const css = `:root[data-theme][data-appearance]{${vars};--document-font:"Open Sans","Clear Sans","Helvetica Neue",Helvetica,Arial,"Noto Color Emoji",sans-serif;--chrome-font:"Open Sans","Helvetica Neue",Arial,"Noto Color Emoji",sans-serif}`
    + `.rich-document,.print-document{font-family:var(--document-font)}${scope} :is(.rich-document,.print-document) :is(code,pre,.md-fence){font-family:"Lucida Console",Consolas,Courier,monospace}`
    + `${scope} .rich-document a{color:${readable(c.accent, c, dark)};text-decoration:none}${scope} .rich-document{caret-color:${c.accent}}`;
  return { id: "omarchy-toypora", name: t("Omarchy 配色 · 阅读字体"), description: t("Omarchy 配色 · 阅读字体"), dark, paper: c.background, ink: c.foreground, accent: c.accent, css };
}
export const omarchyThemes = [
  omarchyTheme(),
  toyporaOmarchyTheme(),
  omarchyTheme(omarchyDefault, "omarchy-dark", "Omarchy Dark", "Tokyo Night"),
  omarchyTheme(omarchyLight, "omarchy-light", "Omarchy Light", "Flexoki Light"),
  omarchyTheme(rosePine, "omarchy-rose-pine", "Rosé Pine", "Omarchy · Rosé Pine"),
  omarchyTheme(rosePineDawn, "omarchy-rose-pine-dawn", "Rosé Pine Dawn", "Omarchy · Rosé Pine Dawn", "35%"),
];
export function toggledTheme(id: string, liveDark = true) {
  if (id === "omarchy-toypora") return liveDark ? "omarchy-light" : "omarchy-dark";
  if (id === "toypora-omarchy") return "toypora-night";
  if (id.startsWith("toyzetlr")) return id === "toyzetlr" ? "toyzetlr-night" : "toyzetlr";
  if (id.startsWith("toypora")) return id === "toypora" ? "toypora-night" : "toypora";
  if (id === "omarchy") return liveDark ? "omarchy-light" : "omarchy-dark";
  if (id.startsWith("omarchy-rose-pine")) return id === "omarchy-rose-pine" ? "omarchy-rose-pine-dawn" : "omarchy-rose-pine";
  if (id.startsWith("omarchy")) return id === "omarchy-light" ? "omarchy-dark" : "omarchy-light";
  return id === "dark" ? "light" : "dark";
}
