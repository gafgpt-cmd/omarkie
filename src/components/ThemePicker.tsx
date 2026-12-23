import { builtInThemes } from "../themes";
import { t } from "../i18n";
export function ThemePicker({ value, change, custom, install, remove }: { value: string; change(id: string): void; custom: { id: string; name: string }[]; install(): Promise<void>; remove(id: string): Promise<void> }) {
  const installed = custom.find(theme => value === "custom:" + theme.id);
  return <fieldset className="theme-settings"><legend>{t("外观")}</legend>
    <div className="theme-grid" role="group" aria-label={t("内置主题")}>{builtInThemes.map(theme => <button type="button" key={theme.id} className="theme-choice" aria-label={t("使用{{name}}主题", { name: theme.name })} aria-pressed={value === theme.id} onClick={() => change(theme.id)}>
      <span className="theme-preview" style={{ background: theme.paper, color: theme.ink }}><span className="theme-preview-side" style={{ background: theme.accent }} /><span className="theme-preview-text"><b style={{ color: theme.accent }}>Aa</b><i /><i /><i /></span>{value === theme.id && <span className="theme-check">✓</span>}</span>
      <span className="theme-choice-name">{theme.name}</span><span className="theme-choice-note">{theme.description}</span>
    </button>)}</div>
    <div className="theme-import"><label>{t("主题")}<select aria-label={t("主题")} value={value} onChange={event => change(event.target.value)}><optgroup label={t("内置主题")}>{builtInThemes.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}</optgroup>{custom.length > 0 && <optgroup label={t("自定义主题")}>{custom.map(theme => <option key={theme.id} value={"custom:" + theme.id}>{theme.name}</option>)}</optgroup>}</select></label><button type="button" onClick={() => void install()}>{t("安装 CSS 主题…")}</button>{installed && <button type="button" onClick={() => void remove(installed.id)}>{t("Remove theme")}</button>}</div>
  </fieldset>;
}
