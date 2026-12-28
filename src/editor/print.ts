import DOMPurify from "dompurify";
import { exportDiagramBlocks } from "./markdown.ts";
import { imageReferences } from "./images.ts";
import { t } from "../i18n.ts";
import { pluginExportStyles } from "../plugins/exportStyles.ts";
// A fixed theme (image export's Light choice) replaces the active theme's styles.
export type ExportTheme = { id: string; css: string; dark: boolean };
export function exportHtml(content: HTMLElement, fixed?: ExportTheme) {
  content = content.cloneNode(true) as HTMLElement;
  for (const image of content.querySelectorAll("img")) { image.removeAttribute("srcset"); image.removeAttribute("sizes"); }
  const styles = [
    ...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ]
    .map(
      (link) =>
        `<link rel="stylesheet" href="${link.href.replaceAll('"', "&quot;")}" />`,
    )
    .join("");
  const custom = (fixed ? [fixed.css] : [...document.querySelectorAll<HTMLStyleElement>("style[data-custom-theme]")].map(style => style.textContent || "")).map(css => `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`).join("");
  const plugins = pluginExportStyles({ type: "html" }), pluginStyles = plugins ? `<style data-plugin-export>${plugins}</style>` : "";
  const theme = (fixed?.id || document.documentElement.dataset.theme || "light").replace(/[&<>"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
  const appearance = (fixed ? fixed.dark : document.documentElement.dataset.appearance === "dark") ? "dark" : "light";
  return `<!doctype html><html lang="zh-CN" data-theme="${theme}" data-appearance="${appearance}"><head><meta charset="utf-8"/>${styles}${custom}${pluginStyles}<style>
  html,body{margin:0!important;padding:0!important;height:auto!important;min-height:0!important;overflow:visible!important;background:var(--paper,white)!important;color:var(--ink,#333)!important}
  .print-document{display:flow-root!important;position:static!important;width:auto!important;max-width:none!important;padding:0 1px 0 0!important;font:13px/1.6 var(--document-font,"Open Sans","PingFang SC",sans-serif);color:var(--ink,#333)}
  .print-document h1{font-size:29px;line-height:1.2;margin:0 0 18px}.print-document h2{font-size:23px;margin:22px 0 12px}.print-document p{margin:12px 0}
  .print-document table{border-collapse:collapse;width:100%;margin:14px 0}.print-document th,.print-document td{border:1px solid #ddd;padding:6px 10px;text-align:left}
  .print-document .task-list-item{list-style:none}.print-document .task-list-item>input,.print-document .task-list-item>label>input{margin-left:-20px;margin-right:6px}
  .print-document pre{background:var(--code,#f8f8f8);padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 Menlo,monospace}.print-document blockquote{border-left:3px solid var(--border,#ddd);margin:12px 0;padding-left:14px;color:var(--muted,#666)}
  .print-document img{max-width:100%;height:auto}.print-document .mathjax-node[data-display="true"]{display:block;text-align:center;margin:14px 0}.print-document svg{max-width:100%}
  </style></head><body>${content.outerHTML}</body></html>`;
}
// The PDF is a print of this window, and print layout picks other preview sizes than the screen did. A photo still on its
// way then is missing from the page (Chromium waits a second or two at most), so each keeps only its original and is waited for.
export async function settleImages(content: HTMLElement) {
  // A remote server that never answers must not hold the export.
  const deadline = AbortSignal.timeout(10000);
  await Promise.all([...content.querySelectorAll("img")].map(image => new Promise<void>(resolve => {
    if (image.srcset.includes("?preview=")) { image.removeAttribute("srcset"); image.removeAttribute("sizes"); }
    // A lazy image off screen would not start loading before the print.
    image.loading = "eager";
    if (image.complete) return resolve();
    for (const settled of ["load", "error"]) image.addEventListener(settled, () => resolve(), { once: true });
    deadline.addEventListener("abort", () => resolve());
  })));
}
// PNG page: the paper margin is part of the picture; the host fixes the width.
export function imagePage(html: string) {
  return html.replace("</head>", "<style>body{box-sizing:border-box;padding:40px 48px!important}</style></head>");
}
// A selection exports whole source lines, so a cut never splits Markdown syntax mid-line.
export function selectedLines(source: string, range: { from: number; to: number }) {
  const start = source.lastIndexOf("\n", range.from - 1) + 1, end = source.indexOf("\n", Math.max(range.from, range.to - 1));
  return source.slice(start, end < 0 ? undefined : end);
}
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error(t("无法读取导出资源。"))); reader.readAsDataURL(blob);
  });
}
async function resource(url: string, project?: boolean) {
  if (window.desktop?.readResource) {
    const response = project ? await window.desktop.readResource(url, true) : await window.desktop.readResource(url);
    if (!response.ok) throw new Error(response.error);
    const { base64, mime } = response.value as { base64: string; mime: string };
    return { text: () => new TextDecoder().decode(Uint8Array.from(atob(base64), character => character.charCodeAt(0))), data: `data:${mime};base64,${base64}` };
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(t("无法读取导出资源。"));
  const blob = await response.blob(); return { text: () => blob.text(), data: await dataUrl(blob) };
}
export async function portableHtml(content: HTMLElement, title: string, fixed?: ExportTheme) {
  const clone = content.cloneNode(true) as HTMLElement;
  const styles = await Promise.all([...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(async link => {
    const response = await resource(link.href);
    let css = await response.text();
    const urls = [...new Set([...css.matchAll(/url\(([^)]+)\)/g)].map(match => match[1].trim().replace(/^["']|["']$/g, "")))];
    const embedded = await Promise.all(urls.filter(url => !/^(?:data:|#)/.test(url)).map(async url => [url, (await resource(new URL(url, link.href).href)).data] as const));
    for (const [url, data] of embedded) css = css.split(url).join(data);
    return css;
  }));
  await Promise.all([...clone.querySelectorAll<HTMLImageElement>("img")].map(async image => {
    image.removeAttribute("srcset"); image.removeAttribute("sizes");
    if (image.src.startsWith("data:")) return;
    image.src = (await resource(image.src)).data; image.removeAttribute("loading");
  }));
  const sanitized = DOMPurify.sanitize(clone.innerHTML, { ADD_URI_SAFE_ATTR: ["src"], RETURN_DOM_FRAGMENT: true });
  clone.replaceChildren(...(sanitized ? [sanitized] : []));
  const safeTitle = title.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
  return exportHtml(clone, fixed).replace(/<link rel="stylesheet"[^>]+\/>/g, "").replace("<head>", () => `<head><title>${safeTitle}</title><style>${styles.join("\n")}</style>`);
}

function drawOnWhite(image: HTMLImageElement, width: number, height: number, density: number, type = "image/png") {
  const scale = Math.min(density, 4096 / Math.max(width, height)), canvas = document.createElement("canvas"); canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d"); if (!context) throw new Error(t("无法生成图表图片。"));
  context.fillStyle = "white"; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL(type, .92);
}
// LaTeX opens PNG and JPEG only and ignores EXIF, so any other picture is drawn as a PNG and a turned photo is drawn upright.
// A wiki takes GIF and WebP too and turns a photo itself. It shows a picture at its full pixel size, so a drawn one names its width.
async function savedPicture(data: string, url: string, format: "latex" | "mediawiki"): Promise<{ data: string; width?: number }> {
  if (format === "mediawiki" && /^data:image\/(?:png|jpe?g|gif|webp);/i.test(data)) return { data };
  const [, type, bytes] = /^data:(image\/(?:png|jpe?g));base64,(.+)/i.exec(data) ?? [], image = new Image(); let photo: boolean;
  try {
    const head = type ? Array.from(atob(bytes.slice(0, 8192)), byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("") : "";
    // "Exif", then its orientation entry (tag 0x0112) with a value from 2 to 8, in either byte order.
    photo = /457869660000(?:..)*?(?:12010300010000000[2-8]00|0112000300000001000[2-8])/.test(head);
    if (type && !photo) return { data };
    image.src = data; await image.decode();
  } catch { throw new Error(t("无法读取导出图片：{{url}}", { url: url.slice(0, 200) })); }
  const width = image.naturalWidth || 640, drawn = drawOnWhite(image, width, image.naturalHeight || 240, /^data:image\/svg/i.test(data) ? 2 : 1, photo ? "image/jpeg" : undefined);
  return format === "mediawiki" ? { data: drawn, width } : { data: drawn };
}
async function diagramPNG(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const box = svg.viewBox.baseVal;
  const width = Math.ceil(box.width || svg.getBoundingClientRect().width || 640), height = Math.ceil(box.height || svg.getBoundingClientRect().height || 240);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg"); copy.setAttribute("width", String(width)); copy.setAttribute("height", String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
  try {
    const image = new Image(); image.src = url; await image.decode();
    return { data: drawOnWhite(image, width, height, 2), width };
  } finally { URL.revokeObjectURL(url); }
}
// Convert only on export. The editor's Markdown and undo history remain untouched.
const same = (a: string, b: string) => { const d = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } }; return a === b || d(a) === d(b); };
export async function conversionMarkdown(source: string, rendered: HTMLElement, chapterToken?: string, format?: "latex" | "mediawiki") {
  const changes: { from: number; to: number; text: string }[] = [], resources = new Map<string, Promise<{ data: string; width?: number }>>();
  async function embed(url: string) {
    let pending = resources.get(url);
    if (!pending) {
      if (chapterToken) {
        const address = `omarkie-asset://local/${encodeURIComponent(chapterToken)}/${encodeURIComponent(url)}`;
        pending = /^data:image\//i.test(url) ? Promise.resolve({ data: url }) : resource(address, true);
        resources.set(url, pending);
        return pending;
      }
      const address = [...rendered.querySelectorAll<HTMLImageElement>("img")].find(image => {
        try { return image.src.startsWith("omarkie-asset:") ? same(decodeURIComponent(new URL(image.src).pathname.split("/").slice(2).join("/")), url) : image.getAttribute("src") === url; } catch { return false; }
      })?.src;
      if (!address) throw new Error(t("无法读取导出图片：{{url}}", { url }));
      pending = address.startsWith("data:") ? Promise.resolve({ data: address }) : resource(address);
      if (format) pending = pending.then(({ data }) => savedPicture(data, url, format));
      resources.set(url, pending);
    }
    return pending;
  }
  for (const image of imageReferences(source)) {
    const { data, width: drawn } = await embed(image.url), width = image.width || (image.height ? "" : drawn), alt = image.alt.replace(/[\\[\]]/g, c => "\\" + c).replace(/\|/g, value => image.table ? "\\|" : value);
    const dimensions = width || image.height ? `{${width ? `width=${width}` : ""} ${image.height ? `height=${image.height}` : ""}}` : "";
    let replacement = `![${alt}](${data})${dimensions}`;
    if (image.source.startsWith("<")) {
      const node = new DOMParser().parseFromString(DOMPurify.sanitize(image.table ? image.source.replaceAll("\\|", "|") : image.source), "text/html").querySelector("img");
      if (!node) throw new Error(t("HTML 图片无法转换。")); node.setAttribute("src", data); if (width && !image.width) node.setAttribute("width", String(width)); replacement = image.table ? node.outerHTML.replaceAll("|", "\\|") : node.outerHTML;
    }
    changes.push({ from: image.from, to: image.to, text: replacement });
  }
  const diagrams = [...rendered.querySelectorAll<HTMLElement>(".mermaid-block[data-diagram-language]")]; let index = 0;
  for (const block of exportDiagramBlocks(source)) {
    const diagram = diagrams[index++], svg = diagram?.querySelector<SVGSVGElement>("svg");
    if (!svg || diagram.classList.contains("diagram-error")) throw new Error(t("图表有语法错误，无法导出。"));
    const continuation = block.prefix.replace(/[^>\s]/g, " ").trimEnd();
    const separator = block.afterParagraph ? `${continuation}\n` : "";
    // Pandoc prints the alt text of a lone Markdown picture as a caption; an <img> keeps it for screen readers only.
    const picture = document.createElement("img"), { data, width } = await diagramPNG(svg); picture.setAttribute("src", data); picture.setAttribute("alt", t("Diagram"));
    if (format === "mediawiki") picture.setAttribute("width", String(width));
    changes.push({ from: block.from, to: block.to, text: `${separator}${block.prefix}${picture.outerHTML}\n${continuation}\n` });
  }
  for (const change of changes.sort((a, b) => b.from - a.from)) source = source.slice(0, change.from) + change.text + source.slice(change.to);
  return source;
}
