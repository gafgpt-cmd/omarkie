import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "./store.mjs";

// Omarkie keeps a folder's study and Glass stores in <folder>/.omarkie, or in app data when the
// folder keeps them away: a folder opened only because a loose note sits in it never gets new files.
let appData = null;
const homes = new Map();
const goodVaultId = value => typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value) ? value : null;
const exists = file => lstat(file).then(() => true, error => { if (error.code !== "ENOENT") throw error; return false; });
const registryFile = () => path.join(appData, "glass-vaults", "roots.json");
async function registry() {
  try {
    const value = JSON.parse(await readFile(registryFile(), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) { if (error instanceof SyntaxError || error.code === "ENOENT") return {}; throw error; }
}

export function storeHomesIn(directory) { appData = directory; homes.clear(); }
export const storeAppData = () => appData;
export const storeHome = root => homes.get(root) ?? path.join(root, ".omarkie");

export async function settleHome(root) {
  if (homes.has(root)) return homes.get(root);
  let home = path.join(root, ".omarkie"), found = await exists(home);
  if (appData && !found) {
    const entry = (await registry())[root], vaultId = !entry?.mergedInto && entry?.mode === "outside" && goodVaultId(entry.vaultId);
    const away = vaultId && path.join(appData, "glass-vaults", vaultId);
    if (away && await exists(path.join(away, "settings.json"))) {
      home = await realpath(away);
      found = true;
    }
  }
  // Cache only an existing store home: a first write to an outside note can create the app-data home later.
  if (found) homes.set(root, home);
  return home;
}

export async function childStoreEntries(parentRoot) {
  if (!appData) return [];
  const roots = await registry();
  const canonicalParent = await realpath(parentRoot).catch(() => parentRoot);
  const children = [];
  for (const [childRoot, entry] of Object.entries(roots)) {
    if (!entry || entry.mergedInto) continue;
    const vaultId = goodVaultId(entry.vaultId);
    if (!vaultId) continue;
    const relative = path.relative(canonicalParent, childRoot);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
    const storeDir = path.join(appData, "glass-vaults", vaultId);
    if (!await exists(storeDir)) continue;
    children.push({
      childRoot,
      vaultId,
      storeDir,
      prefix: relative.split(path.sep).join("/"),
    });
  }
  // Import shallower children before deeper ones so parent paths settle deterministically.
  children.sort((left, right) => left.prefix.split("/").length - right.prefix.split("/").length || left.prefix.localeCompare(right.prefix));
  return children;
}

export async function markStoreMerged(childRoot, parentRoot) {
  if (!appData) return;
  const roots = await registry();
  const entry = roots[childRoot];
  if (!entry) return;
  roots[childRoot] = { ...entry, mergedInto: parentRoot, mergedAt: new Date().toISOString() };
  await atomicWrite(registryFile(), `${JSON.stringify(roots, null, 2)}\n`);
  homes.delete(childRoot);
}

// A folder adopted for a loose note: its Glass vault is registered in app data before anything writes,
// so Glass, study sheets and cards all land there. A folder that already has .omarkie keeps it.
export async function keepStoresAway(root) {
  if (!appData || await exists(path.join(root, ".omarkie"))) return settleHome(root);
  const roots = await registry(), vaultId = goodVaultId(roots[root]?.vaultId) || randomUUID();
  const away = path.join(appData, "glass-vaults", vaultId), settings = path.join(away, "settings.json");
  await mkdir(away, { recursive: true, mode: 0o700 });
  const { glassVersion } = await import("../shared/glass-core.mjs");
  if (!await exists(settings))
    await atomicWrite(settings, `${JSON.stringify({ version: glassVersion, vaultId, mode: "outside", createdAt: new Date().toISOString() }, null, 2)}\n`);
  if (roots[root]?.vaultId !== vaultId || roots[root]?.mode !== "outside" || roots[root]?.mergedInto) {
    roots[root] = { vaultId, mode: "outside", updatedAt: new Date().toISOString() };
    await atomicWrite(registryFile(), `${JSON.stringify(roots, null, 2)}\n`);
  }
  homes.delete(root);
  return settleHome(root);
}
