import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import { Excalidraw, exportToSvg, loadFromBlob } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { Check, X } from "lucide-react";
import { idle } from "../board/idle";
import { t } from "../i18n";

type Api = Parameters<NonNullable<Parameters<typeof Excalidraw>[0]["excalidrawAPI"]>>[0];
export interface SketchHandle { flush(): Promise<boolean> }
const drawn = (elements: readonly { id: string; version: number; isDeleted?: boolean }[]) => elements.filter(element => !element.isDeleted).map(element => `${element.id}:${element.version}`).join();

// A sketch card: Excalidraw draws, Done saves an SVG with the scene inside, so the card opens again for editing
// and Obsidian shows it as a picture.
export default function SketchCard({ svg, done, cancel, handle }: { svg?: string; done(svg: string): Promise<void>; cancel(): void; handle: RefObject<SketchHandle | null> }) {
  const [api, setApi] = useState<Api | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState("");
  const [initial] = useState(() => svg ? loadFromBlob(new Blob([svg], { type: "image/svg+xml" }), null, null).then(scene => { setBefore(drawn(scene.elements)); return { ...scene, scrollToContent: true }; }).catch(() => null) : null);
  const changed = () => !!api && drawn(api.getSceneElements()) !== before;
  const save = async () => {
    if (!api) return false;
    setBusy(true); setFailed("");
    try {
      const elements = api.getSceneElements();
      if (!elements.length) { cancel(); return true; }
      const image = await exportToSvg({ elements, files: api.getFiles(), appState: { ...api.getAppState(), exportEmbedScene: true, exportBackground: false } });
      await done(image.outerHTML);
      return true;
    } catch (failure) { setFailed((failure as Error).message); return false; }
    finally { setBusy(false); }
  };
  const discard = () => { if (!busy && (!changed() || window.confirm(t("Discard this sketch?")))) cancel(); };
  const latest = useRef({ save, discard, changed, api });
  useEffect(() => { latest.current = { save, discard, changed, api }; });

  // The sketch takes the focus, so keys never act on the board underneath.
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  useImperativeHandle(handle, () => ({ flush: async () => !latest.current.changed() || latest.current.save() }), []);
  // Decided before Excalidraw sees the key: afterwards its state is already the one the key left behind.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = latest.current.api?.getAppState() as unknown as Record<string, unknown> | undefined;
      // Excalidraw keeps a drawn shape selected through Escape, so a selection alone does not hold the sketch open.
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || state && !idle({ ...state, selectedElementIds: {} })) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector(".excalidraw .Modal, .excalidraw-modal-container .Modal, [data-radix-popper-content-wrapper], .excalidraw .dropdown-menu")) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.discard();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return <div ref={root} tabIndex={-1} className="canvas-sketch" role="dialog" aria-modal="true" aria-label={t("Sketch card")} onKeyDown={event => event.stopPropagation()}>
    <div className="canvas-sketch-actions">
      <strong>{t("Sketch card")}</strong>
      {failed && <span role="alert">{t("Not saved")}: {failed}</span>}
      <button type="button" onClick={discard}><X size={15} />{t("Cancel")}</button>
      <button type="button" className="canvas-primary" onClick={() => void save()} disabled={!api || busy}><Check size={15} />{t("Done")}</button>
    </div>
    <div className="canvas-sketch-area">
      <Excalidraw excalidrawAPI={setApi} initialData={initial} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }} />
    </div>
  </div>;
}
