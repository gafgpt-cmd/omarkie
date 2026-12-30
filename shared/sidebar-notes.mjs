function pathSeparator(value) {
  return value.startsWith("/") ? "/" : "\\";
}

function stripTrailingSeparators(value) {
  const sep = pathSeparator(value);
  let end = value.length;
  while (end > 1 && value[end - 1] === sep) end--;
  return value.slice(0, end);
}

export function folderName(folder) {
  if (!folder) return "";
  const clean = stripTrailingSeparators(folder);
  const sep = pathSeparator(clean);
  const at = clean.lastIndexOf(sep);
  return at >= 0 ? clean.slice(at + 1) || clean : clean;
}

export function parentFolderPath(filePath) {
  if (!filePath) return null;
  const sep = pathSeparator(filePath);
  const clean = stripTrailingSeparators(filePath);
  const at = clean.lastIndexOf(sep);
  if (at < 0) return null;
  return at === 0 ? sep : clean.slice(0, at);
}

// Trailing separator prevents sibling prefix matches such as /study matching /study-2.
export function isPathInsideFolder(folder, filePath) {
  if (!folder || !filePath) return false;
  const sep = pathSeparator(folder);
  const base = stripTrailingSeparators(folder);
  if (base === sep) return filePath.startsWith(sep) && filePath.length > 1;
  return filePath.startsWith(base + sep);
}

// Conflict and missing notes are excluded alongside dirty drafts so Close saved never discards unmerged or unbacked text.
export function isSavedDocument(record) {
  return Boolean(record && record.path) &&
    record.content === record.savedContent &&
    !record.conflict &&
    !record.missing;
}

// Distinct basenames show just their folder name; collisions climb parent segments until unique.
export function folderLabels(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  const partsByPath = new Map(unique.map(folder => {
    const sep = pathSeparator(folder);
    const clean = stripTrailingSeparators(folder);
    const segments = clean.split(sep).filter(Boolean);
    return [folder, segments.length ? segments : [clean]];
  }));
  const depth = new Map(unique.map(folder => [folder, 1]));
  const labelFor = folder => {
    const segments = partsByPath.get(folder);
    const count = Math.min(depth.get(folder), segments.length);
    return segments.slice(-count).join("/");
  };
  let changed = true;
  while (changed) {
    changed = false;
    const byLabel = new Map();
    for (const folder of unique) {
      const label = labelFor(folder);
      byLabel.set(label, [...(byLabel.get(label) ?? []), folder]);
    }
    for (const group of byLabel.values()) {
      if (group.length < 2) continue;
      for (const folder of group) {
        if (depth.get(folder) < partsByPath.get(folder).length) {
          depth.set(folder, depth.get(folder) + 1);
          changed = true;
        }
      }
    }
  }
  return new Map(unique.map(folder => [folder, labelFor(folder)]));
}

// Symlinked folder entries match by canonical `file.target` as well as `file.path`; `treeOpenExtra` holds
// in-folder open notes absent from `files` (for example, past scan limits).
export function partitionSidebarNotes({ folder, files, documents, activeId }) {
  const nonDirFiles = files.filter(file => file.isDirectory !== "true");
  if (!folder) {
    return {
      folderOpen: documents,
      folderUnopened: [],
      treeOpenExtra: [],
      elsewhere: [],
      activeInElsewhere: null,
      unsavedElsewhereCount: 0,
      savedElsewhereIds: [],
    };
  }
  const listedPaths = new Set();
  for (const file of nonDirFiles) {
    listedPaths.add(file.path);
    if (file.target) listedPaths.add(file.target);
  }
  const belongsToFolder = record => Boolean(record.path) && (listedPaths.has(record.path) || isPathInsideFolder(folder, record.path));
  const folderOpen = [];
  const rawElsewhere = [];
  for (const record of documents) {
    if (belongsToFolder(record)) folderOpen.push(record);
    else rawElsewhere.push(record);
  }
  const openPaths = new Set(folderOpen.map(record => record.path).filter(Boolean));
  const folderUnopened = nonDirFiles.filter(file => !openPaths.has(file.target ?? file.path) && !openPaths.has(file.path));
  const treeOpenExtra = folderOpen.filter(record => !listedPaths.has(record.path));
  const parentPaths = rawElsewhere.map(record => parentFolderPath(record.path));
  const labels = folderLabels(parentPaths);
  const elsewhere = rawElsewhere.map((record, index) => ({
    record,
    folderPath: parentPaths[index],
    folderLabel: parentPaths[index] ? labels.get(parentPaths[index]) ?? folderName(parentPaths[index]) : null,
    unsaved: !isSavedDocument(record),
  }));
  const activeInElsewhere = elsewhere.find(item => item.record.id === activeId)?.record ?? null;
  const unsavedElsewhereCount = elsewhere.filter(item => item.unsaved).length;
  const savedElsewhereIds = elsewhere.filter(item => !item.unsaved).map(item => item.record.id);
  return {
    folderOpen,
    folderUnopened,
    treeOpenExtra,
    elsewhere,
    activeInElsewhere,
    unsavedElsewhereCount,
    savedElsewhereIds,
  };
}
