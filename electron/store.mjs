import { conflictCopy, conflictName } from "../shared/sync-conflicts.mjs";
import { syncDraftTitle } from "../shared/new-note.mjs";
import {
  readFile,
  rename,
  mkdir,
  readdir,
  stat,
  realpath,
  lstat,
  unlink,
  open,
} from "node:fs/promises";
import { closeSync, fsyncSync, mkdirSync, openSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { t } from "./i18n.mjs";
import { findInVault, vaultRoot } from "./vault.mjs";

export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
const markdown = /\.(md|markdown|mdown)$/i;
// The folder listing also shows Bases (`.base`), which open as read-only views, never as documents.
const listed = /\.(md|markdown|mdown|base)$/i;
const fileNameOrder = new Intl.Collator("zh-CN", { numeric: true });
const within = (base, file) => {
  const relative = path.relative(base, file);
  return (
    !relative.startsWith(".." + path.sep) &&
    relative !== ".." &&
    !path.isAbsolute(relative)
  );
};
export async function atomicWrite(file, data, beforeCommit) {
  // Write through symlinks; renaming onto the link would detach it from its target.
  file = await realpath(file).catch(error => { if (error.code === "ENOENT") return file; throw error; });
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomUUID()}.tmp`,
  );
  try {
    let mode = 0o600;
    try {
      mode = (await stat(file)).mode & 0o777;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const handle = await open(temporary, "wx", mode);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (beforeCommit) await beforeCommit();
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
// The same commit, finished before it returns: a process killed right after still finds the file.
export function atomicWriteSync(file, data) {
  try { file = realpathSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    let mode = 0o600;
    try { mode = statSync(file).mode & 0o777; } catch (error) { if (error.code !== "ENOENT") throw error; }
    const handle = openSync(temporary, "wx", mode);
    try { writeSync(handle, data); fsyncSync(handle); } finally { closeSync(handle); }
    renameSync(temporary, file);
  } finally {
    try { unlinkSync(temporary); } catch { /* renamed */ }
  }
}
export const encodings = ["utf-8", "utf-16le", "utf-16be", "gb18030", "gbk", "big5", "shift_jis", "windows-1252"];
export function decodeText(bytes, requested) {
  const marker = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? ["utf-8", 3] : bytes[0] === 0xff && bytes[1] === 0xfe ? ["utf-16le", 2] : bytes[0] === 0xfe && bytes[1] === 0xff ? ["utf-16be", 2] : null;
  const encoding = requested || marker?.[0] || "utf-8", bom = marker?.[0] === encoding;
  if (!encodings.includes(encoding)) throw new Error(t("不支持的文本编码。"));
  let text;
  try { text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(marker[1]) : bytes); }
  catch { throw Object.assign(new Error(t("无法按 {{encoding}} 读取文本，请选择文件的实际编码。", { encoding: encoding.toUpperCase() })), { code: "INVALID_ENCODING" }); }
  // Many control bytes mean binary data or a wrong encoding (UTF-16 read as UTF-8 is half NULs);
  // a few stray ones, NUL included (PDF-extraction junk), are kept and reported.
  const controlCharacters = text.match(/[^\P{Cc}\t\n\f\r\x7f-\x9f]/gu)?.length ?? 0, nuls = text.split("\u0000").length - 1;
  if (controlCharacters > Math.max(64, text.length / 100) || (nuls > 1 && nuls * 10 > text.length)) throw Object.assign(new Error(t("文件包含非文本字符。")), { code: "INVALID_ENCODING" });
  return { content: text, bom, encoding, ...(controlCharacters ? { controlCharacters } : {}) };
}
// iconv-lite's codec tables cost startup time; UTF-8 saves need none of them.
let iconv;
const legacyCodec = () => iconv ??= createRequire(import.meta.url)("iconv-lite");
export function encodeText(text, encoding = "utf-8", bom = false) {
  if (!encodings.includes(encoding)) throw new Error(t("不支持的文本编码。"));
  const bytes = encoding === "utf-8" ? Buffer.from(text, "utf8") : legacyCodec().encode(text, encoding);
  const lossless = encoding === "utf-8" ? bytes.toString("utf8") === text : legacyCodec().decode(bytes, encoding, { stripBOM: false }) === text;
  if (!lossless) throw Object.assign(new Error(t("此编码无法无损保存部分字符，请改用 UTF-8。原文件未修改。")), { code: "ENCODING_LOSS" });
  const prefix = bom ? { "utf-8": [0xef, 0xbb, 0xbf], "utf-16le": [0xff, 0xfe], "utf-16be": [0xfe, 0xff] }[encoding] || [] : [];
  const output = Buffer.concat([Buffer.from(prefix), bytes]);
  if (output.length > 20 * 1024 * 1024) throw new Error(t("编码后的文件超过 20 MB。"));
  return output;
}
export class DocumentStore {
  records = new Map();
  fileTokens = new Map();
  // Notes the graph lists beyond the folder listing's limits: they open like listed ones.
  wholeTokens = new Map();
  folder = null;
  // Notes opened on their own in a folder too broad to scan (home, Downloads, a crowded folder): the folder
  // lists only these, and nothing walks it.
  pinned = null;
  queues = new Map();
  writeTail = Promise.resolve();
  persistQueue = Promise.resolve();
  scanQueue = Promise.resolve();
  constructor(dataDir) {
    this.dataDir = dataDir;
  }
  async open(file, reload = false, encoding) {
    const resolved = await realpath(file);
    if (!markdown.test(resolved)) throw new Error(t("请选择 Markdown 文件。"));
    const metadata = await stat(resolved);
    if (!metadata.isFile() || metadata.size > 20 * 1024 * 1024)
      throw new Error(t("文件超过首版支持的 20 MB。"));
    const bytes = await readFile(resolved);
    const existing = [...this.records.values()].find(record => record.path === resolved);
    if (existing && !reload) return { ...existing };
    const decoded = decodeText(bytes, encoding);
    const text = decoded.content;
    const id = existing?.id ?? randomUUID();
    const record = {
      id,
      path: resolved,
      name: path.basename(resolved),
      content: text,
      savedContent: text,
      diskHash: digest(bytes),
      lineEnding: text.includes("\r\n") ? "\r\n" : "\n",
      bom: decoded.bom, encoding: decoded.encoding,
      ...(decoded.controlCharacters ? { controlCharacters: decoded.controlCharacters } : {}),
    };
    this.records.set(id, record);
    return { ...record };
  }
  registerDraft(record) {
    if (
      !record ||
      typeof record.id !== "string" ||
      typeof record.content !== "string" ||
      record.path
    )
      throw new Error(t("草稿格式无效。"));
    const previous = this.records.get(record.id);
    if (previous?.path) throw new Error(t("已保存文件不能转换为草稿。"));
    const result = {
      id: record.id,
      path: null,
      name: typeof record.name === "string" ? record.name : "未命名.md",
      content: record.content,
      savedContent: "",
      diskHash: null,
      lineEnding: "\n",
    };
    this.records.set(result.id, result);
    return result;
  }
  require(id) {
    const record = this.records.get(id);
    if (!record) throw new Error(t("文件已关闭，请重新打开。"));
    return record;
  }
  withWrites(work) {
    const operation = this.writeTail.then(work);
    this.writeTail = operation.catch(() => {});
    return operation;
  }
  async save(id, text, destination, force = false, options = {}) {
    if (typeof text !== "string" || Buffer.byteLength(text) > 20 * 1024 * 1024)
      throw new Error(t("文件内容无效或超过 20 MB。"));
    const prior = this.queues.get(id) ?? Promise.resolve();
    const operation = prior
      .catch(() => {})
      .then(() => this.withWrites(async () => {
        const record = this.require(id);
        const expectedHash = options.expectedHash === undefined ? record.diskHash : options.expectedHash;
        const file = destination ? await realpath(destination).catch(() => path.resolve(destination)) : record.path;
        if (!file) throw new Error(t("请先为草稿选择保存位置。"));
        if (record.path === file && !force) {
          let bytes;
          try {
            bytes = await readFile(file);
          } catch (e) {
            if (e.code !== "ENOENT" && !record.conflict) throw e;
          }
          if (!bytes || digest(bytes) !== expectedHash) {
            const error = new Error(record.conflict ? t("磁盘冲突尚未解决，请另存副本或确认覆盖。") : t("磁盘文件已被其他程序修改，草稿已保留。"));
            error.code = "EXTERNAL_CHANGE";
            throw error;
          }
        }
        const encoding = options.encoding || record.encoding || "utf-8", bom = (options.bom ?? record.bom ?? false) && encoding.startsWith("utf-");
        const written = !record.path && destination ? syncDraftTitle(text, record.name, path.basename(file)) : text;
        const bytes = encodeText(written, encoding, bom);
        await atomicWrite(
          file,
          bytes,
          record.path === file && !force
            ? async () => {
                let current;
                try {
                  current = await readFile(file);
                } catch (e) {
                  if (e.code !== "ENOENT") throw e;
                }
                if (!current || digest(current) !== expectedHash) {
                  const error = new Error(
                    t("磁盘文件在保存过程中发生变化，草稿已保留。"),
                  );
                  error.code = "EXTERNAL_CHANGE";
                  throw error;
                }
              }
            : undefined,
        );
        const updated = {
          ...record, encoding, bom,
          path: await realpath(file),
          name: path.basename(file),
          content: written,
          savedContent: written,
          diskHash: digest(bytes),
        };
        // The record now equals the disk: a conflict flagged at session restore is over.
        delete updated.conflict; delete updated.missing;
        this.records.set(id, updated);
        return { ...updated };
      }));
    this.queues.set(id, operation);
    try {
      return await operation;
    } finally {
      if (this.queues.get(id) === operation) this.queues.delete(id);
    }
  }
  scan(folder, pinned = folder === undefined ? this.pinned : null) {
    // Folder switches and periodic refreshes must commit in request order.
    const operation = this.scanQueue.then(() => this.scanFolder(folder, pinned));
    this.scanQueue = operation.then(() => {}, () => {});
    return operation;
  }
  async scanFolder(folder = this.folder, pinned = null) {
    if (!folder) return { folder: null, files: [], truncated: false, skipped: 0 };
    const root = await realpath(folder);
    const only = pinned ? new Set([...pinned].filter(file => path.dirname(file) === root)) : null;
    let importedVaults = [];
    if (!only && root !== this.folder) {
      const { storeAppData } = await import("./store-home.mjs");
      const appData = storeAppData();
      if (appData) {
        const { importChildStores } = await import("./vault-import.mjs");
        importedVaults = await importChildStores(root, appData).catch(error => {
          console.warn("Child vault import:", error?.message ?? error);
          return [];
        });
      }
    }
    const readingRecoveryWarning = root !== this.folder && await (await import("./reading-store.mjs")).recoverReadingVault(root);
    const { files, tokens, truncated, skipped } = await this.listFolder(root, only, { entries: 1000, depth: 8 });
    // A failed root scan must retain the last usable folder and token grants.
    if (root !== this.folder) this.wholeTokens = new Map();
    this.folder = root;
    this.fileTokens = tokens;
    this.pinned = only;
    return {
      folder: root,
      files,
      truncated,
      skipped,
      readingRecoveryWarning,
      ...only && { pinned: true },
      ...importedVaults.length && { importedVaults },
    };
  }
  // Every note of the open folder, for search, Quick Open, embeds and the graph. The folder listing stays as it is.
  async scanWhole() {
    const root = this.folder;
    if (!root) return { folder: null, files: [], truncated: false, skipped: 0 };
    const { files, tokens, truncated, skipped } = await this.listFolder(root, this.pinned, { entries: 50_000, depth: 32 });
    // The folder changed during the walk: these tokens would open notes outside the one now selected.
    if (this.folder !== root) throw new Error(t("目录已更新，请刷新后重试。"));
    this.wholeTokens = tokens;
    return { folder: root, files, truncated, skipped };
  }
  async listFolder(root, only, limits) {
    const tokens = new Map(), files = [];
    let truncated = false, skipped = 0;
    const canonicalRoot = await realpath(root).catch(() => root);
    // Active ancestor realpaths guard against symlink cycles while allowing non-cyclic link hubs.
    const ancestors = new Set([canonicalRoot]);
    const walk = async (directory, depth, inLink) => {
      let entries;
      try { entries = await readdir(directory, { withFileTypes: true }); }
      catch (error) {
        if (depth === 0) throw error;
        skipped++;
        return;
      }
      entries.sort((a, b) => fileNameOrder.compare(a.name, b.name));
      for (const entry of entries) {
        const file = path.join(directory, entry.name);
        if (
          only && !only.has(file) ||
          entry.name.startsWith(".") ||
          entry.name === "node_modules"
        )
          continue;
        const symlink = entry.isSymbolicLink();
        if (!symlink && !(entry.isDirectory() || entry.isFile() && listed.test(entry.name))) continue;
        let metadata;
        try { metadata = await stat(file); }
        catch (error) {
          // Broken links and kernel symlink loops are skipped intentionally without poisoning vault snapshots as truncated.
          if (!symlink || (error.code !== "ENOENT" && error.code !== "ELOOP")) skipped++;
          continue;
        }
        const isDir = metadata.isDirectory();
        if (!isDir && !metadata.isFile()) continue;
        let target = file;
        if (symlink || inLink) {
          try { target = await realpath(file); }
          catch { skipped++; continue; }
        }
        if (isDir) {
          if (ancestors.has(target)) continue;
        } else if (!listed.test(symlink ? target : entry.name)) {
          continue;
        }
        if (files.length >= limits.entries) {
          truncated = true;
          return;
        }
        const token = digest(file);
        tokens.set(token, file);
        files.push({
          token,
          name: entry.name,
          relative: path.relative(root, file),
          path: file,
          ...(target !== file ? { target } : {}),
          isDirectory: String(isDir),
          modified: String(metadata.mtimeMs / 1000),
          created: String(metadata.birthtimeMs / 1000),
        });
        if (isDir) {
          if (depth < limits.depth) {
            ancestors.add(target);
            try { await walk(file, depth + 1, symlink || inLink); }
            finally { ancestors.delete(target); }
          } else truncated = true;
        }
      }
    };
    await walk(root, 0, false);
    return { files, tokens, truncated, skipped };
  }
  async openToken(token) {
    const file = this.fileTokens.get(token) ?? this.wholeTokens.get(token);
    if (!file) throw new Error(t("目录已更新，请刷新后重试。"));
    return this.open(file);
  }
  async check(id, expectedHash) {
    const record = this.require(id);
    if (!record.path) return null;
    try {
      const bytes = await readFile(record.path);
      const hash = digest(bytes);
      return hash === (expectedHash === undefined ? record.diskHash : expectedHash)
        ? null
        : {
            ...decodeText(bytes, this.hasBOM(bytes) ? undefined : record.encoding),
            diskHash: hash,
          };
    } catch (e) {
      if (e.code === "ENOENT") { const moved = await this.follow(record).catch(() => null); if (moved) return moved; }
      return { missing: e.code === "ENOENT", error: t("磁盘文件暂时无法读取。") };
    }
  }
  hasBOM(bytes) { return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf || bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0xfe && bytes[1] === 0xff; }
  // A sync app renamed or moved the note: the same bytes now sit at one other path inside the vault.
  async follow(record) {
    if (!this.folder || this.pinned || !record.diskHash || !within(this.folder, record.path)) return null;
    let size;
    try { size = encodeText(record.savedContent, record.encoding || "utf-8", !!record.bom && (record.encoding || "utf-8").startsWith("utf-")).length; }
    catch { return null; }
    const { files } = await this.scan(), open = new Set([...this.records.values()].map(item => item.path));
    let found = null;
    for (const file of files) {
      if (file.isDirectory === "true" || file.target || open.has(file.path)) continue;
      try { if ((await stat(file.path)).size !== size || digest(await readFile(file.path)) !== record.diskHash) continue; }
      catch { continue; }
      if (found) return null;
      found = file.path;
    }
    if (!found) return null;
    const updated = { ...this.require(record.id), path: found, name: path.basename(found) };
    this.records.set(record.id, updated);
    return { moved: true, path: updated.path, name: updated.name };
  }
  // Read another version (a conflict copy) without opening it as a document.
  async peek(token) {
    const file = this.fileTokens.get(token);
    if (!file) throw new Error(t("目录已更新，请刷新后重试。"));
    const bytes = await readFile(file);
    if (bytes.length > 20 * 1024 * 1024) throw new Error(t("文件超过首版支持的 20 MB。"));
    return { ...decodeText(bytes), diskHash: digest(bytes), path: file, name: path.basename(file) };
  }
  async writeCopy(file, bytes, origin) {
    const mode = await stat(file).then(info => info.mode & 0o777, () => 0o600), now = Date.now();
    for (let offset = 0; offset < 60; offset++) {
      const target = path.join(path.dirname(file), conflictName(path.basename(file), origin, new Date(now + offset * 1000)));
      let handle;
      try { handle = await open(target, "wx", mode); }
      catch (error) { if (error.code === "EEXIST") continue; throw error; }
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      return target;
    }
    throw new Error(t("目标已存在，未覆盖任何文件。"));
  }
  // Settle a disk conflict without losing either side: the version not kept stays beside the note
  // as a conflict copy, or goes to the Trash when it already was one.
  async resolve(id, request, trash, move) {
    const prior = this.queues.get(id) ?? Promise.resolve();
    const operation = prior.catch(() => {}).then(() => this.withWrites(() => this.resolveNow(id, request ?? {}, trash, move)));
    this.queues.set(id, operation);
    try { return await operation; }
    finally { if (this.queues.get(id) === operation) this.queues.delete(id); }
  }
  async resolveNow(id, request, trash, move) {
    const record = this.require(id), file = record.path, action = request.action;
    if (!file) throw new Error(t("请先为草稿选择保存位置。"));
    const encoding = record.encoding || "utf-8", bom = !!record.bom && encoding.startsWith("utf-");
    const changedAgain = () => Object.assign(new Error(t("The file changed again on disk. Compare the versions once more.")), { code: "EXTERNAL_CHANGE" });
    const settle = (text, bytes) => {
      const updated = { ...record, content: text, savedContent: text, diskHash: digest(bytes), lineEnding: text.includes("\r\n") ? "\r\n" : "\n", conflict: false };
      this.records.set(id, updated);
      return { ...updated };
    };
    if (action === "keep-draft" || action === "keep-disk") {
      if (typeof request.text !== "string" || typeof request.diskHash !== "string") throw new Error(t("草稿内容无效。"));
      const disk = await readFile(file);
      if (digest(disk) !== request.diskHash) throw changedAgain();
      if (action === "keep-disk") {
        const copy = await this.writeCopy(file, encodeText(request.text, encoding, bom), "draft");
        return { record: { ...await this.reload(id), conflict: false }, copy };
      }
      const draft = encodeText(request.text, encoding, bom), copy = await this.writeCopy(file, disk, "disk");
      await atomicWrite(file, draft, async () => { if (digest(await readFile(file)) !== request.diskHash) throw changedAgain(); });
      return { record: settle(request.text, draft), copy };
    }
    if (action === "restore") {
      if (typeof request.text !== "string") throw new Error(t("草稿内容无效。"));
      const bytes = encodeText(request.text, encoding, bom);
      await mkdir(path.dirname(file), { recursive: true });
      let handle;
      try { handle = await open(file, "wx", 0o600); }
      catch (error) { if (error.code === "EEXIST") throw changedAgain(); throw error; }
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      return { record: settle(request.text, bytes) };
    }
    if (action !== "drop-copy" && action !== "use-copy") throw new Error(t("文件操作无效。"));
    const copy = this.fileTokens.get(request.token), info = copy && conflictCopy(path.basename(copy));
    if (!info || path.dirname(copy) !== path.dirname(file) || info.base !== path.basename(file)) throw new Error(t("This conflict copy no longer belongs to the note."));
    if ([...this.records.values()].some(item => item.path === copy)) throw new Error(t("Close the other version's tab first."));
    if (!trash) throw new Error(t("当前宿主未提供废纸篓。"));
    if (action === "drop-copy") { await trash(copy); return { record: { ...record }, removedPath: copy }; }
    let current;
    try { current = await readFile(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (current && digest(current) !== record.diskHash) throw changedAgain();
    if (current) await trash(file);
    await move(copy, file);
    return { record: { ...await this.reload(id), conflict: false }, removedPath: copy };
  }
  acceptDisk(id, content, diskHash, bom = this.require(id).bom, encoding = this.require(id).encoding) {
    const record = this.require(id);
    const updated = {
      ...record,
      content,
      savedContent: content,
      diskHash,
      bom, encoding,
      lineEnding: content.includes("\r\n") ? "\r\n" : "\n",
    };
    delete updated.conflict; delete updated.missing;
    this.records.set(id, updated);
    return updated;
  }
  async reload(id, encoding) {
    const record = this.require(id);
    return this.open(record.path, true, encoding || record.encoding);
  }
  async persist(session) {
    if (!session || !Array.isArray(session.documents))
      throw new Error(t("恢复数据无效。"));
    const documents = session.documents.map((document) => {
      const record = this.require(document.id);
      if (
        typeof document.content !== "string" ||
        Buffer.byteLength(document.content) > 20 * 1024 * 1024
      )
        throw new Error(t("草稿内容无效。"));
      const hasBaseline = typeof document.savedContent === "string" &&
        (document.diskHash === null || typeof document.diskHash === "string");
      return {
        ...record,
        content: document.content,
        savedContent: hasBaseline ? document.savedContent : record.savedContent,
        diskHash: hasBaseline ? document.diskHash : record.diskHash,
      };
    });
    const bytes = JSON.stringify({
      version: 1,
      documents,
      activeId: session.activeId,
      folder: this.folder,
      ...this.pinned && { pinned: [...this.pinned] },
    });
    const operation = this.persistQueue
      .catch(() => {})
      .then(() => atomicWrite(path.join(this.dataDir, "session.json"), bytes));
    this.persistQueue = operation;
    await operation;
  }
  async restore() {
    // The window can reload over a running app while the disk still writes its last save; the file is one save behind until then.
    await this.persistQueue.catch(() => {});
    try {
      const session = JSON.parse(
        await readFile(path.join(this.dataDir, "session.json"), "utf-8"),
      );
      if (session.version !== 1 || !Array.isArray(session.documents))
        return null;
      const documents = [];
      const moved = [];
      let readingRecoveryWarning = false;
      if (session.folder) {
        try {
          const root = await realpath(session.folder);
          // On renderer reload, the active vault is already authorized. The renderer refreshes its file list separately.
          const pinned = Array.isArray(session.pinned) ? await Promise.all(session.pinned.filter(file => typeof file === "string").map(file => realpath(file).catch(() => file))) : null;
          if (root !== this.folder) ({ readingRecoveryWarning } = await this.scan(root, pinned));
        } catch {
          // A stale session folder is ignored; the user can reopen a vault.
        }
      }
      for (const record of session.documents) {
        if (typeof record.id !== "string" || typeof record.content !== "string")
          continue;
        if (record.path) {
          record.path = await realpath(record.path).catch(() => record.path);
          const previousPath = record.path;
          delete record.conflict; delete record.missing;
          this.records.set(record.id, record);
          const changed = await this.check(record.id);
          if (changed?.moved) {
            Object.assign(record, { path: changed.path, name: changed.name });
            if (previousPath && changed.path && previousPath !== changed.path) moved.push({ fromPath: previousPath, toPath: changed.path });
          }
          else if (changed && !changed.error) {
            // A draft equal to the disk text was saved after the last session write (exit between save and
            // session write): clean, not a conflict.
            if (record.content === record.savedContent || record.content === changed.content) {
              record.content = changed.content;
              record.savedContent = changed.content;
              record.diskHash = changed.diskHash;
              record.encoding = changed.encoding; record.bom = changed.bom; record.lineEnding = changed.content.includes("\r\n") ? "\r\n" : "\n";
            } else record.conflict = true;
          } else if (changed?.error) Object.assign(record, { conflict: true, missing: !!changed.missing });
        } else this.registerDraft(record);
        this.records.set(record.id, record);
        documents.push(record);
      }
      return { documents, activeId: session.activeId, folder: this.folder, readingRecoveryWarning, ...(moved.length ? { moved } : {}) };
    } catch (e) {
      if (e.code === "ENOENT") return null;
      const original = await readFile(path.join(this.dataDir, "session.json"));
      await atomicWrite(
        path.join(this.dataDir, `session-backup-${Date.now()}.json`),
        original,
      );
      return {
        documents: [],
        restoreError: t("上次会话未能读取，原始恢复文件已另存为备份。"),
      };
    }
  }
  async asset(id, relative, project = false) {
    const folder = project ? this.folder : undefined, chapter = project ? this.fileTokens.get(id) : undefined;
    if (project && (!chapter || !folder || !markdown.test(chapter))) throw new Error(t("知识库路径无效"));
    const record = project ? { path: chapter } : this.require(id);
    if (typeof relative !== "string") throw new Error(t("图片路径不可用。"));
    const reference = relative.startsWith("file://") ? fileURLToPath(relative) : decodeURIComponent(relative);
    if (!/\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|ogg|mp3|wav|m4a)$/i.test(reference) || reference.includes("\0")) throw new Error(t("图片路径不可用。"));
    const base = await realpath(record.path ? path.dirname(record.path) : this.dataDir);
    let requested = path.resolve(base, reference);
    if (project) {
      const fromRoot = path.relative(folder, requested);
      if (base !== path.dirname(chapter) || /^[\\/]|[:\0]/.test(reference) || fromRoot === ".." || fromRoot.startsWith(".." + path.sep) || path.isAbsolute(fromRoot)) throw new Error(t("知识库路径无效"));
    }
    // Obsidian vaults link attachments by name: look a missing relative reference up in the vault. A draft has no
    // folder of its own (its base is app data), so it looks in the open folder's vault: a note made from a template
    // there shows the pictures its text names.
    const lookupFrom = record.path ? base : this.folder;
    if (!project && lookupFrom && !path.isAbsolute(reference) && await lstat(requested).then(() => false, error => error.code === "ENOENT")) requested = await findInVault(await vaultRoot(lookupFrom, this.folder), reference) || requested;
    if (process.platform === "darwin") { if (requested.startsWith("/var/")) requested = "/private" + requested; else if (requested.startsWith("/tmp/")) requested = "/private" + requested; }
    if (process.platform === "win32") {
      // realpath expands valid 8.3 names (RUNNER~1, PROGRA~1) and normalizes
      // case. Check links explicitly before accepting that normalization.
      let component = path.parse(requested).root;
      for (const part of requested.slice(component.length).split(path.sep).filter(Boolean)) {
        component = path.join(component,part);
        if ((await lstat(component)).isSymbolicLink()) throw new Error(t("图片位于文档目录之外（符号链接）。"));
      }
      requested = await realpath(requested);
    }
    const target = await realpath(requested);
    if (target !== requested) throw new Error(t("图片位于文档目录之外。"));
    const info = await stat(target);
    if (project && !info.isFile()) throw new Error(t("图片路径不可用。"));
    // Audio and video are served by byte range, so a long recording is never read whole.
    if (info.size > 20 * 1024 * 1024 && !/\.(mp4|webm|ogg|mp3|wav|m4a)$/i.test(target))
      throw new Error(t("图片超过 20 MB。"));
    return target;
  }
  async importImage(id, bytes, name, options = {}) {
    const record = this.require(id);
    const data = Buffer.from(bytes);
    if (data.length > 20 * 1024 * 1024 || data.length < 12)
      throw new Error(t("图片大小无效。"));
    const type = data
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "png"
      : data[0] === 255 && data[1] === 216
        ? "jpg"
        : data.subarray(0, 3).toString() === "GIF"
          ? "gif"
          : data.subarray(0, 4).toString() === "RIFF" &&
              data.subarray(8, 12).toString() === "WEBP"
            ? "webp"
            : null;
    if (!type) throw new Error(t("支持 PNG、JPEG、GIF 和 WebP 图片。"));
    const base =
      String(name || "image")
        .replace(/\.[^.]+$/, "")
        .replace(/[^\p{L}\p{N}_-]/gu, "-")
        .slice(0, 60)
        // The cut may land inside an astral letter; half of one cannot be encoded for the reference.
        .replace(/[\uD800-\uDBFF]$/, "") || "image";
    const yaml = /^---\r?\n([\s\S]*?)\r?\n---/.exec(options.source || record.content), configured = /^typora-copy-images-to:\s*(.+)$/m.exec(yaml?.[1] || "")?.[1].trim().replace(/^["']|["']$/g, "");
    if (!record.path) await mkdir(this.dataDir, { recursive: true });
    const parent = record.path ? path.dirname(record.path) : path.join(await realpath(this.dataDir), "DraftAssets", digest(record.id)), assets = path.resolve(parent, (configured || options.imageFolder || ".assets").replaceAll("${filename}", record.name.replace(/\.[^.]+$/, "")));
    const destination = path.join(assets, `${base}-${randomUUID().slice(0, 8)}.${type}`);
    let relative = path.relative(parent, destination).split(path.sep).join("/");
    await mkdir(assets, { recursive: true });
    if (assets !== await realpath(assets))
      throw new Error(t("图片文件夹指向文档目录之外。"));
    await atomicWrite(destination, data);
    if (!record.path) {
      if (process.platform === "win32") return pathToFileURL(destination).href;
      relative = destination;
    }
    if (record.path && options.imagePrefix && !relative.startsWith(".")) relative = "./" + relative;
    return options.imageEscape === false ? relative : relative.split("/").map(segment => encodeURIComponent(segment).replace(/[()]/g, c => "%" + c.charCodeAt(0).toString(16))).join("/");
  }
}
