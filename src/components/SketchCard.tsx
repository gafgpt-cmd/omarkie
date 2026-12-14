import { useState } from "react";
import { Excalidraw, exportToSvg, loadFromBlob } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { Check, X } from "lucide-react";
import { t } from "../i18n";

type Api = Parameters<NonNullable<Parameters<typeof Excalidraw>[0]["excalidrawAPI"]>>[0];

// A sketch card: Excalidraw draws, Done saves an SVG with the scene inside, so the card opens again for editing
// and Obsidian shows it as a picture.
export default function SketchCard({ svg, done, cancel }: { svg?: string; done(svg: string): void; cancel(): void }) {
  const [api, setApi] = useState<Api | null>(null);
  const [busy, setBusy] = useState(false);
  const [initial] = useState(() => svg ? loadFromBlob(new Blob([svg], { type: "image/svg+xml" }), null, null).then(scene => ({ ...scene, scrollToContent: true })).catch(() => null) : null);
  const save = async () => {
    if (!api || busy) return;
    setBusy(true);
    try {
      const elements = api.getSceneElements();
      if (!elements.length) { cancel(); return; }
      const image = await exportToSvg({ elements, files: api.getFiles(), appState: { ...api.getAppState(), exportEmbedScene: true, exportBackground: false } });
      done(image.outerHTML);
    } finally { setBusy(false); }
  };
  return <div className="canvas-sketch" role="dialog" aria-modal="true" aria-label={t("Sketch card")}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape" && !(event.target as HTMLElement).closest(".excalidraw input,.excalidraw textarea")) cancel(); }}>
    <div className="canvas-sketch-actions">
      <strong>{t("Sketch card")}</strong>
      <button type="button" onClick={cancel}><X size={15} />{t("Cancel")}</button>
      <button type="button" className="canvas-primary" onClick={() => void save()} disabled={!api || busy}><Check size={15} />{t("Done")}</button>
    </div>
    <div className="canvas-sketch-area">
      <Excalidraw excalidrawAPI={setApi} initialData={initial} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }} />
    </div>
  </div>;
}
