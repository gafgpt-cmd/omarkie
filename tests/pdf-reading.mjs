import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";

const exec = promisify(execFile);
const dpi = 200, scale = dpi / 72, band = 24;
const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const luminance = channels => channels.reduce((sum, value, index) => { value /= 255; return sum + [0.2126, 0.7152, 0.0722][index] * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); }, 0);
const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };
const hex = channels => `#${channels.map(value => value.toString(16).padStart(2, "0")).join("")}`;

/**
 * What a reader sees on each page of a PDF: `edge` holds every colour in the outer 24 pt, and each word has the colour
 * behind it and the contrast of its strongest pixel against that colour. It reads rendered pixels, so a colour that
 * another rule, a margin or a panel puts there counts too.
 */
export async function pdfReading(pdf) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-pdf-reading-"));
  try { return await readPages(pdf, directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

async function readPages(pdf, directory) {
  await exec("pdftoppm", ["-r", String(dpi), "-png", pdf, path.join(directory, "page")]);
  await exec("pdftotext", ["-bbox", pdf, path.join(directory, "words.html")]);
  const layout = (await readFile(path.join(directory, "words.html"), "utf8")).split("<page ").slice(1);
  const pictures = (await readdir(directory)).filter(name => name.endsWith(".png")).sort();
  return Promise.all(pictures.map(async (name, index) => {
    const { data, info: { width, height } } = await sharp(path.join(directory, name)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x, y) => { const at = (y * width + x) * 3; return data[at] << 16 | data[at + 1] << 8 | data[at + 2]; };
    const channels = value => [value >> 16, value >> 8 & 255, value & 255];
    const edge = new Set(), margin = Math.round(band * scale);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (y >= margin && y < height - margin && x === margin) x = width - margin;
      edge.add(pixel(x, y));
    }
    const words = [...layout[index].matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)<\/word>/g)].map(match => {
      const [left, top, right, bottom] = match.slice(1, 5).map(value => Number(value) * scale), counts = new Map();
      for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.ceil(bottom)); y++) for (let x = Math.max(0, Math.floor(left) - 2); x < Math.min(width, Math.ceil(right) + 2); x++) counts.set(pixel(x, y), (counts.get(pixel(x, y)) ?? 0) + 1);
      const back = channels([...counts].sort((a, b) => b[1] - a[1])[0][0]);
      return { text: match[5].replace(/&(?:amp|lt|gt|quot|#39);/g, entity => entities[entity]), back: hex(back), contrast: Math.max(...[...counts.keys()].map(value => contrast(channels(value), back))) };
    });
    return { edge: [...edge].map(value => hex(channels(value))), words };
  }));
}
