// Google Drive sync through rclone, an optional tool found on PATH and never bundled; without it nothing here runs.
// rclone keeps the Google login in its own config. Omarkie never reads that config and discards rclone's
// stdout, which prints it. bisync keeps the local copy of a file changed on both sides, puts Drive's copy
// beside it as a conflict copy, and backs up every file it replaces or deletes on either side.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { conflictCopy } from "../shared/sync-conflicts.mjs";
import { journalUnion, settingsUnion } from "./git-sync.mjs";

// --conflict-resolve, --conflict-suffix, --compare and --max-lock arrived in rclone 1.66.
const minimum = [1, 66];
const journalPath = /(^|\/)\.omarkie\/.+\.jsonl$/;
const machineLocal = /(^|\/)\.omarkie\/(?:writer|journal)\.lock$/;
const remoteName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,39}$/;
const authUrl = /http:\/\/(?:127\.0\.0\.1|localhost):\d+\/auth\?state=[A-Za-z0-9_-]+/;
const running = new Map();
// A share of the files, not a count: rclone's own guard. A larger delete waits for "Sync and allow deletes".
const maxDelete = 25;

function driveError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function run(binary, args, { env, onStderr, onSpawn } = {}) {
  return new Promise((resolve, reject) => {
    // stdout stays closed: `rclone config create` prints the new remote there, Google token included.
    const child = spawn(binary, args, { env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    onSpawn?.(child);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => {
      stderr = (stderr + chunk).slice(-200_000);
      onStderr?.(chunk);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stderr }));
  });
}

function readOutput(binary, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(stdout) : reject(driveError("DRIVE_RCLONE", `rclone exited with ${code}.`)));
  });
}

export function driveFolder(value) {
  const folder = String(value ?? "").trim().replace(/\/+$/, "");
  const parts = folder.split("/");
  if (!folder || folder.length > 200 || folder.startsWith("/") || /[:\\\p{Cc}]/u.test(folder) || parts.some(part => !part.trim() || part === "." || part === "..")) {
    throw driveError("DRIVE_FOLDER_INVALID", "Name a Drive folder such as Omarkie/Notes: no colon, backslash, empty part, . or ..");
  }
  return folder;
}

function lastError(stderr) {
  const lines = stderr.split(/\r?\n/).map(line => line.replace(/^\S+ \S+ (?:ERROR|NOTICE)\s*: /, "").trim()).filter(Boolean);
  const line = lines.reverse().find(text => !/^Bisync aborted|^Failed to bisync/.test(text)) ?? "";
  return line.slice(0, 300);
}

function classify({ code, signal, stderr }) {
  if (signal) return driveError("DRIVE_STOPPED", "Drive sync stopped before it finished because the folder closed. Nothing is lost; the next sync picks up where it stopped.");
  if (/Safety abort: too many deletes/i.test(stderr)) {
    return driveError("DRIVE_GUARD", `Drive sync stopped before deleting more than ${maxDelete}% of the files on one side. Nothing was deleted. Check both folders; if the deletes are wanted, choose Sync anyway.`);
  }
  if (/all files were changed/i.test(stderr)) {
    return driveError("DRIVE_GUARD", "Drive sync stopped: every file changed on one side, which is often a copy or clock mistake. Nothing was changed. Check both folders; if the changes are wanted, choose Sync anyway.");
  }
  if (/prior lock file found/i.test(stderr)) return driveError("DRIVE_LOCKED", "Another Drive sync is running for this folder. Try again in a few minutes.");
  if (/invalid_grant|token expired|couldn't fetch token|unauthorized_client|Error 401/i.test(stderr)) {
    return driveError("DRIVE_AUTH", "Google refused the login. Connect the Google account again.");
  }
  if (/no such host|dial tcp|network is unreachable|connection refused|i\/o timeout|TLS handshake timeout|temporary failure in name resolution/i.test(stderr)) {
    return driveError("DRIVE_OFFLINE", "Google Drive is unreachable. Work stays local; try again when online.");
  }
  if (code === 7 || /Must run --resync|cannot find prior Path1 or Path2 listings/i.test(stderr)) {
    return driveError("DRIVE_RESYNC", "Drive sync lost track of the last sync. Run First sync again: it keeps the files of both sides.", { resync: true });
  }
  const detail = lastError(stderr);
  return driveError("DRIVE_FAILED", `Drive sync failed (rclone exit ${code}).${detail ? ` ${detail}` : ""}`);
}

function stamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

export class DriveSync {
  constructor({ root, appData, service = null, store = null, rclone = "rclone", env = process.env, now = () => new Date() }) {
    if (!root || !appData) throw new Error("Drive sync needs a vault and app data.");
    this.root = path.resolve(root);
    this.service = service;
    this.store = store;
    this.rclone = rclone;
    this.env = env;
    this.now = now;
    this.id = createHash("sha256").update(this.root).digest("hex").slice(0, 16);
    const home = path.join(appData, "drive-sync");
    this.configFile = path.join(home, `${this.id}.json`);
    this.workdir = path.join(home, "work", this.id);
    this.backups = path.join(home, "backups", this.id);
    this.tool = null;
    this.connecting = null;
    this.syncing = new Set();
    this.closed = false;
  }

  #track(child) {
    this.syncing.add(child);
    child.on("close", () => this.syncing.delete(child));
    if (this.closed) child.kill("SIGTERM");
  }

  close() {
    this.closed = true;
    this.cancelConnect();
    for (const child of this.syncing) child.kill("SIGTERM");
  }

  async #tool() {
    if (this.tool?.supported) return this.tool;
    try {
      const text = await readOutput(this.rclone, ["version"], this.env);
      const version = /rclone v(\d+)\.(\d+)\.(\d+)/.exec(text);
      const parts = version ? [Number(version[1]), Number(version[2])] : [0, 0];
      this.tool = { installed: true, version: version ? `${version[1]}.${version[2]}.${version[3]}` : null, supported: parts[0] > minimum[0] || (parts[0] === minimum[0] && parts[1] >= minimum[1]) };
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "EACCES" && error.code !== "DRIVE_RCLONE") throw error;
      this.tool = { installed: error.code !== "ENOENT", version: null, supported: false };
    }
    return this.tool;
  }

  async #remotes() {
    const text = await readOutput(this.rclone, ["listremotes", "--long"], this.env);
    return text.split(/\r?\n/).map(line => /^(.+?):\s+(\S+)/.exec(line.trim())).filter(match => match && match[2] === "drive").map(match => match[1]);
  }

  async #config() {
    try { return JSON.parse(await readFile(this.configFile, "utf8")); } catch { return {}; }
  }

  async #saveConfig(config) {
    await mkdir(path.dirname(this.configFile), { recursive: true });
    const temporary = `${this.configFile}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    await rename(temporary, this.configFile);
  }

  async status() {
    const tool = await this.#tool();
    const config = await this.#config();
    return {
      rclone: tool,
      remotes: tool.supported ? await this.#remotes().catch(() => []) : [],
      remote: config.remote ?? null,
      folder: config.folder ?? `Omarkie/${path.basename(this.root).replace(/[:\\\p{Cc}]/gu, "") || "Notes"}`,
      ready: !!config.ready,
      last: config.last ?? null,
      connecting: this.connecting ? { url: this.connecting.url } : null,
      backups: { local: this.backups, drive: config.remote && config.folder ? `${config.folder}-omarkie-backups` : null },
    };
  }

  async configure({ remote, folder }) {
    if (!(await this.#tool()).supported) throw driveError("DRIVE_NO_RCLONE", "Install rclone 1.66 or newer first.");
    const clean = driveFolder(folder);
    if (!(await this.#remotes()).includes(remote)) throw driveError("DRIVE_REMOTE_UNKNOWN", "Choose a Google Drive account that rclone knows.");
    const config = await this.#config();
    const same = config.remote === remote && config.folder === clean;
    await this.#saveConfig({ ...config, remote, folder: clean, ready: same && !!config.ready });
    return this.status();
  }

  // rclone runs its own Google login in the user's browser. Omarkie sees only the local login address.
  async connect({ name }) {
    if (this.connecting) throw driveError("DRIVE_BUSY", "A Google login is already waiting in the browser.");
    if (!(await this.#tool()).supported) throw driveError("DRIVE_NO_RCLONE", "Install rclone 1.66 or newer first.");
    if (!remoteName.test(String(name ?? ""))) throw driveError("DRIVE_NAME_INVALID", "Name the account with letters, digits, dot, dash or underscore.");
    const existing = await readOutput(this.rclone, ["listremotes"], this.env).then(text => text.split(/\r?\n/).map(line => line.trim().replace(/:$/, "")));
    if (existing.includes(name)) throw driveError("DRIVE_NAME_TAKEN", "rclone already has an account with that name. Choose it from the list or pick another name.");
    const attempt = { url: null, child: null, cancelled: false };
    this.connecting = attempt;
    try {
      const result = await run(this.rclone, ["config", "create", name, "drive", "scope=drive"], {
        env: this.env,
        onSpawn: child => { attempt.child = child; },
        onStderr: chunk => { attempt.url ??= authUrl.exec(chunk)?.[0] ?? null; },
      });
      const connected = result.code === 0 && !attempt.cancelled && (await this.#remotes().catch(() => [])).includes(name);
      if (!connected) {
        // Only the entry this attempt made goes; the name was free before it started.
        if ((await readOutput(this.rclone, ["listremotes"], this.env).catch(() => "")).split(/\r?\n/).some(line => line.trim() === `${name}:`)) {
          await run(this.rclone, ["config", "delete", name], { env: this.env }).catch(() => {});
        }
        throw attempt.cancelled ? driveError("DRIVE_CANCELLED", "Google login cancelled.") : driveError("DRIVE_LOGIN_FAILED", "The Google login did not finish. Try Connect again.");
      }
      return this.status();
    } finally {
      this.connecting = null;
    }
  }

  cancelConnect() {
    const attempt = this.connecting;
    if (!attempt) return false;
    attempt.cancelled = true;
    attempt.child?.kill("SIGTERM");
    return true;
  }

  #withWrites(work) {
    const save = () => this.store ? this.store.withWrites(work) : work();
    return this.service ? this.service.withMutations(() => this.service.withWrites(save)) : save();
  }

  // Files of the vault by relative path: size and modification time, without .git.
  async #snapshot() {
    const files = new Map();
    const walk = async folder => {
      for (const entry of await readdir(path.join(this.root, folder), { withFileTypes: true }).catch(() => [])) {
        const relative = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) { if (entry.name !== ".git") await walk(relative); continue; }
        if (!entry.isFile() || machineLocal.test(relative)) continue;
        const info = await lstat(path.join(this.root, relative)).catch(() => null);
        if (info) files.set(relative, `${info.size}:${info.mtimeMs}`);
      }
    };
    await walk("");
    return files;
  }

  #bisync(config, backupStamp, { first, force }) {
    return run(this.rclone, [
      "bisync", this.root, `${config.remote}:${config.folder}`,
      "--workdir", this.workdir,
      "--compare", "size,modtime,checksum",
      "--conflict-resolve", "path1", "--conflict-loser", "num",
      "--conflict-suffix", "omarkie-conflict-{20060102-150405}-local,omarkie-conflict-{20060102-150405}-drive", "--suffix-keep-extension",
      "--backup-dir1", path.join(this.backups, backupStamp),
      "--backup-dir2", `${config.remote}:${config.folder}-omarkie-backups/${backupStamp}`,
      "--max-delete", String(maxDelete),
      "--resilient", "--recover", "--max-lock", "2m",
      "--drive-skip-gdocs",
      "--exclude", ".git/**", "--exclude", ".omarkie/{writer,journal}.lock",
      "--color", "NEVER",
      ...first ? ["--resync", "--resync-mode", "newer"] : [],
      ...force ? ["--force"] : [],
    ], { env: this.env, onSpawn: child => this.#track(child) });
  }

  // Journals and vault settings merge by the same rules as git sync; Drive's copy then goes to the backups.
  async #mergeMachineFiles(copies, backupStamp) {
    let merged = 0;
    for (const copyPath of copies) {
      const copy = conflictCopy(path.posix.basename(copyPath));
      const basePath = path.posix.join(path.posix.dirname(copyPath), copy.base);
      const journal = journalPath.test(basePath);
      if (!journal && basePath !== ".omarkie/settings.json") continue;
      const [local, remote] = await Promise.all([readFile(path.join(this.root, basePath), "utf8"), readFile(path.join(this.root, copyPath), "utf8")]);
      const text = journal ? journalUnion(local, remote) : settingsUnion(local, remote);
      if (text === null) continue;
      await writeFile(path.join(this.root, basePath), text, "utf8");
      const backup = path.join(this.backups, backupStamp, "merged", copyPath);
      await mkdir(path.dirname(backup), { recursive: true });
      await rename(path.join(this.root, copyPath), backup);
      merged += 1;
    }
    return merged;
  }

  async syncNow({ first = false, force = false } = {}) {
    if (running.has(this.id)) throw driveError("DRIVE_BUSY", "A Drive sync is already running for this folder.");
    const job = this.#run({ first: !!first, force: !!force }).catch(async error => {
      // A refusal before rclone runs changes nothing and leaves no record.
      if (["DRIVE_NO_RCLONE", "DRIVE_NOT_SET", "DRIVE_FIRST", "DRIVE_READ_ONLY"].includes(error.code)) throw error;
      const config = await this.#config();
      const last = { state: error.code === "DRIVE_GUARD" ? "guard" : "error", at: this.now().toISOString(), message: error.code && !String(error.code).startsWith("DRIVE_") ? "Sync failed." : error.message, conflicts: [] };
      await this.#saveConfig({ ...config, ...(error.resync ? { ready: false } : {}), last }).catch(() => {});
      throw error;
    }).finally(() => running.delete(this.id));
    running.set(this.id, job);
    return job;
  }

  async #run({ first, force }) {
    if (!(await this.#tool()).supported) throw driveError("DRIVE_NO_RCLONE", "Install rclone 1.66 or newer first.");
    const config = await this.#config();
    if (!config.remote || !config.folder) throw driveError("DRIVE_NOT_SET", "Choose a Google account and a Drive folder first.");
    if (!config.ready && !first) throw driveError("DRIVE_FIRST", "Run First sync to join this folder with the Drive folder.");
    if (this.service?.readOnly) throw driveError("DRIVE_READ_ONLY", "This vault is open read-only. Close the other window or wait for it to finish.");
    await this.service?.flushPending?.();
    const target = `${config.remote}:${config.folder}`, backupStamp = stamp(this.now());
    await mkdir(this.workdir, { recursive: true });
    const outcome = await this.#withWrites(async () => {
      const before = await this.#snapshot();
      if (first) {
        const made = await run(this.rclone, ["mkdir", target, "--color", "NEVER"], { env: this.env, onSpawn: child => this.#track(child) });
        if (made.code !== 0) throw classify(made);
      }
      let result = await this.#bisync(config, backupStamp, { first, force });
      if (result.code !== 0) throw classify(result);
      let after = await this.#snapshot();
      const copies = [...after.keys()].filter(file => !before.has(file) && /^(?:local|drive)\d*$/.test(conflictCopy(path.posix.basename(file))?.origin ?? ""));
      const merged = await this.#mergeMachineFiles(copies, backupStamp);
      if (merged) {
        // The only deletes in this pass are the copies just merged and backed up; a small vault must not trip the guard on them.
        result = await this.#bisync(config, backupStamp, { first: false, force: true });
        if (result.code !== 0) throw classify(result);
        after = await this.#snapshot();
      }
      const changed = new Set([...before.keys(), ...after.keys()].filter(file => before.get(file) !== after.get(file)));
      const conflicts = copies.filter(file => after.has(file)).map(file => ({
        path: path.posix.join(path.posix.dirname(file), conflictCopy(path.posix.basename(file)).base),
        reason: `changed here and on Drive; Drive's version is ${path.posix.basename(file)}`,
      }));
      return { pulled: changed.size, merged, conflicts };
    });
    const last = {
      state: outcome.conflicts.length ? "conflict" : "ok",
      at: this.now().toISOString(),
      message: outcome.conflicts.length ? "Synced with Google Drive. Some notes changed on both sides; both versions are kept." : first ? "Joined this folder with Google Drive." : "Synced with Google Drive.",
      conflicts: outcome.conflicts,
      pulled: outcome.pulled,
    };
    await this.#saveConfig({ ...config, ready: true, last });
    return { state: last.state, message: last.message, pulled: outcome.pulled, merged: outcome.merged, conflicts: outcome.conflicts, last };
  }
}
