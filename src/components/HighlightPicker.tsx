import { useState, type CSSProperties } from "react";
import { HexColorPicker } from "react-colorful";
import { highlightPresets, parseHexColour } from "../../shared/highlight-colours.mjs";
import { rememberHighlightSwatch, useHighlightSwatches } from "../highlight-swatches";
import { t } from "../i18n";

/** Saturation square + hue slider + hex field; recent custom colours stay one click away. */
export default function HighlightPicker({ pick, close }: { pick: (colour: `#${string}`) => void; close: () => void }) {
  const recent = useHighlightSwatches();
  const [colour, setColour] = useState<string>(recent[0] ?? highlightPresets[0].hex);
  // The square keeps the last valid colour while the hex field holds a half-typed one.
  const [shown, setShown] = useState(colour);
  const hex = parseHexColour(colour);
  const apply = (value: string | null) => {
    if (!value) return;
    rememberHighlightSwatch(value);
    pick(value as `#${string}`);
  };
  return <div className="highlight-picker" role="dialog" aria-label={t("Custom highlight colour")}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } else if (event.key === "Enter" && hex && event.target instanceof HTMLInputElement) { event.preventDefault(); event.stopPropagation(); apply(hex); } }}>
    <HexColorPicker color={shown} onChange={value => { setColour(value); setShown(value); }} />
    <label className="highlight-picker-hex">{t("Hex")}
      <input type="text" value={colour} maxLength={7} spellCheck={false} autoComplete="off" onChange={event => { setColour(event.target.value); const valid = parseHexColour(event.target.value); if (valid) setShown(valid); }} aria-invalid={!hex || undefined} />
    </label>
    {recent.length > 0 && <div className="highlight-picker-recent" role="group" aria-label={t("Recent colours")}>
      {recent.map(swatch => <button type="button" key={swatch} data-colour={swatch} style={{ "--swatch": swatch } as CSSProperties}
        aria-label={t("Highlight: {{colour}}", { colour: swatch })} title={swatch} onClick={() => apply(swatch)} />)}
    </div>}
    <div className="highlight-picker-actions">
      <button type="button" onClick={close}>{t("Cancel")}</button>
      <button type="button" disabled={!hex} onClick={() => apply(hex)}>{t("Apply")}</button>
    </div>
  </div>;
}
