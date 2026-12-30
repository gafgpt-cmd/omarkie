import { t } from "../i18n";
import { useEffect, useState } from "react";
import { ArrowLeftRight, Trash2 } from "lucide-react";
import { glassAsset } from "../glass/glass-assets";
import type { GlassImage } from "../glass/image-model";
import type { CompareMark } from "../glass/visual-model";
import CompareSlider from "./CompareSlider";

interface Props {
  compare: CompareMark;
  place: { x: number; y: number; width: number; height: number };
  note: string;
  vault?: string | null;
  images: GlassImage[];
  onChange(value: number): void;
  onCommit(value: number): void;
  onSwap(): void;
  onDelete(): void;
}

// A pinned before/after card. Both pictures are local glass assets; nothing leaves the machine.
export default function GlassCompareCard({ compare, place, note, vault, images, onChange, onCommit, onSwap, onDelete }: Props) {
  const left = images.find(image => image.id === compare.left);
  const right = images.find(image => image.id === compare.right);
  const [leftUrl, setLeftUrl] = useState<string | null>(null);
  const [rightUrl, setRightUrl] = useState<string | null>(null);
  const leftId = left?.id, leftDisplay = left?.display;
  const rightId = right?.id, rightDisplay = right?.display;
  useEffect(() => {
    let alive = true;
    if (leftId) void glassAsset(note, leftId, leftDisplay ? "display" : "original", vault).then(url => { if (alive) setLeftUrl(url ?? null); });
    if (rightId) void glassAsset(note, rightId, rightDisplay ? "display" : "original", vault).then(url => { if (alive) setRightUrl(url ?? null); });
    return () => { alive = false; };
  }, [note, vault, leftId, leftDisplay, rightId, rightDisplay]);
  return <div className="glass-compare-card" data-compare-card={compare.id}
    style={{ left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px`, height: `${place.height}px` }}>
    <div className="glass-compare-head">
      <strong>{left?.name ?? "Missing"} / {right?.name ?? "Missing"}</strong>
      <div className="glass-compare-actions">
        <button type="button" data-compare-swap aria-label={t("Swap sides")} title={t("Swap sides")} onClick={onSwap}><ArrowLeftRight size={12} /></button>
        <button type="button" data-compare-delete aria-label={t("Delete compare")} title={t("Delete compare")} onClick={onDelete}><Trash2 size={12} /></button>
      </div>
    </div>
    <CompareSlider left={leftId ? leftUrl : null} right={rightId ? rightUrl : null} leftAlt={left?.name ?? "Before image"} rightAlt={right?.name ?? "After image"}
      value={compare.value} direction={compare.direction} before={compare.before} after={compare.after}
      onChange={onChange} onCommit={onCommit} onSwap={onSwap} onDelete={onDelete} />
  </div>;
}
