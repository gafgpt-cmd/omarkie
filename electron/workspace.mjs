import { readFile, realpath, stat, mkdir, copyFile, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { newNote } from "../shared/new-note.mjs";
import { newBase } from "../shared/base-edit.mjs";
import { moveExclusive } from "./move-exclusive.mjs";
import vm from "node:vm";
import { atomicWrite, encodeText, decodeText } from "./store.mjs";
import { t } from "./i18n.mjs";
// Regex matching runs under a time budget so a catastrophic user pattern cannot freeze the main process.
const scan = new vm.Script("(() => { const found = []; outer: for (let line = 0; line < lines.length; line++) for (const match of lines[line].matchAll(expression)) { found.push([line, match.index, match[0].length]); if (found.length >= limit) break outer; } return found; })()");
const under = (base, file) => file === base || file.startsWith(base + path.sep);
// A note the folder list cannot show looks deleted: a new, renamed or copied note always keeps a listed extension.
async function noteName(name, source) {
  const family = source && [/\.(md|markdown|mdown)$/i, /\.base$/i].find(pattern => pattern.test(source));
  if (source && (!family || !(await stat(source)).isFile())) return name;
  return (family || /\.(md|markdown|mdown)$/i).test(name) ? name : name + (source ? path.extname(source) : ".md");
}
export class Workspace {
  constructor(directory) { this.directory = directory; this.undo = null; this.writes = Promise.resolve(); }
  // The recent list is bookkeeping: opening a file never waits on its fsync, but a read waits for queued writes.
  async recent() { await this.writes; return this.read(); }
  async read() {
    let value;
    try { value = JSON.parse(await readFile(path.join(this.directory, "recent.json"), "utf8")); }
    catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return []; throw error; }
    return Array.isArray(value) ? value.filter(item => item && typeof item.path === "string") : [];
  }
  update(change) {
    const run = this.writes.then(async () => {
      const items = await change(await this.read());
      await atomicWrite(path.join(this.directory, "recent.json"), JSON.stringify([...items.filter(item => item.pinned), ...items.filter(item => !item.pinned).slice(0, 50)]));
      return items;
    });
    this.writes = run.catch(() => {});
    return run;
  }
  remember(file, folder = false) { return this.update(async items => { const target = await realpath(file), pinned = items.find(item => item.path === target)?.pinned || false; return [{ path: target, name: path.basename(target), folder, pinned }, ...items.filter(item => item.path !== target)]; }); }
  recentAction(action, file) { return this.update(items => { if (action === "clear") return items.filter(item => item.pinned); if (action === "remove") return items.filter(item => item.path !== file); if (action === "pin") return items.map(item => item.path === file && item.folder ? { ...item, pinned: !item.pinned } : item); throw new Error(t("最近项目操作无效。")); }); }
  async authorize(file, store, directory = false) { const target = path.resolve(file), canonical = await realpath(target); if (canonical !== target || !(store.folder && under(store.folder, target) || !directory && [...store.records.values()].some(record => record.path === target))) throw new Error(t("请先打开目标文件夹，文件操作不支持符号链接。")); return target; }
  async execute(operation, store, trash, move = moveExclusive) {
    const action = operation.action;
    if (action === "undo") { if (this.undo?.trashed) throw new Error(t("A file in the trash is restored from the system trash.")); if (!this.undo) throw new Error(t("没有可撤销的文件操作。")); const { from, to } = this.undo; await this.absent(to); await move(from, to); this.undo = null; return { fromPath: from, toPath: to }; }
    const source = await this.authorize(operation.path || store.folder || "", store, ["new-file", "new-folder", "new-base"].includes(action));
    if (source === store.folder && ["rename", "move", "trash"].includes(action)) throw new Error(t("不能移动或删除根文件夹。"));
    if (action === "trash") { if (!trash) throw new Error(t("当前宿主未提供废纸篓。")); await trash(source); this.undo = { trashed: true }; return { removedPath: source }; }
    let destination;
    if (action === "move") destination = path.join(await this.authorize(operation.target, store, true), path.basename(source));
    else { let name = operation.name; if (name && ["new-file", "rename", "duplicate"].includes(action)) name = await noteName(name, action === "new-file" ? null : source); if (name && action === "new-base" && !/\.base$/i.test(name)) name += ".base"; if (!name || name.startsWith(".") || /[/\\:\0]/.test(name) || Buffer.byteLength(name) > 240) throw new Error(t("文件名称无效。")); destination = path.join(["new-file", "new-folder", "new-base"].includes(action) ? source : path.dirname(source), name); }
    await this.absent(destination); if (under(source, destination) && !["new-file", "new-folder", "new-base"].includes(action)) throw new Error(t("目标位于自身内部。"));
    if (action === "new-folder") await mkdir(destination);
    else if (action === "new-file") { const handle = await open(destination, "wx", 0o600); try { await handle.writeFile(newNote(path.basename(destination)), "utf8"); } finally { await handle.close(); } }
    else if (action === "new-base") await writeFile(destination, newBase(path.relative(store.folder, source).split(path.sep).join("/"), t("Table")), { flag: "wx", mode: 0o600 });
    else if (action === "duplicate") { const record = [...store.records.values()].find(item => item.path === source), bytes = record && encodeText(record.content, record.encoding, record.bom); await copyFile(source, destination, 1); if (bytes) await atomicWrite(destination, bytes); }
    else if (["move", "rename"].includes(action)) { await move(source, destination); this.undo = { from: destination, to: source, folder: store.folder }; return { fromPath: source, toPath: destination }; }
    else throw new Error(t("文件操作无效。"));
    return { newPath: destination };
  }
  async absent(file) { try { await stat(file); } catch (error) { if (error.code === "ENOENT") return; throw error; } throw new Error(t("目标已存在，未覆盖任何文件。")); }
  apply(change, store) { for (const [id, record] of store.records) { if (change.removedPath && record.path && under(change.removedPath, record.path)) store.records.delete(id); else if (change.fromPath && record.path && under(change.fromPath, record.path)) { record.path = change.toPath + record.path.slice(change.fromPath.length); record.name = path.basename(record.path); } } }
  async search(files, query, options) {
    if (!query || query.length > 1000) return { matches: [], skipped: 0, truncated: false };
    const expression = new RegExp(options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options.caseSensitive ? "g" : "gi");
    const matches = [], deadline = Date.now() + (options.timeout ?? 5000), context = vm.createContext({ expression }), seen = new Set(); let skipped = 0, total = 0;
    for (const file of files) {
      if (Date.now() >= deadline) return { matches, skipped, truncated: true, timedOut: true };
      if (file.isDirectory === "true") continue;
      const canonical = file.target ?? file.path;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      let lines, found;
      try { const size = (await stat(file.path)).size; if (size > 8 * 1024 * 1024 || total + size > 512 * 1024 * 1024) { skipped++; continue; } total += size; lines = decodeText(await readFile(file.path), options.encodings?.[canonical] ?? options.encodings?.[file.path]).content.split(/\r?\n/); } catch { skipped++; continue; }
      try {
        if (options.regex) { Object.assign(context, { lines, limit: 501 - matches.length }); found = scan.runInContext(context, { timeout: Math.max(1, deadline - Date.now()) }); }
        else {
          found = [];
          outer: for (let line = 0; line < lines.length; line++) {
            for (const match of lines[line].matchAll(expression)) { found.push([line, match.index, match[0].length]); if (found.length >= 501 - matches.length) break outer; }
            if (line % 2048 === 0) { await new Promise(resolve => setImmediate(resolve)); if (Date.now() >= deadline) return { matches, skipped, truncated: true, timedOut: true }; }
          }
        }
      }
      catch (error) { if (error.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return { matches, skipped, truncated: true, timedOut: true }; throw error; }
      for (const [line, index, length] of found) {
        if (matches.length >= 500) return { matches, skipped, truncated: true };
        matches.push({ token: file.token, path: file.path, name: file.relative, line: line + 1, column: index + 1, length, preview: lines[line].slice(Math.max(0, index - 70), Math.max(index + length, index + 110)) });
      }
      context.lines = null;
      await new Promise(resolve => setImmediate(resolve));
    }
    return { matches, skipped, truncated: false };
  }
}
