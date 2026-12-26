import { lazy, Suspense, useState, type CSSProperties } from "react";
import { Palette } from "lucide-react";
import { highlightPresets, type HighlightColour, type HighlightPresetId } from "../../shared/highlight-colours.mjs";
import { t } from "../i18n";
import "./highlight-swatches.css";

// The picker and its library load on first open only.
const HighlightPicker = lazy(() => import("./HighlightPicker"));

export function presetName(id: HighlightPresetId) {
  return ({ yellow: t("yellow"), blue: t("blue"), pink: t("pink"), green: t("green"), orange: t("orange"), purple: t("purple"), red: t("red"), gray: t("gray") })[id];
}

/** Eight presets one click away, then a custom colour picker. `fold` is the round pick bubble; `study` is the selection bar with number keys. */
export function HighlightSwatches({ look, pick, disabled, active, hint }: {
  look: "fold" | "study"; pick: (colour: HighlightColour) => void; disabled?: boolean; active?: boolean; hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const fold = look === "fold";
  const custom = t("Custom highlight colour");
  return <>
    {highlightPresets.map((preset, index) => {
      const label = t("Highlight: {{colour}}", { colour: presetName(preset.id) });
      const style = { [fold ? "--fold-mark" : "--study-colour"]: preset.hex } as CSSProperties;
      return <button type="button" key={preset.id} className={fold ? "fold-swatch" : undefined} data-colour={preset.id} style={style} disabled={disabled}
        data-layer-action={active || undefined} aria-label={label} title={fold ? `${label}${hint ?? ""}` : `${label} (${index + 1})`} onClick={() => pick(preset.id)}>
        {!fold && <><span className="study-swatch" /><kbd className="layers-key" aria-hidden="true">{index + 1}</kbd></>}
      </button>;
    })}
    <span className="highlight-custom">
      <button type="button" className={fold ? "fold-swatch highlight-custom-open" : "highlight-custom-open"} disabled={disabled} aria-label={custom} title={custom}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}><Palette size={14} aria-hidden="true" /></button>
      {open && <Suspense fallback={null}><HighlightPicker close={() => setOpen(false)} pick={colour => { setOpen(false); pick(colour); }} /></Suspense>}
    </span>
  </>;
}
