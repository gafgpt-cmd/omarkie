import { useEffect, useState } from "react";
import { host } from "../host";
import { Dialog } from "./Dialog";
import { standaloneImageScales, type Preferences } from "../preferences";
import { ThemePicker } from "./ThemePicker";
import { BackgroundSettings } from "./BackgroundSettings";
import { FontSettings } from "./FontSettings";
import { PayloadSettings } from "./PayloadSettings";
import { FoldSettings } from "./FoldSettings";
import type { BackgroundAsset } from "../background";
import type { SmartStyle } from "../editor/smartPunctuation";
import { t, language, languages, languageChoice, languageKey } from "../i18n";
import { grammarDefault, grammarEndpoint } from "../../shared/grammar.mjs";
import { voiceInfo, type VoiceInfo } from "../voice/voice-client";
import { voiceEngineLabel, voiceSetupHint, voiceSkipped } from "../voice/voice-setup";
const dictionaryNames = new Intl.DisplayNames(language, { type: "language", fallback: "none" });
function dictionaryName(code: string) {
  try { return dictionaryNames.of(code) ?? code; }
  catch { return code; }
}

// What is typed stays in the field while it is out of range, so "1" can become "18"; a value in range applies at once,
// and leaving the field or Enter moves an out-of-range one to the nearest end of the range shown beside it.
function NumberField({ label, value, min, max, step, apply }: { label: string; value: number; min: number; max: number; step?: number; apply(value: number): void }) {
  const [draft, setDraft] = useState<string>();
  const settle = () => {
    if (draft) { const number = Math.max(min, Math.min(max, Number(draft))); if (number !== Number(draft)) apply(number); }
    setDraft(undefined);
  };
  return <><input aria-label={label} type="number" min={min} max={max} step={step} value={draft ?? value} onBlur={settle} onKeyDown={event => { if (event.key === "Enter") settle(); }} onChange={event => {
    const typed = event.target.value, number = Number(typed);
    setDraft(typed);
    if (typed && number >= min && number <= max) apply(number);
  }} /><small>{min}–{max}</small></>;
}

export function PreferencesDialog({ value, change, theme, changeTheme, themes, installTheme, removeTheme, background, chooseBackground, clearBackground, plugins, close, saveSession, agentSlot, foldNote }: { value: Preferences; change(next: Preferences): void; theme: string; changeTheme(theme: string): void; themes: { id: string; name: string }[]; installTheme(): Promise<void>; removeTheme(id: string): Promise<void>; background: BackgroundAsset | null; chooseBackground(): Promise<void>; clearBackground(): Promise<void>; plugins(): void; close(): void; saveSession(): Promise<unknown>; agentSlot?(element: HTMLElement | null): void; foldNote?: { key: string; name: string } }) {
  const [conversion, setConversion] = useState<{ pandoc: string; word: boolean; libreOffice?: string }>({ pandoc: "", word: false }), [error, setError] = useState(""), [themeError, setThemeError] = useState("");
  useEffect(() => { void host.conversionSettings().then(setConversion).catch(e => setError(e.message)); }, []);
  const [voice, setVoice] = useState<VoiceInfo>();
  useEffect(() => { if (window.desktop?.voice) void voiceInfo().then(setVoice); }, []);
  const [spellLanguages, setSpellLanguages] = useState<string[]>([]);
  useEffect(() => { void host.spellcheckLanguages().then(setSpellLanguages).catch(() => {}); }, []);
  const spellChoices = [...new Set(["en-US", "es-ES", "ca", "ro-RO", ...spellLanguages])].sort();
  // Only languages on the list are saved: one without a dictionary has no checkbox to turn it off.
  const chooseSpelling = (code: string, on: boolean) => change({ ...value, spellcheckLanguages: spellChoices.filter(item => item === code ? on : value.spellcheckLanguages.includes(item)) });
  const grammar = grammarEndpoint(value.grammarUrl ?? grammarDefault);
  const options = [["imageAutoUpload", t("插入后通过 PicGo 自动上传")], ...(window.desktop || !import.meta.env.PROD ? [["remoteImages", t("显示远程图片")] as const] : []), ["imagePrefix", t("相对图片路径使用 ./ 前缀")], ["imageEscape", t("自动转义图片路径")], ["spellcheck", t("拼写检查")], ["autoPair", t("自动配对括号与引号")], ["highlight", t("高亮：==文字==")], ["subscript", t("下标：H~2~O")], ["superscript", t("上标：X^2^")], ["emoji", t("Emoji：:smile:")], ["inlineMath", t("行内公式：$x^2$")]] as const;
  async function changeLanguage(choice: string) {
    if (window.desktop?.setLanguage) {
      // The switch reloads the window, and a session save still waiting for a pause in typing goes with the old page.
      try { await saveSession(); } catch (e) { setError((e as Error).message); return; }
      const result = await window.desktop.setLanguage(choice); if (!result?.ok) setError(result?.error || t("语言无效。"));
      return;
    }
    localStorage.setItem(languageKey, choice);
    location.reload();
  }
  const groups = { look: t("Look"), writing: t("Writing"), ai: t("AI and voice"), files: t("Files and plugins") };
  // Opens on the dialog, not its first field: Chromium on Linux and Windows commits a closed select's value on
  // arrow, Page Up/Down and Home/End keys, and every Interface Language change reloads the window.
  return <Dialog title={t("偏好设置")} close={close} opensOnDialog>
    <nav className="settings-nav" aria-label={t("Sections")}>{Object.entries(groups).map(([id, name]) => <button key={id} type="button" data-settings-go={id} onClick={event => {
      const group = event.currentTarget.closest('[role="dialog"], dialog')?.querySelector<HTMLElement>(`[data-settings="${id}"]`);
      group?.scrollIntoView({ block: "start" }); group?.focus({ preventScroll: true });
    }}>{name}</button>)}</nav>
    <section className="settings-group" data-settings="look" tabIndex={-1}><h3>{groups.look}</h3>
      <label className="workspace-field">{t("界面语言")}<select aria-label={t("界面语言")} value={languageChoice} onChange={e => void changeLanguage(e.target.value)}><option value="auto">{t("自动（跟随系统）")}</option>{languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
      <ThemePicker value={theme} change={changeTheme} custom={themes} install={async () => { setThemeError(""); try { await installTheme(); } catch (error) { setThemeError((error as Error).message); } }} remove={async id => { setThemeError(""); try { await removeTheme(id); } catch (error) { setThemeError((error as Error).message); } }} />
      {themeError && <p role="alert" className="form-error">{themeError}</p>}
      <FontSettings value={value} change={change} theme={theme} changeTheme={changeTheme} />
      <BackgroundSettings asset={background} value={value} change={change} choose={chooseBackground} clear={clearBackground} />
    </section>
    <section className="settings-group" data-settings="writing" tabIndex={-1}><h3>{groups.writing}</h3>
      <fieldset><legend>{t("编辑器")}</legend><div className="form-grid">
        <label>{t("正文字号")}<NumberField label={t("正文字号")} min={12} max={28} value={value.fontSize} apply={fontSize => change({ ...value, fontSize })} /></label>
        <label>{t("Line height")}<NumberField label={t("Line height")} min={1} max={2.5} step={0.1} value={value.lineHeight} apply={lineHeight => change({ ...value, lineHeight })} /></label>
        <label>{t("Editor columns")}<NumberField label={t("Editor columns")} min={40} max={160} value={value.editorColumns} apply={columns => change({ ...value, editorColumns: Math.round(columns) })} /></label>
        <label>{t("Toolbar transparency")}<span className="range-field"><input aria-label={t("Toolbar transparency")} type="range" min="0" max="40" value={value.toolbarTransparency} onChange={e => change({ ...value, toolbarTransparency: Number(e.target.value) })} /><output>{value.toolbarTransparency}%</output></span></label>
        <label className="checkbox-option"><input type="checkbox" checked={value.sourceLineNumbers} onChange={e => change({ ...value, sourceLineNumbers: e.target.checked })} />{t("Source line numbers")}</label>
        <label className="checkbox-option"><input type="checkbox" checked={value.codeLineNumbers} onChange={e => change({ ...value, codeLineNumbers: e.target.checked })} />{t("Code block line numbers")}</label>
        <label>{t("阅读速度（词/分钟）")}<NumberField label={t("阅读速度（词/分钟）")} min={50} max={1000} value={value.readingSpeed} apply={readingSpeed => change({ ...value, readingSpeed })} /></label>
        <label>{t("缩进宽度")}<select aria-label={t("缩进宽度")} value={value.tabSize} onChange={e => change({ ...value, tabSize: Number(e.target.value) })}><option value={2}>{t("2 个空格")}</option><option value={4}>{t("4 个空格")}</option></select></label>
      </div></fieldset>
      <fieldset><legend>{t("输入与 Markdown 扩展")}</legend>{options.map(([key, label]) => <label className="checkbox-option" key={key}><input name={key} type="checkbox" checked={value[key]} onChange={e => change({ ...value, [key]: e.target.checked })} />{label}</label>)}<label className="workspace-field">{t("Smart punctuation")}<select aria-label={t("Smart punctuation")} aria-describedby="smart-punctuation-note" value={value.smartPunctuation} onChange={e => change({ ...value, smartPunctuation: e.target.value as SmartStyle })}><option value="off">{t("已关闭")}</option><option value="en">English “ ” ‘ ’</option><option value="es">Español « » ‘ ’</option><option value="ca">Català « » ‘ ’</option></select></label><p className="dialog-note" id="smart-punctuation-note">{t("Quotes, dashes and ellipses in reading mode and exports. The note keeps its straight punctuation.")}</p></fieldset>
      <fieldset><legend>{t("拼写检查语言")}</legend><div className="spell-languages">{spellChoices.map(code => <label className="checkbox-option" key={code}><input type="checkbox" value={code} disabled={!value.spellcheck} checked={value.spellcheckLanguages.includes(code)} onChange={e => chooseSpelling(code, e.target.checked)} />{dictionaryName(code)}</label>)}</div><p className="dialog-note">{t("内置词典可离线使用，无需联网下载。macOS 使用系统拼写检查语言。")}</p></fieldset>
      {host.checkGrammar && <fieldset><legend>{t("LanguageTool grammar")}</legend>
          <label className="workspace-field">{t("LanguageTool check URL")}<input type="url" maxLength={500} value={value.grammarUrl ?? grammarDefault} onChange={e => {
            const grammarUrl = e.target.value, next = grammarEndpoint(grammarUrl);
            change({ ...value, grammarUrl, grammarOrigin: next && !next.local && next.origin === value.grammarOrigin ? next.origin : undefined });
          }} /></label>
          <p className="dialog-note">{t("Use a self-hosted /v2/check URL. Non-loopback servers require HTTPS and approval.")}</p>
          {grammar && !grammar.local && <label className="checkbox-option"><input type="checkbox" checked={grammar.origin === value.grammarOrigin} onChange={e => change({ ...value, grammarOrigin: e.target.checked ? grammar.origin : undefined })} />{t("Allow this origin: {{origin}}", { origin: grammar.origin })}</label>}
      </fieldset>}
    </section>
    <section className="settings-group" data-settings="ai" tabIndex={-1}><h3>{groups.ai}</h3>
      {agentSlot && <fieldset data-agent-settings tabIndex={-1}><legend>{t("Local agent")}</legend>
        <div className="agent-settings" ref={agentSlot} />
        <p className="dialog-note">{t("Open Tutor on a saved note to connect an agent that answers Tutor and Draw questions.")}</p>
      </fieldset>}
      {window.desktop?.payloadRequest && <PayloadSettings value={value} change={change} />}
      {window.desktop?.foldRun && <FoldSettings value={value} change={change} note={foldNote} />}
      <fieldset data-voice-setting><legend>{t("Voice and media")}</legend>
        {window.desktop?.voice && <p className="dialog-note" data-voice-engine={voice?.source ?? "none"}>{t("Speech engine: {{engine}}", { engine: voice ? voiceEngineLabel(voice) : "…" })}</p>}
        {voice && !voice.configured && <p className="dialog-note" data-voice-setup>{voiceSetupHint(voice)}</p>}
        {voice?.configured && voice.notes.length > 0 && <p className="dialog-note" data-voice-skipped>{voiceSkipped(voice.notes)}</p>}
      </fieldset>
    </section>
    <section className="settings-group" data-settings="files" tabIndex={-1}><h3>{groups.files}</h3>
      <fieldset><legend>{t("图片")}</legend>
        <label className="workspace-field">{t("Standalone image scale limit")}<select value={value.standaloneImageScale} onChange={e => { const scale = standaloneImageScales[e.currentTarget.selectedIndex]; if (scale !== undefined) change({ ...value, standaloneImageScale: scale }); }}>
          {standaloneImageScales.map(scale => <option key={scale} value={scale}>{scale === 1 ? t("Off (natural size)") : `${scale.toLocaleString(language)}×`}</option>)}
        </select></label>
        <p className="dialog-note">{t("Landscape photos on their own line fill the text column unless this is off. Square and tall photos grow up to this limit, at most 600 px high.")}</p>
        <label className="workspace-field">{t("复制图片到")}<input aria-label={t("复制图片到")} maxLength={500} value={value.imageFolder} onChange={e => change({ ...value, imageFolder: e.target.value })} /></label><p className="dialog-note">{t("相对于文档的路径，支持 {{variable}}。文档 YAML 中的 typora-copy-images-to 优先。", { variable: "${filename}" })}</p><label className="workspace-field">{t("PicGo Server 地址")}<input aria-label={t("PicGo Server 地址")} maxLength={500} value={value.imageUploader} onChange={e => change({ ...value, imageUploader: e.target.value })} /></label>
        {value.imageUploader && !/^https?:$/.test(URL.parse(value.imageUploader)?.protocol ?? "") && <p className="form-error">{t("Use an address that starts with http:// or https://.")}</p>}
      </fieldset>
      <fieldset><legend>{t("PDF 导出")}</legend><div className="form-grid"><label>{t("纸张")}<select aria-label={t("PDF 纸张")} value={value.pdfPaper} onChange={e => change({ ...value, pdfPaper: e.target.value as "a4" | "letter" })}><option value="a4">A4</option><option value="letter">US Letter</option></select></label><label>{t("页边距（点）")}<NumberField label={t("PDF 页边距")} min={18} max={100} value={value.pdfMargin} apply={pdfMargin => change({ ...value, pdfMargin })} /></label></div><label className="workspace-field">{t("页眉")}<input aria-label={t("PDF 页眉")} maxLength={500} value={value.pdfHeader} onChange={e => change({ ...value, pdfHeader: e.target.value })} /></label><label className="workspace-field">{t("页脚")}<input aria-label={t("PDF 页脚")} maxLength={500} value={value.pdfFooter} onChange={e => change({ ...value, pdfFooter: e.target.value })} /></label><p className="dialog-note">{t("可使用 {{title}}、{{pageNo}}、{{totalPages}} 和 {{date}}。", { title: "${title}", pageNo: "${pageNo}", totalPages: "${totalPages}", date: "${date}" })}</p></fieldset>
      <fieldset><legend>{t("导入导出")}</legend><p className="dialog-note">{conversion.word ? t("macOS 提供基础 Word / RTF 转换；安装 Pandoc 可保留更多结构及媒体。") : t("DOCX、ODT、EPUB 等格式使用 Pandoc。旧 DOC / RTF 导入还需要 LibreOffice。")}</p><p className="dialog-note workspace-path">{conversion.pandoc || t("尚未配置 Pandoc")}</p>{!conversion.word && <p className="dialog-note workspace-path">{conversion.libreOffice || t("未检测到 LibreOffice（仅旧 DOC / RTF 导入需要）")}</p>}<button className="plugin-install" onClick={() => void host.conversionSettings(true).then(setConversion).catch(e => setError(e.message))}>{t("选择 Pandoc…")}</button></fieldset>
      <fieldset><legend>{t("插件")}</legend><p className="dialog-note">{t("无图阅读、只读模式、段落聚焦与常显语法标记等社区插件。")}</p><button className="plugin-install" onClick={plugins}>{t("管理插件…")}</button></fieldset>
    </section>
    {error && <p role="alert" className="form-error">{error}</p>}
    <p className="dialog-note">{t("设置即时生效并保存在本机。关闭扩展不会修改文档源码。")}</p>
    <div className="dialog-actions"><button className="primary-button" onClick={close}>{t("完成")}</button></div>
  </Dialog>;
}
