// Pure move pairing: notes travel by fingerprint, folders by one prefix swap.
// No disk here; electron/glass-sync.mjs supplies fingerprints and applies the plan.

const markdown = /\.(?:md|markdown|mdown)$/i;

export function noteKey(value, caseInsensitive = false) {
  const name = String(value ?? "").normalize("NFC");
  return caseInsensitive ? name.toLowerCase() : name;
}

export function isNotePath(value) {
  return markdown.test(String(value ?? ""));
}

function words(value) {
  return new Set(String(value ?? "").normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

function overlap(left, right) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function sameName(left, right) {
  const a = String(left ?? "").normalize("NFC").toLowerCase();
  const b = String(right ?? "").normalize("NFC").toLowerCase();
  return !!a && a === b;
}

// Exact content wins; an edited note still pairs by name, headings, first lines and size.
export function shapeScore(missing, added) {
  const oldShape = missing?.shape ?? missing?.fingerprint?.shape ?? {};
  const newShape = added?.shape ?? {};
  let score = 0;
  if (sameName(oldShape.fileName, newShape.fileName)) score += 0.35;
  score += 0.25 * overlap(words((oldShape.headings ?? []).join(" ")), words((newShape.headings ?? []).join(" ")));
  score += 0.25 * overlap(words((oldShape.firstLines ?? []).join(" ")), words((newShape.firstLines ?? []).join(" ")));
  const oldSize = Number(missing?.size ?? missing?.fingerprint?.size ?? 0);
  const newSize = Number(added?.size ?? 0);
  if (oldSize > 0 && newSize > 0) score += 0.15 * (1 - Math.abs(oldSize - newSize) / Math.max(oldSize, newSize));
  return Math.min(1, score);
}

function sameContent(missing, added) {
  const hash = missing?.hash ?? missing?.fingerprint?.hash;
  return !!hash && hash === added?.hash;
}

// One added file never makes a folder plan, and without the same content or name the shape score stops at 0.65 (0.8 pairs).
export function mayPair(missing, added) {
  return sameContent(missing, added) || sameName((missing?.shape ?? missing?.fingerprint?.shape)?.fileName, added?.shape?.fileName);
}

function directoryOf(path) {
  const index = String(path).lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function suffixUnder(path, prefix) {
  if (!prefix) return path;
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null;
}

function uniqueBestOf(candidates) {
  if (!candidates.length) return null;
  const sorted = [...candidates].sort((left, right) => right.score - left.score || left.to.localeCompare(right.to));
  if (sorted.length > 1 && sorted[0].score === sorted[1].score) return null;
  return sorted[0];
}

// A folder plan is a prefix swap over every tracked note, so a folder that still holds a note is never one.
function keptDirectories(missing, tracked, caseInsensitive) {
  const gone = new Set(missing.map(note => noteKey(note.path, caseInsensitive)));
  const directories = new Set();
  for (const path of tracked) {
    const key = noteKey(path, caseInsensitive);
    if (gone.has(key)) continue;
    for (let directory = directoryOf(key); directory && !directories.has(directory); directory = directoryOf(directory)) directories.add(directory);
  }
  return directories;
}

function folderCandidates(missing, added, caseInsensitive, kept) {
  const missingByDirectory = new Map();
  for (const note of missing) {
    const directory = directoryOf(note.path);
    if (!directory || directory.startsWith(".") || kept.has(noteKey(directory, caseInsensitive))) continue;
    const list = missingByDirectory.get(directory) ?? [];
    list.push(note);
    missingByDirectory.set(directory, list);
  }
  const addedDirectories = new Set([...added].map(file => directoryOf(file.path)).filter(Boolean));
  const plans = [];
  for (const [oldDirectory, notes] of missingByDirectory) {
    if (notes.length < 2) continue;
    for (const newDirectory of addedDirectories) {
      if (noteKey(newDirectory, caseInsensitive) === noteKey(oldDirectory, caseInsensitive)) continue;
      const suffixOf = new Map(notes.map(note => [noteKey(suffixUnder(note.path, oldDirectory), caseInsensitive), note]));
      const bySuffix = new Map();
      for (const file of added) {
        const suffix = suffixUnder(file.path, newDirectory);
        if (suffix) bySuffix.set(noteKey(suffix, caseInsensitive), file);
      }
      if (bySuffix.size < suffixOf.size) continue;
      const pairs = [];
      let valid = true, exact = 0;
      for (const [suffix, note] of suffixOf) {
        const file = bySuffix.get(suffix);
        if (!file) { valid = false; break; }
        if (sameContent(note, file)) exact += 1;
        else if (shapeScore(note, file) < 0.8) { valid = false; break; }
        pairs.push({ note, file, score: sameContent(note, file) ? 1 : shapeScore(note, file) });
      }
      if (!valid || !pairs.length) continue;
      plans.push({ from: oldDirectory, to: newDirectory, count: pairs.length, exact, score: pairs.length + exact / pairs.length, pairs });
    }
  }
  return plans.sort((left, right) => right.count - left.count || right.exact - left.exact || left.from.localeCompare(right.from));
}

// missing: [{id, path, hash, size, shape}], added: [{path, hash, size, shape}], tracked: the path of every note the vault knows
export function planMoves({ missing = [], added = [], tracked = [], caseInsensitive = false } = {}) {
  const remainingNotes = [...missing];
  const remainingFiles = [...added];
  const folders = [], moves = [];
  const kept = keptDirectories(missing, tracked, caseInsensitive);

  for (;;) {
    const plan = folderCandidates(remainingNotes, remainingFiles, caseInsensitive, kept)[0];
    if (!plan) break;
    folders.push({ from: plan.from, to: plan.to, count: plan.count, exact: plan.exact });
    const usedNotes = new Set(plan.pairs.map(pair => pair.note));
    const usedFiles = new Set(plan.pairs.map(pair => pair.file));
    for (let index = remainingNotes.length - 1; index >= 0; index -= 1) if (usedNotes.has(remainingNotes[index])) remainingNotes.splice(index, 1);
    for (let index = remainingFiles.length - 1; index >= 0; index -= 1) if (usedFiles.has(remainingFiles[index])) remainingFiles.splice(index, 1);
  }

  const missingByHash = new Map();
  for (const note of remainingNotes) {
    const hash = note.hash ?? note.fingerprint?.hash;
    if (!hash) continue;
    const list = missingByHash.get(hash) ?? [];
    list.push(note);
    missingByHash.set(hash, list);
  }
  const byHash = new Map();
  for (const file of remainingFiles) {
    if (!file.hash) continue;
    const list = byHash.get(file.hash) ?? [];
    list.push(file);
    byHash.set(file.hash, list);
  }
  for (let index = remainingNotes.length - 1; index >= 0; index -= 1) {
    const note = remainingNotes[index];
    const hash = note.hash ?? note.fingerprint?.hash;
    const candidates = (byHash.get(hash) ?? []).filter(file => remainingFiles.includes(file));
    if (!candidates.length) continue;
    // Never guess when multiple missing notes with the same hash could claim the same candidate.
    const competingNotes = (missingByHash.get(hash) ?? []).filter(item => remainingNotes.includes(item));
    let match = candidates.length === 1 && competingNotes.length === 1 ? candidates[0] : null;
    if (!match) {
      const best = uniqueBestOf(candidates.map(file => ({ file, to: file.path, score: shapeScore(note, file) })));
      if (best?.score >= 0.8) {
        const rivals = competingNotes.filter(other => other !== note && shapeScore(other, best.file) >= best.score);
        if (!rivals.length) match = best.file;
      }
    }
    if (!match) continue;
    moves.push({ id: note.id, from: note.path, to: match.path, confidence: 1 });
    remainingNotes.splice(index, 1);
    remainingFiles.splice(remainingFiles.indexOf(match), 1);
  }

  for (let index = remainingNotes.length - 1; index >= 0; index -= 1) {
    const note = remainingNotes[index];
    const candidates = remainingFiles.map(file => ({ file, to: file.path, score: shapeScore(note, file) })).filter(item => item.score >= 0.8);
    const best = uniqueBestOf(candidates);
    if (!best) continue;
    const rivals = remainingNotes.filter(other => other !== note && shapeScore(other, best.file) >= best.score);
    if (rivals.length) continue;
    moves.push({ id: note.id, from: note.path, to: best.file.path, confidence: Number(best.score.toFixed(3)) });
    remainingNotes.splice(index, 1);
    remainingFiles.splice(remainingFiles.indexOf(best.file), 1);
  }

  return {
    folders,
    moves,
    lost: remainingNotes.map(note => ({ id: note.id, path: note.path })),
    unmatched: remainingFiles.map(file => file.path),
  };
}
