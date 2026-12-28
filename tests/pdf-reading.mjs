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

/**
 * How well a diagram reads in an exported picture on white paper: the contrast of each word in `flowchart LR; A -->|label| B`
 * against the colour behind it, and of the arrow against the paper. `through` is the contrast of whatever crosses the label
 * where it shows only its background, so the label needs a space; 1 means nothing does. The diagram is the last thing in the
 * picture, so a picture of a whole note works too. It reads pixels, because a picture holds no words or colours to ask for.
 */
export async function diagramReading(picture) {
  const { data, info: { width, height } } = await sharp(picture).flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)], paper = [255, 255, 255];
  const drawn = (x, y) => at(x, y).some(value => value < 255), rowDrawn = y => { for (let x = 0; x < width; x++) if (drawn(x, y)) return true; return false; };
  let bottom = height - 1; while (bottom > 0 && !rowDrawn(bottom)) bottom--;
  let top = bottom; while (top > 0 && rowDrawn(top - 1)) top--;
  // Near the top of the boxes nothing but the boxes is drawn: the arrow and the words sit lower.
  const tall = bottom - top, boxes = [], line = top + Math.round(tall * .15);
  for (let x = 0; x < width; x++) if (drawn(x, line)) { if (x && drawn(x - 1, line)) boxes.at(-1)[1] = x; else boxes.push([x, x]); }
  if (boxes.length !== 2) throw new Error(`two boxes expected in ${picture}, found ${JSON.stringify(boxes)}`);
  const [[start, left], [right, end]] = boxes, middle = top + tall / 2;
  const colours = (from, to, rows) => {
    const counts = new Map();
    for (let y = top; y <= bottom; y++) if (rows((y - middle) / tall)) for (let x = Math.round(from); x <= to; x++) { const key = at(x, y).join(); counts.set(key, (counts.get(key) ?? 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([key]) => key.split(",").map(Number));
  };
  const strongest = (found, back) => Math.max(...found.map(value => contrast(value, back)));
  // The words are looked for above and below the arrow's own row, so the arrow never passes for one.
  const word = (from, to) => { const found = colours(from + (to - from) * .3, to - (to - from) * .3, off => Math.abs(off) > .06 && Math.abs(off) < .25); return strongest(found, found[0]); };
  // The arrow's own rows, read where it leaves the first box. Beside them the label shows its background or a letter.
  const stem = Math.round(left + (right - left) * .05), rows = [];
  for (let y = Math.round(middle - tall * .15); y <= middle + tall * .15; y++) rows.push({ y, crossed: drawn(stem, y) });
  const column = (x, crossed) => rows.filter(row => row.crossed === crossed).map(({ y }) => at(x, y).join()), counts = new Map(), lettered = [];
  for (let x = stem; x < right - (right - left) * .2; x++) for (const key of column(x, false)) counts.set(key, (counts.get(key) ?? 0) + (x > left + (right - left) * .3 ? 1 : 0));
  const [label] = [...counts].sort((a, b) => b[1] - a[1])[0];
  for (let x = stem; x < right - (right - left) * .2; x++) if (column(x, false).some(key => key !== label)) lettered.push(x);
  // The widest gap between letters is a space; its outer thirds may hold the edge of a letter that is widest in the arrow's rows.
  const [from, to] = lettered.slice(1).map((x, index) => [lettered[index], x]).sort((a, b) => b[1] - b[0] - a[1] + a[0])[0] ?? [0, 0], third = (to - from) / 3;
  if (third < 1) throw new Error(`a space expected in the label on the arrow of ${picture}`);
  const crossing = []; for (let x = Math.ceil(from + third); x <= to - third; x++) crossing.push(...column(x, true).map(key => key.split(",").map(Number)));
  const through = strongest(crossing, label.split(",").map(Number));
  return { words: [word(start, left), word(left, right), word(right, end)], through, arrow: strongest(colours(left + (right - left) * .1, left + (right - left) * .2, off => Math.abs(off) < .1), paper) };
}
