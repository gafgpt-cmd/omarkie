import { lstat, readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const goodVaultId = value => typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value) ? value : null;

function within(root, file) {
  const relative = path.relative(root, file);
  return !!relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const posixRelative = (root, file) => path.relative(root, file).split(path.sep).join("/");

async function regularFile(file) {
  try {
    const info = await lstat(file);
    return info.isFile() && !info.isSymbolicLink();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

async function readRootsRegistry(appData) {
  if (!appData) return {};
  try {
    const value = JSON.parse(await readFile(path.join(appData, "glass-vaults", "roots.json"), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT") return {};
    throw error;
  }
}

async function hasExistingStore(dir, appData, roots) {
  const inside = path.join(dir, ".omarkie");
  const insideInfo = await lstat(inside).catch(error => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
  // A symlinked `.omarkie` belongs to this folder's own safety check and must not climb to an ancestor.
  if (insideInfo?.isSymbolicLink()) return true;
  if (insideInfo?.isDirectory() && (await regularFile(path.join(inside, "settings.json")) || await regularFile(path.join(inside, "store.jsonl")))) return true;
  if (!appData) return false;
  if (roots[dir]?.mergedInto) return false;
  const vaultId = goodVaultId(roots[dir]?.vaultId);
  if (!vaultId) return false;
  const away = path.join(appData, "glass-vaults", vaultId);
  return await regularFile(path.join(away, "settings.json")) || await regularFile(path.join(away, "store.jsonl"));
}

async function nearestExistingStore(startDir, appData, roots, broad) {
  for (let dir = startDir; ;) {
    if (await hasExistingStore(dir, appData, roots)) return dir;
    if (broad.has(dir)) break;
    const up = path.dirname(dir);
    if (up === dir || broad.has(up)) break;
    dir = up;
  }
  return null;
}

export async function findExistingAncestorStore(directory, options = {}) {
  if (!directory) return null;
  const startDir = await realpath(directory).catch(() => null);
  if (!startDir) return null;
  const appData = options.appData ?? null;
  const [broad, roots] = await Promise.all([
    broadDirectories(startDir, options.broadFolders ?? []),
    readRootsRegistry(appData),
  ]);
  return nearestExistingStore(startDir, appData, roots, broad);
}

async function broadDirectories(sampleDir, extra = []) {
  const home = os.homedir();
  const candidates = [
    home,
    path.join(home, "Downloads"),
    path.join(home, "Desktop"),
    os.tmpdir(),
    "/tmp",
    path.parse(sampleDir).root,
    ...extra,
  ].filter(Boolean);
  const resolved = await Promise.all(candidates.map(place => realpath(place).catch(() => place)));
  return new Set(resolved);
}

// Resolve a saved note's authoritative layer vault without changing the open Files folder:
// notes inside the open folder keep that folder as their vault; notes outside reuse any
// existing non-broad ancestor store so prior layers stay attached, else use their parent folder.
export async function resolveNoteScope(store, id, options = {}) {
  const record = store.require(id);
  const file = record.path;
  if (!file) return null;
  const document = await realpath(file);
  if (document !== file || !(await lstat(document)).isFile()) {
    throw Object.assign(new Error("Note path is not a regular file."), { code: "UNSAFE_NOTE_PATH" });
  }
  const openFolder = store.folder ? await realpath(store.folder).catch(() => null) : null;
  const appData = options.appData ?? null;
  if (openFolder && within(openFolder, document)) {
    const [broad, roots] = await Promise.all([
      broadDirectories(openFolder, options.broadFolders ?? []),
      readRootsRegistry(appData),
    ]);
    const ancestor = await nearestExistingStore(openFolder, appData, roots, broad);
    if (ancestor && ancestor !== openFolder) {
      return { root: ancestor, note: posixRelative(ancestor, document), inOpenFolder: false, file: document };
    }
    return { root: openFolder, note: posixRelative(openFolder, document), inOpenFolder: true, file: document };
  }
  const parent = path.dirname(document);
  const [broad, roots] = await Promise.all([
    broadDirectories(parent, options.broadFolders ?? []),
    readRootsRegistry(appData),
  ]);
  const ancestor = await nearestExistingStore(parent, appData, roots, broad);
  if (ancestor) {
    return { root: ancestor, note: posixRelative(ancestor, document), inOpenFolder: false, file: document };
  }
  return { root: parent, note: path.basename(document), inOpenFolder: false, file: document };
}

// Authorize a requested Glass/export vault root: only the open folder or an open saved document's
// resolved vault may be accessed from the renderer.
export async function authorizeVaultRoot(store, requestedVault, options = {}) {
  const openRoot = store?.folder ? await realpath(store.folder).catch(() => null) : null;
  const wanted = typeof requestedVault === "string" && requestedVault
    ? await realpath(requestedVault).catch(() => null)
    : null;
  if (requestedVault !== undefined && requestedVault !== null && !wanted) return null;
  if (openRoot && (!wanted || wanted === openRoot)) {
    return { root: openRoot, inOpenFolder: true };
  }
  if (!store?.records) return null;
  for (const record of store.records.values()) {
    if (!record?.path) continue;
    const scope = await resolveNoteScope(store, record.id, options).catch(() => null);
    if (scope && (!wanted || scope.root === wanted)) {
      return { root: scope.root, inOpenFolder: scope.inOpenFolder };
    }
  }
  return null;
}
