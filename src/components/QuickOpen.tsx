import { useEffect, useMemo, useState } from "react";
import { Dialog } from "./Dialog";
import type { DocumentRecord, FileEntry, RecentEntry } from "../types";
import { commandDefinitions, commandKey, commandOff, shortcutLabel } from "../commands";
import { t } from "../i18n";

// Command mode: any query also lists matching commands after the files; a leading ">" lists commands only, recents first.
const recentKey = "omarkie:recent-commands";
function recentCommands(): string[] {
  try { const saved = JSON.parse(localStorage.getItem(recentKey) || "[]"); return Array.isArray(saved) ? saved.filter(item => typeof item === "string").slice(0, 8) : []; }
  catch { return []; }
}
function rememberCommand(action: string) {
  try { localStorage.setItem(recentKey, JSON.stringify([action, ...recentCommands().filter(item => item !== action)].slice(0, 8))); } catch { /* storage off: no recents */ }
}

type Result = { key: string; name: string; path: string; opened: boolean; recent: boolean; action?: string };
export function QuickOpen({ documents, files, partial = false, recent, openRecent, select, open, run, rendered, disabled, context, close }: { documents: DocumentRecord[]; files: FileEntry[]; partial?: boolean; recent: RecentEntry[]; openRecent(path: string): Promise<void>; select(id: string): void; open(token: string): Promise<unknown>; run(action: string): void; rendered: boolean; disabled: boolean; context: string; close(): void }) {
  const [query, setQuery] = useState(""), [index, setIndex] = useState(0), [opening, setOpening] = useState(false), [error, setError] = useState("");
  const results = useMemo(() => {
    const commandsOnly = query.trimStart().startsWith(">");
    const terms = query.trimStart().replace(/^>/, "").toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matches = (...fields: string[]) => terms.every(term => fields.some(field => field.toLocaleLowerCase().includes(term)));
    const fileResults: Result[] = commandsOnly ? [] : [...documents.map(doc => ({ key: doc.id, name: doc.name, path: doc.path || t("本地草稿"), opened: true, recent: false })), ...files.filter(file => file.isDirectory !== "true" && !documents.some(doc => doc.path === (file.target ?? file.path))).map(file => ({ key: file.token, name: file.relative, path: file.path, opened: false, recent: false })), ...recent.filter(item => !item.folder && !documents.some(doc => doc.path === item.path) && !files.some(file => (file.target ?? file.path) === item.path)).map(item => ({ key: item.path, path: item.path, name: item.name, opened: false, recent: true }))]
      .filter(item => matches(item.name, item.path));
    const recents = recentCommands();
    const commandResults: Result[] = !commandsOnly && !terms.length ? [] : commandDefinitions
      .filter(command => !command.selector && !commandOff(command, rendered, disabled, context))
      .map(command => ({ key: `command:${command.action}`, name: t(command.label), path: shortcutLabel(commandKey(command) ?? ""), opened: false, recent: recents.includes(command.action), action: command.action }))
      .filter(item => matches(item.name, item.action!))
      .sort((a, b) => (a.recent ? recents.indexOf(a.action!) : 99) - (b.recent ? recents.indexOf(b.action!) : 99));
    return [...fileResults.slice(0, 100), ...commandResults];
  }, [documents, files, recent, query, rendered, disabled, context]);
  useEffect(() => { document.getElementById(`quick-result-${index}`)?.scrollIntoView({ block: "nearest" }); }, [index]);
  const choose = async (i: number) => {
    const item = results[i]; if (!item || opening) return;
    if (item.action) { const action = item.action; rememberCommand(action); close(); setTimeout(() => run(action)); return; }
    if (item.opened) { select(item.key); close(); } else { setOpening(true); try { const result = item.recent ? (await openRecent(item.path), true) : await open(item.key); if (result !== undefined) close(); } catch (e) { setError((e as Error).message); } finally { setOpening(false); } }
  };
  return <Dialog title={t("快速打开")} close={close}>
    <input className="quick-open-query" aria-label={t("搜索文档")} placeholder={t("Search files, or type > for commands")} value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }} onKeyDown={event => {
      if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); setIndex(i => Math.max(0, Math.min(results.length - 1, i + (event.key === "ArrowDown" ? 1 : -1)))); }
      if (event.key === "Enter") { event.preventDefault(); void choose(index); }
    }} aria-controls="quick-open-results" aria-activedescendant={results[index] ? `quick-result-${index}` : undefined} role="combobox" aria-expanded="true" />
    {error && <p role="alert" className="form-error">{error}</p>}
    {partial && <p role="status" className="dialog-note">{t("Showing a partial file list for this folder.")}</p>}
    <div id="quick-open-results" className="quick-open-results" role="listbox" aria-label={t("匹配文档")}>{results.map((item, i) => <button role="option" aria-selected={index === i} id={`quick-result-${i}`} key={item.key} disabled={opening} data-command={item.action} onMouseEnter={() => setIndex(i)} onClick={() => void choose(i)}>
      <span>{item.name}</span>{item.action ? <small className="quick-open-command">{t("Command")}{item.path && <kbd>{item.path}</kbd>}</small> : <small>{item.path}</small>}</button>)}
      {!results.length && <p className="sidebar-empty">{query.trimStart().startsWith(">") ? t("No matching commands.") : t("没有匹配文档。打开文件夹后可搜索其中的 Markdown 文件。")}</p>}</div>
  </Dialog>;
}
