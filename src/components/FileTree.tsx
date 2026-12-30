import { useMemo, useRef, useState } from "react";
import { ChevronRight, FileText, Files, Folder, X } from "lucide-react";
import { conflictCopy } from "../../shared/sync-conflicts.mjs";
import type { DocumentRecord, FileEntry } from "../types";
import { t } from "../i18n";
export type FileSort = "natural" | "name" | "modified" | "created";
export function sortFiles(files: FileEntry[], sort: FileSort, descending: boolean, foldersFirst: boolean) {
  return [...files].sort((a, b) => {
    const folder = foldersFirst ? Number(b.isDirectory === "true") - Number(a.isDirectory === "true") : 0;
    const value = ["modified", "created"].includes(sort) ? Number(a[sort as "modified"] || 0) - Number(b[sort as "modified"] || 0) : a.relative.localeCompare(b.relative, "zh-CN", { numeric: sort === "natural" });
    return folder || (descending ? -1 : 1) * (value || a.relative.localeCompare(b.relative));
  });
}
export function FileTree({ files, folder, activePath, open, context, move, openNotes = [], close, sort, descending, foldersFirst }: { files: FileEntry[]; folder: string | null; activePath?: string | null; open(token: string): void; context(event: React.MouseEvent | React.KeyboardEvent, file: FileEntry): void; move(path: string, target: string): void; openNotes?: DocumentRecord[]; close?(id: string): void; sort: FileSort; descending: boolean; foldersFirst: boolean }) {
  const [closed, setClosed] = useState(new Set<string>()), root = useRef<HTMLDivElement>(null);
  const children = useMemo(() => {
    const groups = new Map<string, FileEntry[]>();
    // Group by the folder's own path: the relative path uses the platform separator, "\" on Windows.
    for (const file of sortFiles(files, sort, descending, foldersFirst)) { const parent = file.relative === file.name ? "" : file.path.slice(0, -file.name.length - 1); groups.set(parent, [...(groups.get(parent) || []), file]); }
    return groups;
  }, [files, sort, descending, foldersFirst]);
  const toggle = (path: string, expanded: boolean) => setClosed(previous => { const next = new Set(previous); if (expanded) next.add(path); else next.delete(path); return next; });
  function node(file: FileEntry, depth: number) {
    const directory = file.isDirectory === "true", expanded = !closed.has(file.path);
    const canonical = file.target ?? file.path, selected = !directory && (canonical === activePath || file.path === activePath);
    const note = directory || !close ? undefined : openNotes.find(record => record.path === canonical || record.path === file.path);
    const entry = <button className={`file-select tree-entry ${selected ? "selected" : ""}`} style={{ paddingLeft: 7 + depth * 14 }} title={file.relative} data-path={file.path} data-parent={file.path.slice(0, -file.name.length - 1)} draggable onDragStart={event => { event.dataTransfer.setData("application/x-omarkie-file", file.path); event.dataTransfer.effectAllowed = "move"; }} onDragOver={event => { if (directory && event.dataTransfer.types.includes("application/x-omarkie-file")) event.preventDefault(); }} onDrop={event => { const path = event.dataTransfer.getData("application/x-omarkie-file"); if (directory && path) { event.preventDefault(); event.stopPropagation(); move(path, file.path); } }} onClick={() => directory ? toggle(file.path, expanded) : open(file.token)} onContextMenu={event => context(event, file)} onKeyDown={event => {
        const buttons = [...root.current!.querySelectorAll<HTMLButtonElement>("button.tree-entry")], index = buttons.indexOf(event.currentTarget);
        if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) { context(event, file); return; }
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) { event.preventDefault(); buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus(); }
        if (event.key === "ArrowRight" && directory) { event.preventDefault(); if (expanded) buttons[index + 1]?.focus(); else toggle(file.path, false); }
        if (event.key === "ArrowLeft") { event.preventDefault(); if (directory && expanded) toggle(file.path, true); else { const parent = event.currentTarget.dataset.parent; buttons.find(button => button.dataset.path === parent)?.focus(); } }
      }}>{directory ? <><ChevronRight size={12} className={expanded ? "tree-chevron-open" : ""} /><Folder size={16} /></> : <><span style={{ width: 12 }} />{conflictCopy(file.name) ? <Files size={16} className="tree-conflict-copy" aria-label={t("Another version")} /> : <FileText size={16} />}</>}<span>{file.name}</span></button>;
    return <div role="treeitem" aria-expanded={directory ? expanded : undefined} aria-selected={selected} key={file.path} onDragOver={event => { if (!directory && event.dataTransfer.types.includes("application/x-omarkie-file")) event.stopPropagation(); }} onDrop={event => { if (!directory && event.dataTransfer.types.includes("application/x-omarkie-file")) event.stopPropagation(); }}>
      {note ? <div className={`file-row tree-row ${selected ? "selected" : ""}`}>{entry}<button className="file-close" aria-label={t("关闭 {{name}}", { name: note.name })} onClick={() => close?.(note.id)}><X size={13} /></button></div> : entry}
      {directory && expanded && <div role="group">{children.get(file.path)?.map(child => node(child, depth + 1))}</div>}
    </div>;
  }
  return <div ref={root} role="tree" aria-label={t("文件树")} onDragOver={event => { if (event.dataTransfer.types.includes("application/x-omarkie-file")) event.preventDefault(); }} onDrop={event => { const path = event.dataTransfer.getData("application/x-omarkie-file"); if (path && folder) { event.preventDefault(); move(path, folder); } }}>{children.get("")?.map(file => node(file, 0))}</div>;
}
