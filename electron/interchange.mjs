import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, mkdir, mkdtemp, rm, access, readdir, realpath, stat, lstat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { atomicWrite } from "./store.mjs";
import { t } from "./i18n.mjs";
const exec = promisify(execFile);
export async function pandocPath() {
  const executable = process.platform === "win32" ? "pandoc.exe" : "pandoc";
  const candidates = [process.env.OMARKIE_PANDOC,
    ...(process.platform === "win32" ? [process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map(root => path.join(root, "Pandoc", executable)) : ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc"]),
    ...(process.env.PATH || "").split(path.delimiter).filter(Boolean).map(root => path.join(root, executable)),
  ].filter(Boolean);
  for (const file of candidates) try { await access(file); return file; } catch { /* Missing candidate; try the next one. */ }
  return "";
}
const exportFormats = new Set(["docx", "rtf", "odt", "epub", "latex", "rst", "mediawiki", "textile", "opml", "revealjs", "pdf"]);
// Pandoc's own code colours are too faint for white paper: comments have a contrast of 2.9, numbers 3.2. The first seven
// entries are darker shades of them that pass 4.5; the rest are Pandoc's, since a theme replaces the whole set.
const codeColors = [
  ["#38636f", "italic", "Comment"], ["#38636f", "bold italic", "Annotation", "CommentVar", "Information", "Warning"],
  ["#c00000", "bold", "Alert", "Error"], ["#2b734f", "", "BaseN", "DecVal", "Float"],
  ["#626f20", "", "Attribute"], ["#855600", "", "Preprocessor"], ["#9a4468", "", "SpecialString"],
  ["#008000", "", "BuiltIn"], ["#008000", "bold", "Import"], ["#4070a0", "", "Char", "SpecialChar", "String", "VerbatimString"],
  ["#880000", "", "Constant"], ["#007020", "bold", "ControlFlow", "Keyword"], ["#007020", "", "Other"], ["#902000", "", "DataType"],
  ["#ba2121", "italic", "Documentation"], ["#06287e", "", "Function"], ["#666666", "", "Operator"], ["#19177c", "", "Variable"],
];
const codeTheme = JSON.stringify({ "text-color": null, "background-color": null, "line-number-color": "#aaaaaa", "line-number-background-color": null,
  "text-styles": Object.fromEntries(codeColors.flatMap(([color, look, ...names]) => names.map(name => [name,
    { "text-color": color, "background-color": null, bold: look.includes("bold"), italic: look.includes("italic"), underline: false }]))) });
export const cslByteLimit = 2 * 1024 * 1024;
export function parseCSL(text, allowEmpty = false) {
  const invalid = () => new Error(t("CSL JSON 书目无效"));
  if (typeof text !== "string" || Buffer.byteLength(text) > cslByteLimit) throw invalid();
  let entries;
  try { entries = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw invalid(); }
  if (!Array.isArray(entries) || (!allowEmpty && !entries.length) || entries.length > 5000) throw invalid();
  const keys = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string" || !/^[\w.:+/-]{1,256}$/.test(entry.id) || typeof entry.type !== "string" || keys.has(entry.id)) throw invalid();
    keys.add(entry.id);
  }
  return entries;
}
export function conversionOptions(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options) || Object.keys(options).some(key => !["bibliography", "style", "letterhead"].includes(key))) throw new Error(t("导出选项无效"));
  if (options.style !== undefined && options.style !== "vancouver") throw new Error(t("引用样式无效"));
  if (options.bibliography !== undefined) {
    parseCSL(options.bibliography);
    if (options.style !== "vancouver") throw new Error(t("请选择引用样式"));
  }
  if (options.style && !options.bibliography) throw new Error(t("请添加 CSL JSON 书目"));
  if (options.letterhead !== undefined && (!options.letterhead || typeof options.letterhead.name !== "string" || typeof options.letterhead.detail !== "string" || options.letterhead.name.length > 200 || options.letterhead.detail.length > 2000 || Object.keys(options.letterhead).some(key => !["name", "detail"].includes(key)))) throw new Error(t("信头无效"));
  return options;
}
// Pandoc's MediaWiki writer shows a figure's caption only while the pointer is over the picture, unless a paragraph holds that
// picture alone under a title that starts with "fig:". It also leaves a | in a caption as it is, where a wiki drops the words before it.
const wikiCaptions = `
local function caption(words)
  return words:walk{Str = function(el)
    local parts = pandoc.List()
    for word, bar in el.text:gmatch('([^|]*)(|?)') do
      if word ~= '' then parts:insert(pandoc.Str(word)) end
      if bar ~= '' then parts:insert(pandoc.RawInline('mediawiki', '&#124;')) end
    end
    return parts
  end}
end
function Figure(el)
  local image = #el.content == 1 and #el.content[1].content == 1 and el.content[1].content[1]
  if not image or image.t ~= 'Image' then return end
  image.title = 'fig:' .. image.title
  image.caption = caption(pandoc.utils.blocks_to_inlines(el.caption.long))
  return pandoc.Para{image}
end`;
// Pandoc's LaTeX writer drops a picture given as data, without a warning, and its MediaWiki writer prints the data as text, so
// each one becomes a file in a folder beside the document. A wiki has no folders: a page finds an uploaded file by its name alone.
// A second filter: the first one's Image elements never reach the Image functions of its own table.
const pictureFilter = (format, folder) => `${format === "mediawiki" ? wikiCaptions : ""}
function Image(el)
  if not el.src:match('^data:image/') then return end
  local mime, bytes = pandoc.mediabag.fetch(el.src)
  local name = pandoc.utils.sha1(bytes):sub(1, 20) .. '.' .. mime:match('^image/(%w+)')
  local file = assert(io.open('pictures/' .. name, 'wb')); file:write(bytes); file:close()
  el.src = ${JSON.stringify(format === "mediawiki" ? "" : encodeURIComponent(folder) + "/")} .. name${format === "mediawiki" ? "; el.caption = caption(el.caption)" : ""}
  return el
end`;
// TeX cannot open a path with these characters, even escaped, nor one with a leading or a double space.
const pictureFolder = destination => path.parse(destination).name.replace(/[#$%&~^\\{}[\]"`|]|^\s|\s{2,}/g, "-") + ".assets";
export async function convertExport(directory, format, source, html, destination, options = {}, renderPdf) {
  options = conversionOptions(options);
  // pandoc runs `--to=<file>.lua` as a Lua writer; only fixed format names may reach it.
  const project = Array.isArray(source);
  if (!exportFormats.has(format) || typeof html !== "string" || (project
    ? !["docx", "pdf"].includes(format) || !source.length || source.length > 1000 ||
      source.some(chapter => typeof chapter !== "string") || source.reduce((size, chapter) => size + Buffer.byteLength(chapter), 0) > 100 * 1024 * 1024
    : typeof source !== "string")) throw new Error(t("导出格式无效。"));
  await mkdir(directory, { recursive: true }); const temporary = await mkdtemp(path.join(directory, "conversion-"));
  try { const pandoc = await pandocPath();
    if (pandoc) {
      const extra = [], output = path.join(temporary, format === "pdf" ? "output.html" : "output." + format);
      const filter = path.join(temporary, "html.lua");
      await writeFile(filter, "function RawBlock(el) if el.format == 'html' then return pandoc.read(el.text, 'html').blocks end end\nfunction RawInline(el) if el.format == 'html' and el.text:match('^<img') then local blocks = pandoc.read(el.text, 'html').blocks; if #blocks > 0 then return blocks[1].content end elseif el.format == 'html' and el.text:match('^<[bB][rR]%s*/?>') then return pandoc.LineBreak() end end", "utf8");
      extra.push("--lua-filter=" + filter);
      const pictures = path.join(temporary, "pictures"), savesPictures = ["latex", "mediawiki"].includes(format);
      if (savesPictures) {
        const pictureLua = path.join(temporary, "pictures.lua");
        await mkdir(pictures); await writeFile(pictureLua, pictureFilter(format, pictureFolder(destination)), "utf8"); extra.push("--lua-filter=" + pictureLua);
      }
      if (!project && Object.keys(options).length) {
        const { frontmatter } = await import("../shared/frontmatter.mjs"); source = frontmatter(source).body;
      }
      if (options.bibliography) {
        const bibliography = path.join(temporary, "references.json"); await writeFile(bibliography, options.bibliography, "utf8");
        const style = path.join(temporary, "vancouver.csl");
        await writeFile(style, await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "../third-party/csl/nlm-citation-sequence.csl")));
        extra.push("--citeproc", "--bibliography=" + bibliography, "--csl=" + style);
      }
      const inputs = project ? [...source] : [source];
      if (options.letterhead) {
        const escape = value => value.replace(/[\\`*_{}[\]<>()#!|]/g, "\\$&");
        const header = `**${escape(options.letterhead.name)}**\n\n${escape(options.letterhead.detail)}\n\n---\n\n`;
        if (project) inputs.unshift(header);
        else inputs[0] = header + inputs[0];
      }
      const files = [];
      for (const [index, text] of inputs.entries()) {
        const name = `input-${index}.md`, file = path.join(temporary, name);
        await writeFile(file, text, "utf8"); files.push(project ? name : file);
      }
      if (project) extra.push("--file-scope", "--from=markdown-yaml_metadata_block");
      // Pandoc's slides are black, where darker code would be harder to read. Pandoc before 3.8 does not know the newer --syntax-highlighting.
      if (format !== "revealjs") {
        const theme = path.join(temporary, "code.theme"); await writeFile(theme, codeTheme, "utf8"); extra.push("--highlight-style=" + theme);
      }
      await exec(pandoc, [...files, "--sandbox", "--to=" + (format === "pdf" ? "html5" : format), "--standalone", "--output=" + output, ...extra], { cwd: project || savesPictures ? temporary : undefined, timeout: 30000, maxBuffer: 50 * 1024 * 1024 });
      if (format === "pdf") { if (!renderPdf) throw new Error(t("PDF 渲染器不可用")); await atomicWrite(destination, await renderPdf(output)); }
      else {
        if (savesPictures) for (const name of await readdir(pictures)) await atomicWrite(path.join(path.dirname(destination), pictureFolder(destination), name), await readFile(path.join(pictures, name)));
        await atomicWrite(destination, await readFile(output));
      }
    }
    else if (!project && !Object.keys(options).length && process.platform === "darwin" && ["docx", "odt", "rtf"].includes(format)) { const file = path.join(temporary, "input.html"); await writeFile(file, html); const { stdout } = await exec("/usr/bin/textutil", ["-convert", format, "-stdout", file], { encoding: "buffer", timeout: 30000, maxBuffer: 50 * 1024 * 1024 }); await atomicWrite(destination, stdout); }
    else throw new Error(t("此格式需要安装 Pandoc。"));
    return destination;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
export async function libreOfficePath() {
  const names = process.platform === "win32" ? ["soffice.com", "soffice.exe"] : ["soffice", "libreoffice"];
  const roots = process.platform === "win32" ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean).map(root => path.join(root,"LibreOffice","program")) : ["/Applications/LibreOffice.app/Contents/MacOS", "/usr/bin", "/opt/homebrew/bin"];
  const candidates = [process.env.OMARKIE_LIBREOFFICE, ...roots.flatMap(root => names.map(name => path.join(root,name))), ...(process.env.PATH || "").split(path.delimiter).filter(Boolean).flatMap(root => names.map(name => path.join(root,name)))].filter(Boolean);
  for (const file of candidates) try { await access(file); return file; } catch { /* Missing candidate; try the next one. */ }
  return "";
}
async function checkMedia(directory) {
  let count = 0, total = 0;
  async function walk(folder) {
    for (const entry of await readdir(folder,{withFileTypes:true})) {
      const file = path.join(folder,entry.name);
      if (entry.isSymbolicLink()) throw new Error(t("导入资源包含不支持的符号链接。"));
      if (entry.isDirectory()) await walk(file);
      else { const size = (await stat(file)).size; if (++count > 200 || size > 20*1024*1024 || (total += size) > 50*1024*1024) throw new Error(t("导入资源过多或超过大小限制。")); }
    }
  }
  await walk(directory);
}
async function importFormat(pandoc) {
  const {stdout} = await exec(pandoc,["--list-extensions=gfm"],{timeout:10000,maxBuffer:100000});
  if (!stdout.includes("tex_math_dollars")) return "markdown+pipe_tables+tex_math_dollars+footnotes-simple_tables-multiline_tables-grid_tables-implicit_figures-link_attributes";
  return "gfm+tex_math_dollars+footnotes" + (stdout.includes("tex_math_gfm") ? "-tex_math_gfm" : "");
}
// Pandoc's ODT reader drops equations before 3.12.1 and table header rows before 3.8.
export async function pandocReadsODTLosslessly(pandoc) {
  const {stdout} = await exec(pandoc,["--version"],{timeout:10000,maxBuffer:100000});
  const [major=0,minor=0,patch=0] = (stdout.match(/^pandoc\S*\s+(\d+(?:\.\d+)*)/)?.[1] ?? "0").split(".").map(Number);
  return major>3 || (major===3 && (minor>12 || (minor===12 && patch>=1)));
}
export async function convertImport(file, directory) {
  const name = path.basename(file).replace(/\.[^.]+$/, ".md");
  if ((await stat(file)).size > 20*1024*1024) throw new Error(t("导入文档必须小于 20 MB。"));
  if (/\.html?$/i.test(file)) return { html: await readFile(file, "utf8"), name };
  if (/\.txt$/i.test(file)) return { markdown: await readFile(file, "utf8"), name };
  const pandoc = await pandocPath(), legacy = /\.(doc|rtf)$/i.test(file);
  const format = pandoc ? await importFormat(pandoc) : "";
  // Pandoc's ODT reader before 3.12.1 omits equations and table headers. LibreOffice's
  // DOCX bridge retains those structures instead of silently dropping them.
  const oldODT = /\.odt$/i.test(file) && !!pandoc && (format.startsWith("markdown") || !(await pandocReadsODTLosslessly(pandoc)));
  const needsOffice = legacy || oldODT, office = needsOffice ? await libreOfficePath() : "";
  if (!pandoc || (needsOffice && !office)) {
    if (process.platform === "darwin") { const {stdout} = await exec("/usr/bin/textutil",["-convert","html","-stdout",file],{timeout:30000,maxBuffer:20*1024*1024}); return {html:stdout,name}; }
    if (oldODT) throw new Error(t("当前 Pandoc 的 ODT 导入需要 LibreOffice；也可升级到 Pandoc 3.12.1。"));
    throw new Error(legacy ? t("导入 DOC / RTF 需要安装 LibreOffice 和 Pandoc；也可先另存为 DOCX。") : t("导入此格式需要安装 Pandoc，可在偏好设置中选择其可执行文件。"));
  }
  if (!directory) throw new Error(t("缺少导入资源存储目录。"));
  const imports = path.join(directory,"Imported"); await mkdir(imports,{recursive:true});
  const media = await realpath(await mkdtemp(path.join(imports,"document-")));
  const temporary = await mkdtemp(path.join(directory,"conversion-"));
  let success = false;
  try {
    let input = path.resolve(file);
    if (needsOffice) {
      // An isolated profile prevents a running LibreOffice GUI from absorbing
      // the conversion request or opening a user's active document.
      await exec(office,["-env:UserInstallation="+pathToFileURL(path.join(temporary,"profile")).href,"--headless","--nologo","--norestore","--convert-to","docx","--outdir",temporary,input],{timeout:60000,maxBuffer:2*1024*1024});
      input = path.join(temporary,path.basename(file,path.extname(file))+".docx");
      const converted = await stat(input).catch(()=>null);
      if (!converted?.size || converted.size > 50*1024*1024) throw new Error(t("LibreOffice 未生成有效的 DOCX 文件。"));
    }
    const {stdout} = await exec(pandoc,[input,"--to=json","--extract-media=media"],{cwd:media,timeout:30000,maxBuffer:20*1024*1024});
    const document = JSON.parse(stdout);
    // Rewrite only parsed image/link destinations, never Markdown text or code.
    function resources(value) {
      if (!value || typeof value !== "object") return;
      if (["Image","Link"].includes(value.t)) {
        const target = value.c?.at(-1);
        if (Array.isArray(target) && typeof target[0] === "string" && target[0].startsWith("media/")) {
          if (value.t === "Image" && !/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(target[0])) throw new Error(t("导入图片格式不受支持，请先将 WMF / EMF 等图片转换为 PNG 或 JPEG。"));
          const resource = path.resolve(media,target[0]);
          if (!resource.startsWith(media+path.sep)) throw new Error(t("导入资源路径无效。"));
          target[0] = resource.split(path.sep).join("/").replace(/[ %()#?]/g,character=>"%"+character.charCodeAt(0).toString(16).toUpperCase());
        }
      }
      for (const child of Object.values(value)) if (Array.isArray(child)) child.forEach(resources); else if (child && typeof child === "object") resources(child);
    }
    resources(document);
    function unwrap(value) {
      if (Array.isArray(value)) return value.flatMap(child => child && ["Div","Span"].includes(child.t) ? unwrap(child.c[1]) : [unwrap(child)]);
      if (!value || typeof value !== "object") return value;
      if (value.t === "Header") value.c[1] = ["",[],[]];
      for (const key of Object.keys(value)) value[key] = unwrap(value[key]);
      return value;
    }
    unwrap(document); await checkMedia(media);
    const json = path.join(temporary,"document.json"); await writeFile(json,JSON.stringify(document));
    const result = await exec(pandoc,[json,"--from=json","--to="+format,format.startsWith("gfm") ? "--markdown-headings=atx" : "--atx-headers","--wrap=none"],{cwd:media,timeout:30000,maxBuffer:20*1024*1024});
    success = true;
    if (!(await readdir(media)).length) await rm(media,{recursive:true,force:true});
    return {markdown:result.stdout,name};
  } finally { await rm(temporary,{recursive:true,force:true}); if (!success) await rm(media,{recursive:true,force:true}); }
}
export async function themes(directory) { const root = path.join(directory, "themes"); await mkdir(root, { recursive: true }); return Promise.all((await readdir(root)).filter(name => name.endsWith(".css")).map(async id => ({ id, name: id.slice(0, -4), css: await readFile(path.join(root, id), "utf8") }))); }
// A theme is one .css file directly inside the themes folder; a name can never reach outside it.
function themeFile(id, directory) {
  if (typeof id !== "string" || id !== path.basename(id) || id.includes("\\") || !id.endsWith(".css")) throw new Error(t("The theme name is not valid."));
  return path.join(directory, "themes", id);
}
const present = file => lstat(file).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
export async function removeTheme(id, directory, trash) {
  const file = themeFile(id, directory);
  if (await present(file)) await trash(file);
}
export async function installTheme(file, directory, replace) {
  if (path.extname(file).toLowerCase() !== ".css") throw new Error(t("请选择 CSS 主题。"));
  const base = await realpath(path.dirname(file)), seen = new Set(); let total = 0;
  const inside = target => { const relative = path.relative(base, target); return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative); };
  const local = async (from, reference) => {
    if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(reference)) throw new Error(t("请先下载主题字体和图片到本地。"));
    const target = await realpath(path.resolve(path.dirname(from), decodeURIComponent(reference.replace(/[?#].*$/, ""))));
    if (!inside(target)) throw new Error(t("主题资源位于主题目录之外。")); return target;
  };
  async function embed(file, depth = 0) {
    if (depth > 4 || seen.has(file)) throw new Error(t("主题包含循环引用或嵌套过深。")); seen.add(file);
    const bytes = await readFile(file); if (bytes.length > 1_000_000) throw new Error(t("CSS 主题必须小于 1 MB。")); total += bytes.length;
    let css = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const imports = [...css.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)['"]?\s*\)?\s*;/g)];
    for (const match of imports.reverse()) css = css.slice(0, match.index) + await embed(await local(file, match[1]), depth + 1) + css.slice(match.index + match[0].length);
    for (const match of [...css.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)].reverse()) {
      const reference = match[1]; if (/^(?:data:|#)/i.test(reference)) continue;
      const asset = await local(file, reference), bytes = await readFile(asset); total += bytes.length;
      if (total > 20 * 1024 * 1024) throw new Error(t("主题资源超过 20 MB。"));
      const mime = { ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" }[path.extname(asset).toLowerCase()] || "application/octet-stream";
      css = css.slice(0, match.index) + `url(data:${mime};base64,${bytes.toString("base64")})` + css.slice(match.index + match[0].length);
    }
    seen.delete(file); return css;
  }
  const css = await embed(await realpath(file)), id = path.basename(file).slice(0, -4) + ".css", target = themeFile(id, directory);
  if (await present(target) && !await replace?.(id.slice(0, -4))) return null;
  await atomicWrite(target, css); return id;
}
