// Git sync for a vault the user already made a repository. One job at a time under the service's
// single-writer lock: commit local glass ops, fetch, merge journals by reader rules, push, retry once.
// isomorphic-git talks HTTP only; tokens come from the OS keychain and never enter files or results.

import nodeFs from "node:fs";
import { lstat, mkdir, readdir, readFile, readlink, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import git from "isomorphic-git";
import httpAdapter from "isomorphic-git/http/node";
import { conflictCopy, conflictName } from "../shared/sync-conflicts.mjs";
import { detectFolderSync } from "./folder-sync.mjs";
import { atomicWrite } from "./store.mjs";
import { tokenError } from "./sync-token.mjs";

const journalPath = /(^|\/)\.omarkie\/.+\.jsonl$/;
// Locks name one machine and one process; committing them makes the other device read-only and
// turns every concurrent sync into a conflict on a file no person can resolve.
const machineLocal = /(^|\/)\.omarkie\/(?:writer|journal)\.lock$/;
const settingsPath = ".omarkie/settings.json";
const running = new Map();

// Node's shared connection pool drops a request after 5 s of silence, which a slow but working server exceeds.
// Kept below the 120 s the command line waits for one sync.
const silenceMs = 60_000;
// Node counts an HTTPS upload that is still moving as silence, so what is sent adds its own time, at 256 kbit/s.
const uploadBytesPerMs = 32;

export function patientHttp(client = httpAdapter, silence = silenceMs) {
  return { request: async request => {
    const upload = Array.isArray(request.body) ? request.body.reduce((total, part) => total + part.length, 0) : 0;
    const response = await client.request({
      ...request,
      // The client never ends a compressed answer that stops midway; a plain one fails with an error.
      headers: { ...request.headers, "accept-encoding": "identity" },
      fetchOptions: { timeout: silence + Math.ceil(upload / uploadBytesPerMs) },
    });
    // isomorphic-git takes that error for the end of the answer: a branch list cut short would pass for an empty remote.
    const parts = [];
    for await (const part of response.body) parts.push(part);
    // Handed on part by part, so a large pack is not held twice.
    return { ...response, body: (function* () { while (parts.length) yield parts.shift(); })() };
  } };
}

const noteFile = /\.(md|markdown|mdown)$/i;

// The remote's version of a note, set beside it for the compare dialog. It waits there for a person, so it is never committed.
function remoteCopy(filepath) {
  const copy = conflictCopy(path.posix.basename(filepath));
  return copy?.app === "omarkie" && copy.origin === "remote" ? copy : null;
}

// The compare dialog reads text notes the file list shows: no hidden folders, no binary content.
function comparable(filepath, entries, contents) {
  return noteFile.test(filepath) && !filepath.split("/").some(part => part.startsWith(".") || part === "node_modules")
    && entries.every(entry => entry.mode !== 0o120000)
    && contents.every(bytes => [0xfffe, 0xfeff].includes(bytes.length > 1 ? bytes.readUInt16BE(0) : 0) || !bytes.includes(0));
}

// [path, head, work, stage] rows worth committing: a lock from this machine never is.
function changedRows(rows) {
  return rows.filter(([filepath, head, work, stage]) => (head !== work || work !== stage) && !machineLocal.test(filepath)
    && !(head === 0 && remoteCopy(filepath)));
}

// Vault identity is one id shared by every device and the sync block is per machine. Two devices
// that opened the vault before their first pull minted different ids, so a whole-file conflict
// here blocks sync forever. Merge by field instead; a different remote or branch still needs a person.
export function settingsUnion(localText, remoteText) {
  let local, remote;
  try { local = JSON.parse(localText); remote = JSON.parse(remoteText); } catch { return null; }
  const object = value => !!value && typeof value === "object" && !Array.isArray(value);
  if (!object(local) || !object(remote)) return null;
  if (local.sync?.remote && remote.sync?.remote && local.sync.remote !== remote.sync.remote) return null;
  if (local.sync?.branch && remote.sync?.branch && local.sync.branch !== remote.sync.branch) return null;
  // The vault was born on the device with the earliest createdAt; a tie breaks on the id, so
  // every device computes the same identity from the same pair of files.
  const elder = (left, right) => {
    const a = Date.parse(left?.createdAt ?? ""), b = Date.parse(right?.createdAt ?? "");
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a < b ? left : right;
    return String(left?.vaultId ?? "") <= String(right?.vaultId ?? "") ? left : right;
  };
  const identity = elder(local, remote), sync = local.sync ?? remote.sync;
  const merged = { ...remote, ...local };
  if (identity.vaultId) merged.vaultId = identity.vaultId;
  if (identity.createdAt) merged.createdAt = identity.createdAt;
  if (identity.mode) merged.mode = identity.mode;
  if (sync !== undefined) merged.sync = sync;
  return `${JSON.stringify(merged, null, 2)}\n`;
}

export function journalUnion(local, remote) {
  const seen = new Set();
  const lines = [];
  for (const text of [local, remote]) {
    for (const line of String(text ?? "").split(/\r?\n/)) {
      if (!line) continue;
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}

function syncError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function classify(error) {
  // The HTTP client gives its own time-out no code.
  if (error?.message === "Request timed out") {
    return syncError("SYNC_TIMEOUT", "The server took too long to answer. It may be slow or offline. Work stays local; try again later.");
  }
  if (!error || !error.code) return error;
  if (String(error.code).startsWith("TOKEN_")) return error;
  if (error.code === "HttpError") {
    if (error.data?.statusCode === 401 || error.data?.statusCode === 403) {
      return syncError("SYNC_AUTH", "Remote refused the token. Save a current token in Sync settings.");
    }
    if (error.data?.statusCode === 404) return syncError("SYNC_REMOTE_NOT_FOUND", "Remote repository was not found.");
    return syncError("SYNC_HTTP", `Remote returned HTTP ${error.data?.statusCode ?? "error"}.`);
  }
  if (["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(error.code)) {
    return syncError("SYNC_OFFLINE", "Remote is unreachable. Work stays local; try again when online.");
  }
  if (/Failed to fetch|network|socket hang up/i.test(error.message ?? "")) {
    return syncError("SYNC_OFFLINE", "Remote is unreachable. Work stays local; try again when online.");
  }
  return error;
}

function safeRemote(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) throw syncError("SYNC_REMOTE_UNSAFE", "Remove the user name or token from the remote URL.");
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw syncError("SYNC_REMOTE_UNSUPPORTED", "Sync needs an HTTPS git remote. Set one in Sync settings.");
    }
    return { url: url.toString(), display: url.toString() };
  } catch (error) {
    // git@host:path is not a URL at all; its parser error says nothing a person can act on.
    if (error.code && error.code !== "ERR_INVALID_URL") throw error;
    throw syncError("SYNC_REMOTE_INVALID", "Use the repository address that starts with https://.");
  }
}

export class GitSync {
  constructor({ root, appData, service = null, store = null, tokenStore, http = patientHttp(), fs = null, now = () => new Date() }) {
    if (!root || !appData || !tokenStore) throw new Error("Git sync needs a vault, app data and a token store.");
    this.root = root;
    this.appData = appData;
    this.service = service;
    this.store = store;
    this.tokens = tokenStore;
    this.http = http;
    this.fs = fs;
    this.now = now;
    this.id = createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 16);
    this.settingsFile = path.join(root, ".omarkie", "settings.json");
    this.stateFile = path.join(appData, "sync-state", `${this.id}.json`);
  }

  async #state() {
    try {
      const value = JSON.parse(await readFile(this.stateFile, "utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  }

  async #saveState(patch) {
    await mkdir(path.dirname(this.stateFile), { recursive: true });
    const temp = `${this.stateFile}.tmp-${process.pid}`;
    await writeFile(temp, `${JSON.stringify({ ...await this.#state(), ...patch }, null, 2)}\n`, "utf8");
    await rename(temp, this.stateFile);
  }

  async #exists(relative) {
    return lstat(path.join(this.root, ...relative.split("/"))).then(() => true, error => {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
      throw error;
    });
  }

  // Written whole or not at all; one an interrupted run already left is used again.
  async #holdCopy(filepath, bytes) {
    const folder = path.posix.dirname(filepath), name = path.posix.basename(filepath);
    const directory = path.join(this.root, ...folder.split("/"));
    for (const entry of await readdir(directory).catch(() => [])) {
      if (remoteCopy(entry)?.base === name && (await readFile(path.join(directory, entry))).equals(bytes)) return path.posix.join(folder, entry);
    }
    for (let offset = 0; ; offset++) {
      const relative = path.posix.join(folder, conflictName(name, "remote", new Date(this.now().getTime() + offset * 1000)));
      if (await this.#exists(relative)) continue;
      await atomicWrite(path.join(this.root, ...relative.split("/")), bytes);
      return relative;
    }
  }

  // Only a choice made in the compare dialog ends a conflict. A copy that merely vanished is written again.
  async chosen(file) {
    const folder = await realpath(path.dirname(file));
    const copy = path.relative(this.root, path.join(folder, path.basename(file))).split(path.sep).join("/");
    await this.#withWrites(async () => {
      const pending = (await this.#state())?.pending ?? {};
      const held = Object.values(pending).find(item => item.copy === copy);
      if (!held) return;
      held.chosen = true;
      await this.#saveState({ pending });
    });
  }

  async #copyFor(filepath, held, bytes) {
    return held && await this.#exists(held.copy) ? held.copy : this.#holdCopy(filepath, bytes);
  }

  async #lastOutcome() {
    const last = (await this.#state())?.last ?? null;
    if (!last?.conflicts?.some(item => item.copy)) return last;
    return this.#withWrites(async () => {
      const pending = (await this.#state())?.pending ?? {};
      const conflicts = [];
      for (const item of last.conflicts) {
        const held = item.copy && pending[item.path];
        if (!held) { conflicts.push(item); continue; }
        if (held.chosen) { conflicts.push({ ...item, settled: true }); continue; }
        const note = await readFile(path.join(this.root, ...item.path.split("/"))).catch(error => { if (error.code === "ENOENT") return null; throw error; });
        if (!note) { conflicts.push({ path: item.path, reason: "deleted locally, changed remotely" }); continue; }
        if ((await git.hashBlob({ object: note })).oid === held.oid) { conflicts.push({ ...item, settled: true }); continue; }
        const copy = await this.#copyFor(item.path, held, await this.#readBlob(held.oid));
        if (copy !== held.copy) { held.copy = copy; await this.#saveState({ pending }); }
        conflicts.push({ ...item, copy, settled: false });
      }
      return { ...last, conflicts };
    });
  }

  async #repo() {
    try {
      const metadata = await lstat(path.join(this.root, ".git"));
      return metadata.isDirectory() || metadata.isFile();
    } catch {
      return false;
    }
  }

  async #atRoot() {
    if (!await this.#repo()) return false;
    try {
      return path.resolve(await git.findRoot({ fs: this.fs ?? nodeFs, filepath: this.root })) === path.resolve(this.root);
    } catch {
      return false;
    }
  }

  async #settings() {
    let text;
    try {
      text = await readFile(this.settingsFile, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw error;
    }
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      throw syncError("SYNC_SETTINGS_INVALID", "Vault settings.json is not valid JSON; fix it before syncing.");
    }
  }

  async #saveSettings(next) {
    await mkdir(path.dirname(this.settingsFile), { recursive: true });
    const temp = `${this.settingsFile}.sync-${process.pid}`;
    await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await rename(temp, this.settingsFile);
  }

  async setRemote(remote, branch = null) {
    if (!remote || typeof remote !== "string") throw syncError("SYNC_REMOTE_INVALID", "Paste the HTTPS remote first.");
    const clean = safeRemote(remote.trim());
    if (branch !== null && !/^[A-Za-z0-9._/-]+$/.test(branch)) throw syncError("SYNC_BRANCH_INVALID", "Branch name is not valid.");
    const settings = await this.#settings();
    settings.sync = { ...(settings.sync ?? {}), remote: clean.url, ...(branch ? { branch } : {}) };
    await this.#saveSettings(settings);
    return { remote: clean.display, branch: branch ?? settings.sync.branch ?? null };
  }

  async saveToken(token, { remember = true } = {}) {
    return this.tokens.saveToken(this.id, token, { sessionOnly: !remember });
  }

  async clearToken() {
    return this.tokens.clearToken(this.id);
  }

  async #remoteInfo() {
    const settings = await this.#settings();
    const configured = settings.sync?.remote ?? null;
    let origin;
    try {
      origin = await git.getConfig({ fs: this.fs ?? nodeFs, dir: this.root, path: "remote.origin.url" });
    } catch {
      origin = null;
    }
    const chosen = configured ?? origin;
    if (!chosen) return { configured: null, origin, branch: settings.sync?.branch ?? null };
    const clean = safeRemote(chosen);
    let branch = settings.sync?.branch ?? null;
    if (!branch) {
      branch = await git.currentBranch({ fs: this.fs ?? nodeFs, dir: this.root, fullname: false }).catch(() => null);
    }
    return { configured: clean, origin, branch: branch || null, settings };
  }

  async status() {
    const repo = await this.#atRoot();
    const folderSync = await detectFolderSync(this.root).catch(() => null);
    if (!repo) return { repo: false, folderSync, hasToken: await this.tokens.hasToken(this.id), keychain: this.tokens.keychain(), changed: 0, last: null };
    const info = await this.#remoteInfo().catch(() => null);
    const changed = await this.#changedCount().catch(() => 0);
    return {
      repo: true,
      folderSync,
      remote: info?.configured?.display ?? null,
      origin: info?.origin ? safeRemoteOrNull(info.origin) : null,
      branch: info?.branch ?? null,
      hasToken: await this.tokens.hasToken(this.id),
      keychain: this.tokens.keychain(),
      changed,
      last: await this.#lastOutcome(),
    };
  }

  async #changedCount() {
    const rows = await git.statusMatrix({ fs: this.fs ?? nodeFs, dir: this.root });
    return changedRows(rows).length;
  }

  async #head() {
    try {
      return await git.resolveRef({ fs: this.fs ?? nodeFs, dir: this.root, ref: "HEAD" });
    } catch {
      return null;
    }
  }

  async #assertWritable() {
    if (!await this.#atRoot()) throw syncError("SYNC_NOT_REPO", "This vault is not a git repository at its root. Set one up in git first.");
    if (this.service?.readOnly) throw syncError("SYNC_READ_ONLY", "This vault is open read-only. Close the other window or wait for it to finish.");
    for (const filepath of [".omarkie/settings.json", ".omarkie/glass", ".omarkie/assets/boards", ".omarkie/notes.jsonl"]) {
      if (await git.isIgnored({ fs: this.fs ?? nodeFs, dir: this.root, filepath })) {
        throw syncError("SYNC_IGNORED", "Git ignores part of .omarkie, so glass ops or boards cannot sync. Remove it from .gitignore first.");
      }
    }
  }

  async #author() {
    const name = await git.getConfig({ fs: this.fs ?? nodeFs, dir: this.root, path: "user.name" }).catch(() => null);
    const email = await git.getConfig({ fs: this.fs ?? nodeFs, dir: this.root, path: "user.email" }).catch(() => null);
    return { name: name || "omarkie", email: email || "omarkie@localhost" };
  }

  async #commitLocal() {
    const rows = await git.statusMatrix({ fs: this.fs ?? nodeFs, dir: this.root });
    const changed = changedRows(rows);
    if (!changed.length) return { committed: false, changed: 0 };
    // `add .` stages files that exist; a note deleted in the vault is staged by `remove`, or the
    // deletion never leaves this machine and every sync commits nothing again.
    for (const [filepath, , work] of changed) {
      if (work === 0) await git.remove({ fs: this.fs ?? nodeFs, dir: this.root, filepath });
      else await git.add({ fs: this.fs ?? nodeFs, dir: this.root, filepath });
    }
    const author = await this.#author();
    const oid = await git.commit({ fs: this.fs ?? nodeFs, dir: this.root, message: "omarkie: sync local glass ops", author });
    return { committed: true, changed: changed.length, oid };
  }

  async #fetch(branch, { shallow = false, single = true } = {}) {
    const info = await this.#remoteInfo();
    if (!info.origin) throw syncError("SYNC_NO_ORIGIN", "This repository has no origin remote. Add one in git, then try again.");
    if (!info.configured) {
      throw syncError("SYNC_REMOTE_UNSUPPORTED", "The repository remote is not HTTPS. Set an HTTPS remote in Sync settings.");
    }
    const token = await this.tokens.readToken(this.id);
    const auth = token ? () => ({ username: "omarkie", password: token }) : undefined;
    try {
      return await git.fetch({
        fs: this.fs ?? nodeFs,
        http: this.http,
        dir: this.root,
        url: info.configured.url,
        remote: "origin",
        // An unborn local branch cannot resolve HEAD, so the first pull asks for every branch.
        ref: branch,
        remoteRef: branch,
        ...(single ? { singleBranch: true } : {}),
        depth: shallow ? 1 : undefined,
        onAuth: auth,
      });
    } catch (error) {
      throw classify(error);
    }
  }

  async #writeRemoteRefs(branch, oid) {
    await git.writeRef({ fs: this.fs ?? nodeFs, dir: this.root, ref: `refs/heads/${branch}`, value: oid, force: true });
    await git.writeRef({ fs: this.fs ?? nodeFs, dir: this.root, ref: `refs/remotes/origin/${branch}`, value: oid, force: true });
  }

  #withWrites(work) {
    const save = () => this.store ? this.store.withWrites(work) : work();
    return this.service ? this.service.withMutations(() => this.service.withWrites(save)) : save();
  }

  async #assertUnchanged(paths, tree) {
    const conflicts = [];
    for (const filepath of paths) {
      const expected = tree.get(filepath);
      const file = path.join(this.root, ...filepath.split("/"));
      let item;
      try { item = await lstat(file); }
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
      let unchanged = !item && !expected;
      if (item && expected) {
        const mode = item.isSymbolicLink() ? 0o120000 : item.isFile() ? (item.mode & 0o111 ? 0o100755 : 0o100644) : 0;
        if (mode === expected.mode) {
          const bytes = item.isSymbolicLink() ? Buffer.from(await readlink(file)) : await readFile(file);
          unchanged = bytes.equals(await this.#readBlob(expected.oid));
        }
      }
      if (!unchanged) conflicts.push({ path: filepath, reason: "changed locally during sync" });
    }
    if (conflicts.length) {
      const error = syncError("SYNC_CONFLICT", "Files changed during sync. Local edits were kept; sync again to merge them.");
      error.conflicts = conflicts;
      throw error;
    }
  }

  // A fast-forward writes only the paths the remote changed. Forcing the whole tree would discard a note saved
  // since the local commit, and would swap this machine's locks for the ones another machine committed.
  async #fastForward(branch, oid) {
    return this.#withWrites(() => this.#applyFastForward(branch, oid));
  }

  async #applyFastForward(branch, oid) {
    const from = await this.#tree(await this.#head()), to = await this.#tree(oid);
    const paths = [...new Set([...from.keys(), ...to.keys()])];
    const filepaths = paths.filter(filepath => !machineLocal.test(filepath) && (from.get(filepath)?.oid !== to.get(filepath)?.oid || from.get(filepath)?.mode !== to.get(filepath)?.mode));
    await this.#assertUnchanged(filepaths, from);
    await this.#writeRemoteRefs(branch, oid);
    await git.checkout({ fs: this.fs ?? nodeFs, dir: this.root, ref: branch, force: true, filepaths });
  }

  async #tree(oid) {
    const map = new Map();
    if (!oid) return map;
    await git.walk({
      fs: this.fs ?? nodeFs,
      dir: this.root,
      trees: [git.TREE({ ref: oid })],
      map: async (filepath, [entry]) => {
        if (!entry) return undefined;
        // TREE entries expose lazy fields in this isomorphic-git release.
        const type = typeof entry.type === "function" ? await entry.type() : entry.type;
        if (type !== "blob") return undefined;
        const oid = typeof entry.oid === "function" ? await entry.oid() : entry.oid;
        const mode = typeof entry.mode === "function" ? await entry.mode() : entry.mode;
        map.set(filepath, { oid, mode });
        return undefined;
      },
    });
    return map;
  }

  async #readBlob(oid) {
    const { blob } = await git.readBlob({ fs: this.fs ?? nodeFs, dir: this.root, oid });
    return Buffer.from(blob);
  }

  // Returns decisions before touching the working tree, so a conflict in a note never half-applies images.
  async #merge(localOid, remoteOid) {
    const bases = await git.findMergeBase({ fs: this.fs ?? nodeFs, dir: this.root, oids: [localOid, remoteOid] }).catch(() => null);
    const baseOid = Array.isArray(bases) ? bases[0] : bases;
    const [base, local, remote] = await Promise.all([this.#tree(baseOid), this.#tree(localOid), this.#tree(remoteOid)]);
    const writes = new Map();
    const deletes = new Set();
    const conflicts = [];
    const journals = [];
    const notes = [];
    const pending = (await this.#state())?.pending ?? {};
    // Paths where this machine's side stands: the remote commit alone does not describe the result.
    let kept = 0;
    const paths = new Set([...base.keys(), ...local.keys(), ...remote.keys()]);
    for (const filepath of paths) {
      if (machineLocal.test(filepath)) continue;
      const b = base.get(filepath);
      const l = local.get(filepath);
      const r = remote.get(filepath);
      const same = (x, y) => x?.oid === y?.oid;
      if (same(l, r)) continue;
      if (!l) {
        if (!b) { writes.set(filepath, await this.#readBlob(r.oid)); continue; }
        if (same(b, r)) { kept += 1; continue; }
        conflicts.push({ path: filepath, reason: "deleted locally, changed remotely" });
        continue;
      }
      if (!r) {
        if (!b) { kept += 1; continue; }
        if (same(b, l)) { deletes.add(filepath); continue; }
        conflicts.push({ path: filepath, reason: "changed locally, deleted remotely" });
        continue;
      }
      if (same(b, l)) { writes.set(filepath, await this.#readBlob(r.oid)); continue; }
      if (same(b, r)) { kept += 1; continue; }
      if (filepath === settingsPath) {
        let localText;
        try { localText = await readFile(path.join(this.root, ...filepath.split("/")), "utf8"); } catch { localText = null; }
        if (localText === null) localText = (await this.#readBlob(l.oid)).toString("utf8");
        const settings = settingsUnion(localText, (await this.#readBlob(r.oid)).toString("utf8"));
        if (settings === null) { conflicts.push({ path: filepath, reason: "changed on both sides", kind: "settings" }); continue; }
        writes.set(filepath, Buffer.from(settings, "utf8"));
        continue;
      }
      if (journalPath.test(filepath)) {
        let localText;
        try { localText = await readFile(path.join(this.root, ...filepath.split("/")), "utf8"); } catch { localText = null; }
        if (localText === null) localText = (await this.#readBlob(l.oid)).toString("utf8");
        const remoteText = (await this.#readBlob(r.oid)).toString("utf8");
        writes.set(filepath, Buffer.from(journalUnion(localText, remoteText), "utf8"));
        journals.push(filepath);
        continue;
      }
      const theirs = await this.#readBlob(r.oid);
      const conflict = { path: filepath, reason: "changed on both sides" };
      conflicts.push(conflict);
      if (!comparable(filepath, [l, r], [await this.#readBlob(l.oid), theirs])) continue;
      // The person already chose against this exact remote version, so what this machine holds is the answer.
      const held = pending[filepath]?.oid === r.oid ? pending[filepath] : null;
      if (held?.chosen) { conflicts.pop(); kept += 1; continue; }
      notes.push({ conflict, oid: r.oid, bytes: theirs, held });
    }
    for (const { conflict, oid, bytes, held } of notes) {
      conflict.copy = await this.#copyFor(conflict.path, held, bytes);
      pending[conflict.path] = { oid, copy: conflict.copy };
      await this.#saveState({ pending });
    }
    if (conflicts.length) return { conflicts, writes: new Map(), deletes: new Set(), journals: [], kept: 0, merged: false };
    await this.#assertUnchanged([...deletes, ...writes.keys()], local);
    for (const filepath of deletes) {
      await unlink(path.join(this.root, ...filepath.split("/"))).catch(error => { if (error.code !== "ENOENT") throw error; });
      await git.remove({ fs: this.fs ?? nodeFs, dir: this.root, filepath });
    }
    for (const [filepath, content] of writes) {
      const target = path.join(this.root, ...filepath.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
      await git.add({ fs: this.fs ?? nodeFs, dir: this.root, filepath });
    }
    return { conflicts: [], writes, deletes, journals, kept, merged: true };
  }

  async #mergeCommit(branch, localOid, remoteOid) {
    return this.#withWrites(() => this.#applyMerge(branch, localOid, remoteOid));
  }

  async #applyMerge(branch, localOid, remoteOid) {
    const merged = await this.#merge(localOid, remoteOid);
    if (merged.conflicts.length) {
      return { state: "conflict", conflicts: merged.conflicts, pulled: 0, journals: [], pushed: false };
    }
    if (!merged.writes.size && !merged.deletes.size && !merged.kept) {
      await this.#applyFastForward(branch, remoteOid);
      return { state: "ok", conflicts: [], pulled: 0, journals: [], pushed: false };
    }
    const author = await this.#author();
    await git.commit({
      fs: this.fs ?? nodeFs,
      dir: this.root,
      message: `omarkie: merge remote glass ops${merged.journals.length ? ` (${merged.journals.length} journal${merged.journals.length === 1 ? "" : "s"})` : ""}`,
      author,
      parent: [localOid, remoteOid],
    });
    return { state: "ok", conflicts: [], pulled: merged.writes.size, journals: merged.journals, pushed: true };
  }

  async #push(branch) {
    const info = await this.#remoteInfo();
    if (!info.origin) throw syncError("SYNC_NO_ORIGIN", "This repository has no origin remote. Add one in git, then try again.");
    if (!info.configured) throw syncError("SYNC_REMOTE_UNSUPPORTED", "The repository remote is not HTTPS. Set an HTTPS remote in Sync settings.");
    const token = await this.tokens.readToken(this.id);
    const auth = token ? () => ({ username: "omarkie", password: token }) : undefined;
    try {
      const result = await git.push({
        fs: this.fs ?? nodeFs,
        http: this.http,
        dir: this.root,
        url: info.configured.url,
        remote: "origin",
        ref: branch,
        onAuth: auth,
      });
      if (result.ok === false) throw syncError("SYNC_PUSH", result.error || "Push was refused.");
      return result;
    } catch (error) {
      throw classify(error);
    }
  }

  async #retryPush(branch) {
    try {
      return await this.#push(branch);
    } catch (error) {
      if (["SYNC_AUTH", "SYNC_OFFLINE", "SYNC_TIMEOUT", "SYNC_REMOTE_NOT_FOUND"].includes(error.code)) throw error;
      const fetched = await this.#fetch(branch);
      if (!fetched?.fetchHead) throw error;
      const local = await this.#head();
      if (local === fetched.fetchHead) {
        return await this.#push(branch);
      }
      const remoteAhead = await git.isDescendent({ fs: this.fs ?? nodeFs, dir: this.root, oid: fetched.fetchHead, ancestor: local }).catch(() => false);
      const merged = await this.#mergeCommit(branch, local, fetched.fetchHead);
      if (merged.state === "conflict") {
        const conflictError = syncError("SYNC_CONFLICT", "The remote changed while sending. Settle the files below, then sync again.");
        conflictError.conflicts = merged.conflicts;
        throw conflictError;
      }
      if (remoteAhead && !merged.pushed) return { ok: true, retried: true };
      return await this.#push(branch);
    }
  }

  // The remote, not a guess, decides the branch: its HEAD symref first, then its only branch.
  async #remoteBranch(preferred) {
    const info = await this.#remoteInfo();
    if (!info.configured) return preferred;
    const token = await this.tokens.readToken(this.id);
    const auth = token ? () => ({ username: "omarkie", password: token }) : undefined;
    let refs;
    try {
      refs = await git.listServerRefs({ http: this.http, url: info.configured.url, symrefs: true, onAuth: auth });
    } catch (error) {
      throw classify(error);
    }
    const heads = refs.filter(ref => typeof ref.ref === "string" && ref.ref.startsWith("refs/heads/")).map(ref => ref.ref.slice("refs/heads/".length));
    if (heads.includes(preferred)) return preferred;
    const head = refs.find(ref => ref.ref === "HEAD")?.symrefTarget?.replace(/^refs\/heads\//u, "");
    if (head && heads.includes(head)) return head;
    return heads.length === 1 ? heads[0] : preferred;
  }

  async #firstPull(branch) {
    const target = await this.#remoteBranch(branch);
    const fetched = await this.#fetch(target, { shallow: true, single: false });
    if (!fetched?.fetchHead) return { pulled: 0, empty: true, branch: target };
    await this.#fastForward(target, fetched.fetchHead);
    const tree = await this.#tree(fetched.fetchHead);
    return { pulled: tree.size, oid: fetched.fetchHead, branch: target };
  }

  async syncNow() {
    const key = this.id;
    if (running.has(key)) throw syncError("SYNC_BUSY", "A sync is already running for this vault.");
    const job = this.#run().catch(async error => {
      const last = await this.#recordFailure(error);
      if (error.code === "SYNC_CONFLICT") return { ...last, journals: [], last };
      throw error;
    }).finally(() => running.delete(key));
    running.set(key, job);
    return job;
  }

  async #run() {
    await this.#assertWritable();
    await this.service?.flushPending?.();
    const info = await this.#remoteInfo();
    if (!info.origin) throw syncError("SYNC_NO_ORIGIN", "This repository has no origin remote. Add one in git, then try again.");
    if (!info.configured) throw syncError("SYNC_REMOTE_UNSUPPORTED", "The repository remote is not HTTPS. Set an HTTPS remote in Sync settings.");
    if (!info.branch) throw syncError("SYNC_NO_BRANCH", "Check out a branch before syncing.");
    let branch = info.branch;
    await this.#withWrites(() => this.#commitLocal());
    const local = await this.#head();
    let result;
    let needsPush = false, firstUpload = false;
    if (!local) {
      const pulled = await this.#firstPull(branch);
      branch = pulled.branch ?? branch;
      result = { state: "ok", conflicts: [], pulled: pulled.pulled, journals: [], message: pulled.empty ? "Remote is empty." : "Pulled the vault." };
    } else {
      const fetched = await this.#fetch(branch);
      const remoteOid = fetched.fetchHead;
      if (!remoteOid) {
        needsPush = true;
        firstUpload = true;
        result = { state: "ok", conflicts: [], pulled: 0, journals: [], message: "Remote is empty." };
      } else if (remoteOid === local) {
        result = { state: "ok", conflicts: [], pulled: 0, journals: [], message: "Already up to date." };
      } else {
        const localContainsRemote = await git.isDescendent({ fs: this.fs ?? nodeFs, dir: this.root, oid: local, ancestor: remoteOid }).catch(() => false);
        const remoteContainsLocal = await git.isDescendent({ fs: this.fs ?? nodeFs, dir: this.root, oid: remoteOid, ancestor: local }).catch(() => false);
        if (remoteContainsLocal) {
          await this.#fastForward(branch, remoteOid);
          const tree = await this.#tree(remoteOid);
          result = { state: "ok", conflicts: [], pulled: tree.size, journals: [], message: "Pulled remote changes." };
        } else if (localContainsRemote) {
          needsPush = true;
          result = { state: "ok", conflicts: [], pulled: 0, journals: [], message: "Pushed local changes." };
        } else {
          result = await this.#mergeCommit(branch, local, remoteOid);
          needsPush = result.state !== "conflict" && result.pushed;
          result.message = result.state === "conflict"
            ? "Some files changed on both devices. Settle each one below, then sync again."
            : `${result.pulled} files merged${result.journals.length ? `, ${result.journals.length} journals unioned` : ""}.`;
        }
      }
    }
    if (needsPush) {
      await this.#retryPush(branch);
      result.pushed = true;
      if (firstUpload) result.message = `Uploaded files: ${(await this.#tree(await this.#head())).size}.`;
    }
    const last = {
      state: result.state,
      at: this.now().toISOString(),
      message: result.message,
      conflicts: result.conflicts ?? [],
      pulled: result.pulled ?? 0,
      journals: result.journals?.length ?? 0,
      pushed: Boolean(result.pushed),
    };
    await this.#saveState(result.state === "ok" ? { last, pending: {} } : { last });
    return {
      state: result.state,
      message: result.message,
      pulled: result.pulled ?? 0,
      journals: result.journals ?? [],
      conflicts: result.conflicts ?? [],
      pushed: Boolean(result.pushed),
      last,
    };
  }

  async #recordFailure(error) {
    if (!await this.#repo()) return;
    const last = {
      state: error?.code === "SYNC_CONFLICT" ? "conflict" : "error",
      at: this.now().toISOString(),
      // Internal error text is never kept as the outcome a person reads.
      message: error?.code && !/^(SYNC|TOKEN)_/.test(error.code) ? "Sync failed." : error?.message ?? "Sync failed.",
      // A failure such as being offline settles nothing: what was waiting stays listed.
      conflicts: error?.conflicts ?? (await this.#state())?.last?.conflicts ?? [],
      pulled: 0,
      journals: 0,
      pushed: false,
    };
    await this.#saveState({ last }).catch(() => {});
    return last;
  }
}

function safeRemoteOrNull(value) {
  try { return safeRemote(value).display; } catch { return null; }
}

// Kept for callers that need the exact token error codes without importing the store.
export { tokenError };
