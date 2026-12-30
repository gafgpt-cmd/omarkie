import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, exportToSvg, loadFromBlob } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { Loader2, Save, X } from "lucide-react";
import { answered, boardsChanged, guardBoard } from "../board/leave";
import { idle } from "../board/idle";
import { host } from "../host";
import { language, t } from "../i18n";
import "./board.css";
import { HelpButton } from "./HelpButton";

type Scene = { type: "excalidraw"; version: 2; source: string; elements: readonly Record<string, unknown>[]; appState: Record<string, unknown>; files: Record<string, unknown> };
type Reply = { scene?: Scene; svg?: string; corrupt?: boolean; error?: string };

const appStateKeys = ["viewBackgroundColor", "gridSize", "gridModeEnabled", "zoom", "scrollX", "scrollY", "selectedElementIds"] as const;

function sanitize(elements: readonly Record<string, unknown>[], appState: Record<string, unknown>, files: Record<string, unknown>): Scene {
  const state: Record<string, unknown> = {};
  for (const key of appStateKeys) if (appState[key] !== undefined) state[key] = appState[key];
  const kept: Record<string, unknown> = {};
  for (const [id, file] of Object.entries(files ?? {})) {
    const value = file as { dataURL?: unknown; mimeType?: unknown; id?: unknown; created?: unknown };
    if (typeof value?.dataURL === "string" && value.dataURL.startsWith("data:")) kept[id] = { id: value.id, mimeType: value.mimeType, dataURL: value.dataURL, created: value.created };
  }
  return { type: "excalidraw", version: 2, source: "omarkie", elements, appState: state, files: kept };
}
const signature = (scene: Scene) => JSON.stringify([scene.elements.map(element => [element.id, element.version, element.versionNonce, element.isDeleted]), appStateKeys.map(key => scene.appState[key]), Object.keys(scene.files)]);
// The picture saved beside the scene: an SVG any Markdown app shows, with the scene embedded so Excalidraw
// (here or elsewhere) reopens it editable. Fonts are inlined when they load; a picture without them still saves.
async function pictureOf(scene: Scene) {
  const live = scene.elements.filter(element => element.isDeleted !== true) as never[];
  const appState = { ...scene.appState, exportEmbedScene: true, exportBackground: true, viewBackgroundColor: (scene.appState.viewBackgroundColor as string | undefined) ?? "#ffffff" };
  const svg = await exportToSvg({ elements: live, appState, files: scene.files as never })
    .catch(() => exportToSvg({ elements: live, appState, files: scene.files as never, skipInliningFonts: true }));
  return svg.outerHTML;
}

// A board that only has its picture: read the scene Excalidraw embedded in it.
async function sceneOfPicture(svg: string): Promise<Scene> {
  const data = await loadFromBlob(new Blob([svg], { type: "image/svg+xml" }), null, null);
  return sanitize(data.elements as unknown as Record<string, unknown>[], data.appState as unknown as Record<string, unknown>, data.files as unknown as Record<string, unknown>);
}
const boardLanguages: Record<string, string> = { en: "en", es: "es-ES", ro: "ro-RO", zh: "zh-CN" };

export default function BoardView({ note, vault, magnet, name, close }: { note: string; vault?: string | null; magnet: string; name: string; close(): void }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "saved" | "error">("loading");
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");
  const [appearance, setAppearance] = useState<"dark" | "light">(() => document.documentElement.dataset.appearance === "dark" ? "dark" : "light");
  const latest = useRef<Scene | null>(null);
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closed = useRef(false);
  const persisted = useRef("");
  const canvasHost = useRef<HTMLDivElement>(null);
  const boardState = useRef<Record<string, unknown>>({});
  const failed = useRef(false);
  const leaving = useRef<Promise<boolean> | null>(null);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add("board-open");
    return () => { document.documentElement.classList.remove("board-open"); };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setAppearance(root.dataset.appearance === "dark" ? "dark" : "light");
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["data-appearance"] });
    update();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    void host.glass!<Reply>({ action: "board", mode: "load", note, ...(vault ? { vault } : {}), magnet }).then(async reply => {
      if (!live) return;
      if (reply.svg) reply = { ...reply, scene: await sceneOfPicture(reply.svg).catch(() => reply.scene) };
      if (!live) return;
      if (reply.error) { setError(reply.error); setStatus("error"); return; }
      if (reply.corrupt) setWarning(t("This board file could not be read. A blank board is open and the damaged copy is kept beside it."));
      latest.current = reply.scene ?? null;
      if (reply.scene) persisted.current = signature(reply.scene);
      setScene(reply.scene ?? null);
      setStatus("ready");
    }).catch(error => { if (live) { setError((error as Error).message); setStatus("error"); } });
    return () => { live = false; };
  }, [note, vault, magnet]);

  const save = useCallback(async function save() {
    if (!latest.current) return;
    if (saving.current) await saving.current;
    if (!latest.current) return;
    const payload = latest.current;
    dirty.current = false;
    setStatus("saving");
    const job = pictureOf(payload).catch(() => undefined).then(svg => host.glass!({ action: "board", mode: "save", note, ...(vault ? { vault } : {}), magnet, scene: payload, ...(svg ? { svg } : {}) })).then(() => {
      failed.current = false;
      if (closed.current) return;
      setStatus(dirty.current ? "ready" : "saved");
      setError("");
      setHeld(false);
    }).catch(error => {
      failed.current = true;
      dirty.current = true;
      if (!closed.current) { setStatus("error"); setError((error as Error).message); }
    }).finally(() => { saving.current = null; boardsChanged(); });
    saving.current = job;
    await job;
    // Only edits made during a save that worked follow it at once: a failed save waits for the next edit or for closing.
    if (dirty.current && !failed.current && !closed.current) await save();
  }, [note, vault, magnet]);

  const schedule = useCallback(() => {
    dirty.current = true;
    boardsChanged();
    if (timer.current) return;
    timer.current = setTimeout(() => { timer.current = undefined; void save(); }, 700);
  }, [save]);

  const leave = useCallback(() => leaving.current ??= (async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const stuck = failed.current;
    if (saving.current) await answered(saving.current);
    if (dirty.current && !saving.current) await answered(save());
    if (!dirty.current && !saving.current) return true;
    if (stuck) return window.confirm(t("Close and discard your unsaved board edits?"));
    failed.current = true;
    setHeld(true);
    return false;
  })().finally(() => { leaving.current = null; }), [save]);
  useEffect(() => guardBoard({ unsaved: () => dirty.current || !!saving.current, leave, close: () => { closed.current = true; close(); } }), [close, leave]);

  const dismiss = useCallback(async () => {
    if (!await leave() || closed.current) return;
    closed.current = true;
    close();
  }, [close, leave]);

  // Decided before Excalidraw sees the key: afterwards its state is already the one the key left behind.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !idle(boardState.current)) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector(".menu-bar-panel, .help-pop, .excalidraw .Modal, .excalidraw-modal-container .Modal, [data-radix-popper-content-wrapper], .excalidraw .dropdown-menu")) return;
      event.preventDefault();
      event.stopPropagation();
      void dismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dismiss]);

  const initial = useMemo(() => scene ? { elements: scene.elements as never[], appState: scene.appState, files: scene.files, scrollToContent: true } : null, [scene]);
  useEffect(() => {
    const hostEl = canvasHost.current;
    if (!hostEl) return;
    const patchExcalidrawA11y = () => {
      for (const footer of hostEl.querySelectorAll<HTMLElement>("footer[role='contentinfo']")) footer.setAttribute("role", "none");
      for (const dlg of document.querySelectorAll<HTMLElement>(".HelpDialog[role='dialog'], .excalidraw [role='dialog']")) {
        const labelledBy = dlg.getAttribute("aria-labelledby");
        if (labelledBy && !document.getElementById(labelledBy)) dlg.removeAttribute("aria-labelledby");
        if (!dlg.getAttribute("aria-label") && !dlg.getAttribute("aria-labelledby")) {
          const heading = dlg.querySelector("h1, h2, h3, .Modal__title")?.textContent?.trim();
          dlg.setAttribute("aria-label", heading || name);
        }
      }
    };
    patchExcalidrawA11y();
    const observer = new MutationObserver(patchExcalidrawA11y);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [initial, name]);

  return <div className="board-backdrop" role="dialog" aria-modal="true" aria-label={name}>
    <section className="board-shell">
      <header className="board-heading">
        <div><span className="board-title-row"><strong>{name}</strong><HelpButton topic="sketch" /></span><span className="board-hint">{t("Local sketch · saved in .omarkie/assets")}</span></div>
        <div className="board-status" role="status" aria-live="polite">
          {status === "loading" && <Loader2 size={14} className="board-spin" />}
          {status === "saving" && <Loader2 size={14} className="board-spin" />}
          {status === "saved" && <Save size={14} />}
          <span>{status === "loading" ? t("Loading board…") : status === "saving" ? t("Saving…") : status === "error" ? t("Not saved") : t("Saved locally")}</span>
        </div>
        <button type="button" className="board-close" aria-label={t("Close board")} onClick={() => void dismiss()}><X size={18} /></button>
      </header>
      {warning && <p className="board-warning" role="alert">{warning}</p>}
      {error && <p className="board-warning" role="alert">{error}</p>}
      {held && <p className="board-warning" role="alert" data-board-held>{t("Your board changes are not saved yet. Close again to discard them.")}</p>}
      <div className="board-canvas" ref={canvasHost}>
        {!initial && status !== "error" && <div className="board-loading" role="status"><Loader2 size={22} className="board-spin" />{t("Loading board…")}</div>}
        {initial && <Excalidraw initialData={initial as never} theme={appearance} langCode={boardLanguages[language]}
          onChange={(elements, appState, files) => {
            boardState.current = appState as unknown as Record<string, unknown>;
            latest.current = sanitize(elements as unknown as Record<string, unknown>[], appState as unknown as Record<string, unknown>, files as unknown as Record<string, unknown>);
            // Excalidraw calls onChange on every render (hover, cursor); save only what would change the file.
            const next = signature(latest.current);
            if (next === persisted.current) return;
            persisted.current = next;
            schedule();
          }}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: true, toggleTheme: false } }} />}
      </div>
    </section>
  </div>;
}
