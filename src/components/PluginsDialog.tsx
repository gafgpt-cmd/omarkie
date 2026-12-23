import { useState, type ReactNode } from "react";
import { Dialog } from "./Dialog";
import type { PluginDefinition, PluginPreferences, PluginState, PluginAction } from "../plugins/types";
import { capabilityLabel } from "../plugins/ports/capabilities";
import { t } from "../i18n";
const kind = (value: unknown) => Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
function wrongKey(value: Record<string, unknown>, expected: Record<string, unknown>): string | undefined {
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.hasOwn(expected, key)) continue;
    if (kind(entry) !== kind(expected[key])) return key;
    const inner = kind(entry) === "object" ? wrongKey(entry as Record<string, unknown>, expected[key] as Record<string, unknown>) : undefined;
    if (inner) return `${key}.${inner}`;
  }
}
function PluginSettings({ definition, defaults, apply }: { definition: PluginDefinition; defaults: Record<string, unknown>; apply(config: Record<string, unknown>): void }) {
  const [text, setText] = useState(JSON.stringify(definition.config, null, 2)), [error, setError] = useState("");
  const [beforeReset, setBeforeReset] = useState<string | null>(null);
  const submit = () => {
    let config: Record<string, unknown>;
    try { config = JSON.parse(text); } catch { setError(t("This is not valid JSON. Check the commas and quotes, or use Reset to defaults.")); return; }
    if (kind(config) !== "object") { setError(t("请输入 JSON 对象。")); return; }
    const key = wrongKey(config, defaults);
    if (key) { setError(t("{{key}} has the wrong kind of value. Reset to defaults shows the expected one.", { key })); return; }
    apply(config); setError("");
  };
  const reset = () => {
    setError("");
    if (beforeReset === null) { setBeforeReset(text); setText(JSON.stringify(defaults, null, 2)); }
    else { setText(beforeReset); setBeforeReset(null); }
  };
  return <details className="plugin-options"><summary>{t("插件设置")}</summary><label>{t("配置")}<textarea aria-label={t("{{name}}配置", { name: t(definition.name) })} spellCheck={false} value={text} onChange={event => { setText(event.target.value); setBeforeReset(null); }} /></label><button onClick={submit}>{t("应用设置")}</button><button onClick={reset}>{beforeReset === null ? t("Reset to defaults") : t("Undo reset")}</button>{error && <p role="alert" className="form-error">{error}</p>}</details>;
}
export function PluginsDialog({ definitions, preferences, states, toggle, defaults, configure, invoke, actions, install, remove, close }: { definitions: PluginDefinition[]; preferences: PluginPreferences; states: Record<string, PluginState>; toggle(id: string, value: boolean): void; defaults(id: string): Record<string, unknown>; configure(id: string, config: Record<string, unknown>): void; invoke(id: string, action?: string): Promise<void>; actions(id: string): PluginAction[]; install(folder?: boolean): Promise<void>; remove(id: string): Promise<void>; close(): void }) {
  const [trust, setTrust] = useState(false), [accepted, setAccepted] = useState(false), [error, setError] = useState("");
  const [commands,setCommands] = useState<{id:string;items:PluginAction[]} | null>(null);
  return <Dialog title={t("插件管理")} close={close}>
    <div className="plugin-intro"><p>{t("Original community plugins and focused reading ports. Enable only what you need.")}</p></div>
    <div className="plugin-list">{definitions.map(definition => { const state = states[definition.id], enabled = preferences[definition.id]?.enabled || false; return <section className="plugin-card" key={definition.id} data-plugin-id={definition.id}>
      <div className="plugin-card-top"><div><h3>{t(definition.name)}</h3><span className="plugin-origin">{definition.origin === "obsidian" ? t("Obsidian port · bundled") : definition.builtin ? t("社区插件 · 随应用提供") : t("本地安装")}</span></div><label className="plugin-toggle"><input type="checkbox" aria-label={t("启用{{name}}", { name: t(definition.name) })} checked={enabled} disabled={state?.status === "loading"} onChange={event => toggle(definition.id, event.target.checked)} /><span>{state?.status === "loading" ? t("正在加载") : state?.status === "error" ? t("加载失败") : enabled ? t("已启用") : t("未启用")}</span></label></div>
      <p>{definition.description}</p>
      {definition.origin === "obsidian" && <ul className="plugin-capabilities" aria-label={t("Access")}>
        {definition.capabilities?.map(capability => <li key={capability}>{capabilityLabel(capability)}</li>)}
        <li>{t("No network access. Never changes notes.")}</li>
      </ul>}
      {state?.status === "error" && <p role="alert" className="form-error">{t("加载失败：{{error}}", { error: state.error })}</p>}
      {!definition.renderer && <div className="plugin-actions"><code>{Array.isArray(definition.config.HOTKEY) ? definition.config.HOTKEY.join("") : (definition.config.HOTKEY as ReactNode) || t("未设置快捷键")}</code>{definition.origin !== "obsidian" && !["collapse_list", "collapse_paragraph", "auto_number", "callouts", "resize_image", "collapse_table", "slash_commands"].includes(definition.id) && <button disabled={state?.status !== "ready"} onClick={() => void invoke(definition.id)}>{t("切换效果")}</button>}<button disabled={state?.status !== "ready"} onClick={() => setCommands({id:definition.id,items:actions(definition.id)})}>{t("插件命令…")}</button></div>}
      {commands?.id===definition.id && state?.status==='ready' && <div aria-label={t("{{name}}命令", { name: t(definition.name) })}>{commands.items.length ? commands.items.map(action=><button key={action.value} disabled={action.disabled} aria-pressed={action.checked} onClick={() => void invoke(definition.id,action.value).then(()=>setCommands({id:definition.id,items:actions(definition.id)}))}>{action.name}</button>) : <p className="dialog-note">{t("此插件未提供额外命令。")}</p>}</div>}
      {!definition.renderer && <PluginSettings key={JSON.stringify(definition.config)} definition={definition} defaults={defaults(definition.id)} apply={config => configure(definition.id, config)} />}
      {!definition.builtin && <button className="plugin-remove" onClick={() => void remove(definition.id).catch(error => setError(error.message))}>{t("移除插件")}</button>}
    </section>; })}</div>
    {trust ? <div className="plugin-trust"><h3>{t("安装本地插件")}</h3><p>{t("插件代码可以读取、修改已打开的文档，并调用编辑器的桌面接口。请仅安装你信任的源码。")}</p><p className="dialog-note">{t("选择 BasePlugin / BaseCustomPlugin 入口文件（.js / .cjs），或包含 index.js / package.json main 的文件夹。文件夹仅收集 JS、CJS、JSON、CSS，最多 64 个文件、共 4 MB，单文件不超过 1 MB；跳过隐藏目录和 node_modules。安装后默认关闭；完整 Typora 插件发行包不能直接运行。")}</p><label className="checkbox-option"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />{t("我信任将要安装的插件源码")}</label><div className="dialog-actions"><button onClick={() => setTrust(false)}>{t("取消")}</button><button disabled={!accepted} onClick={() => void install().then(() => { setTrust(false); setAccepted(false); }).catch(error => setError(error.message))}>{t("选择插件并安装…")}</button><button disabled={!accepted} onClick={() => void install(true).then(() => { setTrust(false); setAccepted(false); }).catch(error => setError(error.message))}>{t("选择插件文件夹…")}</button></div></div> : <button className="plugin-install" onClick={() => setTrust(true)}>{t("安装本地插件…")}</button>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="primary-button" onClick={close}>{t("完成")}</button></div>
  </Dialog>;
}
