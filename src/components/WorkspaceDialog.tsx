import { useEffect, useMemo, useState } from "react";
import { Dialog } from "./Dialog";
import { host } from "../host";
import type { FileEntry, FileOperation, RecentEntry, SearchMatch, SearchResult } from "../types";
import { t } from "../i18n";

export function FileOperationDialog({ operation, files, folder, run, close }: { operation: FileOperation; files: FileEntry[]; folder: string | null; run(operation: FileOperation): Promise<(() => void) | void>; close(): void }) {
  const [name, setName] = useState(operation.name || ""), [target, setTarget] = useState(folder || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const titles = { "new-file": t("新建文件"), "new-folder": t("新建文件夹"), "new-base": t("New Base"), duplicate: t("创建副本"), rename: t("重命名"), move: t("移动到文件夹"), trash: t("移到废纸篓"), undo: t("撤销文件操作") };
  async function submit() { setBusy(true); setError(""); try { const then = await run({ ...operation, name: name.trim(), target }); close(); then?.(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <Dialog title={titles[operation.action]} close={() => { if (!busy) close(); }}><form onSubmit={event => { event.preventDefault(); void submit(); }}>
    <p className="dialog-note workspace-path file-operation-path">{operation.path}</p>
    {operation.action === "new-base" && <p className="dialog-note file-operation-path">{t("It lists the notes in this folder and in the folders inside it.")}</p>}
    {operation.action === "move" ? <label className="workspace-field">{t("目标文件夹")}<select aria-label={t("目标文件夹")} value={target} onChange={e => setTarget(e.target.value)}><option value={folder || ""}>{folder?.slice(folder.lastIndexOf(folder.startsWith("/") ? "/" : "\\") + 1) || t("当前文件夹")}</option>{files.filter(file => file.isDirectory === "true").map(file => <option key={file.path} value={file.path}>{file.relative}</option>)}</select></label> : <label className="workspace-field">{t("名称")}<input aria-label={t("文件名称")} value={name} required maxLength={200} onChange={e => setName(e.target.value)} onFocus={event => { const end = event.target.value.lastIndexOf("."); event.target.setSelectionRange(0, end > 0 ? end : event.target.value.length); }} /></label>}
    {error && <p role="alert" className="form-error">{error}</p>}<div className="dialog-actions"><button type="button" disabled={busy} onClick={close}>{t("取消")}</button><button className="primary-button" disabled={busy || (!name.trim() && operation.action !== "move")}>{busy ? t("正在处理…") : t("确定")}</button></div>
  </form></Dialog>;
}
export function RecentDialog({ entries, action, close }: { entries: RecentEntry[]; action(action: string, path?: string): Promise<void>; close(): void }) {
  const [error, setError] = useState("");
  async function run(kind: string, path?: string) { try { await action(kind, path); if (kind === "open") close(); } catch (e) { setError((e as Error).message); } }
  return <Dialog title={t("最近文件与文件夹")} close={close}><div className="recent-list">{entries.map(item => <div className="recent-row" key={item.path}><button className="recent-open" onClick={() => void run("open", item.path)}><span>{item.folder ? "▸ " : ""}{item.name}{item.pinned ? ` · ${t("已置顶")}` : ""}</span><small>{item.path}</small></button>{item.folder && <button aria-label={`${item.pinned ? t("取消置顶") : t("置顶")} ${item.name}`} onClick={() => void run("pin", item.path)}>{item.pinned ? t("取消置顶") : t("置顶")}</button>}<button aria-label={t("移除 {{name}}", { name: item.name })} onClick={() => void run("remove", item.path)}>×</button></div>)}{!entries.length && <p className="sidebar-empty">{t("最近打开的文件和文件夹会显示在这里。")}</p>}</div>{error && <p role="alert" className="form-error">{error}</p>}<div className="dialog-actions"><button onClick={() => void run("clear")}>{t("清除未置顶项目")}</button><button onClick={close}>{t("完成")}</button></div></Dialog>;
}
export function GlobalSearch({ folder, open, close }: { folder: string | null; open(match: SearchMatch): Promise<void>; close(): void }) {
  const [query, setQuery] = useState(""), [regex, setRegex] = useState(false), [caseSensitive, setCase] = useState(false);
  const search = useMemo(() => ({ query, regex, caseSensitive, folder }), [query, regex, caseSensitive, folder]);
  const [completion, setCompletion] = useState<{ search: typeof search; result?: SearchResult; error?: string }>();
  const [openFailure, setOpenFailure] = useState<{ search: typeof search; message: string }>();
  const current = completion?.search === search ? completion : undefined;
  const result = current?.result;
  const error = openFailure?.search === search ? openFailure.message : current?.error;
  const busy = !!query && !!folder && !current;
  useEffect(() => {
    if (!search.query || !search.folder) return;
    let active = true;
    const timer = setTimeout(() => {
      void host.searchFiles(search.query, { regex: search.regex, caseSensitive: search.caseSensitive }).then(
        result => { if (active) setCompletion({ search, result }); },
        error => { if (active) setCompletion({ search, error: error.message }); },
      );
    }, 280);
    return () => { active = false; clearTimeout(timer); };
  }, [search]);
  return <Dialog title={t("搜索文件夹内容")} close={close}><input className="quick-open-query" aria-label={t("搜索文件夹内容")} placeholder={folder ? t("搜索 Markdown 内容") : t("请先打开文件夹")} value={query} onChange={event => setQuery(event.target.value)} disabled={!folder} /><div className="search-options"><label className="checkbox-option"><input type="checkbox" checked={caseSensitive} onChange={e => setCase(e.target.checked)} />{t("区分大小写")}</label><label className="checkbox-option"><input type="checkbox" checked={regex} onChange={e => setRegex(e.target.checked)} />{t("正则表达式")}</label></div><p role="status" className="dialog-note">{busy ? t("正在搜索…") : result ? `${t("{{count}} 处匹配", { count: result.matches.length })}${result.truncated && !result.timedOut ? t("（显示前 500 处）") : ""}${result.partial || result.timedOut ? t(" (partial result: not all files were searched)") : ""}${result.skipped ? t("，{{count}} 个文件或子目录因大小或读取问题跳过", { count: result.skipped }) : ""}` : folder || t("打开文件夹后即可搜索。")}</p>{error && <p role="alert" className="form-error">{error}</p>}<div className="quick-open-results global-search-results">{result?.matches.map((match, index) => <button key={`${match.path}:${match.line}:${match.column}:${index}`} onClick={() => void open(match).then(close).catch(e => setOpenFailure({ search, message: e.message }))}><span>{match.name} <small>{t("第 {{line}} 行", { line: match.line })}</small></span><code>{match.preview}</code></button>)}</div></Dialog>;
}
