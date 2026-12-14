// Glass layers: five shared shelves every magnet joins by kind.
// Layers are made on first use and exist to be shown, hidden, locked or dimmed; never one per element.

export const glassLayerIds = ["ink", "notes", "media", "cards", "comments"];

export const glassLayerNames = {
  ink: "Ink",
  notes: "Notes & stickers",
  media: "Media",
  cards: "AI cards",
  comments: "Comments",
};

export const glassLayerDefaults = { visible: true, locked: false, opacity: 100 };

// One magnet kind belongs to exactly one layer, decided here for the renderer, storage and omarkie-axi.
const kindLayers = {
  ink: "ink",
  sticky: "notes",
  sticker: "notes",
  arrow: "notes",
  image: "media",
  voice: "media",
  timeline: "media",
  timestamp: "media",
  clip: "notes",
  "extra-page": "notes",
  cutout: "media",
  board: "media",
  card: "cards",
  highlight: "ink",
  cover: "notes",
  link: "media",
  comment: "comments",
};

export function glassLayerOf(kind) {
  return Object.hasOwn(kindLayers, kind) ? kindLayers[kind] : null;
}

// Learning-mode study sheets are content filters, not glass layers; each maps to the layer it draws on,
// so hiding a glass layer also hides the study marks that live there.
export const studySheetLayers = {
  notes: "notes",
  doubts: "notes",
  highlights: "ink",
  images: "media",
  "tutor-answers": "cards",
  proposals: "cards",
  exam: "cards",
  glossary: "cards",
};

export function studySheetLayer(sheet) {
  return Object.hasOwn(studySheetLayers, sheet) ? studySheetLayers[sheet] : "notes";
}

export function validGlassLayer(value) {
  return typeof value === "string" && glassLayerIds.includes(value);
}

// A person can add named layers of their own; they share the journal's layer records under a `user-` id.
const manualPattern = /^user-[A-Za-z0-9_-]{1,32}$/;
export function manualLayerId(value) {
  return typeof value === "string" && manualPattern.test(value);
}

export function validLayerId(value) {
  return validGlassLayer(value) || manualLayerId(value);
}

export function newManualLayerId() {
  return `user-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

// A saved journal keeps one entry per layer field; replay hands it back as a Map of Maps.
export function savedLayerField(saved, layer, name) {
  const holder = saved instanceof Map ? saved.get(layer) : saved?.[layer];
  return (holder instanceof Map ? holder.get(name) : holder?.[name])?.value;
}

const number = value => typeof value === "number" && Number.isFinite(value);

export function layerState(saved, layer) {
  const visible = savedLayerField(saved, layer, "visible");
  const locked = savedLayerField(saved, layer, "locked");
  const opacity = savedLayerField(saved, layer, "opacity");
  return {
    visible: typeof visible === "boolean" ? visible : glassLayerDefaults.visible,
    locked: typeof locked === "boolean" ? locked : glassLayerDefaults.locked,
    opacity: number(opacity) ? Math.min(100, Math.max(0, Math.round(opacity))) : glassLayerDefaults.opacity,
  };
}

function savedLayerIds(saved) {
  if (saved instanceof Map) return [...saved.keys()];
  return saved && typeof saved === "object" ? Object.keys(saved) : [];
}

// Name, stack order and removal ride on the same layer records as the eye, lock and opacity.
export function layerMeta(saved, layer) {
  const name = savedLayerField(saved, layer, "name");
  const order = savedLayerField(saved, layer, "order");
  const auto = glassLayerIds.indexOf(layer);
  return {
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : auto >= 0 ? glassLayerNames[layer] : "",
    order: number(order) ? order : auto >= 0 ? glassLayerIds.length - 1 - auto : 0,
    removed: savedLayerField(saved, layer, "removed") === true,
  };
}

// Manual layers that still exist, top of the stack first (a higher order sits higher).
export function manualLayers(saved) {
  return savedLayerIds(saved).filter(manualLayerId).map(id => ({ id, ...layerMeta(saved, id), ...layerState(saved, id) }))
    .filter(layer => !layer.removed && layer.name).sort((a, b) => b.order - a.order || a.id.localeCompare(b.id));
}

export function layerStates(saved) {
  const states = {};
  for (const layer of glassLayerIds) states[layer] = layerState(saved, layer);
  for (const layer of manualLayers(saved)) states[layer.id] = layerState(saved, layer.id);
  return states;
}

// The whole annotation stack for the panel, top first: automatic shelves and manual layers in one order.
export function layerStack(saved) {
  const auto = glassLayerIds.map(id => ({ id, manual: false, ...layerMeta(saved, id) }));
  const manual = manualLayers(saved).map(({ id, name, order }) => ({ id, manual: true, name, order, removed: false }));
  return [...manual, ...auto].sort((a, b) => b.order - a.order || Number(b.manual) - Number(a.manual));
}

export function layerPatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("A layer change needs an object.");
  const patch = {};
  if (input.visible !== undefined) {
    if (typeof input.visible !== "boolean") throw new Error("Layer visible must be true or false.");
    patch.visible = input.visible;
  }
  if (input.locked !== undefined) {
    if (typeof input.locked !== "boolean") throw new Error("Layer locked must be true or false.");
    patch.locked = input.locked;
  }
  if (input.opacity !== undefined) {
    const value = Number(input.opacity);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("Layer opacity must be a number between 0 and 100.");
    patch.opacity = Math.round(value);
  }
  if (input.name !== undefined) {
    if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 60) throw new Error("Layer name must be 1-60 characters.");
    patch.name = input.name.trim();
  }
  if (input.order !== undefined) {
    const value = Number(input.order);
    if (!Number.isFinite(value) || Math.abs(value) > 1e6) throw new Error("Layer order must be a number.");
    patch.order = value;
  }
  if (input.removed !== undefined) {
    if (typeof input.removed !== "boolean") throw new Error("Layer removed must be true or false.");
    patch.removed = input.removed;
  }
  if (!Object.keys(patch).length) throw new Error("Supply a layer change: visible, locked or opacity.");
  return patch;
}

// A magnet a person moved sits on that manual layer; every other magnet sits on its kind's shelf.
// Ink stays on Ink: strokes share one drawing surface.
// With the saved layers at hand, a magnet whose manual layer was deleted is back on its own shelf.
export function magnetLayerOf(magnet, saved) {
  const kind = magnet?.kind ?? magnet?.fields?.kind;
  const home = glassLayerOf(kind);
  const moved = magnet?.fields?.layer;
  const live = saved === undefined || (!layerMeta(saved, moved).removed && !!layerMeta(saved, moved).name);
  return home && home !== "ink" && manualLayerId(moved) && live ? moved : home;
}

// Counts decide which layers exist for a note: a layer appears when its first magnet lands.
export function layerCounts(magnets, saved) {
  const counts = {};
  for (const layer of glassLayerIds) counts[layer] = 0;
  for (const magnet of magnets ?? []) {
    const layer = magnetLayerOf(magnet, saved);
    if (layer) counts[layer] = (counts[layer] ?? 0) + 1;
  }
  return counts;
}

// Which magnets sit on a manual layer, so the page can show, hide, dim and lock them with it.
export function layerMembers(magnets, saved) {
  const members = {};
  for (const magnet of magnets ?? []) {
    const layer = magnetLayerOf(magnet, saved);
    if (manualLayerId(layer) && typeof magnet?.id === "string") members[magnet.id] = layer;
  }
  return members;
}

// The panel keeps a layer visible while it holds magnets or Learning content, or when a person changed it.
export function layerCreated(layer, state, count, studyCount = 0) {
  if (manualLayerId(layer)) return true;
  if (!validGlassLayer(layer)) return false;
  if (count > 0 || studyCount > 0) return true;
  return state.visible !== glassLayerDefaults.visible || state.locked !== glassLayerDefaults.locked || state.opacity !== glassLayerDefaults.opacity;
}
