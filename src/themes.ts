import { loadFontFaces } from "./fontFaces.ts";
import { omarchyTheme, omarchyThemes, themeTextTokens, toyporaOmarchyTheme, type OmarchyPalette } from "./omarchyTheme.ts";
export { toggledTheme, type OmarchyPalette } from "./omarchyTheme.ts";
import { omarchyFontsTheme, toyporaThemes } from "./toyporaTheme.ts";
import { toyzetlrThemes } from "./toyzetlrTheme.ts";
import { t } from "./i18n.ts";
export interface Theme { id: string; name: string; description: string; dark: boolean; paper: string; ink: string; accent: string; css: string; highlightStrength?: string }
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
export function applyTheme(id: string, custom: { id: string; css: string }[] = [], omarchy?: OmarchyPalette | null) {
  const builtin = id === "omarchy" && omarchy ? omarchyTheme(omarchy) : id === "omarchy-toypora" && omarchy ? toyporaOmarchyTheme(omarchy) : id === "toypora-omarchy" ? omarchyFontsTheme(omarchy?.font ?? null) : builtInThemes.find(theme => theme.id === id) || builtInThemes[0];
  const selected = custom.find(theme => id === "custom:" + theme.id);
  const style = document.createElement("style"); style.dataset.customTheme = "true";
  style.textContent = builtin.css + (selected ? adaptThemeCss(selected.css) + ":root[data-theme][data-appearance]{--paper:var(--bg-color,#fff);--ink:var(--text-color,#333);--sidebar:var(--side-bar-bg-color,#fafafa);--accent:var(--primary-color,#326eaa)}" : "");
  loadFontFaces(style.textContent || "");
  document.head.append(style);
  document.documentElement.dataset.theme = id;
  document.documentElement.dataset.appearance = builtin.dark ? "dark" : "light";
  return () => style.remove();
}
