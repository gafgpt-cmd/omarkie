import { loadFontFaces } from "./fontFaces.ts";
import { luminance, omarchyTheme, omarchyThemes, themeTextTokens, toyporaOmarchyTheme, type OmarchyPalette } from "./omarchyTheme.ts";
export { toggledTheme, type OmarchyPalette } from "./omarchyTheme.ts";
import { omarchyFontsTheme, toyporaThemes } from "./toyporaTheme.ts";
import { toyzetlrThemes } from "./toyzetlrTheme.ts";
import { t } from "./i18n.ts";
export interface Theme { id: string; name: string; description: string; dark: boolean; paper: string; ink: string; accent: string; css: string }
const make = (id: string, name: string, description: string, dark: boolean, colors: string[], serif = false): Theme => {
  const [paper, sidebar, ink, muted, border, accent, code, selected] = colors;
  const textTokens = themeTextTokens({ background: paper, dark_background: sidebar, foreground: ink, muted, accent, code_background: code, selected_background: selected }, dark);
  return { id, name, description, dark, paper, ink, accent, css: `:root[data-theme][data-appearance]{color-scheme:${dark ? "dark" : "light"};--paper:${paper};--sidebar:${sidebar};--ink:${ink};${textTokens};--border:${border};--heading-border:${border};--code:${code};--selected:${selected};--quote:${border};--selection:${selected};--document-font:${serif ? 'Georgia,"Songti SC","Noto Serif CJK SC",serif' : '"Open Sans",-apple-system,"PingFang SC","Microsoft YaHei",sans-serif'}}.rich-document,.print-document{font-family:var(--document-font)}.document-title{color:var(--muted)}.rich-document h1,.rich-document h2,.print-document h1,.print-document h2{border-color:var(--heading-border)}` };
};
export const builtInThemes: Theme[] = [
  make("light", t("简白"), t("清晰的日常写作"), false, ["#ffffff", "#fafafa", "#333333", "#707070", "#e5e5e5", "#326eaa", "#f6f7f8", "#e2ecf5"]),
  make("paper", t("暖纸"), t("衬线字体 · 温暖纸色"), false, ["#faf6ed", "#f0ebdf", "#403b32", "#71695d", "#ded6c6", "#8c562d", "#f0eadf", "#e6d6bb"], true),
  make("mist", t("青墨"), t("低饱和 · 清爽阅读"), false, ["#f3f7f6", "#eaf0ee", "#263f3a", "#5c716a", "#d4e0dc", "#276d60", "#e7efeb", "#cde3da"]),
  make("dark", t("石墨"), t("柔和中灰 · 夜间写作"), true, ["#30343a", "#282c31", "#e3e6ea", "#a8afb9", "#484e57", "#9dc5eb", "#272b31", "#465d76"]),
  make("midnight", t("深海"), t("深蓝底色 · 安静专注"), true, ["#171e2c", "#131a26", "#d9e2f0", "#9eacc3", "#303e54", "#a6c7f5", "#111925", "#354d70"]),
  make("forest", t("松夜"), t("墨绿底色 · 柔和对比"), true, ["#1d2925", "#18221f", "#dde6de", "#a0b3a7", "#394c43", "#b6d6b6", "#17211d", "#3a5846"], true),
  ...toyporaThemes,
  ...toyzetlrThemes,
  ...omarchyThemes,
];
export function adaptThemeCss(css: string) {
  return css.replace(/#write\b/g, ":is(.rich-document,.print-document)").replace(/#typora-sidebar\b/g, ".sidebar").replace(/\.md-fences\b/g, ".md-fence");
}
const colourProperty = /color|^background|shadow|^(?:fill|stroke|filter)$/;
// Custom properties count by value, so a theme's own sizes and font stacks stay. A plain var() stays too: once the
// colour it points at is gone, its fallback applies, and adapted themes fall back to light colours.
const isColour = (style: CSSStyleDeclaration, name: string) => {
  if (!name.startsWith("--")) return colourProperty.test(name);
  const value = style.getPropertyValue(name).trim();
  return !value.startsWith("var(") && CSS.supports("color", value);
};
// A PDF is a print of this window on white paper, where a dark theme's colours cannot be read. On screen every rule
// keeps its whole form, in the same order; print keeps the rest of it, such as fonts and spacing. A theme's own print
// rules are its author's choice for paper and stay whole.
function keepColoursOnScreen(parent: CSSStyleSheet | CSSStyleRule) {
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules[index] as CSSStyleRule & Partial<CSSMediaRule>, whole = rule.cssText;
    if (rule.media?.mediaText.includes("print")) continue;
    const colours = Array.from(rule.style ?? []).filter(name => isColour(rule.style, name));
    if ("insertRule" in rule) keepColoursOnScreen(rule);
    if (!colours.length) continue;
    for (const name of colours) rule.style.removeProperty(name);
    parent.insertRule(`@media screen{${whole}}`, index);
  }
}
// A custom theme does not say whether it is dark; its text being lighter than the page behind it does.
function lightOnDark() {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  const note = document.createElement("article"); note.className = "print-document"; document.body.append(note);
  const shade = (...colours: string[]) => {
    for (const colour of colours) { context.fillStyle = colour; context.fillRect(0, 0, 1, 1); }
    return luminance([...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
  };
  const { backgroundColor, color } = getComputedStyle(note);
  const paper = shade("#fff", getComputedStyle(document.body).backgroundColor, backgroundColor), ink = shade(color);
  note.remove();
  return ink > paper;
}
/** The active theme shows light text on a dark page, so exports on white paper do not take its colours. */
export const darkThemeActive = () => Boolean(document.querySelector("style[data-dark-theme]"));
export function applyTheme(id: string, custom: { id: string; css: string }[] = [], omarchy?: OmarchyPalette | null) {
  const builtin = id === "omarchy" && omarchy ? omarchyTheme(omarchy) : id === "omarchy-toypora" && omarchy ? toyporaOmarchyTheme(omarchy) : id === "toypora-omarchy" ? omarchyFontsTheme(omarchy?.font ?? null) : builtInThemes.find(theme => theme.id === id) || builtInThemes[0];
  const selected = custom.find(theme => id === "custom:" + theme.id);
  const style = document.createElement("style"); style.dataset.customTheme = "true";
  style.textContent = builtin.css + (selected ? adaptThemeCss(selected.css) + ":root[data-theme][data-appearance]{--paper:var(--bg-color,#fff);--ink:var(--text-color,#333);--sidebar:var(--side-bar-bg-color,#fafafa);--accent:var(--primary-color,#326eaa)}" : "");
  loadFontFaces(style.textContent || "");
  document.head.append(style);
  document.documentElement.dataset.theme = id;
  document.documentElement.dataset.appearance = builtin.dark ? "dark" : "light";
  if (style.sheet && (selected ? lightOnDark() : builtin.dark)) {
    // Only the parsed sheet changes: HTML and picture exports copy the style's text and keep the theme as shown.
    keepColoursOnScreen(style.sheet);
    style.sheet.insertRule(`@media print{${builtInThemes[0].css}:root[data-theme][data-appearance]{--highlight-strength:50%;--highlight-yellow-scale:1}}`, 0);
    style.dataset.darkTheme = "";
  }
  return () => style.remove();
}
