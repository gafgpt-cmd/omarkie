import { useSyncExternalStore } from "react";
import { glassLayerNames, type GlassLayerId } from "../../shared/glass-layers.mjs";
import { readGlassLayers, subscribeGlassLayers } from "../glass/layers";
import { t } from "../i18n";

// "Move to layer" for a note or card: its own Glass layer or any layer a person made. Hidden until one exists.
export default function MoveToLayer({ magnet, home, onMove }: { magnet: string; home: GlassLayerId; onMove(layer: string): void }) {
  const snapshot = useSyncExternalStore(subscribeGlassLayers, readGlassLayers, readGlassLayers);
  const manual = snapshot.stack.filter(entry => entry.manual);
  if (!manual.length) return null;
  const current = snapshot.members[magnet] ?? home;
  return <select className="glass-move-layer" data-move-layer={magnet} value={current} aria-label={t("Move to layer")}
    title={t("Move to layer: put this on one of your layers, or back on its own.")}
    onPointerDown={event => event.stopPropagation()} onChange={event => onMove(event.target.value)}>
    <option value={home}>{t("Own layer: {{layer}}", { layer: t(glassLayerNames[home]) })}</option>
    {manual.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
  </select>;
}
