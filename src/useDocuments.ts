import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { answered, boardsUnsaved, leaveBoards, watchBoards } from "./board/leave";
import { finishInkInHand } from "./glass/ink-in-hand";
import { glassSettled } from "./glass/layers";
import { host } from "./host";
import { getSetting, setSetting } from "./settings";
import { newNote, nextDraftName } from "../shared/new-note.mjs";
import { migrateVaultMemory, moveNoteMemory } from "../shared/note-memory.mjs";
import { isSavedDocument } from "../shared/sidebar-notes.mjs";
import { t } from "./i18n";
import { moveKept } from "./kept-drafts";
import type { ConflictRequest, DocumentRecord, FileEntry, FolderResult, PathChange, RecentEntry, FileOperation } from "./types";
// File operations name native paths: Windows separates them with "\", and only POSIX starts an absolute path with "/".
const separator = (path: string) => path.startsWith("/") ? "/" : "\\";
const inside = (base: string, path: string) => path === base || path.startsWith(base + separator(base));
// What is still being drawn on a board or on the open note is written where it belongs before its folder or its path changes.
async function leaveDrawings() {
  if (!await leaveBoards()) return false;
  await answered(glassSettled());
  return true;
}
export function useDocuments(canPrepare: () => boolean = () => true) {
  const prepareEditor = useRef(canPrepare);
  useLayoutEffect(() => { prepareEditor.current = canPrepare; }, [canPrepare]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]),
    [activeId, setActiveId] = useState("");
  const [files, setFiles] = useState<FileEntry[]>([]),
    [folder, setFolder] = useState<string | null>(null);
  const [inventoryIncomplete, setInventoryIncomplete] = useState(false);
  const [folderTruncated, setFolderTruncated] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [ready, setReady] = useState(false),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false);
  const [autosave, setAutosave] = useState(
    () => getSetting("omarkie-autosave") !== "false",
  );
  const [fileOperationBusy, setFileOperationBusy] = useState(false);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const current = useRef({ documents, activeId, folder, files });
  useLayoutEffect(() => { current.current = { documents, activeId, folder, files }; }, [documents, activeId, folder, files]);
  const inFlight = useRef(new Map<string, Promise<unknown>>());
  const closing = useRef(false);
  const closed = useRef<{ id: string; name: string }[]>([]);
  // The ref moves now, not at the next render: the disk check reads it between a save and that render.
  const update = (id: string, patch: Partial<DocumentRecord>) => {
    // A first save names the note: its unfinished text moves from the id to the path. Save As leaves it with the original.
    if (patch.path && current.current.documents.some(record => record.id === id && !record.path)) moveKept(id, patch.path);
    current.current = { ...current.current, documents: current.current.documents.map(record => record.id === id ? { ...record, ...patch } : record) };
    setDocuments((records) => {
      const next = records.map(record => record.id === id ? { ...record, ...patch } : record);
      current.current = { ...current.current, documents: next }; return next;
    });
  };
  const notify = (error: unknown) =>
    setMessage(error instanceof Error ? error.message : String(error));
  function reportFolderScan(result: FolderResult) {
    if (result.importedVaults?.length) {
      for (const item of result.importedVaults) migrateVaultMemory(item.fromVault, item.toVault, item.prefix);
    }
    setInventoryIncomplete(!!(result.truncated || result.skipped));
    setFolderTruncated(!!result.truncated);
    setPinned(!!result.pinned);
    const notices = [];
    if (result.readingRecoveryWarning) notices.push(t("Could not confirm reading history recovery."));
    if (result.truncated) notices.push(t("目录显示前 1000 项，或最多 8 层子目录。"));
    if (result.skipped) notices.push(t("已跳过 {{count}} 个暂时无法读取的文件或子目录。", { count: result.skipped }));
    if (notices.length) setMessage(notices.join(" "));
  }
  useEffect(() => {
    let disposed = false;
    void host
      .restore()
      .then(async (session) => {
        if (disposed) return;
        if (session?.moved?.length) {
          for (const item of session.moved) {
            moveKept(item.fromPath, item.toPath);
            moveNoteMemory(item.fromPath, item.toPath);
          }
        }
        const records = session?.documents || [];
        setDocuments(records);
        setActiveId(
          records.some((record) => record.id === session?.activeId)
            ? session!.activeId!
            : records[0]?.id || "",
        );
        current.current = { ...current.current, folder: session?.folder || null };
        setFolder(session?.folder || null);
        const warnings = [session?.restoreError, session?.readingRecoveryWarning && t("Could not confirm reading history recovery.")].filter(Boolean);
        if (warnings.length) setMessage(warnings.join(" "));
        setReady(true);
        await Promise.all([
          session?.folder ? host.scan().then(scanned => {
            if (!disposed && current.current.folder === scanned.folder) { setFiles(scanned.files); reportFolderScan(scanned); }
          }) : undefined,
          host.recent().then(items => { if (!disposed) setRecent(items); }),
        ]);
      })
      .catch((error) => {
        if (!disposed) {
          notify(error);
          setReady(true);
        }
      });
    return () => {
      disposed = true;
    };
  }, []);
  const activePath = documents.find(record => record.id === activeId)?.path;
  useEffect(() => {
    // A note opened on its own gets its folder's layers, Glass and panels: its folder becomes the open folder.
    // A folder the user opened stays open. A broad folder (home, Downloads) lists only the notes opened on their own.
    if (!ready || !activePath || folder && !pinned || pinned && files.some(file => file.path === activePath)) return;
    let stale = false;
    // A board is written into the folder it came from before another one takes over.
    void leaveDrawings().then(left => left && !stale ? host.adoptFolder(activeId) : null).then(result => {
      if (stale || !result) return;
      current.current = { ...current.current, folder: result.folder };
      setFolder(result.folder); setFiles(result.files); reportFolderScan(result);
    }).catch(notify);
    return () => { stale = true; };
  }, [ready, activeId, activePath, folder, pinned, files]);
  useEffect(() => {
    if (!ready) return;
    // Large drafts are serialized whole; wait for a longer pause before writing them.
    const timer = setTimeout(() => {
      if (closing.current) return;
      void host.persist({ documents, activeId }).catch(notify);
    }, documents.some(record => record.content.length > 200_000) ? 2000 : 500);
    return () => clearTimeout(timer);
  }, [documents, activeId, ready]);
  // A board with work not yet on disk holds the window like an unsaved note.
  const unsavedBoard = useSyncExternalStore(watchBoards, boardsUnsaved);
  useEffect(() => {
    if (ready) void host.setDirty(unsavedBoard || documents.some((record) => record.content !== record.savedContent));
  }, [documents, ready, unsavedBoard]);
  // A phone suspends a hidden tab without warning: write the session the moment the page hides.
  useEffect(() => {
    if (!ready || host.native) return;
    const flush = () => { if (document.visibilityState === "hidden" && !closing.current) void host.persist(current.current).catch(notify); };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", flush); window.removeEventListener("pagehide", flush); };
  }, [ready]);
  useEffect(() => {
    setSetting("omarkie-autosave", String(autosave));
  }, [autosave]);
  /** True once this note's text is on disk. A refusal is told to the reader here, never thrown. */
  async function save(
    saveAs = false,
    id = current.current.activeId,
    force = false,
    automatic = false,
  ): Promise<boolean> {
    let record = current.current.documents.find((record) => record.id === id);
    if (!record) return false;
    if (!prepareEditor.current()) { if (!automatic) setMessage(t("请先完成当前输入法组合输入，再保存。")); return false; }
    if (record.conflict && !force && !saveAs) { if (!automatic) setMessage(host.resolveConflict ? t("The file on disk has changed. Choose Compare versions or Save a Copy.") : t("磁盘文件已改变，请选择重新载入、另存副本或确认覆盖。")); return false; }
    if (
      automatic &&
      (!record.path || record.conflict || inFlight.current.has(id))
    )
      return false;
    // Several presses can wait on one write; only the first to wake may start the next, the rest wait for that one.
    while (inFlight.current.has(id)) await inFlight.current.get(id);
    record = current.current.documents.find(item => item.id === id);
    if (!record) return false;
    const snapshot = record;
    setSaving(true);
    const promise = host
      .save(id, snapshot.content, saveAs, force, { expectedHash: snapshot.diskHash })
      .then((result) => {
        if (result) {
          const latest = current.current.documents.find((item) => item.id === id);
          const contentChanged = result.content !== undefined && result.content !== snapshot.content && latest?.content === snapshot.content;
          update(id, {
            path: result.path,
            name: result.name,
            diskHash: result.diskHash,
            ...(contentChanged ? { content: result.content } : {}),
            savedContent: result.savedContent ?? result.content ?? snapshot.content,
            bom: result.bom, encoding: result.encoding,
            conflict: false,
          });
          if (!snapshot.path || saveAs) void refresh();
        }
        return !!result;
      })
      .catch((error) => {
        if ((error as { code?: string }).code !== "EXTERNAL_CHANGE") { notify(error); return false; }
        update(id, { conflict: true });
        if (saveAs) setMessage(t("Nothing was saved: that file changed outside Omarkie. Choose a different name."));
        return false;
      })
      .finally(() => {
        inFlight.current.delete(id);
        setSaving(inFlight.current.size > 0);
      });
    inFlight.current.set(id, promise);
    return promise;
  }
  const autosaveRecord = useEffectEvent((id: string) => save(false, id, false, true));
  const refreshFiles = useEffectEvent(refresh);
  useEffect(() => {
    if (!ready || !autosave || !host.native) return;
    const timer = setTimeout(() => {
      if (closing.current) return;
      for (const record of documents)
        if (
          record.path &&
          record.content !== record.savedContent &&
          !record.conflict
        )
          void autosaveRecord(record.id);
    }, 1200);
    return () => clearTimeout(timer);
  }, [documents, autosave, ready]);
  useEffect(() => {
    if (!ready || !host.native) return;
    let running = false;
    const timer = setInterval(async () => {
      if (running || closing.current || !prepareEditor.current()) return;
      running = true;
      try {
        for (const record of current.current.documents) {
          if (!record.path || inFlight.current.has(record.id)) continue;
          const change = await host.check(record.id, record.diskHash);
          if (!prepareEditor.current()) continue;
          const latest = current.current.documents.find(
            (item) => item.id === record.id,
          );
          if (!latest || latest.path !== record.path) continue;
          if (!change?.moved && (latest.diskHash !== record.diskHash || inFlight.current.has(record.id))) continue;
          // The disk is back at the version this window last saw: nothing left to resolve.
          if (!change) { if (latest.conflict) update(record.id, { conflict: false, missing: false }); continue; }
          if (change.moved && change.path && change.name) {
            const fromPath = change.fromPath ?? record.path;
            if (fromPath) {
              moveKept(fromPath, change.path);
              moveNoteMemory(fromPath, change.path);
            }
            update(record.id, { path: change.path, name: change.name, conflict: false, missing: false });
            setMessage(t("“{{name}}” was renamed or moved on disk. Omarkie followed it.", { name: change.name }));
            void refreshFiles();
            continue;
          }
          if (latest.content !== latest.savedContent || change.error) {
            if (!latest.conflict || !!latest.missing !== !!change.missing) update(record.id, { conflict: true, missing: !!change.missing });
          } else if (change.content !== undefined && change.diskHash) {
            const accepted = await host.acceptDisk(
              record.id,
              change.content,
              change.diskHash,
            );
            if (!prepareEditor.current()) { update(record.id, { conflict: true }); continue; }
            flushSync(() => setDocuments((records) =>
              records.map((latestRecord) =>
                latestRecord.id !== record.id || latestRecord.path !== record.path
                  ? latestRecord
                  : latestRecord.diskHash === accepted.diskHash ? latestRecord
                  : prepareEditor.current() && latestRecord.content === record.content &&
                      latestRecord.savedContent === record.savedContent && latestRecord.diskHash === record.diskHash
                    ? {
                        ...latestRecord,
                        content: accepted.content,
                        savedContent: accepted.content,
                        diskHash: accepted.diskHash,
                        lineEnding: accepted.lineEnding,
                        bom: accepted.bom,
                        encoding: accepted.encoding,
                        conflict: false,
                      }
                    : { ...latestRecord, conflict: true },
              ),
            ));
          }
        }
      } catch (error) {
        notify(error);
      } finally {
        running = false;
      }
    }, 1800);
    return () => clearInterval(timer);
  }, [ready]);
  async function add(record: DocumentRecord | null) {
    if (!record) return;
    if (record.readingRecoveryWarning) setMessage(t("Could not confirm reading history recovery."));
    const existing = current.current.documents.find(
      (item) =>
        item.id === record.id || (record.path && item.path === record.path),
    );
    if (existing) {
      setActiveId(existing.id);
      return existing;
    }
    setDocuments((records) => [...records, record]);
    setActiveId(record.id);
    if (!record.readingRecoveryWarning && record.controlCharacters) setMessage(t("“{{name}}”含有 {{count}} 个控制字符，显示为 ␇ 等符号，保存时原样保留。", { name: record.name, count: record.controlCharacters }));
    return record;
  }
  async function create(draft?: { name: string; body: string }) {
    const id = crypto.randomUUID();
    const taken = [
      ...current.current.documents.filter((record) => !record.path).map((record) => record.name),
      ...current.current.files.filter((file) => file.isDirectory !== "true" && file.relative === file.name).map((file) => file.name),
    ];
    const name = draft?.name ?? nextDraftName(taken, t("未命名.md"), (count) => t("未命名 {{count}}.md", { count }));
    const record: DocumentRecord = {
      id,
      path: null,
      name,
      content: newNote(name) + (draft?.body ?? ""),
      savedContent: "",
      diskHash: null,
      lineEnding: "\n",
    };
    try {
      await host.registerDraft(record);
      await add(record);
    } catch (error) {
      notify(error);
    }
  }
  async function open() {
    try {
      await add(await host.open());
      await refresh();
      setRecent(await host.recent());
    } catch (error) {
      notify(error);
    }
  }
  async function openFolder(): Promise<string | null> {
    try {
      if (!await leaveDrawings()) return null;
      const result = await host.openFolder();
      if (result) {
        setFiles(result.files);
        setFolder(result.folder);
        setRecent(await host.recent());
        reportFolderScan(result);
        return result.folder;
      }
    } catch (error) {
      notify(error);
    }
    return null;
  }
  async function openShowcase() {
    try {
      if (!await leaveDrawings()) return;
      const result = await host.showcase();
      if (result.folder) {
        setFiles(result.files);
        setFolder(result.folder);
        reportFolderScan(result);
      }
      await add(result.document);
    } catch (error) {
      notify(error);
    }
  }
  async function openToken(token: string) {
    try {
      const added = await add(await host.openToken(token));
      // The note is on screen now: hand it back before the recent-list round trip, or a caller's line jump lands
      // late and moves the caret while the user is already typing.
      void host.recent().then(setRecent, notify);
      return added;
    } catch (error) {
      notify(error);
    }
  }
  async function refresh() {
    try {
      const result = await host.scan();
      setFiles(result.files);
      setFolder(result.folder);
      setInventoryIncomplete(!!(result.truncated || result.skipped));
      setFolderTruncated(!!result.truncated);
    } catch (error) {
      notify(error);
    }
  }
  const fileOperationHandler = useEffectEvent(async (phase: string, change: PathChange): Promise<boolean> => {
    if (phase === "release") { closing.current = false; setFileOperationBusy(false); return true; }
    if (phase === "prepare") {
      if (closing.current || !prepareEditor.current()) return false;
      closing.current = true; setFileOperationBusy(true);
      let ok = false;
      try {
        if (!await leaveDrawings()) return false;
        await Promise.allSettled([...inFlight.current.values()]);
        for (const record of current.current.documents) {
          if (!change.removedPath || !record.path || !inside(change.removedPath, record.path) || record.content === record.savedContent) continue;
          const answer = await host.confirmClose(record.name);
          if (answer === "cancel") return false;
          if (answer === "save") {
            const saved = await host.save(record.id, record.content, false, false, { expectedHash: record.diskHash }); if (!saved) return false;
            current.current.documents = current.current.documents.map(item => item.id === saved.id ? saved : item);
            setDocuments(current.current.documents);
          }
        }
        await host.persist(current.current);
        ok = true;
        return true;
      } finally {
        if (!ok) { closing.current = false; setFileOperationBusy(false); }
      }
    }
    if (phase === "commit") {
      if (change.fromPath && change.toPath) {
        moveKept(change.fromPath, change.toPath);
        moveNoteMemory(change.fromPath, change.toPath);
      }
      const records = current.current.documents.filter(record => !change.removedPath || !record.path || !inside(change.removedPath, record.path)).map(record => {
        if (change.fromPath && change.toPath && record.path && inside(change.fromPath, record.path)) {
          const path = change.toPath + record.path.slice(change.fromPath.length); return { ...record, path, name: path.slice(path.lastIndexOf(separator(path)) + 1) };
        }
        return record;
      });
      const id = records.some(record => record.id === current.current.activeId) ? current.current.activeId : records[0]?.id || "";
      current.current = { ...current.current, documents: records, activeId: id }; setDocuments(records); setActiveId(id);
      await host.persist(current.current); await refresh(); setRecent(await host.recent()); return true;
    }
    return false;
  });
  useEffect(() => host.onFileOperation((phase, change) => fileOperationHandler(phase, change)), []);
  const externalMovesHandler = useEffectEvent((moves: { fromPath: string; toPath: string; isFolder?: boolean }[]) => {
    if (!Array.isArray(moves) || !moves.length) return;
    let updatedTabs = false;
    let nextDocs = current.current.documents;
    for (const item of moves) {
      if (!item?.fromPath || !item?.toPath || item.fromPath === item.toPath) continue;
      moveKept(item.fromPath, item.toPath);
      moveNoteMemory(item.fromPath, item.toPath);
      nextDocs = nextDocs.map(record => {
        if (!record.path) return record;
        const matched = item.isFolder ? inside(item.fromPath, record.path) : record.path === item.fromPath;
        if (!matched) return record;
        updatedTabs = true;
        const nextPath = item.isFolder ? item.toPath + record.path.slice(item.fromPath.length) : item.toPath;
        const nextName = nextPath.slice(nextPath.lastIndexOf(separator(nextPath)) + 1);
        const clean = record.content === record.savedContent;
        return { ...record, path: nextPath, name: nextName, missing: false, ...(clean ? { conflict: false } : {}) };
      });
    }
    if (updatedTabs) {
      current.current = { ...current.current, documents: nextDocs };
      setDocuments(nextDocs);
    }
    void refreshFiles();
  });
  useEffect(() => {
    const off = host.onExternalMoves?.(moves => externalMovesHandler(moves));
    return typeof off === "function" ? off : undefined;
  }, []);
  useEffect(() => {
    if (!ready || !host.native) return;
    const timer = setInterval(() => { if (!closing.current && document.visibilityState === "visible") void refreshFiles(); }, 4000);
    return () => clearInterval(timer);
  }, [ready]);
  async function fileOperation(operation: FileOperation) {
    const result = await host.fileOperation(operation);
    if (!result) return;
    await refresh();
    if (result.newPath && /\.(md|markdown|mdown)$/i.test(result.newPath)) {
      const scanned = await host.scan(), entry = scanned.files.find(file => file.path === result.newPath);
      if (entry) await add(await host.openToken(entry.token));
    }
    return result;
  }
  async function recentAction(action: string, path?: string): Promise<string | null> {
    if (!await leaveDrawings()) return null;
    const result = await host.recentAction(action, path);
    let openedFolder: string | null = null;
    if (result && !Array.isArray(result)) {
      if ("files" in result) {
        setFiles(result.files);
        setFolder(result.folder);
        reportFolderScan(result);
        openedFolder = result.folder;
      } else await add(result);
    }
    setRecent(await host.recent());
    return openedFolder;
  }
  // Resolves true once the note is gone from the open list; false when the user kept it or the close failed.
  async function close(id = current.current.activeId) {
    if (!prepareEditor.current()) { setMessage(t("请先完成当前输入法组合输入，再关闭文档。")); return false; }
    if (closing.current) return false;
    closing.current = true;
    try {
    while (inFlight.current.has(id)) await inFlight.current.get(id);
    const record = current.current.documents.find((item) => item.id === id);
    if (!record) return false;
    if (record.content !== record.savedContent) {
      // Autosave on: the close is one more save. Only a failed or refused save asks.
      const flushed = autosave && host.native && record.path && !record.conflict
        ? await host.save(id, record.content, false, false, { expectedHash: record.diskHash }).catch(() => null) : null;
      if (flushed) update(id, flushed);
      else {
        const answer = await host.confirmClose(record.name);
        if (answer === "cancel") return false;
        if (answer === "save") { const saved = await host.save(id, record.content, false, false, { expectedHash: record.diskHash }); if (!saved) return false; update(id, saved); }
        // A discard must close even when the file vanished from disk.
        else if (record.path) await host.reload(id).catch(() => {});
      }
    }
    // A highlight still in hand is written under the note's own id, which the close retires.
    await answered(finishInkInHand());
    const documents = current.current.documents, at = documents.findIndex(item => item.id === id);
    const remaining = documents.filter((item) => item.id !== id);
    // Closing the active tab moves to its right-hand neighbour, else the left one.
    const nextId = current.current.activeId === id ? (remaining[at] ?? remaining[at - 1])?.id || "" : current.current.activeId;
    await host.persist({
      documents: remaining,
      activeId: nextId,
      closedId: id,
    });
    // The ref moves now: a batch close reads it again before the next render.
    current.current = { ...current.current, documents: remaining, activeId: nextId };
    setDocuments(remaining); setActiveId(nextId);
    closed.current = [...closed.current.filter(item => item.id !== id), { id, name: record.name }].slice(-20);
    return true;
    } catch (error) { notify(error); return false; }
    finally { closing.current = false; setDocuments(records => [...records]); }
  }
  // Close several tabs in order; a kept note stays active, and a cancelled close stops the batch.
  async function closeMany(ids: string[], keep?: string) {
    if (keep && ids.includes(current.current.activeId) && current.current.documents.some(item => item.id === keep)) {
      current.current = { ...current.current, activeId: keep };
      setActiveId(keep);
    }
    for (const id of ids) if (!await close(id)) return;
  }
  // Close only cleanly saved notes in one session update: never writes to disk and never closes unsaved, conflicted, or missing notes.
  async function closeSaved(ids: string[]): Promise<number> {
    if (!ids.length) return 0;
    if (!prepareEditor.current()) { setMessage(t("请先完成当前输入法组合输入，再关闭文档。")); return 0; }
    if (closing.current) return 0;
    closing.current = true;
    try {
      const wanted = new Set(ids);
      const waitInFlight = async () => {
        for (const id of ids) {
          while (inFlight.current.has(id)) await inFlight.current.get(id);
        }
      };
      await waitInFlight();
      if (wanted.has(current.current.activeId)) {
        const activeRecord = current.current.documents.find(item => item.id === current.current.activeId);
        if (isSavedDocument(activeRecord)) {
          await answered(finishInkInHand());
          await waitInFlight();
        }
      }
      // Read documents after all awaits so concurrent edits, conflicts, or missing-file events are never overwritten or closed.
      const documents = current.current.documents;
      const closingRecords = documents.filter(record => wanted.has(record.id) && isSavedDocument(record));
      if (!closingRecords.length) return 0;
      const closingIds = new Set(closingRecords.map(record => record.id));
      const activeIndex = documents.findIndex(item => item.id === current.current.activeId);
      const remaining = documents.filter(item => !closingIds.has(item.id));
      let nextId = current.current.activeId;
      if (closingIds.has(nextId)) {
        const after = documents.slice(activeIndex + 1).find(item => !closingIds.has(item.id));
        const before = [...documents.slice(0, Math.max(0, activeIndex))].reverse().find(item => !closingIds.has(item.id));
        nextId = (after ?? before)?.id || "";
      }
      await host.persist({
        documents: remaining,
        activeId: nextId,
        ...(closingRecords.length === 1
          ? { closedId: closingRecords[0].id }
          : { closedIds: closingRecords.map(record => record.id) }),
      });
      current.current = { ...current.current, documents: remaining, activeId: nextId };
      setDocuments(remaining);
      setActiveId(nextId);
      closed.current = [
        ...closed.current.filter(item => !closingIds.has(item.id)),
        ...closingRecords.map(record => ({ id: record.id, name: record.name })),
      ].slice(-20);
      return closingRecords.length;
    } catch (error) {
      notify(error);
      return 0;
    } finally {
      closing.current = false;
      setDocuments(records => [...records]);
    }
  }
  async function reopen() {
    const item = closed.current.at(-1);
    if (!item) { setMessage(t("没有最近关闭的文档。")); return; }
    closed.current.pop();
    try { await add(await host.reopen(item.id)); } catch (error) { notify(error); }
  }
  async function reload(target?: { id: string; path: string | null; folder: string | null }) {
    if (target && current.current.folder !== target.folder) return;
    if ((!target || target.id === current.current.activeId) && !prepareEditor.current()) { setMessage(t("请先完成当前输入法组合输入，再重新打开。")); return; }
    const record = current.current.documents.find(
      (item) => target ? item.id === target.id && item.path === target.path : item.id === current.current.activeId,
    );
    if (!record) return;
    if (target && record.content !== record.savedContent) return;
    const activeAtStart = current.current.activeId;
    if (
      record.content !== record.savedContent &&
      !(await host.confirmDiscard(record.name))
    )
      return;
    try {
      const reloaded = await host.reload(record.id);
      if (!target) { update(record.id, { ...reloaded, conflict: false }); return; }
      flushSync(() => setDocuments(records => {
        if (current.current.folder !== target.folder) return records;
        const defer = (target.id === activeAtStart || target.id === current.current.activeId) && !prepareEditor.current();
        return records.map(item => item.id !== target.id || item.path !== target.path ? item :
          defer || item.content !== record.content || item.savedContent !== record.savedContent || item.diskHash !== record.diskHash
            ? item.diskHash === reloaded.diskHash ? item : { ...item, conflict: true }
            : { ...item, ...reloaded, conflict: false });
      }));
    } catch (error) {
      notify(error);
    }
  }
  // Both versions survive: the one not kept lands beside the note as a conflict copy or in the Trash.
  async function resolveConflict(id: string, request: ConflictRequest) {
    if (!host.resolveConflict) return null;
    if (!prepareEditor.current()) throw new Error(t("请先完成输入法组合输入。"));
    while (inFlight.current.has(id)) await inFlight.current.get(id);
    const pending = host.resolveConflict(id, request);
    inFlight.current.set(id, pending);
    let result;
    try { result = await pending; }
    finally { if (inFlight.current.get(id) === pending) inFlight.current.delete(id); }
    if (request.action !== "drop-copy") {
      const { path, name, content, savedContent, diskHash, lineEnding, bom, encoding } = result.record;
      update(id, { path, name, content, savedContent, diskHash, lineEnding, bom, encoding, conflict: false, missing: false });
    }
    await refresh();
    return result;
  }
  async function changeEncoding(mode: "reopen" | "convert", encoding: string, bom: boolean) {
    if (closing.current || !prepareEditor.current()) throw new Error(t("请先完成输入法组合输入。"));
    closing.current = true;
    try {
      const id = current.current.activeId;
      while (inFlight.current.has(id)) await inFlight.current.get(id);
      const record = current.current.documents.find(item => item.id === id);
      if (!record) return false;
      if (mode === "reopen" && record.content !== record.savedContent && !await host.confirmDiscard(record.name)) return false;
      const result = mode === "reopen" ? await host.reload(id, encoding) : await host.save(id, record.content, false, false, { encoding, bom, expectedHash: record.diskHash });
      if (!result) return false;
      update(id, result);
      await host.persist(current.current);
      return true;
    } finally { closing.current = false; }
  }
  async function quit() {
    if (!prepareEditor.current()) { setMessage(t("请先完成当前输入法组合输入，再退出。")); await host.cancelClose(); return; }
    try {
      // A board that cannot be written keeps the window open; it says why and the next close asks to discard.
      if (!await leaveBoards()) { await host.cancelClose(); return; }
      await Promise.allSettled([...inFlight.current.values()]);
      await host.persist(current.current);
      await host.setDirty(false);
      await host.closeWindow();
    } catch (error) {
      notify(error);
      if (window.desktop?.cancelClose) void window.desktop.cancelClose();
    }
  }
  async function closeWindow() {
    if (!prepareEditor.current()) { setMessage(t("请先完成当前输入法组合输入，再关闭窗口。")); await host.cancelClose(); return; }
    if (closing.current) return;
    closing.current = true;
    try {
      if (!await leaveBoards()) { closing.current = false; await host.cancelClose(); return; }
      await Promise.allSettled([...inFlight.current.values()]);
      const remaining = [...current.current.documents];
      for (const record of [...remaining]) {
        if (record.content === record.savedContent) continue;
        const decision = await host.confirmClose(record.name);
        if (decision === "cancel") {
          closing.current = false;
          setDocuments((records) => [...records]);
          return;
        }
        if (decision === "save") {
          const saved = await host.save(record.id, record.content, false, false, { expectedHash: record.diskHash });
          if (!saved) {
            closing.current = false;
            setDocuments((records) => [...records]);
            return;
          }
          remaining[remaining.findIndex((item) => item.id === record.id)] =
            saved;
          update(record.id, saved);
        } else if (record.path)
          remaining[remaining.findIndex((item) => item.id === record.id)] =
            await host.reload(record.id).catch(() => ({ ...record, content: record.savedContent }));
        else
          remaining.splice(
            remaining.findIndex((item) => item.id === record.id),
            1,
          );
      }
      await host.persist({
        documents: remaining,
        activeId: remaining.some((item) => item.id === current.current.activeId)
          ? current.current.activeId
          : remaining[0]?.id || "",
      });
      await host.setDirty(false);
      await host.closeWindow();
    } catch (error) {
      closing.current = false;
      setDocuments((records) => [...records]);
      notify(error);
    }
  }
  return {
    documents,
    activeId,
    fileOperationBusy, fileOperation, recent, recentAction,
    setActiveId,
    active: documents.find((record) => record.id === activeId),
    inventoryIncomplete,
    folderTruncated,
    files,
    folder,
    ready,
    message,
    setMessage,
    saving,
    autosave,
    setAutosave,
    update,
    save,
    add,
    create,
    open,
    openFolder,
    openShowcase,
    openToken,
    refresh,
    close,
    closeMany,
    closeSaved,
    reopen,
    reload,
    resolveConflict,
    changeEncoding,
    quit,
    closeWindow,
  };
}
