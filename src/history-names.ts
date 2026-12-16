// What the History panel calls each step. Names are English catalog keys; the panel translates them.

// A page edit, by the editor's change kind and whether it put text in.
export function textStepName(kind: string, inserted: boolean) {
  if (kind === "paste" || kind === "table-paste") return "Paste";
  if (kind === "cut") return "Cut";
  if (kind === "drop") return "Drop";
  if (kind === "format" || kind === "clear-format" || kind === "block-format") return "Format text";
  if (kind === "table" || kind === "table-create") return "Edit table";
  if (kind === "structure") return "New line";
  if (!inserted || kind === "delete-word") return "Delete text";
  if (kind === "typing" || kind === "composition" || kind === "emoji") return "Type text";
  return "Edit text";
}

const glassAdds: Record<string, string> = {
  card: "Add card", sticky: "Add sticky note", ink: "Draw", arrow: "Add arrow", sticker: "Add sticker", image: "Add image",
  label: "Add label", "sheet-label": "Add label", clip: "Add clipping", "extra-page": "Add page", cutout: "Cut out",
  measure: "Measure", trace: "Trace", compare: "Add comparison", tile: "Add tile", bubble: "Add bubble", comment: "Add comment",
  quote: "Highlight", timeline: "Add timeline", timestamp: "Add timestamp",
};
// A Glass write, by its request: the action and the kind of mark it carries.
export function glassStepName(request: { action?: unknown; fields?: unknown }) {
  const fields = request.fields && typeof request.fields === "object" ? request.fields as Record<string, unknown> : {};
  const kind = typeof fields.kind === "string" ? fields.kind : "";
  switch (request.action) {
    case "add": return glassAdds[kind] ?? (fields.layer === "highlight" ? "Highlight" : "Add mark");
    case "delete": return "Delete mark";
    case "restore": return "Restore mark";
    case "set": return "layer" in fields ? "Move to layer" : "x" in fields || "y" in fields || "anchor" in fields ? "Move mark" : "Edit mark";
    case "layer": return "Change layer";
    case "clear-layer": return "Clear layer";
    case "flatten": return "Flatten";
    case "voice-memo": return "Add voice memo";
    default: return "Glass change";
  }
}

const studyAdds: Record<string, string> = { sheet: "Add sheet", scrap: "Add note", mark: "Highlight", ink: "Draw link", confidence: "Rate confidence" };
const studyDeletes: Record<string, string> = { sheet: "Delete sheet", scrap: "Delete note", mark: "Delete highlight", ink: "Delete link" };
// A Learning mode write: what the item became next to what it was.
export function studyStepName(item: { type: string; deleted?: boolean }, previous?: { type: string; deleted?: boolean }) {
  if (item.deleted && !previous?.deleted) return studyDeletes[item.type] ?? "Delete";
  if (!item.deleted && previous?.deleted) return studyAdds[item.type] ?? "Add";
  return item.type === "confidence" ? "Rate confidence" : item.type === "sheet" ? "Change sheet" : item.type === "mark" ? "Change highlight" : "Edit note";
}

// A Layers panel change, by its patch.
export function layerStepName(patch: { removed?: unknown; name?: unknown; order?: unknown; visible?: unknown; locked?: unknown; opacity?: unknown }, added = false) {
  if (added) return "Add layer";
  if (patch.removed) return "Delete layer";
  if (patch.name !== undefined) return "Rename layer";
  if (patch.order !== undefined) return "Reorder layers";
  if (patch.visible !== undefined) return patch.visible ? "Show layer" : "Hide layer";
  if (patch.locked !== undefined) return patch.locked ? "Lock layer" : "Unlock layer";
  if (patch.opacity !== undefined) return "Layer opacity";
  return "Change layer";
}

// Owners with no named steps: one timed Undo each.
export const ownerNames: Record<string, string> = {
  text: "Edit text", glass: "Glass change", study: "Study change", "cards-made": "Make cards", "cards-accepted": "Accept cards",
  "board-move": "Move on board", "send-study": "Send to board", "send-fold": "Send from Fold", "send-glass": "Send to board",
};
