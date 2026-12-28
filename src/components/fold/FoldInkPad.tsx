import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ScanText, Trash2, Undo2 } from "lucide-react";
import { drawsPointer, inkDefaults, inkPath, pressureOf, type InkPoint } from "../../../shared/ink-core.mjs";
import { t } from "../../i18n";

export type InkLine = InkPoint[];

// Points are kept in these units, whatever size the pad has on screen: a resized window or a reopened answer shows the same ink.
const pad = { width: 540, height: 170 };
const { size } = inkDefaults("pen");
const pathOf = (line: InkLine) => inkPath(line, { tool: "pen", size });
const tenth = (value: number) => Math.round(value * 10) / 10;

/** Black on white, whatever the theme: text readers expect a scanned page and take a transparent one for black. */
function inkPicture(lines: readonly InkLine[]) {
  const ratio = 3, canvas = document.createElement("canvas");
  canvas.width = pad.width * ratio; canvas.height = pad.height * ratio;
  const context = canvas.getContext("2d")!;
  context.scale(ratio, ratio);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, pad.width, pad.height);
  context.fillStyle = "#000";
  for (const line of lines) context.fill(new Path2D(pathOf(line)));
  return canvas.toDataURL("image/png");
}

/** The text reader program behind handwriting. A reading that arrives after the answer is gone is dropped. */
export function useInkReader(setError: (message: string) => void) {
  // What keeps handwriting from being read here; nothing once a reader answers.
  const [setup, setSetup] = useState<string | undefined>(() => t("Reading ink needs a text recognition program, and none is set up on this computer."));
  const [reading, setReading] = useState(false);
  const run = useRef<object>(null);
  useEffect(() => {
    let live = true;
    void window.desktop?.ocrAvailable?.<{ value?: { available: boolean; reason?: string } }>().then(reply => {
      if (!live) return;
      if (reply.value?.available) setSetup(undefined); else if (reply.value?.reason) setSetup(reply.value.reason);
    }, () => { /* no answer: the pen button keeps saying a reader is needed */ });
    return () => { live = false; run.current = null; };
  }, []);

  async function read(lines: readonly InkLine[], done: (text: string) => void) {
    if (run.current || !lines.length) return;
    const token = {};
    run.current = token;
    setReading(true); setError("");
    try {
      const reply = await window.desktop?.glassOcr?.<{ ok: boolean; value?: { text: string }; error?: string; code?: string }>({ png: inkPicture(lines) });
      if (run.current !== token) return;
      const text = reply?.ok === false ? "" : reply?.value?.text.replace(/\s+/gu, " ").trim();
      if (text) done(text);
      else setError(reply?.error && reply.code !== "no-text" ? t("Your writing could not be read: {{reason}}", { reason: reply.error })
        : t("No words were found in your writing. Write larger, or type your answer."));
    } catch (failure) {
      if (run.current === token) setError(t("Your writing could not be read: {{reason}}", { reason: (failure as Error).message }));
    } finally {
      if (run.current === token) { run.current = null; setReading(false); }
    }
  }
  return { setup, reading, read, busy: () => !!run.current };
}

const Line = memo(function Line({ line }: { line: InkLine }) { return <path d={pathOf(line)} />; });

export function FoldInkPad({ lines, change, reading, read }: {
  lines: readonly InkLine[]; change(lines: InkLine[]): void; reading: boolean; read(): void;
}) {
  const surface = useRef<SVGSVGElement>(null), penSeen = useRef(false);
  const drawing = useRef<{ pointer: number; type: string; line: InkLine }>(null);
  const [live, setLive] = useState<InkLine>();

  function add(event: PointerEvent) {
    const stroke = drawing.current!, box = surface.current!.getBoundingClientRect();
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [event]) {
      const x = tenth((sample.clientX - box.left) * pad.width / box.width), y = tenth((sample.clientY - box.top) * pad.height / box.height);
      const last = stroke.line.at(-1);
      // A resting pen repeats its place many times a second.
      if (!last || Math.hypot(x - last[0], y - last[1]) >= 1) stroke.line.push([x, y, Math.round(pressureOf(stroke.type, sample.pressure) * 100) / 100]);
    }
    setLive([...stroke.line]);
  }
  function start(event: ReactPointerEvent<SVGSVGElement>) {
    const type = event.pointerType || "mouse";
    if (type === "pen") penSeen.current = true;
    if (reading || event.button !== 0 || !drawsPointer(type, { penSeen: penSeen.current, drawing: !!drawing.current })) return;
    // The palm often lands before the pen: the pen takes over and the palm's mark goes.
    if (drawing.current && !(type === "pen" && drawing.current.type === "touch")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = { pointer: event.pointerId, type, line: [] };
    add(event.nativeEvent);
  }
  function stop(event: ReactPointerEvent<SVGSVGElement>, keep: boolean) {
    const stroke = drawing.current;
    if (stroke?.pointer !== event.pointerId) return;
    drawing.current = null;
    setLive(undefined);
    if (keep) change([...lines, stroke.line]);
  }

  return <div className="recall-ink" role="group" aria-label={t("Write your answer by hand")}>
    <svg ref={surface} viewBox={`0 0 ${pad.width} ${pad.height}`} role="img" aria-label={t("Writing area")} aria-busy={reading}
      onPointerDown={start} onPointerMove={event => { if (drawing.current?.pointer === event.pointerId) add(event.nativeEvent); }}
      onPointerUp={event => stop(event, true)} onPointerCancel={event => stop(event, false)}>
      {lines.map((line, at) => <Line key={at} line={line} />)}
      {live && <Line line={live} />}
    </svg>
    <div className="exam-actions">
      <button type="button" disabled={reading || !lines.length} onClick={read}><ScanText size={14} aria-hidden="true" />{t("Turn into text")}</button>
      <button type="button" disabled={reading || !lines.length} onClick={() => change(lines.slice(0, -1))}><Undo2 size={14} aria-hidden="true" />{t("Undo")}</button>
      <button type="button" disabled={reading || !lines.length} onClick={() => change([])}><Trash2 size={14} aria-hidden="true" />{t("Clear writing")}</button>
      {reading && <span role="status">{t("Reading your writing…")}</span>}
    </div>
  </div>;
}
