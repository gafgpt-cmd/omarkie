import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, Minimize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { clampPdfZoom, PDF_ZOOM_DEFAULT, stepPdfZoom } from "../../shared/pdf-link.mjs";
import { host } from "../host";
import { t } from "../i18n";
import { useRightPanel } from "./right-panel";
import "./pdf-panel.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPanelProps {
  docId: string;
  url: string;
  name: string;
  initialPage: number;
  requestSeq: number;
  close(): void;
}

export default function PdfPanel({ docId, url, name, initialPage, requestSeq, close }: PdfPanelProps) {
  const side = useRightPanel("pdf");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [override, setOverride] = useState<{ seq: number; page: number } | null>(null);
  const [draftInput, setDraftInput] = useState<string | null>(null);
  const [zoom, setZoom] = useState(PDF_ZOOM_DEFAULT);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(name);

  const clampedInitial = numPages > 0 ? Math.min(numPages, Math.max(1, initialPage)) : Math.max(1, initialPage);
  const page = override?.seq === requestSeq ? override.page : clampedInitial;
  const pageInput = draftInput ?? String(page);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;

    async function load() {
      if (!host.readPdf) throw new Error(t("PDF preview requires the desktop app."));
      const result = await host.readPdf(docId, url);
      if (cancelled) return;
      setTitle(result.name || name);
      const task = getDocument({ data: result.bytes });
      const doc = await task.promise;
      if (cancelled) {
        await doc.destroy();
        return;
      }
      loadedDoc = doc;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setLoading(false);
    }

    void load().catch(failure => {
      if (cancelled) return;
      setLoading(false);
      setError(failure instanceof Error ? failure.message : String(failure));
    });

    return () => {
      cancelled = true;
      if (loadedDoc) void loadedDoc.destroy();
    };
  }, [docId, url, name]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    async function render() {
      const pdfPage = await pdfDoc!.getPage(page);
      if (cancelled || !canvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = pdfPage.getViewport({ scale: zoom });
      const canvas = canvasRef.current;
      const context = canvas.getContext("2d");
      if (!context) return;
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = pdfPage.render({ canvasContext: context, viewport });
      await renderTask.promise;
    }

    void render().catch(failure => {
      if (cancelled) return;
      if (failure && typeof failure === "object" && "name" in failure && failure.name === "RenderingCancelledException") return;
      setError(failure instanceof Error ? failure.message : String(failure));
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, page, zoom]);

  const goPage = useCallback((next: number) => {
    if (numPages < 1) return;
    const clamped = Math.min(numPages, Math.max(1, next));
    setOverride({ seq: requestSeq, page: clamped });
    setDraftInput(null);
  }, [numPages, requestSeq]);

  const fitWidth = useCallback(async () => {
    if (!pdfDoc || !stageRef.current) return;
    const pdfPage = await pdfDoc.getPage(page);
    const natural = pdfPage.getViewport({ scale: 1 });
    const available = Math.max(200, stageRef.current.clientWidth - 24);
    setZoom(clampPdfZoom(available / natural.width));
  }, [pdfDoc, page]);

  // Escape always closes the PDF split viewer and returns focus to the active note.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (!panelRef.current?.contains(document.activeElement)) return;
      if (document.activeElement?.tagName === "INPUT") return;
      if (event.key === "+" || event.key === "=") { event.preventDefault(); setZoom(z => stepPdfZoom(z, "in")); }
      else if (event.key === "-") { event.preventDefault(); setZoom(z => stepPdfZoom(z, "out")); }
      else if (event.key === "0") { event.preventDefault(); setZoom(PDF_ZOOM_DEFAULT); }
      else if (event.key === "ArrowLeft" || event.key === "[" || event.key === "PageUp") { event.preventDefault(); goPage(page - 1); }
      else if (event.key === "ArrowRight" || event.key === "]" || event.key === "PageDown") { event.preventDefault(); goPage(page + 1); }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [close, goPage, page]);

  // Trackpad pinch (Ctrl/Meta + wheel) zooms smoothly inside the PDF stage.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.004);
      setZoom(z => clampPdfZoom(z * factor));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  const openExternal = () => {
    if (!host.openPdfExternal) return;
    void host.openPdfExternal(docId, url).catch(failure => {
      setError(failure instanceof Error ? failure.message : String(failure));
    });
  };

  return (
    <aside
      ref={panelRef}
      className="payload-panel pdf-panel"
      data-pdf-panel
      data-expanded={expanded || undefined}
      aria-label={t("PDF viewer")}
      {...side.attributes}
    >
      {side.edge}
      <header className="pdf-panel-header">
        <h2 title={title}>{title}</h2>
        <span className="right-panel-actions">
          {host.openPdfExternal && (
            <button type="button" className="icon-button" aria-label={t("Open in system PDF viewer")} title={t("Open in system PDF viewer")} onClick={openExternal}>
              <ExternalLink size={15} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t(expanded ? "Restore split width" : "Expand PDF viewer")}
            title={t(expanded ? "Restore split width" : "Expand PDF viewer")}
            onClick={() => setExpanded(value => !value)}
          >
            {expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </button>
          {side.toggle}
          <button type="button" className="icon-button" aria-label={t("Close PDF viewer")} title={t("Close PDF viewer (Esc)")} onClick={close}>
            <X size={15} aria-hidden="true" />
          </button>
        </span>
      </header>
      <div className="pdf-panel-toolbar">
        <div className="pdf-panel-group">
          <button type="button" className="icon-button" disabled={page <= 1} aria-label={t("Previous page")} title={t("Previous page")} onClick={() => goPage(page - 1)}>
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <input
            type="text"
            inputMode="numeric"
            className="pdf-page-input"
            aria-label={t("Page number")}
            value={pageInput}
            onChange={event => setDraftInput(event.target.value)}
            onBlur={() => {
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) goPage(parsed);
              else setDraftInput(null);
            }}
            onKeyDown={event => {
              if (event.key === "Enter") {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) goPage(parsed);
                else setDraftInput(null);
              }
            }}
          />
          <span className="pdf-page-total">/ {numPages || "-"}</span>
          <button type="button" className="icon-button" disabled={page >= numPages} aria-label={t("Next page")} title={t("Next page")} onClick={() => goPage(page + 1)}>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="pdf-panel-group">
          <button type="button" className="icon-button" aria-label={t("Zoom out")} title={t("Zoom out")} onClick={() => setZoom(z => stepPdfZoom(z, "out"))}>
            <ZoomOut size={15} aria-hidden="true" />
          </button>
          <button type="button" className="pdf-zoom-readout" aria-label={t("Reset zoom to 100%")} title={t("Reset zoom to 100%")} onClick={() => setZoom(PDF_ZOOM_DEFAULT)}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="icon-button" aria-label={t("Zoom in")} title={t("Zoom in")} onClick={() => setZoom(z => stepPdfZoom(z, "in"))}>
            <ZoomIn size={15} aria-hidden="true" />
          </button>
          <button type="button" className="icon-button" aria-label={t("Fit width")} title={t("Fit width")} onClick={() => void fitWidth()}>
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="pdf-panel-stage"
        tabIndex={0}
        onTouchStart={event => {
          if (event.touches.length === 2) {
            const dx = event.touches[0].clientX - event.touches[1].clientX;
            const dy = event.touches[0].clientY - event.touches[1].clientY;
            pinchStart.current = { distance: Math.hypot(dx, dy), zoom };
          }
        }}
        onTouchMove={event => {
          if (event.touches.length === 2 && pinchStart.current && pinchStart.current.distance > 0) {
            const dx = event.touches[0].clientX - event.touches[1].clientX;
            const dy = event.touches[0].clientY - event.touches[1].clientY;
            const ratio = Math.hypot(dx, dy) / pinchStart.current.distance;
            setZoom(clampPdfZoom(pinchStart.current.zoom * ratio));
          }
        }}
        onTouchEnd={() => { pinchStart.current = null; }}
      >
        {loading && <p className="pdf-panel-status" role="status">{t("Loading PDF...")}</p>}
        {error && (
          <div className="pdf-panel-status pdf-panel-error" role="alert">
            <p>{error}</p>
            {host.openPdfExternal && (
              <button type="button" onClick={openExternal}>{t("Open in system PDF viewer")}</button>
            )}
          </div>
        )}
        <canvas ref={canvasRef} className="pdf-panel-canvas" hidden={loading || Boolean(error)} />
      </div>
    </aside>
  );
}
