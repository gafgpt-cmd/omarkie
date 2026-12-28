import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { JSDOM } from 'jsdom';
const exec = promisify(execFile);
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://editor.test/' });
for (const key of ['window', 'document', 'DOMParser', 'HTMLElement', 'Node']) globalThis[key] = dom.window[key];
const { exportDiagramBlocks, renderMarkdown } = await import('../src/editor/markdown.ts');
const { conversionMarkdown } = await import('../src/editor/print.ts');
const { convertExport, pandocPath } = await import('../electron/interchange.mjs');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=';
test('conversion embeds reference images and sized HTML images while preserving code, math and footnotes', async () => {
  const source = `# 中文\n\n![inline](${png})\n\n<img src="${png}" alt="尺寸" width="120" />\n\n![参考][fig]\n\n[fig]: ${png} "title"\n\n行内 $E=mc^2$ 和脚注[^n]。\n\n[^n]: 脚注内容\n\n\`\`\`text\n![code](missing.png)\n\`\`\`\n`;
  const root = document.createElement('article'); root.append(JSDOM.fragment(renderMarkdown(source, 'fixture')));
  const converted = await conversionMarkdown(source, root);
  assert.ok(converted.includes(`src="${png}"`) && converted.includes('width="120"'));
  assert.ok(converted.includes(`[fig]: ${png} "title"`));
  assert.ok(converted.includes('![code](missing.png)'));
  assert.ok(converted.includes('$E=mc^2$') && converted.includes('[^n]: 脚注内容'));
});
test('missing export resources fail explicitly instead of producing a broken converted file', async () => {
  await assert.rejects(conversionMarkdown('![missing](no-file.png)', document.createElement('article')), /无法读取导出图片/);
});
test('LaTeX and MediaWiki conversions draw the pictures their readers cannot open, or would turn over, and keep every other one', async () => {
  const exif = value => 'data:image/jpeg;base64,' + Buffer.from(`ffd8ffe100224578696600004d4d002a000000080001011200030000000100${value}000000000000`, 'hex').toString('base64');
  const sideways = exif('06'), upright = exif('01'), webp = 'data:image/webp;base64,UklGRg==', vector = 'data:image/svg+xml;base64,PHN2Zy8+';
  const source = [png, upright, sideways, webp, 'drawing.svg'].map((url, index) => `![picture ${index}](${url})`).join('\n\n') + `\n\n<img src="${webp}" width="120">\n`;
  const root = document.createElement('article'); root.append(JSDOM.fragment(renderMarkdown(source, 'fixture')));
  const canvas = dom.window.HTMLCanvasElement.prototype, { getContext, toDataURL } = canvas, { Image } = globalThis, drawn = [];
  canvas.getContext = () => ({ fillRect() {}, drawImage(image) { drawn.push(image.src); } });
  canvas.toDataURL = type => `data:${type};base64,ZHJhd24=`;
  window.desktop = { readResource: async () => ({ ok: true, value: { mime: 'image/svg+xml', base64: 'PHN2Zy8+' } }) };
  globalThis.Image = class { naturalWidth = 30; naturalHeight = 20; async decode() {} };
  try {
    assert.equal((await conversionMarkdown(source, root)).includes('ZHJhd24='), false);
    const converted = await conversionMarkdown(source, root, undefined, 'latex');
    assert.deepEqual([...converted.matchAll(/data:[^)"]+/g)].map(match => match[0]), [png, upright, 'data:image/jpeg;base64,ZHJhd24=', ...Array(3).fill('data:image/png;base64,ZHJhd24=')]);
    assert.deepEqual(drawn, [sideways, webp, vector]);
    assert.match(converted, /<img src="data:image\/png;base64,ZHJhd24=" width="120">/);
    // A wiki takes GIF and WebP, turns a photo itself, and would show a drawing at twice its size without its width.
    const wiki = await conversionMarkdown(source, root, undefined, 'mediawiki');
    assert.deepEqual([...wiki.matchAll(/data:[^)"]+/g)].map(match => match[0]), [png, upright, sideways, webp, 'data:image/png;base64,ZHJhd24=', webp]);
    assert.deepEqual([...wiki.matchAll(/\{width=(\d+)/g)].map(match => match[1]), ['30']);
    globalThis.Image = class { async decode() { throw new Error('unreadable'); } };
    await assert.rejects(conversionMarkdown(source, root, undefined, 'latex'), /无法读取导出图片/);
  } finally { Object.assign(canvas, { getContext, toDataURL }); globalThis.Image = Image; delete window.desktop; }
});
test('diagram export recognizes spaced and nested fences without consuming surrounding Markdown', () => {
  const first = '``` mermaid\r\ngraph TD\r\n  A --> B\r\n```\r\n';
  const second = '> ~~~mermaid\r\n> graph LR\r\n> Start --> Finish\r\n> ~~~\r\n';
  const code = '````text\r\n```mermaid\r\nNot a diagram\r\n```\r\n````\r\n';
  const source = `${code}\r\n${first}\r\n${second}\r\nKeep this paragraph.`;
  const blocks = exportDiagramBlocks(source);
  assert.deepEqual(blocks.map(block => [block.language, block.body, block.prefix, source.slice(block.from, block.to)]), [
    ['mermaid', 'graph TD\n  A --> B\n', '', first],
    ['mermaid', 'graph LR\nStart --> Finish\n', '> ', second],
  ]);
});
// jsdom draws nothing, so a diagram stands in as an empty SVG and its picture as one pixel.
async function rasterMarkdown(source) {
  const root = document.createElement('article');
  root.append(JSDOM.fragment(renderMarkdown(source, 'fixture')));
  for (const diagram of root.querySelectorAll('.mermaid-block')) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width: 20, height: 30 } } });
    diagram.replaceChildren(svg);
  }
  const canvas = dom.window.HTMLCanvasElement.prototype;
  const { getContext, toDataURL } = canvas;
  const { Image, XMLSerializer } = globalThis;
  canvas.getContext = () => ({ fillRect() {}, drawImage() {} });
  canvas.toDataURL = () => png;
  globalThis.Image = class { async decode() {} };
  globalThis.XMLSerializer = dom.window.XMLSerializer;
  try { return await conversionMarkdown(source, root); }
  finally {
    Object.assign(canvas, { getContext, toDataURL });
    Object.assign(globalThis, { Image, XMLSerializer });
  }
}
test('raster conversion keeps diagrams separate from adjacent paragraphs in quotes and list items', async () => {
  const source = '> Before quote\n> ``` mermaid\n> graph TD\n> A --> B\n> ```\n> After quote\n\n- Before list\n  ```mermaid\n  graph TD\n  A --> B\n  ```\n  After list\n-\n  ```mermaid\n  graph TD\n  A --> B\n  ```\n  After empty item\n';
  const output = document.createElement('article');
  output.append(JSDOM.fragment(renderMarkdown(await rasterMarkdown(source), 'fixture')));
  assert.deepEqual([...output.children].map(node => node.tagName), ['BLOCKQUOTE', 'UL']);
  for (const [container, label] of [[output.querySelector('blockquote'), 'quote'], [output.querySelector('li'), 'list']]) {
    assert.deepEqual([...container.children].map(p => p.textContent.trim()), [`Before ${label}`, '', `After ${label}`]);
    assert.equal(container.querySelector('img')?.getAttribute('src'), png);
  }
  const emptyItem = output.querySelector('li + li');
  assert.deepEqual([...emptyItem.children].map(p => p.textContent.trim()), ['', 'After empty item']);
  assert.ok(emptyItem.firstElementChild.outerHTML.includes(png));
});
test('an exported diagram has no caption the writer did not write, and a picture keeps the one they wrote', { skip: !(await pandocPath()) }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'conversion-')); t.after(() => rm(root, { recursive: true, force: true }));
  const diagram = '```mermaid\ngraph TD\nA --> B\n```\n';
  const markdown = await rasterMarkdown(`Before\n\n${diagram}\nAfter\n\n${diagram.replace(/^(?=.)/gm, '> ')}\n- Item\n\n${diagram.replace(/^(?=.)/gm, '  ')}\n![Written caption](${png})\n`);
  for (const [format, reader] of Object.entries({ docx: 'docx', odt: 'odt', epub: 'epub', latex: 'latex', rst: 'rst', textile: 'textile', revealjs: 'html' })) {
    const file = path.join(root, `diagram.${format}`);
    await convertExport(root, format, markdown, '', file);
    const { stdout } = await exec(await pandocPath(), [file, `--from=${reader}`, '--to=html'], { cwd: root });
    const page = JSDOM.fragment(stdout);
    assert.equal(page.textContent.replace(/\s+/g, ' ').trim(), 'Before After Item Written caption', `${format} shows only the writer's words`);
    // Pandoc writes no picture descriptions into OpenDocument, and does not read a slide's lazy pictures back.
    if (format === 'odt') continue;
    const pictures = format === 'revealjs' ? JSDOM.fragment(await readFile(file, 'utf8')) : page;
    assert.deepEqual([...pictures.querySelectorAll('img')].map(picture => picture.alt.replace(/\s+/g, ' ')), ['图表', '图表', '图表', 'Written caption'], `${format} describes each picture`);
  }
});
