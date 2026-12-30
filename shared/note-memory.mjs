import { MISS_STORE, READ_STORE, addRead, readKeys, readMisses } from "./fold-personal.mjs";
import { studyMemory } from "./study-sections.mjs";

export const STRIP_STORE = "omarkie-fold-strip:";
export const BOARD_LAYER_STORE = "omarkie:board-layer:";
export const LIVE_PREVIEW_STORE = "omarkie:live-preview:";

const STUDY_PREFIXES = [READ_STORE, MISS_STORE, STRIP_STORE];

const separator = target => target.startsWith("/") ? "/" : "\\";
const trimTrailing = target => target.length > 1 ? target.replace(/[/\\]+$/, "") : target;
const inside = (base, target) => {
  const clean = trimTrailing(base);
  return target === clean || target.startsWith(clean + separator(clean));
};

function joinNotePath(vault, relative) {
  const sep = separator(vault);
  const base = trimTrailing(vault);
  const parts = relative.split("/").filter(Boolean);
  return parts.length ? `${base}${sep}${parts.join(sep)}` : base;
}

function relativePosix(vault, absolute) {
  const clean = trimTrailing(vault);
  const sep = separator(clean);
  if (!absolute.startsWith(clean + sep)) return null;
  return absolute.slice(clean.length + 1).split(sep).join("/");
}

function parseStudyKey(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === "string" && typeof parsed[1] === "string" && parsed[0] && parsed[1]) {
      return [parsed[0], parsed[1]];
    }
  } catch { /* ignore malformed keys */ }
  return null;
}

function allKeys(storage) {
  const keys = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (typeof key === "string") keys.push(key);
  }
  return keys;
}

function notifyMemoryMoved(studyMoved, boardMoves) {
  if (typeof window === "undefined") return;
  if (studyMoved) window.dispatchEvent(new Event("omarkie:study-progress"));
  for (const detail of boardMoves) {
    window.dispatchEvent(new CustomEvent("omarkie:board-layer", { detail }));
  }
}

/**
 * Re-key per-note localStorage state (Fold read progress, exam misses, strip choice, board-layer
 * toggle, and Live Preview) after a file or folder rename/move without overwriting existing entries.
 */
export function moveNoteMemory(fromPath, toPath, storage = globalThis.localStorage) {
  if (!storage || !fromPath || !toPath || fromPath === toPath) return false;
  const from = trimTrailing(fromPath), to = trimTrailing(toPath);
  if (from === to) return false;
  let studyMoved = false;
  const boardMoves = [];
  let moved = false;

  for (const key of allKeys(storage)) {
    if (key.startsWith(LIVE_PREVIEW_STORE)) {
      const target = key.slice(LIVE_PREVIEW_STORE.length);
      if (!inside(from, target)) continue;
      const nextKey = LIVE_PREVIEW_STORE + to + target.slice(from.length);
      if (nextKey === key || storage.getItem(nextKey) !== null) continue;
      const value = storage.getItem(key);
      if (value === null) continue;
      storage.setItem(nextKey, value);
      storage.removeItem(key);
      moved = true;
      continue;
    }

    if (key.startsWith(BOARD_LAYER_STORE)) {
      const rest = key.slice(BOARD_LAYER_STORE.length);
      const split = rest.indexOf("\0");
      if (split <= 0) continue;
      const vault = rest.slice(0, split), rel = rest.slice(split + 1);
      if (!vault || !rel) continue;
      const abs = joinNotePath(vault, rel);
      if (!inside(from, abs)) continue;
      const nextAbs = to + abs.slice(from.length);
      const nextRel = relativePosix(vault, nextAbs);
      if (!nextRel) continue;
      const nextKey = `${BOARD_LAYER_STORE}${vault}\0${nextRel}`;
      if (nextKey === key || storage.getItem(nextKey) !== null) continue;
      const value = storage.getItem(key);
      if (value === null) continue;
      storage.setItem(nextKey, value);
      storage.removeItem(key);
      boardMoves.push({ vault, note: nextRel });
      moved = true;
      continue;
    }

    const prefix = STUDY_PREFIXES.find(item => key.startsWith(item));
    if (!prefix) continue;
    const pair = parseStudyKey(key.slice(prefix.length));
    if (!pair) continue;
    const [vault, rel] = pair;
    const abs = joinNotePath(vault, rel);
    if (!inside(from, abs)) continue;
    const nextAbs = to + abs.slice(from.length);
    const nextRel = relativePosix(vault, nextAbs);
    if (!nextRel) continue;
    const nextKey = prefix + studyMemory(vault, nextRel);
    if (nextKey === key || storage.getItem(nextKey) !== null) continue;
    const value = storage.getItem(key);
    if (value === null) continue;
    storage.setItem(nextKey, value);
    storage.removeItem(key);
    studyMoved = true;
    moved = true;
  }

  if (moved) notifyMemoryMoved(studyMoved, boardMoves);
  return moved;
}

/**
 * Migrate per-note localStorage entries from a child store vault into a parent vault with its
 * relative prefix, merging read progress and exam misses when the parent already holds entries.
 */
export function migrateVaultMemory(fromVault, toVault, prefix, storage = globalThis.localStorage) {
  if (!storage || !fromVault || !toVault || !prefix || fromVault === toVault) return false;
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
  if (!cleanPrefix) return false;
  let studyMoved = false;
  const boardMoves = [];
  let moved = false;

  for (const key of allKeys(storage)) {
    if (key.startsWith(BOARD_LAYER_STORE)) {
      const rest = key.slice(BOARD_LAYER_STORE.length);
      const split = rest.indexOf("\0");
      if (split <= 0) continue;
      const vault = rest.slice(0, split), rel = rest.slice(split + 1);
      if (vault !== fromVault || !rel) continue;
      const nextRel = `${cleanPrefix}/${rel}`;
      const nextKey = `${BOARD_LAYER_STORE}${toVault}\0${nextRel}`;
      const value = storage.getItem(key);
      if (value === null) continue;
      if (storage.getItem(nextKey) === null) {
        storage.setItem(nextKey, value);
        boardMoves.push({ vault: toVault, note: nextRel });
        moved = true;
      }
      storage.removeItem(key);
      continue;
    }

    const storePrefix = STUDY_PREFIXES.find(item => key.startsWith(item));
    if (!storePrefix) continue;
    const pair = parseStudyKey(key.slice(storePrefix.length));
    if (!pair || pair[0] !== fromVault) continue;
    const nextRel = `${cleanPrefix}/${pair[1]}`;
    const nextKey = storePrefix + studyMemory(toVault, nextRel);
    const raw = storage.getItem(key);
    if (raw === null) continue;

    const existing = storage.getItem(nextKey);
    if (existing === null) {
      storage.setItem(nextKey, raw);
      studyMoved = true;
      moved = true;
    } else if (storePrefix === READ_STORE) {
      const merged = addRead(readKeys(existing), [...readKeys(raw)]);
      if (merged) {
        storage.setItem(nextKey, merged);
        studyMoved = true;
        moved = true;
      }
    } else if (storePrefix === MISS_STORE) {
      const targetMisses = readMisses(existing);
      const sourceMisses = readMisses(raw);
      const known = new Set(targetMisses.map(item => item.id));
      const added = sourceMisses.filter(item => !known.has(item.id));
      if (added.length) {
        storage.setItem(nextKey, JSON.stringify([...targetMisses, ...added]));
        studyMoved = true;
        moved = true;
      }
    }
    storage.removeItem(key);
  }

  if (moved) notifyMemoryMoved(studyMoved, boardMoves);
  return moved;
}

/**
 * True when localStorage holds any per-note study memory for (vault, relativePath).
 */
export function hasNoteMemory(vault, relative, storage = globalThis.localStorage) {
  if (!storage || !vault || !relative) return false;
  const cleanVault = trimTrailing(vault);
  const abs = joinNotePath(cleanVault, relative);
  if (storage.getItem(LIVE_PREVIEW_STORE + abs) !== null) return true;
  if (storage.getItem(`${BOARD_LAYER_STORE}${cleanVault}\0${relative}`) !== null) return true;
  const mem = studyMemory(cleanVault, relative);
  for (const prefix of STUDY_PREFIXES) {
    if (storage.getItem(prefix + mem) !== null) return true;
  }
  return false;
}

/**
 * Non-destructively copy per-note localStorage state from (fromVault, fromRel) to (toVault, toRel).
 * Never removes source entries and never overwrites entries already present at the destination.
 */
export function copyNoteMemory(fromVault, fromRel, toVault, toRel, storage = globalThis.localStorage) {
  if (!storage || !fromVault || !fromRel || !toVault || !toRel) return false;
  const srcVault = trimTrailing(fromVault), dstVault = trimTrailing(toVault);
  if (srcVault === dstVault && fromRel === toRel) return false;
  let studyCopied = false;
  const boardCopied = [];
  let copied = false;

  const srcLive = LIVE_PREVIEW_STORE + joinNotePath(srcVault, fromRel);
  const dstLive = LIVE_PREVIEW_STORE + joinNotePath(dstVault, toRel);
  if (srcLive !== dstLive && storage.getItem(dstLive) === null) {
    const value = storage.getItem(srcLive);
    if (value !== null) {
      storage.setItem(dstLive, value);
      copied = true;
    }
  }

  const srcBoard = `${BOARD_LAYER_STORE}${srcVault}\0${fromRel}`;
  const dstBoard = `${BOARD_LAYER_STORE}${dstVault}\0${toRel}`;
  if (srcBoard !== dstBoard && storage.getItem(dstBoard) === null) {
    const value = storage.getItem(srcBoard);
    if (value !== null) {
      storage.setItem(dstBoard, value);
      boardCopied.push({ vault: dstVault, note: toRel });
      copied = true;
    }
  }

  const srcMem = studyMemory(srcVault, fromRel);
  const dstMem = studyMemory(dstVault, toRel);
  for (const prefix of STUDY_PREFIXES) {
    const srcKey = prefix + srcMem;
    const dstKey = prefix + dstMem;
    if (srcKey === dstKey) continue;
    const raw = storage.getItem(srcKey);
    if (raw === null) continue;
    const existing = storage.getItem(dstKey);
    if (existing === null) {
      storage.setItem(dstKey, raw);
      studyCopied = true;
      copied = true;
    } else if (prefix === READ_STORE) {
      const merged = addRead(readKeys(existing), [...readKeys(raw)]);
      if (merged) {
        storage.setItem(dstKey, merged);
        studyCopied = true;
        copied = true;
      }
    } else if (prefix === MISS_STORE) {
      const targetMisses = readMisses(existing);
      const sourceMisses = readMisses(raw);
      const known = new Set(targetMisses.map(item => item.id));
      const added = sourceMisses.filter(item => !known.has(item.id));
      if (added.length) {
        storage.setItem(dstKey, JSON.stringify([...targetMisses, ...added]));
        studyCopied = true;
        copied = true;
      }
    }
  }

  if (copied) notifyMemoryMoved(studyCopied, boardCopied);
  return copied;
}
