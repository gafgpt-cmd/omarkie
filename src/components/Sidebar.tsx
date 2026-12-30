import {
  FileText,
  FolderOpen,
  Plus,
  RefreshCw,
  X,
  ChevronDown, ChevronRight, MoreHorizontal, Search, FileClock,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { folderName, partitionSidebarNotes } from "../../shared/sidebar-notes.mjs";
import type { DocumentRecord, FileEntry, FileOperation } from "../types";
import type { Heading } from "../editor/markdown";
import { FileTree, sortFiles } from "./FileTree";
import type { FileSort } from "./FileTree";
import { host } from "../host";
import { shortcutLabel } from "../commands";
import { tip } from "./Toolbar";
import { t } from "../i18n";
import { getSetting, setSetting } from "../settings";
interface Props {
  documents: DocumentRecord[];
  activeId: string;
  files: FileEntry[];
  folder: string | null;
  folderOpenSeq?: number;
  headings: Heading[];
  tab: "files" | "outline" | "tree";
  setTab(tab: "files" | "outline" | "tree"): void;
  select(id: string): void;
  openToken(token: string): void;
  openFolder(): void;
  // The host can write a Base and the notes it lists.
  newBase?: boolean;
  foldCourse?(folder: string): void;
  create(): void;
  refresh(): void;
  close(id: string): void;
  closeSaved?(ids: string[]): Promise<number> | void;
  jump(line: number): void;
  operation(operation: FileOperation): void;
  search(): void;
  recent(): void;
  notify(message: string): void;
  sheets?: { selected: boolean; show(): void; mount(element: HTMLDivElement | null): void };
}
export function Sidebar(props: Props) {
  const [menu, setMenu] = useState<{ x: number; y: number; file: FileEntry | null } | null>(null);
  const folderMenu = useRef<HTMLButtonElement>(null), menuRoot = useRef<HTMLDivElement>(null), opener = useRef<HTMLElement | null>(null);
  const [sort, setSort] = useState<FileSort>(() => (getSetting("omarkie-file-sort") || "natural") as FileSort);
  const [descending, setDescending] = useState(() => getSetting("omarkie-file-desc") === "true");
  const [foldersFirst, setFoldersFirst] = useState(() => getSetting("omarkie-folders-first") !== "false");
  const mountSheets = props.sheets?.mount;
  const attachSheets = useCallback((element: HTMLDivElement | null) => { mountSheets?.(element); }, [mountSheets]);
  const elsewhereKey = `${props.folder ?? ""}:${props.folderOpenSeq ?? 0}`;
  const [elsewhereState, setElsewhereState] = useState<{ key: string; open: boolean }>({ key: elsewhereKey, open: false });
  if (elsewhereState.key !== elsewhereKey) setElsewhereState({ key: elsewhereKey, open: false });
  const elsewhereExpanded = props.folder !== null && elsewhereState.key === elsewhereKey && elsewhereState.open;
  const setElsewhereExpanded = (open: boolean) => setElsewhereState({ key: elsewhereKey, open });
  const sidebarBody = useRef<HTMLDivElement>(null), elsewhereRoot = useRef<HTMLElement>(null), elsewhereToggle = useRef<HTMLButtonElement>(null);
  const sorted = sortFiles(props.files.filter(file => file.isDirectory !== "true"), sort, descending, foldersFirst);
  const {
    folderOpen,
    folderUnopened,
    treeOpenExtra,
    elsewhere,
    activeInElsewhere,
    unsavedElsewhereCount,
    savedElsewhereIds,
  } = partitionSidebarNotes({ folder: props.folder, files: sorted, documents: props.documents, activeId: props.activeId });
  // Open notes of this folder and its other files stay visibly distinct when both are present.
  const folderGrouped = folderOpen.length > 0 && folderUnopened.length > 0;
  const treeGrouped = treeOpenExtra.length > 0 && props.files.length > 0;
  async function clearElsewhereSaved() {
    if (!props.closeSaved || !savedElsewhereIds.length) return;
    const focusInside = Boolean(elsewhereRoot.current?.contains(document.activeElement));
    const allCleared = savedElsewhereIds.length === elsewhere.length;
    const closedCount = await props.closeSaved(savedElsewhereIds);
    if (!closedCount) return;
    if (allCleared) setElsewhereExpanded(false);
    if (!focusInside) return;
    requestAnimationFrame(() => {
      if (!allCleared && elsewhereToggle.current?.isConnected) {
        elsewhereToggle.current.focus();
      } else {
        sidebarBody.current?.querySelector<HTMLElement>(".file-select, .tree-entry, .sidebar-section-label button")?.focus();
      }
    });
  }
  useEffect(() => { setSetting("omarkie-file-sort", sort); setSetting("omarkie-file-desc", String(descending)); setSetting("omarkie-folders-first", String(foldersFirst)); }, [sort, descending, foldersFirst]);
  useEffect(() => {
    if (!menu) return;
    menuRoot.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (opener.current?.isConnected) opener.current.focus();
      close();
    };
    document.addEventListener("click", close); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", key); };
  }, [menu]);
  const context = (event: React.MouseEvent | React.KeyboardEvent, file: FileEntry | null) => {
    event.preventDefault();
    event.stopPropagation();
    const keyboard = event.type === "keydown" || event.type === "click" && event.detail === 0;
    opener.current = document.activeElement as HTMLElement | null;
    const bounds = keyboard ? event.currentTarget.getBoundingClientRect() : null;
    setMenu({ x: Math.min(bounds?.left ?? ("clientX" in event ? event.clientX : 0), window.innerWidth - 210),
      y: Math.min(bounds?.bottom ?? ("clientY" in event ? event.clientY : 0), window.innerHeight - 410), file });
  };
  function operate(action: FileOperation["action"]) {
    const file = menu?.file, directory = file?.isDirectory === "true";
    const parent = directory ? file!.path : file?.path.slice(0, -file.name.length - 1) || props.folder || undefined;
    // The dialog that may follow gives focus back to where it was, so put it back on the row first.
    if (opener.current?.isConnected) opener.current.focus();
    props.operation({ action, path: ["new-file", "new-folder", "new-base"].includes(action) ? parent : file?.path, name: action === "new-file" ? t("未命名.md") : action === "new-folder" ? t("新文件夹") : action === "new-base" ? t("Table") : action === "duplicate" ? file?.name.replace(/(\.[^.]+)$/, ` ${t("副本")}$1`) : file?.name }); setMenu(null);
  }
  const [switcher, setSwitcher] = useState(false);
  const heading = useRef<HTMLDivElement>(null), switcherButton = useRef<HTMLButtonElement>(null), footer = useRef<HTMLDivElement>(null);
  // The fixed quick actions overlap this footer's row: reserve their width so no control covers another.
  useEffect(() => {
    const quick = document.querySelector<HTMLElement>(".quick-actions");
    if (!quick || typeof ResizeObserver === "undefined") return;
    const reserve = () => footer.current?.style.setProperty("--quick-actions-right", `${Math.ceil(quick.getBoundingClientRect().right) + 4}px`);
    const observer = new ResizeObserver(reserve);
    observer.observe(quick);
    // A hidden window runs no rendering steps, so no resize is delivered; an added or removed action still is.
    const actions = new MutationObserver(reserve);
    actions.observe(quick, { childList: true, subtree: true });
    return () => { observer.disconnect(); actions.disconnect(); };
  }, []);
  useEffect(() => {
    if (!switcher) return;
    const dismiss = (event: MouseEvent) => {
      if (!heading.current?.contains(event.target as Node)) setSwitcher(false);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (heading.current?.contains(document.activeElement)) switcherButton.current?.focus();
      setSwitcher(false);
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", keyboard);
    };
  }, [switcher]);
  return (
    <aside className="sidebar" aria-label={t("文档侧栏")}>
      <div className="sidebar-heading" ref={heading}>
        <button
          ref={switcherButton}
          className="sidebar-switcher"
          aria-label={t("切换侧栏内容")}
          aria-expanded={switcher}
          aria-haspopup="menu"
          onClick={() => setSwitcher(!switcher)}
        >
          {props.sheets?.selected ? t("Layers") : props.tab === "files" ? t("文件", { context: "sidebar" }) : props.tab === "tree" ? t("文件树") : t("大纲")}
          <ChevronDown size={12} />
        </button>
        {switcher && (
          <div className="sidebar-switcher-menu" role="menu">
            {(["files", "tree", "outline"] as const).map((tab) => (
              <button
                role="menuitemradio"
                aria-checked={!props.sheets?.selected && tab === props.tab}
                key={tab}
                onClick={() => {
                  props.setTab(tab);
                  setSwitcher(false);
                }}
              >
                {tab === "files" ? t("文件", { context: "sidebar" }) : tab === "tree" ? t("文件树") : t("大纲")}
              </button>
            ))}
            {props.sheets && <button role="menuitemradio" aria-checked={props.sheets.selected} onClick={() => { props.sheets?.show(); setSwitcher(false); }}>{t("Layers")}</button>}
          </div>
        )}
      </div>
      <div className="sidebar-body sidebar-menu" ref={sidebarBody}>
        {props.sheets?.selected ? <div ref={attachSheets} /> : props.tab !== "outline" ? (
          <>
            <div className="sidebar-section-label">
              <span>
                {props.folder ? folderName(props.folder) : t("打开的文档")}
              </span>
              <div>
                <button
                  className="icon-button"
                  aria-label={t("新建文档")}
                  title={`${t("新建文档")} ${shortcutLabel("Mod-N")}`}
                  onClick={props.create}
                >
                  <Plus size={16} />
                </button>
                {props.folder && <button ref={folderMenu} type="button" className="icon-button" aria-label={t("文件夹操作")} aria-haspopup="menu"
                  aria-expanded={!!menu && !menu.file} onClick={event => { if (menu && !menu.file) setMenu(null); else context(event, null); }}><MoreHorizontal size={16} /></button>}
                {props.folder && (
                  <button
                    className="icon-button"
                    aria-label={t("刷新文件夹")}
                    title={t("刷新文件夹")}
                    onClick={props.refresh}
                  >
                    <RefreshCw size={14} />
                  </button>
                )}
              </div>
            </div>
            <nav aria-label={t("文件列表")}>
              {props.tab === "tree" ? (
                <>
                  {treeGrouped && <p className="file-group" data-file-group="open">{t("Open notes", { context: "list" })}</p>}
                  {treeOpenExtra.map((record) => (
                    <div
                      className={`file-row ${props.activeId === record.id ? "selected" : ""}`}
                      key={record.id}
                      onContextMenu={event => { if (record.path) context(event, { token: "", name: record.name, path: record.path, relative: record.name }); }}
                    >
                      <button
                        className="file-select"
                        onClick={() => props.select(record.id)}
                        onKeyDown={event => {
                          if (record.path && (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey))
                            context(event, { token: "", name: record.name, path: record.path, relative: record.name });
                        }}
                        title={record.path || record.name}
                      >
                        <FileText size={17} />
                        <span>{record.name}</span>
                        {record.content !== record.savedContent && (
                          <span className="dirty-dot" aria-label={t("未保存")} />
                        )}
                      </button>
                      <button
                        className="file-close"
                        aria-label={t("关闭 {{name}}", { name: record.name })}
                        onClick={() => props.close(record.id)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                  {treeGrouped && <p className="file-group" data-file-group="folder">{t("In this folder")}</p>}
                  <FileTree files={props.files} folder={props.folder} activePath={props.documents.find(record => record.id === props.activeId)?.path} open={props.openToken} context={context} move={(path, target) => props.operation({ action: "move", path, target })} openNotes={folderOpen} close={props.close} sort={sort} descending={descending} foldersFirst={foldersFirst} />
                  {!treeOpenExtra.length && !props.files.length && (
                    <p className="sidebar-empty">
                      {props.folder ? t("No Markdown notes in this folder.") : (
                        <>
                          {t("打开一个文件夹，")}
                          <br />
                          {t("浏览 Markdown 文档。")}
                        </>
                      )}
                    </p>
                  )}
                </>
              ) : (
                <>
                  {folderGrouped && <p className="file-group" data-file-group="open">{t("Open notes", { context: "list" })}</p>}
                  {folderOpen.map((record) => (
                    <div
                      className={`file-row ${props.activeId === record.id ? "selected" : ""}`}
                      key={record.id}
                      onContextMenu={event => { if (record.path) context(event, { token: "", name: record.name, path: record.path, relative: record.name }); }}
                    >
                      <button
                        className="file-select"
                        onClick={() => props.select(record.id)}
                        onKeyDown={event => {
                          if (record.path && (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey))
                            context(event, { token: "", name: record.name, path: record.path, relative: record.name });
                        }}
                        title={record.path || record.name}
                      >
                        <FileText size={17} />
                        <span>{record.name}</span>
                        {record.content !== record.savedContent && (
                          <span className="dirty-dot" aria-label={t("未保存")} />
                        )}
                      </button>
                      <button
                        className="file-close"
                        aria-label={t("关闭 {{name}}", { name: record.name })}
                        onClick={() => props.close(record.id)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                  {folderGrouped && <p className="file-group" data-file-group="folder">{t("In this folder")}</p>}
                  {folderUnopened.map((file) => (
                    <div className="file-row" key={file.token} onContextMenu={event => context(event, file)}>
                      <button
                        className="file-select"
                        title={file.relative}
                        onClick={() => props.openToken(file.token)}
                        onKeyDown={event => {
                          if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) context(event, file);
                        }}
                      >
                        <FileText size={17} />
                        <span>{file.relative}</span>
                      </button>
                    </div>
                  ))}
                  {!folderOpen.length && !folderUnopened.length && (
                    <p className="sidebar-empty">
                      {props.folder ? t("No Markdown notes in this folder.") : (
                        <>
                          {t("打开一个文件夹，")}
                          <br />
                          {t("浏览 Markdown 文档。")}
                        </>
                      )}
                    </p>
                  )}
                </>
              )}
            </nav>
          </>
        ) : (
          <nav className="outline outline-content" aria-label={t("文档大纲")}>
            {props.headings.length ? (
              props.headings.map((heading, index) => (
                <button
                  key={`${heading.line}-${index}`}
                  className={`outline-item outline-h${heading.level}`}
                  style={{ paddingLeft: 18 + (heading.level - 1) * 14 }}
                  onClick={() => props.jump(heading.line)}
                >
                  <span className="outline-label">{heading.text}</span>
                </button>
              ))
            ) : (
              <p className="sidebar-empty">
                {t("使用 # 标题，")}
                <br />
                {t("在这里看见文档结构。")}
              </p>
            )}
          </nav>
        )}
      </div>
      {!props.sheets?.selected && props.tab !== "outline" && elsewhere.length > 0 && (
        <section
          ref={elsewhereRoot}
          className="sidebar-elsewhere"
          data-file-group="elsewhere"
          data-has-active={activeInElsewhere ? "true" : undefined}
          data-has-unsaved={unsavedElsewhereCount > 0 ? "true" : undefined}
          aria-label={t("Open elsewhere")}
        >
          <div className="sidebar-elsewhere-head">
            <button
              ref={elsewhereToggle}
              type="button"
              className="sidebar-elsewhere-toggle"
              aria-expanded={elsewhereExpanded}
              aria-controls="sidebar-elsewhere-list"
              onClick={() => setElsewhereExpanded(!elsewhereExpanded)}
            >
              <ChevronRight size={12} className={elsewhereExpanded ? "tree-chevron-open" : ""} aria-hidden="true" />
              <span className="sidebar-elsewhere-title">{t("Open elsewhere")}</span>
              <span className="sidebar-elsewhere-count">{elsewhere.length}</span>
            </button>
            {savedElsewhereIds.length > 0 && props.closeSaved && (
              <button
                type="button"
                className="sidebar-elsewhere-clear"
                title={unsavedElsewhereCount > 0
                  ? t("Close {{count}} saved notes from other folders. Unsaved notes stay open.", { count: savedElsewhereIds.length })
                  : t("Close {{count}} saved notes from other folders.", { count: savedElsewhereIds.length })}
                onClick={() => void clearElsewhereSaved()}
              >
                {t("Close saved")}
              </button>
            )}
          </div>
          {!elsewhereExpanded && (activeInElsewhere || unsavedElsewhereCount > 0) && (
            <div className="sidebar-elsewhere-signs">
              {activeInElsewhere && (
                <span className="sidebar-elsewhere-active" data-elsewhere-active="true" title={activeInElsewhere.path || activeInElsewhere.name}>
                  {t("Reading {{name}}", { name: activeInElsewhere.name })}
                </span>
              )}
              {unsavedElsewhereCount > 0 && (
                <span className="sidebar-elsewhere-unsaved" data-elsewhere-unsaved={unsavedElsewhereCount}>
                  <span className="dirty-dot" aria-hidden="true" />
                  {t("{{count}} unsaved", { count: unsavedElsewhereCount })}
                </span>
              )}
            </div>
          )}
          {elsewhereExpanded && (
            <div id="sidebar-elsewhere-list" className="sidebar-elsewhere-list">
              {elsewhere.map(({ record, folderLabel, unsaved }) => (
                <div
                  className={`file-row elsewhere-row ${props.activeId === record.id ? "selected" : ""}`}
                  key={record.id}
                  onContextMenu={event => { if (record.path) context(event, { token: "", name: record.name, path: record.path, relative: record.name }); }}
                >
                  <button
                    type="button"
                    className="file-select elsewhere-select"
                    onClick={() => props.select(record.id)}
                    onKeyDown={event => {
                      if (record.path && (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey))
                        context(event, { token: "", name: record.name, path: record.path, relative: record.name });
                    }}
                    title={record.path || record.name}
                  >
                    <FileText size={16} aria-hidden="true" />
                    <span className="elsewhere-meta">
                      <span className="elsewhere-name">
                        <span>{record.name}</span>
                        {unsaved && <span className="dirty-dot" aria-label={t("未保存")} />}
                      </span>
                      <span className="elsewhere-folder" data-elsewhere-folder>{folderLabel ?? t("本地草稿")}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="file-close"
                    aria-label={t("关闭 {{name}}", { name: record.name })}
                    onClick={() => props.close(record.id)}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {menu && <div ref={menuRoot} className="file-context-menu" style={{ left: menu.x, top: Math.max(45, menu.y) }} onClick={event => event.stopPropagation()} onKeyDown={event => {
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")], index = items.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault(); items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
      }}><div role="menu" aria-label={t("文件操作")}>
        {props.foldCourse && (!menu.file || menu.file.isDirectory === "true") && <>
          <button role="menuitem" type="button" onClick={() => {
            folderMenu.current?.focus();
            props.foldCourse?.(menu.file?.relative.replaceAll("\\", "/") ?? "");
            setMenu(null);
          }}>{t("Fold a whole course")}</button><hr />
        </>}
        <button role="menuitem" onClick={() => operate("new-file")}>{t("新建文件…")}</button><button role="menuitem" onClick={() => operate("new-folder")}>{t("新建文件夹…")}</button>{props.newBase && <button role="menuitem" onClick={() => operate("new-base")}>{t("New Base…")}</button>}
        {menu.file && <><hr />{menu.file.isDirectory !== "true" && <button role="menuitem" onClick={() => operate("duplicate")}>{t("创建副本…")}</button>}<button role="menuitem" onClick={() => operate("rename")}>{t("重命名…")}</button><button role="menuitem" onClick={() => operate("move")}>{t("移动到…")}</button><button role="menuitem" onClick={() => operate("trash")}>{t("移到废纸篓")}</button><button role="menuitem" onClick={() => { void host.writeClipboard(menu.file!.path); setMenu(null); }}>{t("复制路径")}</button><button role="menuitem" onClick={() => { void host.reveal(menu.file!.path).catch(e => props.notify(e.message)); setMenu(null); }}>{/Mac/.test(navigator.platform) ? t("在 Finder 中显示") : t("在文件夹中显示")}</button></>}
        <hr /><button role="menuitem" onClick={() => operate("undo")}>{t("撤销上次文件操作")}</button></div>
        {/* The sort controls are form fields, which a role=menu may not own, so they sit beside the menu. */}
        <hr /><div role="group" aria-label={t("排序")}><label>{t("排序")}<select aria-label={t("文件排序")} value={sort} onChange={e => setSort(e.target.value as FileSort)}><option value="natural">{t("自然名称")}</option><option value="name">{t("字母顺序")}</option><option value="modified">{t("修改时间")}</option><option value="created">{t("创建时间")}</option></select></label><label><input type="checkbox" checked={descending} onChange={e => setDescending(e.target.checked)} />{t("降序")}</label><label><input type="checkbox" checked={foldersFirst} onChange={e => setFoldersFirst(e.target.checked)} />{t("文件夹优先")}</label></div>
      </div>}
      <div className="sidebar-footer quick-group" role="group" aria-label={t("Navigate")} ref={footer}><span className="sidebar-footer-reserve" aria-hidden="true" />
        <button className="icon-button" aria-label={t("搜索文件夹内容…").replace(/…$/, "")} title={tip(t("搜索文件夹内容…").replace(/…$/, ""), "global-search")} onClick={props.search}><Search size={16} /></button>
        <button className="icon-button" aria-label={t("最近文件与文件夹…").replace(/…$/, "")} title={tip(t("最近文件与文件夹…").replace(/…$/, ""), "recent")} onClick={props.recent}><FileClock size={16} /></button>
        <button className="icon-button" aria-label={t("打开文件夹…").replace(/…$/, "")} title={tip(t("打开文件夹…").replace(/…$/, ""), "folder")} onClick={props.openFolder}><FolderOpen size={16} /></button>
      </div>
    </aside>
  );
}
