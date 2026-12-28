import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, constants, mkdir, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { t } from "./i18n.mjs";
const exec = promisify(execFile);

// PDFs open as a Markdown copy made by an external converter, called as `<converter...> <file.pdf> --output <folder>`.
// It is configured as an executable path or a JSON argv array, in OMARKIE_PDF_CONVERTER or the data folder's
// `pdf-converter` file, else found on PATH as `pdf-md`. Without one, the PDF opens in the system viewer instead.
export const isPdf = file => /\.pdf$/i.test(file);
export const isOfficeDocument = file => /\.(?:pptx?|docx?|odp|odt)$/i.test(file);
const isPreviewableDocument = file => isPdf(file) || isOfficeDocument(file);
const PDF_MAX_BYTES = 100 * 1024 * 1024;
const within = (base, target) => {
  const relative = path.relative(base, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};
// Reuse an existing sibling `<stem>.md` next to `<stem>.pdf` before invoking an external converter.
export async function siblingMarkdown(file) {
  if (typeof file !== "string" || !isPdf(file)) return null;
  const candidate = file.replace(/\.pdf$/i, ".md");
  const info = await stat(candidate).catch(() => null);
  if (!info?.isFile()) return null;
  return realpath(candidate).catch(() => candidate);
}
// Reuse an existing sibling `<stem>.pdf` next to `<stem>.pptx`/`.docx` before converting via LibreOffice.
async function siblingPdf(file) {
  if (typeof file !== "string" || !isOfficeDocument(file)) return null;
  const candidate = file.replace(/\.[^.]+$/, ".pdf");
  const info = await stat(candidate).catch(() => null);
  if (!info?.isFile()) return null;
  return realpath(candidate).catch(() => candidate);
}
// Convert an Office document (.pptx/.docx/.ppt/.doc/.odp/.odt) to a cached PDF via headless LibreOffice.
export async function renderOfficeToPdf(file, dataDir, officeBinary, timeout = 120 * 1000, logicalPath = file) {
  const sibling = await siblingPdf(logicalPath) ?? (logicalPath !== file ? await siblingPdf(file) : null);
  if (sibling) return sibling;
  const source = await realpath(file);
  const { size, mtimeMs } = await stat(source);
  const key = createHash("sha256").update(`${source}\0${size}\0${mtimeMs}`).digest("hex").slice(0, 12);
  const root = path.join(dataDir, "PDF-Preview");
  const stem = path.basename(source, path.extname(source)).replace(/[^\p{L}\p{N} _.-]/gu, "-").slice(0, 80);
  const cached = path.join(root, `${stem}-${key}.pdf`);
  if ((await stat(cached).catch(() => null))?.isFile()) return cached;
  if (!officeBinary) throw new Error(t("Office document preview requires LibreOffice; open it externally instead."));
  const partial = path.join(root, `.${randomUUID()}.partial`);
  await mkdir(partial, { recursive: true });
  try {
    const argv = Array.isArray(officeBinary) ? officeBinary : [officeBinary];
    await exec(argv[0], [
      ...argv.slice(1),
      `-env:UserInstallation=${pathToFileURL(path.join(partial, "profile")).href}`,
      "--headless", "--nologo", "--norestore",
      "--convert-to", "pdf",
      "--outdir", partial,
      source,
    ], { timeout, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    const entries = await readdir(partial, { withFileTypes: true });
    const generated = entries.find(entry => entry.isFile() && isPdf(entry.name));
    if (!generated) throw new Error(t("LibreOffice did not produce a PDF preview."));
    await rename(path.join(partial, generated.name), cached).catch(async () => {
      if ((await stat(cached).catch(() => null))?.isFile()) return;
      await rm(cached, { force: true });
      await rename(path.join(partial, generated.name), cached);
    });
    return cached;
  } finally {
    await rm(partial, { recursive: true, force: true });
  }
}
// Resolve a relative PDF or Office link from a note (or open vault) and verify it stays inside the allowed folder.
export async function resolveDocumentPdf(recordPath, vaultFolder, relativePath) {
  if (typeof relativePath !== "string") throw new Error(t("未找到目标"));
  const cleaned = relativePath.trim();
  if (!cleaned || !isPreviewableDocument(cleaned) || path.isAbsolute(cleaned) || cleaned.includes(":") || cleaned.includes("\\") || cleaned.includes("\0")) {
    throw new Error(t("未找到目标"));
  }
  const noteDir = recordPath ? path.dirname(recordPath) : null;
  const allowedRoots = [];
  if (noteDir) {
    allowedRoots.push(path.resolve(noteDir));
    const realNoteDir = await realpath(noteDir).catch(() => null);
    if (realNoteDir) allowedRoots.push(realNoteDir);
  }
  if (vaultFolder) {
    allowedRoots.push(path.resolve(vaultFolder));
    const realVault = await realpath(vaultFolder).catch(() => null);
    if (realVault) allowedRoots.push(realVault);
  }
  if (!allowedRoots.length) throw new Error(t("请先保存文档，并使用相对 Markdown 文件路径。"));
  const bases = [noteDir, vaultFolder].filter(Boolean);
  for (const base of bases) {
    const candidate = path.resolve(base, cleaned);
    if (!allowedRoots.some(root => within(root, candidate))) continue;
    const info = await stat(candidate).catch(() => null);
    if (!info?.isFile()) continue;
    if (info.size > PDF_MAX_BYTES) throw new Error(t("文件超过首版支持的 20 MB。"));
    const resolved = await realpath(candidate);
    return { logical: candidate, resolved, size: info.size };
  }
  throw new Error(t("未找到目标"));
}
// A bare command (`python3`, `pdf-md`) is looked up on PATH, as a shell would; Windows needs a real executable
// because execFile cannot start .cmd/.bat files.
async function executable(command, environment) {
  const suffixes = process.platform === "win32" && !/\.exe$/i.test(command) ? [".exe"] : [""];
  const candidates = path.isAbsolute(command) || /[\\/]/.test(command) ? [command]
    : (environment.PATH || "").split(path.delimiter).filter(Boolean).flatMap(root => suffixes.map(suffix => path.join(root, command + suffix)));
  for (const file of candidates) try { await access(file, process.platform === "win32" ? constants.F_OK : constants.X_OK); if ((await stat(file)).isFile()) return file; } catch { /* Missing or not executable; try the next one. */ }
  return null;
}
export async function pdfConverter(dataDir, environment = process.env) {
  const configured = environment.OMARKIE_PDF_CONVERTER || (await readFile(path.join(dataDir, "pdf-converter"), "utf8").catch(() => "")).trim();
  const invalid = () => new Error(t("PDF 转换器设置无效。"));
  let argv;
  try { argv = configured.startsWith("[") ? JSON.parse(configured) : [configured || "pdf-md"]; }
  catch { throw invalid(); }
  if (!Array.isArray(argv) || !argv.length || argv.some(part => typeof part !== "string" || !part || part.includes("\0"))) throw invalid();
  const command = await executable(argv[0], environment);
  return command ? [command, ...argv.slice(1)] : null;
}
async function markdownIn(folder, depth = 0) {
  let best = null;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory() && depth < 2) { const found = await markdownIn(file, depth + 1); if (found && (!best || found.size > best.size)) best = found; }
    else if (entry.isFile() && /\.md$/i.test(entry.name)) { const { size } = await stat(file); if (!best || size > best.size) best = { file, size }; }
  }
  return best;
}
// One copy per PDF version (path, size, modification time): reopening an unchanged PDF needs no conversion.
export async function convertPdf(file, dataDir, converter, timeout = 30 * 60 * 1000) {
  const source = await realpath(file), { size, mtimeMs } = await stat(source);
  const key = createHash("sha256").update(`${source}\0${size}\0${mtimeMs}`).digest("hex").slice(0, 12);
  const root = path.join(dataDir, "PDF"), folder = path.join(root, `${path.basename(source).replace(/\.pdf$/i, "").replace(/[^\p{L}\p{N} _.-]/gu, "-").slice(0, 80)}-${key}`);
  const cached = await markdownIn(folder).catch(() => null);
  if (cached) return cached.file;
  const partial = path.join(root, `.${randomUUID()}.partial`);
  await mkdir(partial, { recursive: true });
  try {
    await exec(converter[0], [...converter.slice(1), source, "--output", partial], { timeout, maxBuffer: 20 * 1024 * 1024, windowsHide: true });
    if (!await markdownIn(partial)) throw new Error(t("PDF 转换器没有生成 Markdown 文件。"));
    // A copy may already exist: the same PDF converted twice at once, or a leftover folder without its Markdown.
    await rename(partial, folder).catch(async () => {
      if (await markdownIn(folder).catch(() => null)) return;
      await rm(folder, { recursive: true, force: true }); await rename(partial, folder);
    });
    return (await markdownIn(folder)).file;
  } finally { await rm(partial, { recursive: true, force: true }); }
}
