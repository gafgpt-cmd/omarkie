import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { pinProbeTime } from "./large-note-probe.mjs";
import { bundledPlugins } from "../src/plugins/catalog.ts";

const allOff = Object.fromEntries(bundledPlugins.filter(plugin => !plugin.renderer).map(plugin => [plugin.id, { enabled: false }]));
// Each bundled plugin ships as its own chunk, named after its module file.
const chunks = bundledPlugins.filter(plugin => plugin.load).map(plugin => /([\w]+)\.(?:ts|js)\b/.exec(String(plugin.load))[1]);
assert.equal(chunks.length, Object.keys(allOff).length);
const implementations = new RegExp(`/(?:${chunks.join("|")})-[^/]+\\.js$`);

const directory = await mkdtemp(path.join(os.tmpdir(), 'omarkie-plugin-startup-'));
const file = path.join(directory, 'startup.md');
await writeFile(file, '# Startup\n\nDocument remains available.\n\n![Startup image](startup.png)\n', 'utf8');
await writeFile(path.join(directory, 'startup.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=', 'base64'));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: 'zh' }, { pluginDefaults: true });
delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
async function waitForSession(directory, file) {
  const target = await realpath(file), deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try { if (JSON.parse(await readFile(path.join(directory, 'session.json'), 'utf8')).documents?.some(record => record.path === target)) return; } catch { /* session.json may be missing or mid-write; retry until the deadline. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('opened document did not reach the durable session');
}
async function observePaint(page) {
  await page.addInitScript(() => {
    window.firstNotePaint = null;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.name !== 'omarkie:first-document-painted') continue;
        const active = document.querySelector('.document-editor:not([hidden])');
        const mode = entry.detail?.mode;
        const view = active?.querySelector(mode === 'source' ? '.source-surface:not([hidden]) .cm-content' : '.rich-document');
        window.firstNotePaint = { mode, visible: !!view?.getClientRects().length, text: !!view?.textContent, editable: view?.getAttribute('contenteditable') !== 'false', image: !!active?.querySelector('.rich-document img'), richBuilt: !!active?.querySelector('.rich-document [data-cid]') };
      }
    }).observe({ entryTypes: ['mark'] });
  });
}
async function verifyPaint(page, mode, image) {
  await page.waitForFunction(() => window.firstNotePaint !== null);
  const result = await page.evaluate(() => ({ observation: window.firstNotePaint, painted: performance.getEntriesByName('omarkie:first-document-painted')[0]?.startTime, ready: performance.getEntriesByName('omarkie:editor-ready').filter(entry => entry.detail?.mode === window.firstNotePaint.mode)[0]?.startTime }));
  assert.deepEqual(result.observation, { mode, visible: true, text: true, editable: true, image, richBuilt: mode === 'rich' });
  assert.ok(Number.isFinite(result.ready) && result.ready <= result.painted, 'actual editor readiness precedes the document paint mark');
}
const application = await electron.launch({ args: [process.cwd(), ...headlessArguments, file], env });
try {
  const page = await application.firstWindow();
  // Resource Timing omits file:// loads, so plugin chunks are observed as requests.
  let requested = [];
  page.on('request', request => requested.push(request.url()));
  await page.waitForFunction(() => document.querySelector('.document-editor:not([hidden]) .rich-document h1')?.textContent.includes('Startup'));
  await waitForSession(directory, file);
  await observePaint(page);
  await page.reload();
  await page.waitForSelector('.app-shell');
  await page.waitForFunction(() => document.querySelector('.document-editor:not([hidden]) .rich-document h1')?.textContent.includes('Startup'));
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await verifyPaint(page, 'rich', true);
  const pluginResources = async () => requested.filter(name => implementations.test(name));
  // A note opened on its own serves its folder's Glass to local agents over that vault's own bridge sockets; nothing else listens.
  const glassBridge = `${createHash('sha256').update(await realpath(directory)).digest('hex').slice(0, 32)}${path.sep}`;
  const nodeListeners = () => application.evaluate((_, glassBridge) => {
    const { Server } = process.getBuiltinModule('node:net');
    return process._getActiveHandles().filter(handle => handle instanceof Server && handle.listening && !String(handle.address()).includes(glassBridge)).length;
  }, glassBridge);
  assert.equal(await nodeListeners(), 0, 'no Learning mode listener when disabled');
  assert.ok(!requested.some(url => /LearningMode-/.test(url)));
  // A fresh profile turns every bundled plugin on; each loads after the note paints, and page-changing modes wait armed.
  await expect.poll(async () => new Set((await pluginResources()).map(url => implementations.exec(url)[0])).size, { timeout: 30000 }).toBe(chunks.length);
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('plugin-dark')), false, 'dark mode stays armed, not active');
  assert.equal(await page.locator('.document-editor:not([hidden]) .rich-document').getAttribute('contenteditable'), 'true', 'read-only stays armed, not active');
  await page.evaluate(allOff => localStorage.setItem('omarkie-plugins-v1', JSON.stringify({ ...allOff, read_only: { enabled: true } })), allOff);
  await waitForSession(directory, file);
  await page.addInitScript(() => {
    window.documentPaintedBeforePlugin = false;
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.document-editor:not([hidden]) .rich-document h1')?.textContent.includes('Startup')) return;
      observer.disconnect();
      requestAnimationFrame(() => { window.documentPaintedBeforePlugin = !document.querySelector('.document-editor:not([hidden]) .rich-document[contenteditable="false"]'); });
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  requested = []; await page.reload();
  await page.waitForSelector('.app-shell');
  await page.waitForFunction(() => document.querySelector('.document-editor:not([hidden]) .rich-document h1')?.textContent.includes('Startup'));
  await page.waitForFunction(() => document.querySelector('.document-editor:not([hidden]) .rich-document[contenteditable="false"]'));
  assert.equal(await page.evaluate(() => window.documentPaintedBeforePlugin), true);
  await verifyPaint(page, 'rich', true);
  const loaded = await pluginResources();
  assert.equal(loaded.length, 1); assert.match(loaded[0], /read_only/);
  await page.evaluate(allOff => window.desktop.savePluginPreferences(JSON.stringify({ ...allOff, learning_mode: { enabled: true } })), allOff);
  requested = [];
  await page.addInitScript(() => {
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      if (name === 'omarkie:first-document-painted') window.firstLearningPaint = !document.querySelector('.study-rail');
      return mark(name, options);
    };
  });
  let markedBeforeChunk = false;
  await page.route(/\/LearningMode-[^/]+\.js$/, async route => {
    markedBeforeChunk = await page.evaluate(() => window.firstLearningPaint);
    await route.continue();
  });
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForFunction(() => innerWidth > 820);
  await page.reload();
  await page.waitForSelector('.study-rail');
  assert.equal(markedBeforeChunk, true, 'Learning chunk is requested after the first document paint');
  assert.deepEqual(await pluginResources(), []);
  assert.ok(!requested.some(url => /\/runtime-[^/]+\.js$/.test(url)), 'Learning mode does not boot the compatibility runtime');
  assert.equal(await nodeListeners(), 0, 'offline Learning mode opens no listener when enabled');
  console.log('PASS: fresh profile loads every bundled plugin after paint; disabled bundled modules stay unloaded; enabled plugin follows document paint');
} finally { await closeElectron(application); }

// Explicit offs are stored choices: a full restart keeps every bundled plugin off.
const restarted = await electron.launch({ args: [process.cwd(), ...headlessArguments, file], env });
try {
  const page = await restarted.firstWindow(), requested = [];
  page.on('request', request => requested.push(request.url()));
  await page.waitForFunction(() => document.querySelector('.document-editor:not([hidden]) .rich-document h1')?.textContent.includes('Startup'));
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await page.waitForTimeout(1000);
  const stored = await page.evaluate(() => JSON.parse(window.desktop.loadPluginPreferences()));
  for (const id of Object.keys(allOff)) assert.equal(stored[id]?.enabled, false, `${id} stays off after restart`);
  assert.deepEqual(requested.filter(url => implementations.test(url)), []);
  console.log('PASS: explicit plugin offs survive a restart');
} finally { await closeElectron(restarted); }

const fallbackDirectory = await mkdtemp(path.join(os.tmpdir(), 'omarkie-source-startup-'));
const fallbackFile = path.join(fallbackDirectory, 'fallback.md');
await writeFile(fallbackFile, '# Fallback\n\n' + 'source-only '.repeat(30000), 'utf8');
const fallbackEnv = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: fallbackDirectory, OMARKIE_LANGUAGE: 'zh' }, { pluginDefaults: true });
delete fallbackEnv.ELECTRON_RUN_AS_NODE; delete fallbackEnv.OMARKIE_DEV_URL;
const fallbackApplication = await electron.launch({ args: [process.cwd(), ...headlessArguments, fallbackFile], env: fallbackEnv });
const fallbackErrors = []; let fallbackPage;
try {
  const page = await fallbackApplication.firstWindow(); fallbackPage = page;
  page.on('pageerror', error => fallbackErrors.push(error.message)); page.on('crash', () => fallbackErrors.push('renderer crashed'));
  await page.waitForSelector('.document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content');
  await waitForSession(fallbackDirectory, fallbackFile);
  await pinProbeTime(page);
  await observePaint(page); await page.reload();
  await page.waitForSelector('.document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content');
  await verifyPaint(page, 'source', false);
  assert.equal(await page.locator('.source-toggle').getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => localStorage.setItem('omarkie-plugins-v1', JSON.stringify({ read_only: { enabled: true } })));
  await page.reload();
  await page.waitForSelector('.document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content[contenteditable="false"]');
  await verifyPaint(page, 'source', false);
  assert.deepEqual(fallbackErrors, []);
  console.log('PASS: source fallback exists and paints before optional read-only activation');
} catch (error) {
  const evidence = process.env.OMARKIE_QA_DIR || fallbackDirectory;
  await fallbackPage?.screenshot({ path: path.join(evidence, 'source-startup-failure.png'), timeout: 5000 }).catch(() => {});
  await writeFile(path.join(evidence, 'source-startup-failure.json'), JSON.stringify({ directory: fallbackDirectory, errors: fallbackErrors, error: error.stack }, null, 2), 'utf8');
  throw error;
} finally { await closeElectron(fallbackApplication); }
