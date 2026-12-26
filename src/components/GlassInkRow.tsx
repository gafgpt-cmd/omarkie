import { useEffect, useState } from "react";
import { ArrowDownToLine, LayoutDashboard, ScanText } from "lucide-react";
import { t } from "../i18n";
import { highlightPresets } from "../../shared/highlight-colours.mjs";
import { inkColors, inkWidths } from "../../shared/ink-core.mjs";
import { eraserWay, highlighterWay, inkColour, inkColourName, inkWidth, isOn, rowLine, rowOf, smartWay, wordColour, type InkTools } from "../glass/ink-tools";
import { presetName } from "./HighlightSwatches";

const darkNow = () => document.documentElement.dataset.appearance === "dark";

const smartChoices = [
  ["off", "Off", "Off: every stroke stays ink"],
  ["ask", "Ask first", "Ask first: offers a highlight, comment or arrow, changes nothing by itself"],
  ["auto", "Automatic", "Automatic: turns the stroke at once"],
] as const;

// The row of the ink tool in hand: its first line says what the next stroke does, its buttons change only that tool.
export default function GlassInkRow({ tools, change, box, page, ink, board, readSetup, onMode, onMerge }: {
  tools: InkTools;
  change(edit: (tools: InkTools) => InkTools): void;
  box: React.Ref<HTMLDivElement>;
  page: readonly string[];
  ink: number;
  board: boolean;
  readSetup?: string;
  onMode(mode: "read" | "board"): void;
  onMerge(): void;
}) {
  const [dark, setDark] = useState(darkNow);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(darkNow()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance"] });
    return () => observer.disconnect();
  }, []);
  const row = rowOf(tools), line = rowLine(tools, dark), words = row === "highlighter" && tools.highlighter.way === "words";
  if (!row || !line) return null;
  // The tool's name is set in bold wherever the language puts it.
  const [before, after = ""] = t(line.key, { tool: "\0", shape: line.shape ? t(line.shape) : "", colour: line.colour ? t(line.colour).toLocaleLowerCase() : "" }).split("\0");
  return <div className="glass-palette glass-tool-row" ref={box} role="group" aria-label={t("Ink colours and widths")} data-ink-palette={row}>
    <p className="glass-tool-line" data-ink-line role="status">{before}<b>{t(line.tool)}</b>{after}{line.after && ` ${t(line.after)}`}
      {page.length > 0 && <span data-ink-page> {t("On for the page: {{names}}.", { names: page.join(", ") })}</span>}</p>
    <div className="glass-palette-row">
      {row === "eraser" ? <span className="glass-tool-group">
        <button type="button" data-ink-eraser="bite" aria-pressed={tools.eraser === "bite"} title={t("Rub out part of a stroke")} onClick={() => change(state => eraserWay(state, "bite"))}>{t("Bite")}</button>
        <button type="button" data-ink-eraser="stroke" aria-pressed={tools.eraser === "stroke"} title={t("Rub out whole strokes")} onClick={() => change(state => eraserWay(state, "stroke"))}>{t("Whole stroke")}</button>
      </span> : <>
        {words ? <span className="glass-tool-group">{highlightPresets.map(({ id, hex }) => <button type="button" key={id} className="glass-palette-colour" data-word-colour={id}
          aria-label={t("Highlight: {{colour}}", { colour: presetName(id) })} title={presetName(id)} aria-pressed={tools.highlighter.words === id}
          style={{ "--ink-c": hex } as React.CSSProperties} onClick={() => change(state => wordColour(state, id))} />)}</span> : <>
        <span className="glass-tool-group">{inkColors[row].map(colour => <button type="button" key={colour} className="glass-palette-colour" data-ink-colour={colour}
          aria-label={t("Ink {{color}}", { color: t(inkColourName(colour, dark)) })} title={t(inkColourName(colour, dark))} aria-pressed={tools[row].color === colour}
          style={{ "--ink-c": colour } as React.CSSProperties} onClick={() => change(state => inkColour(state, row, colour))} />)}</span>
        <span className="glass-tool-group">{inkWidths[row].map(width => <button type="button" key={width} data-ink-width={width}
          aria-label={t(row === "pen" ? "Pen width {{width}}" : "Highlighter width {{width}}", { width })} title={t(row === "pen" ? "Pen width {{width}}" : "Highlighter width {{width}}", { width })}
          aria-pressed={tools[row].size === width} onClick={() => change(state => inkWidth(state, row, width))}>
          <span className="glass-palette-tip" style={{ height: `${row === "pen" ? width : width / 2}px` }} /></button>)}</span>
        </>}
        {row === "highlighter" && <span className="glass-tool-group">
          <button type="button" data-ink-way="straight" aria-pressed={tools.highlighter.way === "straight"} title={t("Straight line")} onClick={() => change(state => highlighterWay(state, "straight"))}>{t("Straight", { context: "ink" })}</button>
          <button type="button" data-ink-way="freehand" aria-pressed={tools.highlighter.way === "freehand"} title={t("Freehand: mark any shape")} onClick={() => change(state => highlighterWay(state, "freehand"))}>{t("Freehand")}</button>
          <button type="button" data-ink-way="words" aria-pressed={words} title={t("Along words: colour the words themselves")} onClick={() => change(state => highlighterWay(state, "words"))}>{t("Along words")}</button>
        </span>}
        {(row === "pen" || tools.highlighter.way === "freehand") && <span className="glass-tool-group" role="group" aria-label={t("Smart ink")} data-smart-ink={tools.smart}>
          <span className="glass-tool-name" aria-hidden="true">{t("Smart ink")}</span>
          {smartChoices.map(([smart, name, hint]) => <button type="button" key={smart} data-glass-magic={smart} aria-pressed={tools.smart === smart} title={t(hint)}
            onClick={() => change(state => smartWay(state, smart))}>{t(name)}</button>)}
        </span>}
      </>}
      {ink > 0 && <span className="glass-tool-group" role="group" aria-label={t("Drawn ink")} data-ink-drawn>
        <span className="glass-tool-name" aria-hidden="true">{t("Drawn ink")}</span>
        <button type="button" data-glass-ocr aria-pressed={isOn(tools, "read")} aria-label={t("Read ink")} aria-disabled={!!readSetup || undefined} aria-description={readSetup}
          title={readSetup ? `${t("Read ink")}: ${readSetup}` : t("Read a drawn stroke with the OCR hook")} onClick={() => onMode("read")}><ScanText size={14} aria-hidden="true" /> {t("Read")}</button>
        {board && <button type="button" data-glass-send-ink aria-pressed={isOn(tools, "board")} aria-label={t("Send ink to board")} title={t("Click an ink stroke to put it on this note's board")}
          onClick={() => onMode("board")}><LayoutDashboard size={14} aria-hidden="true" /> {t("To board")}</button>}
        <button type="button" data-glass-merge-ink aria-label={t("Merge ink down")} title={t("Merge the newest ink stroke into the page")} onClick={onMerge}><ArrowDownToLine size={14} aria-hidden="true" /> {t("Merge")}</button>
      </span>}
    </div>
  </div>;
}
