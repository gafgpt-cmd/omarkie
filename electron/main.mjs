import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  protocol,
  net,
  shell,
  session,
  clipboard,
  safeStorage,
  desktopCapturer,
  webContents,
  crashReporter,
} from "electron";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { byteRange } from "./byte-range.mjs";
import { glassDrainer } from "./glass-drain.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Workspace } from "./workspace.mjs";
import { randomUUID } from "node:crypto";
import { atomicWrite, atomicWriteSync, DocumentStore } from "./store.mjs";
import { installCrashLogging } from "./crash-log.mjs";
import { moveExclusive } from "./move-exclusive.mjs";
import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import { launchFiles, launchLinks } from "./launch-files.mjs";
import { readOmarchyTheme, watchOmarchyTheme } from "./omarchy.mjs";
import { languages, resolveLanguage } from "../shared/i18n.mjs";
import { t, useLanguage } from "./i18n.mjs";
import { blocksRequest } from "./network.mjs";
import { openShowcase, showcaseDocuments, showcaseFolderName, showcaseSource } from "./showcase.mjs";
import { dictionaryDownloadURL, dictionarySource, seedDictionaries } from "./spellcheck.mjs";
import { convertPdf, isOfficeDocument, isPdf, pdfConverter, renderOfficeToPdf, resolveDocumentPdf, siblingMarkdown } from "./pdf.mjs";
import { ttsTextLimit } from "../shared/tts.mjs";
import { keepStoresAway, settleHome, storeHome, storeHomesIn } from "./store-home.mjs";
import { authorizeVaultRoot, findExistingAncestorStore, resolveNoteScope } from "./note-scope.mjs";
// Feature modules load on first use, not before the window (launch budget, tests/perf-budgets.json).
// Asset modules a first document needs are warmed once the window's page has loaded.
// A loose note adopts its folder only when that folder is small enough to scan whole.
const adoptEntryLimit = 500;
const interchange = () => import("./interchange.mjs");
const documentWorkflows = () => import("./document-workflows.mjs");
const pluginHost = () => import("./plugins.mjs");
const resources = () => import("./resources.mjs");
const backgrounds = () => import("./background.mjs");
const glassExports = () => import("./glass-export.mjs");
// OMARKIE_DEBUG_LOG=<file>: startup marks, Glass startup steps, dirty/save timings, photo requests and
// main/renderer stalls, one line each; off by default.
const debugLogFile = process.env.OMARKIE_DEBUG_LOG?.trim();
function debugLog(...parts) {
  if (!debugLogFile) return;
  try { appendFileSync(debugLogFile, `${new Date().toISOString()} ${parts.join(" ")}\n`); } catch { /* diagnostics never break the app */ }
}
const elapsed = since => `${Math.round(performance.now() - since)}ms`;
const traceStartup = process.env.OMARKIE_TRACE_STARTUP === "1";
// Epoch-stamped stages for tests/perf-desktop.mjs; process start is performance.timeOrigin.
const startupTrace = traceStartup ? (globalThis.omarkieStartupTrace = []) : null;
function startupMark(name, detail) {
  debugLog("startup", name, `${Math.round(performance.now())}ms`, detail ? JSON.stringify(detail) : "");
  if (!traceStartup || startupTrace.length > 200) return;
  performance.mark(`omarkie:${name}`);
  startupTrace.push({ name, at: performance.timeOrigin + performance.now(), ...detail });
  console.log(`[startup] ${name} ${performance.now().toFixed(1)}ms`);
}
startupMark("main-module-evaluated");
// App milestones a test or a diagnostic waits on instead of guessing a duration: Glass state and saves flushed to disk.
// Read through Playwright's application.evaluate; `changed` resolves on the next milestone, or after `ms` at the latest.
const readinessState = { version: 0, glass: "off", glassError: "", dirty: false, saves: 0, saveFailures: 0, lastSaveError: "" };
let readinessWaiters = [];
const readiness = globalThis.omarkieReadiness = {
  snapshot: () => ({ ...readinessState }),
  update(patch) {
    Object.assign(readinessState, patch);
    readinessState.version += 1;
    const waiting = readinessWaiters;
    readinessWaiters = [];
    for (const wake of waiting) wake();
  },
  changed(version, ms) {
    if (version !== readinessState.version) return Promise.resolve({ ...readinessState });
    return new Promise(resolve => {
      const wake = () => { clearTimeout(timer); resolve({ ...readinessState }); };
      const timer = setTimeout(() => { readinessWaiters = readinessWaiters.filter(item => item !== wake); wake(); }, ms);
      readinessWaiters.push(wake);
    });
  },
};
if (debugLogFile) {
  let tick = performance.now();
  setInterval(() => { const now = performance.now(), late = now - tick - 100; if (late > 250) debugLog("main-stall", `${Math.round(late)}ms`); tick = now; }, 100).unref();
  // A busy renderer main thread delays input handling and the autosave timer alike.
  let probing = false;
  setInterval(() => {
    const contents = window?.webContents;
    if (probing || !contents || contents.isDestroyed() || contents.isLoading()) return;
    probing = true;
    const began = performance.now();
    contents.executeJavaScript("0").then(() => { const late = performance.now() - began; if (late > 250) debugLog("renderer-stall", `${Math.round(late)}ms`); }, () => {}).finally(() => { probing = false; });
  }, 250).unref();
}
// Tests hold Glass startup back after the bridge binds to model a slow machine.
const testGlassDelay = Number(process.env.OMARKIE_TEST_GLASS_DELAY_MS) || 0;
// Tests hold the Glass close back before the watcher unsubscribes to model a close still in flight at quit.
const testGlassCloseDelay = Number(process.env.OMARKIE_TEST_GLASS_CLOSE_DELAY_MS) || 0;
// Each wait a quit can hang on writes its start and end to stderr; tests/desktop-launch.mjs names those that never end.
const testQuitWaits = process.env.OMARKIE_TEST_QUIT_WAITS === "1";
function quitWait(name, work) {
  if (testQuitWaits && work) {
    const say = mark => console.error(`Omarkie quit wait ${mark}: ${name}`);
    say("began");
    void work.then(() => say("ended"), () => say("ended"));
  }
  return work;
}
// Tests hold app Glass replies to model slow IPC: with this set, a test installs globalThis.omarkieTestGlassHold in the main process.
const testGlassHold = process.env.OMARKIE_TEST_GLASS_HOLD === "1";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const development = process.env.OMARKIE_DEV_URL;
let tutorSessions, tutorLoading;
// Tutor answers cite the open vault through its own lexical index: no network, nothing stored.
async function tutorCitations(root, query) {
  await glassRuntime.started;
  const sync = glassRuntime.sync;
  return sync && glassRuntime.root === root ? sync.cite(query) : [];
}
function detachTutor(contents) { if (tutorLoading) void tutorLoading.then(() => tutorSessions?.detach(contents)).catch(() => {}); }
if (process.env.OMARKIE_DATA_DIR)
  app.setPath("userData", process.env.OMARKIE_DATA_DIR);
app.setName("Omarkie");
installCrashLogging({ app, crashReporter });
seedDictionaries(dictionarySource(root), app.getPath("userData"));
storeHomesIn(app.getPath("userData"));
protocol.registerSchemesAsPrivileged([
  { scheme: "omarkie", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  {
    scheme: "omarkie-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
let languageChoice = "auto", language = "zh", buildMenu = () => {}, remoteImages = false, remoteEmbeds = false;
let viewChecked = {};
const checkedActions = ["autosave", "source", "focus", "typewriter", "sidebar", "outline", "files", "file-tree", "reading-layers", "page-only", "fold", "glass", "shared-glass", "spellcheck", "history-panel"];
let menuDefinitions = [], viewDisabled = true, viewContext = "";
const commandEnabled = item => !item.context || !viewDisabled && (!["rich", "table"].includes(item.context) || !viewChecked.source) && (item.context !== "table" || viewContext === "table_open");
function applyLanguage(choice) {
  languageChoice = choice;
  language = resolveLanguage(choice, app.getPreferredSystemLanguages());
  useLanguage(language);
}
let window,
  store, workspace,
  dirty = false,
  closing = false;
const pending = [], pendingPdfs = [], pendingLinks = [];
let rendererReady = false;
// Glass storage and index modules load once the first window is shown: their import holds the main thread ~0.5 s.
let firstWindowShown;
const firstWindowSettled = new Promise(resolve => { firstWindowShown = resolve; });
let revealWindow = () => {};
let speech;
function stopSpeech() { speech?.abort(); speech = undefined; }

const pluginToken = randomUUID();
const authorizedPlugin = item => item && ({ ...item, url: item.url + "?token=" + pluginToken });
function openFiles(files) {
  for (const file of files) {
    if (window && rendererReady) (isPdf(file) ? openPdf(file) : store.open(file))
      .then(document => document && send({ action: "opened", document })).catch(showError);
    else pending.push(file);
  }
}
// A dragged fold line's link: the renderer opens the vault note at the line, in Fold view at its stop, once its folder is listed.
function openLinks(links) {
  if (window && rendererReady) for (const link of links) send({ action: "open-note", note: link.note, line: link.line, stop: link.stop });
  else pendingLinks.push(...links);
}
if (process.platform !== "darwin") {
  if (process.platform === "win32") app.setAppUserModelId("org.omarkie.desktop");
  if (!app.requestSingleInstanceLock()) app.quit();
  else {
    pending.push(...launchFiles(process.argv, app.isPackaged));
    pendingLinks.push(...launchLinks(process.argv));
    app.on("second-instance", (_, argv, cwd) => {
      openFiles(launchFiles(argv, app.isPackaged, cwd));
      openLinks(launchLinks(argv));
      if (window?.isMinimized()) window.restore();
      window?.show();
      window?.focus();
    });
  }
}
app.on("open-url", (event, url) => {
  event.preventDefault();
  openLinks(launchLinks([url]));
});
app.on("open-file", (event, file) => {
  event.preventDefault();
  openFiles([file]);
});
const send = (command) =>
  window?.webContents.send(
    "app:command",
    typeof command === "string" ? { action: command } : command,
  );
// Open errors go to the window's message bar; a native error box blocks the app (and aborts headless runs).
const showError = (error) => window && rendererReady ? send({ action: "notice", message: error.message }) : console.error(error);
// A PDF opens as its Markdown copy; without a converter, or when conversion fails, it can open in the PDF viewer.
async function openPdf(file) {
  const sibling = await siblingMarkdown(file);
  if (sibling) return await store.open(sibling);
  let reason;
  try {
    const converter = await pdfConverter(store.dataDir);
    if (converter) {
      send({ action: "notice", message: t("正在把“{{name}}”转换为 Markdown…", { name: path.basename(file) }) });
      return await store.open(await convertPdf(file, store.dataDir, converter));
    }
    reason = t("未找到 PDF 转换器：请在 PATH 中提供 pdf-md，或设置 OMARKIE_PDF_CONVERTER。");
  } catch (error) { reason = String(error.stderr || "").trim().split("\n").at(-1) || error.message; }
  const answer = await dialog.showMessageBox(window, { type: "info", message: t("无法把“{{name}}”转换为 Markdown。", { name: path.basename(file) }), detail: reason, buttons: [t("取消"), t("在 PDF 阅读器中打开")], defaultId: 1, cancelId: 0 });
  if (answer.response === 1) { const failure = await shell.openPath(file); if (failure) throw new Error(failure); }
  return null;
}
const handshakes = new Map();
const timedOutPrepares = new Set();
ipcMain.on("workspace:prepared", (event, id, value) => {
  if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) return;
  const finish = handshakes.get(id);
  if (finish) { finish(value); return; }
  if (timedOutPrepares.delete(id) && value) void prepareOperation("release", {}).catch(() => {});
});
function prepareOperation(phase, change) {
  if (!window || window.isDestroyed()) return Promise.reject(new Error(t("文件操作已取消。")));
  return new Promise((resolve, reject) => {
    const id = randomUUID(), timeout = setTimeout(() => { handshakes.delete(id); if (phase === "prepare") timedOutPrepares.add(id); reject(new Error(t("文件操作等待超时。"))); }, 30000);
    handshakes.set(id, value => { clearTimeout(timeout); handshakes.delete(id); resolve(value); });
    try { window.webContents.send("workspace:operation", id, phase, change); }
    catch (error) { clearTimeout(timeout); handshakes.delete(id); reject(error); }
  });
}
// Glass and study sheet writes the page still holds in its queue must land before a quit, a close or a reload ends it.
const glassDrains = glassDrainer();
let glassDrained = false, pageDrain = null;
ipcMain.on("glass:drained", (event, id) => { if (event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame) glassDrains.drained(id); });
// A renderer error the page could not show in place lands in the main-process log, so a blank or broken view leaves a trace.
ipcMain.on("app:renderer-error", (event, report) => {
  if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame || typeof report !== "string") return;
  console.error(`Omarkie renderer error: ${report.slice(0, 8000)}`);
});
// will-navigate blocks a renderer location.reload(), so the recovery view asks here.
ipcMain.on("app:reload-window", event => {
  if (event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame) void drainGlassWrites().then(() => window?.webContents.reload());
});
const canDrainWrites = () => Boolean(window && !window.isDestroyed() && rendererReady && (glassRuntime.service || outsideGlass.size || store?.folder));
function drainGlassWrites() {
  if (!canDrainWrites()) return Promise.resolve();
  return pageDrain ??= quitWait("Glass writes", glassDrains.drain(window.webContents)).finally(() => { pageDrain = null; });
}
// An export never replaces an open note, by whatever path the dialog reached it.
async function exportTarget(file) {
  const real = value => realpath(value).catch(() => path.resolve(value));
  const chosen = await real(file);
  for (const record of store.records.values())
    if (record.path && chosen === await real(record.path)) throw new Error(t("That file is an open note. Choose a different name."));
  return file;
}
let operationQueue = Promise.resolve();
async function fileOperationNow(operation) {
  let prepared = false;
  try {
    if (operation.action === "trash") { const answer = await dialog.showMessageBox(window, { message: t("移到废纸篓？"), detail: operation.path, buttons: [t("取消"), t("移到废纸篓")], cancelId: 0 }); if (answer.response !== 1) return null; }
    if (!await prepareOperation("prepare", { removedPath: operation.action === "trash" ? operation.path : undefined })) throw new Error(t("文件操作已取消。"));
    prepared = true;
    const execute = move => workspace.execute(operation, store, file => shell.trashItem(file), move);
    const folder = operation.action === "undo" ? workspace.undo?.folder : store.folder;
    const storeRoot = folder ? (await findExistingAncestorStore(folder, noteScopeOptions()) ?? folder) : null;
    const movedDeck = ["rename", "move", "undo", "trash"].includes(operation.action);
    const change = movedDeck
      ? await (await import("./reading-store.mjs")).moveReadingEntries(storeRoot, execute, operation.action === "trash" ? operation.path : undefined) : await execute();
    workspace.apply(change, store);
    if (change.fromPath && storeRoot) {
      const { followRename } = await import("./canvas-store.mjs");
      await followRename(storeRoot, change.fromPath, change.toPath, storeRoot === store.folder ? await canvasHome() : undefined).catch(error => console.error(`Omarkie could not move the boards: ${error.message}`));
    }
    if (change.fromPath) {
      if (storeRoot === glassRuntime.root) {
        await glassRuntime.sync?.moved(change.fromPath, change.toPath).catch(error => debugLog("glass move", error.message));
      } else if (storeRoot && outsideGlass.has(storeRoot)) {
        const outsideService = outsideGlass.get(storeRoot)?.service;
        if (outsideService && !outsideService.readOnly) {
          const fromRel = path.relative(storeRoot, change.fromPath).split(path.sep).join("/");
          const toRel = path.relative(storeRoot, change.toPath).split(path.sep).join("/");
          const note = outsideService.notesByPath.get(fromRel);
          if (note) await outsideService.recordMove(note, toRel).catch(error => debugLog("outside glass move", error.message));
          else if (outsideService.currentNotes().some(item => item.path.startsWith(`${fromRel}/`))) {
            await outsideService.recordFolder(fromRel, toRel).catch(error => debugLog("outside glass folder move", error.message));
          }
        }
      }
    }
    if (movedDeck) markDeck();
    await prepareOperation("commit", change); return change;
  } finally {
    if (prepared && window && !window.isDestroyed()) await prepareOperation("release", {}).catch(() => {});
  }
}
let bibliography;

// G17 agent parity: an ink magnet id is the region. The renderer rasterises the stroke it is
// already painting, then the local text reader reads it. Read-only; no journal write.
async function glassOcrRegion(payload) {
  const { dataUrlBytes, runOcr } = await import("./ocr.mjs");
  const id = typeof payload?.magnet === "string" ? payload.magnet : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("--region must be an ink magnet id.");
  if (!window) throw new Error("Open Omarkie to read an ink region.");
  const dataUrl = await window.webContents.executeJavaScript(`window.__omarkieInkPng?.(${JSON.stringify(id)}) ?? null`, true);
  const bytes = dataUrlBytes(dataUrl);
  if (!bytes) throw new Error("That ink stroke is not on screen.");
  return runOcr(bytes, language);
}

let glassRuntime = { folder: null, root: null, service: null, sync: null, syncEngine: null, driveEngine: null, close: null, error: null, bridgeState: null, priority: null, started: Promise.resolve() };
// Glass services for saved notes outside the open Files folder: reuse any existing .omarkie
// store, and otherwise keep storage in app data so outside folders stay untouched.
const outsideGlass = new Map();
function broadFolders() {
  return [
    ...["home", "downloads", "desktop"].map(name => { try { return app.getPath(name); } catch { return null; } }),
    ...["Downloads", "Desktop"].map(name => path.join(os.homedir(), name)),
    os.tmpdir(),
    "/tmp",
  ].filter(Boolean);
}
const noteScopeOptions = () => ({ appData: app.getPath("userData"), broadFolders: broadFolders() });
function glassServiceSync(requestedVault) {
  if (!requestedVault || requestedVault === glassRuntime.root || requestedVault === glassRuntime.folder) return glassRuntime.service;
  return outsideGlass.get(requestedVault)?.service ?? null;
}
async function openOutsideGlass(root) {
  if (glassQuitting) throw new Error("Glass storage is closing.");
  const existing = outsideGlass.get(root);
  if (existing) return existing.service ?? existing.opening;
  const entry = { service: null, opening: null };
  const work = (async () => {
    const { GlassService } = await import("./glass-service.mjs");
    if (glassQuitting || outsideGlass.get(root) !== entry) throw new Error("The Glass workspace changed.");
    await settleHome(root);
    const service = await new GlassService({
      root,
      appData: app.getPath("userData"),
      t,
      trashItem: file => shell.trashItem(file),
      preferOutside: true,
    }).open({ passive: true });
    if (glassQuitting || outsideGlass.get(root) !== entry) {
      await service.close().catch(() => {});
      throw new Error("The Glass workspace changed.");
    }
    entry.service = service;
    service.subscribe(status => window?.webContents.send("glass:storage", status));
    return service;
  })();
  entry.opening = work;
  outsideGlass.set(root, entry);
  trackGlass(work.catch(() => {}));
  try {
    return await work;
  } catch (error) {
    if (outsideGlass.get(root) === entry) outsideGlass.delete(root);
    throw error;
  }
}
async function closeOutsideGlass(onlyRoot = null) {
  const entries = onlyRoot
    ? (outsideGlass.has(onlyRoot) ? [[onlyRoot, outsideGlass.get(onlyRoot)]] : [])
    : [...outsideGlass.entries()];
  for (const [root] of entries) outsideGlass.delete(root);
  await Promise.all(entries.map(async ([, entry]) => {
    const service = entry.service ?? await entry.opening?.catch(() => null);
    await quitWait("Outside Glass storage", service?.close())?.catch(() => {});
  }));
}
async function glassServiceFor(requestedVault) {
  const authorized = await authorizeVaultRoot(store, requestedVault, noteScopeOptions());
  if (!authorized) {
    if (requestedVault !== undefined && requestedVault !== null) throw new Error("The Glass workspace changed.");
    throw new Error(t("请先打开文件夹并保存文档。"));
  }
  if (authorized.inOpenFolder) {
    const folder = store?.folder ?? null;
    if (glassRuntime.error) { glassRuntime.folder = null; glassRuntime.error = null; }
    await syncGlass(folder);
    if (folder !== (store?.folder ?? null) || (glassRuntime.service && glassRuntime.folder !== folder))
      throw new Error("The Glass workspace changed.");
    if (!glassRuntime.service) throw glassRuntime.error ?? new Error(t("请先打开文件夹并保存文档。"));
    return { service: glassRuntime.service, root: glassRuntime.root, folder, inOpenFolder: true };
  }
  const service = await openOutsideGlass(authorized.root);
  return { service, root: authorized.root, folder: authorized.root, inOpenFolder: false };
}
let syncTokens;
// Fold of the open vault: loads on first use and closes with the vault's Glass storage.
let foldRuntime = null, readPreferences = () => null;
function foldHost() {
  foldRuntime ??= import("./fold-host.mjs").then(({ FoldHost }) => new FoldHost({
    glass: vault => glassServiceSync(vault),
    preferences: () => { try { return JSON.parse(readPreferences() ?? "null"); } catch { return null; } },
    language: () => language,
    appData: app.getPath("userData"),
    send: event => window?.webContents.send("fold:progress", event),
  }));
  return foldRuntime;
}
let studyPlanRuntime = null;
function studyPlanHost() {
  studyPlanRuntime ??= import("./study-plan-host.mjs").then(({ StudyPlanHost }) => new StudyPlanHost({
    glass: () => glassRuntime.service,
    appData: app.getPath("userData"),
    online: () => net.isOnline(),
    send: event => window?.webContents.send("study-plan:progress", event),
  }));
  return studyPlanRuntime;
}
async function tokenStore() {
  const { SyncTokenStore } = await import("./sync-token.mjs");
  syncTokens ??= new SyncTokenStore({ file: path.join(app.getPath("userData"), "sync-tokens.json"), safeStorage });
  return syncTokens;
}
// The window shows a note before its folder has finished opening; a sync request made then waits for it.
async function openedFolder() {
  if (!glassRuntime.root) await syncGlass();
  if (!glassRuntime.root) throw new Error("Open a note folder before syncing.");
}
// Git sync and the Glass service load on first use, not during main-module evaluation (tests/perf-desktop.mjs launch stages).
async function syncEngine() {
  await openedFolder();
  const runtime = glassRuntime, [{ GitSync }, tokens] = await Promise.all([import("./git-sync.mjs"), tokenStore()]);
  if (runtime !== glassRuntime) throw new Error("Open a note folder before syncing.");
  glassRuntime.syncEngine ??= new GitSync({ root: glassRuntime.root, appData: app.getPath("userData"), service: glassRuntime.service, store, tokenStore: tokens });
  return glassRuntime.syncEngine;
}
// Drive sync through rclone: loads only when the Sync dialog asks for it.
async function driveEngine() {
  await openedFolder();
  const runtime = glassRuntime, { DriveSync } = await import("./drive-sync.mjs");
  if (runtime !== glassRuntime) throw new Error("Open a note folder before syncing.");
  glassRuntime.driveEngine ??= new DriveSync({ root: glassRuntime.root, appData: app.getPath("userData"), service: glassRuntime.service, store });
  return glassRuntime.driveEngine;
}
function announceGlass(request, result, folder) {
  if (folder !== store?.folder && !outsideGlass.has(folder)) return;
  const action = request?.action;
  if (!(action === "card" && request.mode === "review") &&
    !["add", "set", "delete", "restore", "undo", "redo", "bring", "clip-save", "layer", "board", "merge-accept", "merge-undo", "flatten-accept", "lift-up",
      "swap-apply", "swap-restore", "swap-propose", "swap-dismiss",
      "srs-card", "srs-answer", "srs-review", "srs-rescue", "study-set"].includes(action)) return;
  const markdownChanged = action === "swap-apply" && result?.applied === true && result.swap?.mode === "replace" ||
    action === "swap-restore" && result?.restored === true && result.noteUnchanged === false ||
    (action === "undo" || action === "redo") && result?.markdownChanged === true;
  window?.webContents.send("glass:changed", { note: request.note, action, ...(folder ? { vault: folder } : {}), ...(markdownChanged ? { markdownChanged } : {}) });
}

// One review queue: study-deck cards and their answers join the vault's FSRS queue before a study read.
const deckQueues = new WeakMap();
let deckEpoch = 0;
const deckReads = /^(?:srs-|study-cards$)/;
function deckSignature(root) {
  return stat(path.join(storeHome(root), "store.jsonl"), { bigint: true })
    .then(info => `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`, error => error.code === "ENOENT" ? "" : null);
}
function markDeck() {
  deckEpoch += 1;
  if (window && !window.isDestroyed()) window.webContents.send("glass:changed", { action: "srs-card" });
}
function syncDeck(service = glassRuntime.service, root = glassRuntime.root) {
  if (!service || !root) return Promise.resolve();
  let state = deckQueues.get(service);
  if (!state) { state = { epoch: -1, signature: null, run: Promise.resolve() }; deckQueues.set(service, state); }
  const targetEpoch = deckEpoch;
  state.run = state.run.then(async () => {
    if (service.closed) return;
    await settleHome(root);
    const signature = await deckSignature(root);
    if (state.epoch === targetEpoch && signature !== null && signature === state.signature) return;
    state.epoch = targetEpoch;
    const [{ deckSnapshot }, { syncDeckQueue }] = await Promise.all([import("./reading-store.mjs"), import("./deck-queue.mjs")]);
    if (service.closed) return;
    await syncDeckQueue(service, await deckSnapshot(root));
    const after = await deckSignature(root);
    state.signature = after === signature ? signature : null;
  }).catch(error => { state.epoch = -1; state.signature = null; debugLog("deck-queue", error.message); });
  return state.run;
}

let glassQueue = Promise.resolve();
// Glass starts and closes still in flight. A quit waits for every one: a process that exits with a native
// watcher subscribe or unsubscribe pending is aborted by @parcel/watcher (napi_fatal_error, core dump).
const glassWork = new Set();
let glassQuitting = false;
function trackGlass(work) {
  const done = () => { glassWork.delete(work); };
  glassWork.add(work);
  work.then(done, done);
  return work;
}
function syncGlass(folder = store?.folder ?? null) {
  if (glassQuitting) return Promise.resolve();
  // Marked before the queued run starts: a caller answered by this IPC must already see Glass as starting.
  if (folder !== glassRuntime.folder && readinessState.glass !== "starting") readiness.update({ glass: folder ? "starting" : "off", glassError: "" });
  const run = trackGlass(glassQueue.then(() => glassQuitting ? undefined : syncGlassNow(folder)));
  glassQueue = run.catch(() => {});
  return run;
}
let glassRetry = null, glassRetries = 0;
// A bridge that failed to bind must heal itself: agents call the CLI as soon as the folder is open.
function scheduleGlassRetry(folder) {
  if (glassRetry || glassRetries >= 3 || !folder) return;
  glassRetries += 1;
  glassRetry = setTimeout(() => {
    glassRetry = null;
    // Decided inside the queue: a startup still opening storage finishes before the retry looks at it.
    const run = glassQueue.then(() => {
      if (glassRuntime.service && glassRuntime.close) return;
      if (glassRuntime.folder && glassRuntime.folder !== folder) return;
      // Open storage is serving writes: rebind only the bridge, never close the service under them.
      if (glassRuntime.service) return glassRuntime.folder === folder ? bindGlassBridge(folder) : null;
      glassRuntime.folder = null;
      glassRuntime.error = null;
      return syncGlassNow(folder);
    });
    glassQueue = run.catch(() => {});
  }, 1_000);
  glassRetry.unref?.();
}
function closeGlassRuntime(options) { return trackGlass(closeGlassRuntimeNow(options)); }
async function closeGlassRuntimeNow({ outside = true } = {}) {
  if (glassRetry) { clearTimeout(glassRetry); glassRetry = null; }
  glassRetries = 0;
  const current = glassRuntime, readers = { Fold: foldRuntime, "Study plan": studyPlanRuntime };
  foldRuntime = studyPlanRuntime = null;
  await Promise.all(Object.entries(readers).map(([name, reader]) => quitWait(name, reader?.then(host => host.close()))?.catch(() => {})));
  glassRuntime = { folder: null, root: null, service: null, sync: null, syncEngine: null, driveEngine: null, close: null, error: null, bridgeState: null, priority: null, started: Promise.resolve() };
  current.driveEngine?.close();
  await quitWait("Glass start", current.started)?.catch(() => {});
  await quitWait("Glass bridge", current.close?.())?.catch(() => {});
  if (testGlassCloseDelay) await new Promise(resolve => setTimeout(resolve, testGlassCloseDelay));
  await current.sync?.close().catch(() => {});
  await quitWait("Glass storage", current.service?.close())?.catch(() => {});
  if (outside) await closeOutsideGlass();
  if (current.folder) debugLog("glass closed");
}
let pendingExternalMoves = [];
function emitExternalMoves(items) {
  if (!items.length) return;
  if (window && !window.isDestroyed() && rendererReady) window.webContents.send("workspace:external-moves", items);
  else pendingExternalMoves.push(...items);
}
function flushExternalMoves() {
  if (!pendingExternalMoves.length || !window || window.isDestroyed() || !rendererReady) return;
  const batch = pendingExternalMoves;
  pendingExternalMoves = [];
  window.webContents.send("workspace:external-moves", batch);
}
async function propagateExternalMoves(root, { moves = [], folders = [] } = {}) {
  if (!root || (!moves.length && !folders.length)) return;
  const [{ followReadingMove }, { followRename }] = await Promise.all([import("./reading-store.mjs"), import("./canvas-store.mjs")]);
  const home = root === store.folder ? await canvasHome() : undefined;
  const abs = relative => path.join(root, ...relative.split("/"));
  const emitted = [];
  let movedReading = false;

  const applyOne = async (fromRel, toRel, isFolder) => {
    const fromPath = abs(fromRel), toPath = abs(toRel);
    const readingMoved = await followReadingMove(root, fromPath, toPath).catch(error => {
      debugLog("reading follow move", error.message);
      return false;
    });
    if (readingMoved) movedReading = true;
    await followRename(root, fromPath, toPath, home).catch(error => console.error(`Omarkie could not move the boards: ${error.message}`));
    // Keep any open tab pointing at the moved note or folder in sync even when the file was also edited.
    for (const [id, record] of store.records) {
      if (!record.path) continue;
      if (!isFolder && record.path === fromPath) {
        const updated = { ...record, path: toPath, name: path.basename(toPath) };
        delete updated.missing;
        store.records.set(id, updated);
      } else if (isFolder && (record.path === fromPath || record.path.startsWith(`${fromPath}${path.sep}`))) {
        const nextPath = toPath + record.path.slice(fromPath.length);
        const updated = { ...record, path: nextPath, name: path.basename(nextPath) };
        delete updated.missing;
        store.records.set(id, updated);
      }
    }
    emitted.push({ fromPath, toPath, isFolder });
  };

  for (const folder of folders) await applyOne(folder.from, folder.to, true);
  for (const move of moves) await applyOne(move.from, move.to, false);
  if (movedReading) markDeck();
  emitExternalMoves(emitted);
}

async function syncGlassNow(folder) {
  if (glassRuntime.folder === folder) {
    if (glassRuntime.error) throw glassRuntime.error;
    return;
  }
  await closeGlassRuntime({ outside: false });
  if (!folder) { readiness.update({ glass: "off", glassError: "" }); return; }
  glassRuntime.folder = folder;
  if (readinessState.glass !== "starting") readiness.update({ glass: "starting", glassError: "" });
  let started;
  glassRuntime.started = new Promise(resolve => { started = resolve; });
  try {
    let lap = performance.now();
    const step = name => { debugLog("glass", name, elapsed(lap)); lap = performance.now(); };
    const root = await realpath(folder);
    if (glassRuntime.folder !== folder) return;
    // Release any outside Glass handle on this root before the primary vault service takes its lock.
    await closeOutsideGlass(root);
    if (glassRuntime.folder !== folder) return;
    // The bridge listens before storage and the index open (index and watcher startup can outlast first paint);
    // its requests wait for them, so an agent's first CLI call never races a cold start.
    await bindGlassBridge(folder, root);
    step("bridge");
    if (testGlassDelay) { await new Promise(resolve => setTimeout(resolve, testGlassDelay)); step("test-delay"); }
    await firstWindowSettled;
    if (glassRuntime.folder !== folder) return;
    const [{ GlassService }, { GlassSync }] = await Promise.all([import("./glass-service.mjs"), import("./glass-sync.mjs")]);
    step("import");
    if (glassRuntime.folder !== folder) return;
    await settleHome(root);
    const service = await new GlassService({ root, appData: app.getPath("userData"), t, trashItem: file => shell.trashItem(file) }).open({ passive: true });
    step("service-open");
    if (glassRuntime.folder !== folder) { await service.close(); return; }
    glassRuntime.root = root;
    glassRuntime.service = service;
    service.bridgeState = glassRuntime.bridgeState;
    service.subscribe(status => window?.webContents.send("glass:storage", status));
    let sync = null;
    try {
      sync = new GlassSync({ service, cacheDir: path.join(app.getPath("cache"), "omarkie"), appData: app.getPath("userData"), trace: (name, ms) => debugLog("glass", name, `${ms}ms`), waiting: quitWait, only: () => store.pinned,
        onMoved: async (paths, details) => {
          if (details && (details.moves?.length || details.folders?.length)) {
            await propagateExternalMoves(root, details).catch(error => debugLog("external move propagate", error.message));
          }
          for (const note of paths) window?.webContents.send("glass:changed", { note, action: "move" });
        } });
      service.sync = sync;
      glassRuntime.sync = sync;
      await sync.start();
      prioritizeGlass(glassRuntime.priority);
      debugLog("glass ready");
      readiness.update({ glass: "ready" });
    } catch (error) {
      await sync?.close().catch(() => {});
      service.sync = null;
      glassRuntime.sync = null;
      console.warn("Glass index:", error.message);
      debugLog("glass index-failed", error.message);
      readiness.update({ glass: "failed", glassError: error.message });
    }
  } catch (error) {
    glassRuntime.error = error;
    debugLog("glass failed", error.message);
    readiness.update({ glass: "failed", glassError: error.message });
    scheduleGlassRetry(folder);
    throw error;
  } finally { started(); }
}
async function importLiveGlassBundle(bundle) {
  const runtime = glassRuntime;
  if (!runtime.service) throw runtime.error ?? new Error(t("请先打开文件夹并保存文档。"));
  const imported = await runtime.service.importBundle(bundle);
  if (runtime === glassRuntime) {
    void runtime.sync?.scan("sync").catch(() => {});
    window?.webContents.send("glass:changed", { note: imported.note, action: "import" });
  }
  return imported;
}

// A pinned folder or one whose stores live in app data keeps note boards there too.
async function canvasHome() {
  const root = store.folder && await realpath(store.folder).catch(() => null), home = root && await settleHome(root);
  const away = !!store.pinned || !!home && home !== path.join(root, ".omarkie");
  return { home, away, loose: !!store.pinned };
}

// An agent's card, connection or group lands on the note's own board through the Glass history,
// so one Undo (or one run's Undo) takes it back off the board.
async function canvasBridgeEdit(request) {
  const service = glassRuntime.service;
  if (!service) throw glassRuntime.error ?? new Error("Glass storage is not open.");
  if (typeof request.note !== "string") throw new Error("--note is required.");
  const { canvasRequest } = await import("./canvas-store.mjs");
  const { parseCanvas, serializeCanvas } = await import("../shared/json-canvas.mjs");
  const { boardPlanEdits, canvasEdit } = await import("../shared/canvas-edits.mjs");
  const board = await canvasRequest(store.folder, { action: "pair", note: request.note }, await canvasHome());
  const { canvas, editable } = parseCanvas(board.text);
  if (!editable) throw new Error("The note's board has parts Omarkie cannot edit; open it in Canvas first.");
  let edited = { canvas, id: null }, cards = 0;
  for (const edit of request.plan ? boardPlanEdits(canvas, request.plan) : [request.edit]) {
    edited = canvasEdit(edited.canvas, edit);
    if (edit.kind === "card") cards += 1;
  }
  const text = serializeCanvas(edited.canvas);
  if (request.plan && text === serializeCanvas(canvas)) return { cards: 0, board: board.file };
  const result = await service.request({ action: "canvas-save", note: request.note, board: board.file, home: board.home === true,
    base: board.hash, text, ...(request.historyGroup ? { historyGroup: request.historyGroup } : {}) });
  window?.webContents.send("glass:changed", { note: request.note, action: "canvas-save" });
  return { ...result, id: edited.id, cards, board: board.file };
}

// Study it up: after the drafts, the run's prepared board lands on the note's board in the same history group.
async function studyBoardAfter(request, result, inOpenFolder = true) {
  if (!inOpenFolder || request?.action !== "study-up" || !result?.board) return result;
  const { board, ...rest } = result;
  const placed = await canvasBridgeEdit({ note: request.note, plan: board, historyGroup: request.historyGroup ?? result.run })
    .catch(error => ({ cards: 0, error: error.message }));
  return { ...rest, boardCards: placed.cards, ...(placed.error ? { boardError: placed.error } : {}) };
}

function serveGlassBridge(request, send) {
  if (request?.op === "canvas") {
    canvasBridgeEdit(request).then(send, error => send({ error: error.message, code: error.code }));
    return;
  }
  if (request?.op === "sync") {
    if (request.action !== "status" && request.action !== "now") return send({ error: "Sync bridge supports status or now." });
    syncEngine().then(engine => request.action === "status" ? engine.status() : engine.syncNow()).then(async result => {
      if (request.action === "now" && (result.pulled || result.journals?.length)) {
        await glassRuntime.service?.reloadStore().catch(() => {});
        markDeck();
        void glassRuntime.sync?.scan("sync").catch(() => {});
      }
      send(result);
    }, error => send({ error: error.message, code: error.code }));
    return;
  }
  if (request?.op === "glass" && request.action === "board" && request.mode === "open") {
    if (typeof request.note !== "string" || typeof request.magnet !== "string") return send({ error: "board open needs note and magnet." });
    if (!window || !rendererReady) return send({ error: "Open Omarkie to open a board." });
    send({ opened: true, note: request.note, magnet: request.magnet });
    window.webContents.send("app:command", { action: "open-board", note: request.note, magnet: request.magnet });
    return;
  }
  if (!request || request.op !== "glass") return send({ error: "Unknown Glass bridge request." });
  const { op: _, token: __, ...payload } = request;
  if (payload.action === "ocr") {
    glassOcrRegion(payload).then(result => send({ ...result, note: payload.note, region: payload.magnet }), error => send({ error: error.message }));
    return;
  }
  if (payload.action === "import-bundle") {
    if (typeof payload.bundle !== "string" || !path.isAbsolute(payload.bundle)) return send({ error: "An absolute Glass bundle path is required." });
    importLiveGlassBundle(payload.bundle).then(send, error => send({ error: error.message, code: error.code }));
    return;
  }
  if (!glassRuntime.service) return send({ error: glassRuntime.error?.message ?? "Glass storage is not open." });
  const folder = glassRuntime.folder, service = glassRuntime.service;
  (deckReads.test(String(payload.action)) ? syncDeck() : Promise.resolve()).then(() => service.request(payload)).then(result => studyBoardAfter(payload, result)).then(result => { announceGlass(payload, result, folder); send(result); }, error => send({ error: error.message }));
}
async function bindGlassBridge(folder, root = glassRuntime.root) {
  const ready = glassRuntime.started;
  let state = "listening";
  try {
    const { listenBridge } = await import("./tutor-transport.mjs");
    glassRuntime.close = await listenBridge(root, {
      // Fold frames reach the agent queue at once; the rest wait for storage and the index to finish opening
      // (a bridge bound by a retry finds them open).
      client(request, send, waitId) {
        if (request?.op === "fold") {
          foldHost().then(host => host.bridge.client(request, send, waitId), error => send({ error: error.message }));
          return;
        }
        void ready.then(() => {
          if (request?.action === "import-bundle" && root !== glassRuntime.root) {
            return send({ error: "The vault changed before Glass could import the bundle." });
          }
          serveGlassBridge(request, send);
        });
      },
      stopWait(waitId, timedOut) { void foldRuntime?.then(host => host.bridge.stopWait(waitId, timedOut)).catch(() => {}); },
      bind() { return {}; }, unbind() { return 0; },
    }, "glass");
  } catch (error) {
    state = "unavailable";
    console.warn("Glass bridge:", error.message);
    scheduleGlassRetry(folder);
  } finally {
    glassRuntime.bridgeState = state;
    if (glassRuntime.service) glassRuntime.service.bridgeState = state;
  }
  if (state === "listening") glassRetries = 0;
}
let glassWatch = { folder: null, root: null, close: null };
let glassWatchQueue = Promise.resolve();
let voiceRuntime, voiceRuns = new Map(), attachedRuntime;
const attachedMedia = async () => attachedRuntime ??= new (await import("./media-attach.mjs")).AttachedMedia(app.getPath("userData"));
// A media src the renderer holds, back to a file: an attached token, or a note's own embed.
async function mediaSource(src) {
  let url;
  try { url = new URL(String(src)); } catch { return null; }
  if (url.protocol !== "omarkie-asset:") return null;
  if (url.hostname === "media") return (await attachedMedia()).file(url.pathname.slice(1));
  const [id, ...rest] = url.pathname.slice(1).split("/");
  return store.asset(decodeURIComponent(id), decodeURIComponent(rest.join("/"))).catch(() => null);
}
function syncGlassWatch() {
  const run = glassWatchQueue.then(async () => {
    const folder = store.folder;
    if (glassWatch.folder === folder && (!folder || glassWatch.root)) return;
    const close = glassWatch.close;
    glassWatch = { folder, root: null, close: null };
    await close?.();
    if (!folder) return;
    const root = await realpath(folder).catch(() => null);
    if (!root) { glassWatch.folder = null; return; }
    const { watchGlass } = await import("./glass-state.mjs");
    if (store.folder !== folder) return;
    glassWatch.root = root;
    glassWatch.close = await watchGlass(root, (visible, { order }) => { if (glassWatch.folder === folder) window?.webContents.send("glass:event", { visible, order }); }, { appData: app.getPath("userData") });
  });
  glassWatchQueue = run.catch(() => {});
  return run;
}
function releaseBibliography() { bibliography?.close(); bibliography = undefined; }
async function vaultBibliography(folder) {
  if (!folder || folder !== store.folder) throw new Error(t("请先打开笔记文件夹"));
  if (bibliography?.root === folder) return bibliography;
  const { VaultBibliography } = await import("./bibliography.mjs");
  if (folder !== store.folder) throw new Error(t("请先打开笔记文件夹"));
  if (bibliography && bibliography.root !== folder) releaseBibliography();
  return bibliography ??= new VaultBibliography(store.dataDir, folder, () => send("bibliography-changed"));
}
function prioritizeGlass(file) {
  if (!file) return;
  glassRuntime.priority = file;
  const sync = glassRuntime.sync;
  if (!sync) return;
  void sync.prioritize(file).catch(() => {});
}
// A screen capture laid on one landscape page, scaled to fit: the printed board is the board on screen.
async function screenPdf(image) {
  const { width, height } = image.getSize();
  const folder = await mkdtemp(path.join(os.tmpdir(), "omarkie-print-")), file = path.join(folder, "board.html"), page = pathToFileURL(file).href;
  const view = new BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false, partition: "board-print-" + randomUUID() } });
  try {
    view.webContents.session.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !(request.url === page || request.url.startsWith("data:")) }));
    view.webContents.on("will-navigate", event => event.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const landscape = width >= height;
    await writeFile(file, `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>@page{margin:0}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100vw;max-height:100vh}</style><img src="${image.toDataURL()}">`, "utf8");
    await view.loadFile(file);
    return await view.webContents.printToPDF({ printBackground: true, landscape, pageSize: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  } finally {
    view.destroy();
    await rm(folder, { recursive: true, force: true });
  }
}

const handlers = {
  payloadRequest: async (_, request) => (await import("./payload.mjs")).requestPayload(request),
  ocrAvailable: async () => (await import("./ocr.mjs")).ocrAvailable(language),
  glassOcr: async (_, request) => {
    const { dataUrlBytes, runOcr } = await import("./ocr.mjs");
    const bytes = dataUrlBytes(request?.png);
    if (!bytes) throw new Error("The ink image is invalid.");
    return runOcr(bytes, language);
  },
  payloadKey: async (_, baseUrl, value) => (await import("./payload.mjs")).setPayloadKey(baseUrl, value),
  viewState: (_, _focus, _typewriter, _sidebar, checked, disabled, context) => {
    viewChecked = checked || {};
    viewDisabled = disabled === true;
    viewContext = context;
    for (const action of checkedActions) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(action);
      if (item) item.checked = checked?.[action] === true;
    }
    for (const definition of menuDefinitions) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(definition.action);
      if (item) item.enabled = commandEnabled(definition);
    }
  },
  readAloud: async (_, text) => {
    if (text === null) { stopSpeech(); return; }
    if (typeof text === "string" && text.length > ttsTextLimit) throw new Error(t("朗读文字过长，请选择较短的段落。"));
    if (typeof text !== "string" || !text.trim()) throw new Error(t("没有可朗读的文字。"));
    const { speak, offlineVoice } = await import("./tts.mjs");
    const configured = process.env.OMARKIE_TTS?.trim() || await offlineVoice();
    if (!configured) throw new Error(t("未配置朗读：请设置 OMARKIE_TTS。"));
    stopSpeech();
    const current = speech = new AbortController();
    try {
      await speak(configured, text, current.signal);
    } finally {
      if (speech === current) speech = undefined;
    }
  },
  background: async () => (await backgrounds()).readBackground(store.dataDir),
  clearBackground: async () => (await backgrounds()).clearBackground(store.dataDir),
  chooseBackground: async () => {
    const result = await dialog.showOpenDialog(window,{title:t("选择背景图片"),filters:[{name:t("背景图片"),extensions:["png","jpg","jpeg","webp"]}],properties:["openFile"]});
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    if ((await stat(file)).size > 8 * 1024 * 1024) throw new Error(t("背景图片须小于 8 MB。"));
    return (await backgrounds()).saveBackground(store.dataDir,await readFile(file),path.basename(file),async (_bytes,dataUrl) => {
      // Chromium supports WebP consistently; nativeImage's supported codecs differ by host.
      const size = await window.webContents.executeJavaScript(`(async () => {
        const image = new Image(); image.src = ${JSON.stringify(dataUrl)};
        let timer;
        try { await Promise.race([image.decode(),new Promise((_,reject) => {timer = setTimeout(() => reject(new Error('decode timeout')),10000);})]); return {width:image.naturalWidth,height:image.naturalHeight}; }
        catch { return {width:0,height:0}; }
        finally {clearTimeout(timer);image.src='';}
      })()`);
      if (!size.width || !size.height || size.width * size.height > 40_000_000) throw new Error(t("图片无效或分辨率超过 4000 万像素，请选择较小的图片。"));
    });
  },
  plugins: async () => (await (await pluginHost()).plugins(store.dataDir)).map(authorizedPlugin),
  removePlugin: async (_, id) => { if (!/^local-[a-f0-9]{64}$/.test(id)) throw new Error(t("插件标识无效。")); const root = await realpath(path.join(store.dataDir, "plugins")); if (path.dirname(root) !== await realpath(store.dataDir)) throw new Error(t("插件目录无效。")); for (const suffix of [".json", ".mjs"]) { const file = path.join(root, id + suffix); try { if (path.dirname(await realpath(file)) !== root) throw new Error(t("插件资源路径无效。")); await shell.trashItem(file); } catch (error) { if (error.code !== "ENOENT") throw error; } } return true; },
  installPlugin: async (_, folder = false) => { const result = await dialog.showOpenDialog(window, folder ? { title: t("安装插件文件夹"), properties: ["openDirectory"] } : { filters: [{ name: "JavaScript", extensions: ["js", "cjs"] }], properties: ["openFile"] }); return result.canceled ? null : authorizedPlugin(await (await pluginHost()).installPlugin(result.filePaths[0], store.dataDir)); },
  themes: async () => (await interchange()).themes(store.dataDir),
  omarchyTheme: () => readOmarchyTheme(),
  editRole: async (event, role) => { if (["cut", "copy", "paste", "selectAll"].includes(role)) event.sender[role](); },
  spellcheckLanguages: (_, languages) => {
    const available = session.defaultSession.availableSpellCheckerLanguages;
    if (Array.isArray(languages) && process.platform !== "darwin") session.defaultSession.setSpellCheckerLanguages([...new Set(languages.filter(code => typeof code === "string" && available.includes(code)))]);
    return available;
  },
  // No word: every word added so far, the ones from earlier runs included.
  spelling: (_, word) => {
    if (word === undefined) return session.defaultSession.listWordsInSpellCheckerDictionary();
    if (typeof word !== "string" || !word.trim() || word.length > 100) throw new Error(t("单词无效。"));
    return session.defaultSession.addWordToSpellCheckerDictionary(word.trim());
  },
  checkGrammar: async (_, url, approvedOrigin, text, language) => (await import("./grammar.mjs")).checkGrammar(url, approvedOrigin, text, language),
  // OM-165: embeds follow the preference even where the page blocks remote media (Learning mode); only sub-frames get it.
  setRemoteImages: async (_, value, embeds) => { remoteImages = value === true; remoteEmbeds = remoteImages || embeds === true; return true; },
  setLanguage: async (_, choice) => {
    if (choice !== "auto" && !languages.some(([code]) => code === choice)) throw new Error(t("语言无效。"));
    await atomicWrite(path.join(store.dataDir, "language"), choice);
    // Last wait before the reload: a mark made while the choice was being saved is in the queue too.
    await drainGlassWrites();
    // will-navigate blocks a renderer location.reload(), so the main process reloads after replying.
    applyLanguage(choice); buildMenu(); setTimeout(() => window?.webContents.reload()); return true;
  },
  installTheme: async () => { const result = await dialog.showOpenDialog(window, { filters: [{ name: "CSS", extensions: ["css"] }], properties: ["openFile"] }); if (result.canceled) return null;
    return (await interchange()).installTheme(result.filePaths[0], store.dataDir, async name => (await dialog.showMessageBox(window, { type: "warning", message: t("A theme named {{name}} is already installed.", { name }), detail: t("Replacing it overwrites the installed theme."), buttons: [t("取消"), t("Replace")], defaultId: 0, cancelId: 0 })).response === 1);
  },
  removeTheme: async (_, id) => (await interchange()).removeTheme(id, store.dataDir, file => shell.trashItem(file)),
  readResource: async (_, address, project) => (await resources()).exportResource(address, store, path.join(root, "dist"), project === true),
  imageSizes: async (_, id, sources) => (await resources()).imageSizes(store, id, sources),
  cleanConverted: async (_, body) => (await import("./clean-script.mjs")).runCleanScript(body),
  voice: async (_, request = {}) => {
    const { Voice } = await import("./voice.mjs");
    voiceRuntime ??= new Voice({ dataDir: app.getPath("userData"), appData: app.getPath("userData") });
    if (request.action === "info") return voiceRuntime.info();
    if (request.action === "cancel") { voiceRuns.get(request.id)?.abort(); return true; }
    // OM-164: a lecture's recording is appended a second at a time, then moved into the vault on save.
    if (request.action === "stream") return (await import("./lecture-stream.mjs")).appendStream(app.getPath("userData"), request);
    if (request.action === "stream-drop") return (await import("./lecture-stream.mjs")).dropStream(app.getPath("userData"), request.id);
    if (request.action === "transcribe") {
      const id = typeof request.id === "string" ? request.id.slice(0, 64) : randomUUID();
      const controller = new AbortController();
      voiceRuns.set(id, controller);
      try { return await voiceRuntime.transcribe({ wavBase64: request.wav, mode: request.mode, language: request.language,
        discardOnFailure: request.discardOnFailure === true, signal: controller.signal }); }
      finally { voiceRuns.delete(id); }
    }
    // OM-162: attach a picked file, read cues already beside it, or transcribe it.
    if (request.action === "attach") {
      const { mediaTypes } = await import("./media-attach.mjs");
      const result = await dialog.showOpenDialog(window, { title: t("Attach audio or video"), properties: ["openFile"],
        filters: [{ name: t("Audio or video"), extensions: [...mediaTypes.audio, ...mediaTypes.video] }] });
      return result.canceled ? null : (await attachedMedia()).attach(result.filePaths[0]);
    }
    if (request.action === "companions" || request.action === "transcribe-media") {
      const { youtubeId } = await import("../shared/youtube.mjs"), video = youtubeId(request.src);
      if (video) {
        if (request.action === "companions") return { ok: false, code: "remote" };
        if (!remoteEmbeds) return { ok: false, code: "remote-off", cues: [], message: "Turn on Show remote images in Preferences to get a YouTube transcript." };
        const { youtubeTranscript } = await import("./media-attach.mjs");
        const id = typeof request.id === "string" ? request.id.slice(0, 64) : randomUUID();
        const controller = new AbortController();
        voiceRuns.set(id, controller);
        try { return await youtubeTranscript(video, { transcribe: options => voiceRuntime.transcribe(options), language: request.language, signal: controller.signal, scratch: app.getPath("temp") }); }
        finally { voiceRuns.delete(id); }
      }
      const file = await mediaSource(request.src);
      if (!file) return { ok: false, code: "missing", message: "That audio or video file is not available." };
      const { companions, transcribeMedia } = await import("./media-attach.mjs");
      if (request.action === "companions") return { ok: true, ...await companions(file) };
      const id = typeof request.id === "string" ? request.id.slice(0, 64) : randomUUID();
      const controller = new AbortController();
      voiceRuns.set(id, controller);
      try { return await transcribeMedia(file, { transcribe: options => voiceRuntime.transcribe(options), language: request.language, signal: controller.signal }); }
      finally { voiceRuns.delete(id); }
    }
    throw new Error("Unknown voice action.");
  },
  sync: async (_, request = {}) => {
    const action = request?.action ?? "status";
    if (typeof action === "string" && action.startsWith("drive-")) {
      const drive = await driveEngine();
      if (action === "drive-status") return drive.status();
      if (action === "drive-configure") return drive.configure({ remote: request.remote, folder: request.folder });
      if (action === "drive-connect") return drive.connect({ name: request.name });
      if (action === "drive-cancel") { drive.cancelConnect(); return drive.status(); }
      if (action === "drive-now") {
        const result = await drive.syncNow({ first: request.first === true, force: request.force === true });
        if (result.pulled) {
          await glassRuntime.service?.reloadStore().catch(() => {});
          markDeck();
          void glassRuntime.sync?.scan("sync").catch(() => {});
        }
        return result;
      }
      throw new Error("Drive action must be drive-status, drive-configure, drive-connect, drive-cancel or drive-now.");
    }
    const engine = await syncEngine();
    if (action === "status") return engine.status();
    if (action === "configure") return engine.setRemote(request.remote, request.branch || null);
    if (action === "token") {
      await engine.saveToken(request.token, { remember: request.remember !== false });
      return engine.status();
    }
    if (action === "clear-token") { await engine.clearToken(); return engine.status(); }
    if (action === "now") {
      const result = await engine.syncNow();
      if (result.pulled || result.journals?.length) {
        await glassRuntime.service?.reloadStore().catch(() => {});
        markDeck();
        void glassRuntime.sync?.scan("sync").catch(() => {});
      }
      return result;
    }
    throw new Error("Sync action must be status, configure, token, clear-token or now.");
  },
  // A broad folder lists only its pinned notes; its boards are never searched for.
  canvas: async (_, request) => {
    if (store.pinned && request?.action === "list") return { files: [], truncated: false };
    // Only the native picker names a file outside the vault; the page never does.
    if (request && typeof request === "object") request = { ...request, source: undefined };
    if (request?.action === "photo") {
      const picked = await dialog.showOpenDialog(window, { title: t("Add picture"), properties: ["openFile"], filters: [{ name: t("Pictures"), extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }] });
      if (picked.canceled || !picked.filePaths[0]) return null;
      request.source = picked.filePaths[0];
    }
    if (request?.action === "relink") {
      const picked = await dialog.showOpenDialog(window, { title: t("Choose file"), defaultPath: store.folder ?? undefined, properties: ["openFile"], filters: [{ name: t("Notes, PDFs and pictures"), extensions: ["md", "markdown", "mdown", "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg"] }] });
      if (picked.canceled || !picked.filePaths[0]) return null;
      request.source = picked.filePaths[0];
    }
    // Board PNG and print: the pixels on screen, skin and all, saved where the reader chooses.
    if (request?.action === "png" || request?.action === "print") {
      if (!window) throw new Error(t("No window to capture."));
      const box = ["x", "y", "width", "height"].map(key => Math.round(Number(request.rect?.[key])));
      if (box.some(value => !Number.isFinite(value)) || box[2] < 1 || box[3] < 1 || box[2] > 8192 || box[3] > 8192) throw new Error("Invalid capture region.");
      const image = await window.webContents.capturePage({ x: box[0], y: box[1], width: box[2], height: box[3] });
      const pdf = request.action === "print", ext = pdf ? "pdf" : "png";
      const result = await dialog.showSaveDialog(window, { title: t(pdf ? "Print board" : "Export PNG"), defaultPath: `${String(request.name ?? "board").replace(/\.canvas$/i, "").replace(/[/\\:*?"<>|]+/g, " ") || "board"}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (result.canceled || !result.filePath) return null;
      await atomicWrite(await exportTarget(result.filePath), pdf ? await screenPdf(image) : image.toPNG());
      return { file: result.filePath };
    }
    const reply = await (await import("./canvas-store.mjs")).canvasRequest(store.folder, request, await canvasHome());
    if (request?.action !== "open") return reply;
    const failed = await shell.openPath(reply.path);
    if (failed) throw new Error(failed);
    return { file: request.file };
  },
  // Its own channel: only the preload names the dropped OS files, from the File objects themselves.
  canvasDrop: async (_, request, sources) => (await import("./canvas-store.mjs")).dropFiles(store.folder, request ?? {}, sources, await canvasHome()),
  glass: async (_, request) => {
    if (testGlassHold) await globalThis.omarkieTestGlassHold?.(request);
    if (request?.image?.path !== undefined) throw new Error("Desktop image magnets require image bytes.");
    const { service, root, folder, inOpenFolder } = await glassServiceFor(request?.vault);
    if (deckReads.test(String(request?.action))) await syncDeck(service, root);
    const result = await studyBoardAfter(request, await service.request(request), inOpenFolder);
    if (request.action === "bring" && Array.isArray(result?.brought) && result.brought.some(item => item.reading > 0 || item.studyCards > 0)) markDeck();
    const readingClipMutation = (request.action === "add" || request.action === "delete" || request.action === "restore")
      && result.magnet?.fields?.kind === "clip" && /^(reading|excerpt)-/.test(result.magnet.id);
    if (readingClipMutation || ["undo", "redo"].includes(request.action) || request.action === "bring" || request.action === "add" && request.anchor !== undefined && request.fields?.kind !== "comment" ||
        request.preview !== true && ["srs-card", "srs-answer", "srs-review"].includes(request.action)) announceGlass(request, result, folder);
    return result;
  },
  // Minted only for the app window; the CLI and the Tutor bridge have no channel to this.
  glassConsent: async (_, request) => {
    const { service } = await glassServiceFor(request?.vault);
    if (typeof request?.note !== "string" || typeof request?.element !== "string") throw new Error("Consent needs a note and an element.");
    return service.grantSwapConsent({ note: request.note, element: request.element });
  },
  captureRegion: async (_, rect) => {
    if (!window) throw new Error(t("No window to capture."));
    if (!rect || typeof rect !== "object") throw new Error("Invalid capture region.");
    const box = ["x", "y", "width", "height"].map(key => Math.round(Number(rect[key])));
    if (box.some(value => !Number.isFinite(value)) || box[2] < 1 || box[3] < 1 || box[2] > 4096 || box[3] > 4096)
      throw new Error("Invalid capture region.");
    const image = await window.webContents.capturePage({ x: box[0], y: box[1], width: box[2], height: box[3] });
    const bytes = image.toPNG();
    if (!bytes.length) throw new Error(t("The capture came back empty."));
    return { base64: bytes.toString("base64"), mime: "image/png", width: image.getSize().width, height: image.getSize().height };
  },
  tutorBridge: async ({ sender }, id, request) => {
    // Offline QA and demo machines: a fixed reply keeps the Tutor bridge testable with no agent.
    const stub = process.env.OMARKIE_TUTOR_STUB?.trim();
    if (stub && request?.action === "submit") {
      let text = stub;
      try {
        const shaped = JSON.parse(stub);
        text = shaped?.redraw && /mermaid/i.test(String(request.question ?? "")) ? shaped.redraw : shaped?.rewrite ?? stub;
      } catch { /* plain text stays the reply */ }
      const reply = { type: "reply", lease: request.lease, id: "local-stub", text };
      setTimeout(() => { if (!sender.isDestroyed()) sender.send("tutor:event", reply); }, 0);
      return { id: "local-stub" };
    }
    if ((request?.action === "detach" || request?.action === "stop") && !tutorLoading) return;
    tutorLoading ??= import("./tutor-session.mjs").then(module => { tutorSessions = module.tutorSessions(store, tutorCitations); });
    await tutorLoading;
    return tutorSessions.request(sender, id, request);
  },
  glassState: async (_, request) => {
    if (!request || !["read", "write"].includes(request.action)) throw new Error("Invalid Glass request.");
    const { readGlass, writeGlassSettings } = await import("./glass-state.mjs");
    const authorized = await authorizeVaultRoot(store, request.vault, noteScopeOptions());
    if (!authorized) throw new Error(t("请先打开文件夹并保存文档。"));
    if (authorized.inOpenFolder) await syncGlassWatch();
    const targetRoot = authorized.inOpenFolder ? glassWatch.root : authorized.root;
    if (!targetRoot) throw new Error(t("请先打开文件夹并保存文档。"));
    if (request.action === "write" && typeof request.visible !== "boolean") throw new Error("Invalid Glass request.");
    const options = { appData: app.getPath("userData") };
    if (request.action === "read") return { visible: await readGlass(targetRoot, options) };
    const { visible, order } = await writeGlassSettings(targetRoot, { visible: request.visible }, options);
    return { visible, order };
  },
  sharedGlassState: async (_, request) => {
    if (!request || !["read", "write"].includes(request.action)) throw new Error("Invalid Glass request.");
    const { readShared, writeShared } = await import("./glass-state.mjs");
    const authorized = await authorizeVaultRoot(store, request.vault, noteScopeOptions());
    if (!authorized) throw new Error(t("请先打开文件夹并保存文档。"));
    if (authorized.inOpenFolder) await syncGlassWatch();
    const targetRoot = authorized.inOpenFolder ? glassWatch.root : authorized.root;
    if (!targetRoot) throw new Error(t("请先打开文件夹并保存文档。"));
    if (request.action === "write" && typeof request.shared !== "boolean") throw new Error("Invalid Glass request.");
    const options = { appData: app.getPath("userData") };
    return { shared: request.action === "read" ? await readShared(targetRoot, options) : await writeShared(targetRoot, request.shared, options) };
  },
  sharedGlass: async (_, note, vault) => {
    const authorized = await authorizeVaultRoot(store, vault, noteScopeOptions());
    if (!authorized) throw new Error(t("请先打开文件夹并保存文档。"));
    if (authorized.inOpenFolder) await syncGlassWatch();
    const targetRoot = authorized.inOpenFolder ? glassWatch.root : authorized.root;
    if (!targetRoot) throw new Error(t("请先打开文件夹并保存文档。"));
    const requested = path.isAbsolute(String(note ?? "")) ? String(note) : path.join(targetRoot, String(note ?? ""));
    const relative = path.relative(await realpath(targetRoot), await realpath(requested));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("The note is outside the vault.");
    const layer = await (await glassExports()).sharedGlassForNote(targetRoot, relative.split(path.sep).join("/"));
    return { note: relative.split(path.sep).join("/"), id: layer.record?.id ?? null, magnets: layer.magnets, readOnly: true };
  },
  glassExport: async (_, request = {}) => {
    const authorized = await authorizeVaultRoot(store, request.vault, noteScopeOptions());
    if (!authorized) throw new Error(t("请先打开文件夹并保存文档。"));
    if (authorized.inOpenFolder) await syncGlassWatch();
    const targetRoot = authorized.inOpenFolder ? glassWatch.root : authorized.root;
    if (!targetRoot) throw new Error(t("请先打开文件夹并保存文档。"));
    const mode = String(request.mode ?? "");
    if (!["page", "flat", "handout", "cheatsheet", "bundle", "fold", "slides"].includes(mode)) throw new Error(t("导出选项无效。"));
    const stop = request.stop;
    if (mode === "fold" && !(await import("../shared/fold-format.mjs")).isLevelId(stop)) throw new Error(t("导出选项无效。"));
    if (mode === "slides" && stop !== "key" && stop !== "estudio") throw new Error(t("导出选项无效。"));
    const target = request.target === "obsidian" ? "obsidian" : "github";
    const order = Array.isArray(request.order) ? request.order.filter(id => typeof id === "string").slice(0, 5000) : [];
    const requested = path.isAbsolute(String(request.note ?? "")) ? String(request.note) : path.join(targetRoot, String(request.note ?? ""));
    const relative = path.relative(await realpath(targetRoot), await realpath(requested));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("The note is outside the vault.");
    const note = relative.split(path.sep).join("/");
    const title = path.basename(note).replace(/\.(?:md|markdown|mdown)$/i, "");
    const stopLabel = mode === "fold" || mode === "slides" ? t({ full: "Full", brief: "Brief", key: "Key", takeaway: "Takeaway", topic: "Topic", estudio: "Estudio" }[stop]) : "";
    const suffix = mode === "slides" ? ` (${stopLabel}).marp` : mode === "fold" ? ` (${stopLabel})` :
      { page: "", flat: ` (${t("Glass")})`, handout: ` (${t("玻璃讲义")})`, cheatsheet: ` (${t("速查表")})`, bundle: "" }[mode];
    if (mode === "bundle") {
      const result = await dialog.showOpenDialog(window, { title: t("导出玻璃导出包"), properties: ["openDirectory", "createDirectory"] });
      if (result.canceled) return null;
      const exported = await (await glassExports()).exportGlassNote({ root: targetRoot, note, mode, out: result.filePaths[0], target, order, appData: app.getPath("userData") });
      return { ...exported, note, display: exported.out };
    }
    const result = await dialog.showSaveDialog(window, {
      title: mode === "slides" ? t("Export {{level}} as Marp slides", { level: stopLabel })
        : mode === "fold" ? t("Export {{level}} as Markdown", { level: stopLabel }) : t("导出玻璃"),
      defaultPath: `${title}${suffix}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (result.canceled) return null;
    const exported = await (await glassExports()).exportGlassNote({ root: targetRoot, note, mode, stop, out: result.filePath, target, order, appData: app.getPath("userData"), t });
    return { ...exported, note, display: exported.out };
  },
  glassImport: async () => {
    await syncGlassWatch();
    if (!glassWatch.root) throw new Error(t("请先打开文件夹并保存文档。"));
    const result = await dialog.showOpenDialog(window, { title: t("导入玻璃导出包"), properties: ["openDirectory"] });
    if (result.canceled) return null;
    await syncGlass();
    const imported = await importLiveGlassBundle(result.filePaths[0]);
    return { ...imported, display: imported.note };
  },
  // Whole decks in and out of the study queue. The file is picked here, in a native dialog, so the
  // CLI and the Tutor bridge have no channel to it.
  anki: async (_, action, request) => {
    const { service, root } = await glassServiceFor(request?.vault);
    const { ankiPicture, exportAnki, importAnki } = await import("./anki.mjs");
    if (action === "picture") return ankiPicture(service, request);
    const filters = [{ name: t("Anki packages"), extensions: action === "export" ? ["apkg"] : ["apkg", "colpkg"] }];
    if (action === "export") {
      await syncDeck(service, root);
      const result = await dialog.showSaveDialog(window, { title: t("Export to Anki"), defaultPath: "Omarkie.apkg", filters });
      return result.canceled ? null : exportAnki(service, await exportTarget(result.filePath));
    }
    if (action !== "import") throw new Error(t("来源无效。"));
    const result = await dialog.showOpenDialog(window, { title: t("Import from Anki"), properties: ["openFile"], filters });
    if (result.canceled) return null;
    const imported = await importAnki(service, result.filePaths[0]);
    if (imported.imported) window?.webContents.send("glass:changed", { note: imported.notes[0], action: "srs-card", vault: root });
    return imported;
  },
  readingStore: async (_, id, request) => {
    const { readingStore, readingMarkdown } = await import("./reading-store.mjs");
    const scopeOptions = noteScopeOptions();
    if (request?.action !== "export") {
      const result = await readingStore(store, id, request, scopeOptions);
      if (request?.action === "put" || request?.action === "putImage") {
        // Track reading-store-only notes in memory so external moves use Glass's planner without writing notes.jsonl.
        const recordPath = store.records.get(id)?.path;
        if (recordPath && glassRuntime.root && glassRuntime.sync && !glassRuntime.service?.readOnly) {
          const rel = path.relative(glassRuntime.root, recordPath).split(path.sep).join("/");
          if (rel && !rel.startsWith("..") && !path.isAbsolute(rel) && !glassRuntime.service.notesByPath.has(rel)) {
            void glassRuntime.sync.trackReadingNote(rel).catch(() => {});
          }
        }
      }
      if (request?.action === "put" && (request.item?.type === "card" || request.item?.type === "answer"
        || (request.item?.type === "mark" && typeof request.item?.front === "string"))) markDeck();
      return result;
    }
    const entries = await readingStore(store, id, { action: "list", scope: "vault", types: ["note", "card", "scrap"], studyNotes: true }, scopeOptions);
    const result = await dialog.showSaveDialog(window, { defaultPath: t("阅读笔记.md"), filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (result.canceled) return false;
    const file = await exportTarget(result.filePath);
    try { await atomicWrite(file, readingMarkdown(entries)); }
    catch { throw new Error(t("无法导出。请选择新的文件名。")); }
    return true;
  },
  learningSearch: async (_, id, query) => (await import("./learning-index.mjs")).searchLearning(store, id, query),
  conversionSettings: async (_, choose) => { if (choose) { const result = await dialog.showOpenDialog(window, { title: t("选择 Pandoc 可执行文件"), properties: ["openFile"] }); if (!result.canceled) { await atomicWrite(path.join(store.dataDir, "pandoc-path"), result.filePaths[0]); process.env.OMARKIE_PANDOC = result.filePaths[0]; } } const { libreOfficePath, pandocPath } = await interchange(); return { word: process.platform === "darwin", libreOffice: await libreOfficePath(), pandoc: await pandocPath() }; },
  importDocument: async () => { const result = await dialog.showOpenDialog(window, { title: t("导入文档"), properties: ["openFile"], filters: [{ name: t("文档"), extensions: ["docx", "doc", "rtf", "odt", "epub", "tex", "rst", "html", "txt"] }] }); return result.canceled ? null : (await interchange()).convertImport(result.filePaths[0], store.dataDir); },
  vaultSnapshot: async (_, chaptersOnly) => (await documentWorkflows()).vaultSnapshot(store, chaptersOnly === true),
  wholeVault: async () => (await documentWorkflows()).wholeVault(store),
  readNotes: async (_, relatives, expectedFolder) => (await documentWorkflows()).readNotes(store, relatives, expectedFolder),
  writeNote: async (_, relative, before, after, expectedFolder) => (await documentWorkflows()).writeNote(store, relative, before, after, expectedFolder),
  courseRecall: async (_, vault, notes) => {
    const forbidden = process.platform === "win32" ? /[:\\\0]/ : /[\\\0]/;
    if (!vault || vault !== store.folder || !Array.isArray(notes) || notes.length > 1000 ||
      notes.some(note => typeof note !== "string" || note.length > 4096 || !/\.(?:md|markdown|mdown)$/i.test(note) || forbidden.test(note) ||
        note.split("/").some(part => !part || part.startsWith(".")))) throw new Error(t("Linked note is not in this folder."));
    const names = new Set(notes);
    const fsrs = async () => {
      await syncGlass(vault);
      if (glassRuntime.folder !== vault || !glassRuntime.service) throw new Error(t("Linked note is not in this folder."));
      await syncDeck();
      return glassRuntime.service.srsCourse(names);
    };
    const reading = import("./reading-store.mjs").then(module => module.courseReadingSnapshot(vault, names));
    const [{ compareCourseCards, mergeCourseCards }, results] = await Promise.all([import("../shared/fold-course.mjs"), Promise.allSettled([fsrs(), reading])]);
    if (store.folder !== vault) throw new Error(t("Linked note is not in this folder."));
    const [fromQueue, fromDeck] = results.map(result => result.status === "fulfilled" ? result.value : []);
    return { cards: mergeCourseCards(fromQueue, fromDeck).sort(compareCourseCards),
      incomplete: results.some(result => result.status === "rejected") };
  },
  bibliography: async (_, folder, action, value) => {
    if (!["info", "save", "link", "disconnect", "clear", "suggest", "open"].includes(action)) throw new Error(t("CSL JSON 书目无效"));
    if (!folder || folder !== store.folder) throw new Error(t("请先打开笔记文件夹"));
    if (action === "link") {
      const result = await dialog.showOpenDialog(window, { title: t("关联 Zotero 自动导出"), properties: ["openFile"], filters: [{ name: "CSL JSON", extensions: ["json"] }] });
      if (result.canceled) return false;
      value = result.filePaths[0];
    }
    const service = await vaultBibliography(folder);
    if (action === "link") { await service.run(action, value); return true; }
    if (action !== "open") return service.run(action, value);
    const file = await service.run("pdf", value);
    if (folder !== store.folder || !file || await shell.openPath(file)) throw new Error(t("无法打开引用的本地 PDF"));
  },
  exportBundle: async (_, payload) => { const result = await dialog.showOpenDialog(window, { title: t("导出 OKF 副本压缩包"), properties: ["openDirectory"] }); return result.canceled ? null : (await documentWorkflows()).exportBundle(store, payload, result.filePaths[0]); },
  exportConverted: async (_, id, format, source, html, options) => {
    const project = id?.folder;
    if (project !== undefined && (typeof project !== "string" || project !== store.folder)) throw new Error(t("目录已更新，请刷新后重试。"));
    if (project ? !Array.isArray(source) || !["docx", "pdf"].includes(format) : typeof source !== "string") throw new Error(t("导出格式无效。"));
    const profile = store.dataDir;
    const ext = { latex: "tex", revealjs: "html", mediawiki: "wiki" }[format] || format;
    const defaultPath = project ? `${path.basename(project)}.${ext}` : store.require(id).name.replace(/\.[^.]+$/, "." + ext);
    const result = await dialog.showSaveDialog(window, project ? { defaultPath, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] } : { defaultPath });
    if (result.canceled) return null;
    const destination = project ? await (await documentWorkflows()).projectDestination(project, result.filePath, ext) : result.filePath;
    await exportTarget(destination);
    return (await interchange()).convertExport(profile, format, source, html, destination, options, async file => {
      const localPage = pathToFileURL(file).href;
      const preview = new BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false, partition: "document-export-" + randomUUID() } });
      try {
        preview.webContents.session.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !(request.resourceType === "mainFrame" && request.url === localPage || request.url.startsWith("data:")) }));
        preview.webContents.on("will-navigate", event => event.preventDefault());
        preview.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";
        if ((await stat(file)).size > 150 * 1024 * 1024) throw new Error(t("资源过大。"));
        const markup = await readFile(file, "utf8");
        await writeFile(file, `<meta http-equiv="Content-Security-Policy" content="${csp}">` + markup, "utf8");
        await preview.loadFile(file);
        return await preview.webContents.printToPDF({ printBackground: true, pageSize: "A4" });
      } finally { preview.destroy(); }
    });
  },
  imageAction: async (_, id, sources, action, options) => {
    store.require(id);
    const { imageAction, imageName } = await import("./image-actions.mjs");
    if (!Array.isArray(sources) || !sources.length || sources.length > 200 || sources.some(source => typeof source !== "string") || !["copy", "move", "delete", "upload"].includes(action)) throw new Error(t("图片操作无效。"));
    let destination, directory;
    if (["copy", "move"].includes(action)) {
      if (sources.length > 1) { const result = await dialog.showOpenDialog(window, {title:t("选择图片目标文件夹"),properties:["openDirectory"]}); if (result.canceled) return null; directory = result.filePaths[0]; }
      else { const result = await dialog.showSaveDialog(window, {title:action === "move" ? t("移动或重命名图片") : t("复制图片"),defaultPath:imageName(sources[0])}); if (result.canceled) return null; destination = result.filePath; }
    }
    if (action === "delete") { const result = await dialog.showMessageBox(window,{type:"warning",message:t("删除图片文件？"),detail:t("图片文件会移到废纸篓，文档中的引用也会移除。"),buttons:[t("取消"),t("移到废纸篓")],defaultId:0,cancelId:0}); if(result.response !== 1) return null; }
    return imageAction({store,id,sources,action,options,destination,directory,trash:file=>shell.trashItem(file),notice:message=>window.webContents.send("app:command",{action:"notice",message})});
  },
  ready: async () => {
    startupMark("renderer-ready");
    if (traceStartup) {
      // Logged without awaiting: tracing must not delay the documents opened below.
      void window?.webContents.executeJavaScript('performance.getEntriesByType("mark").filter(mark => mark.name.startsWith("omarkie:")).map(mark => ({ name: mark.name, startTime: mark.startTime, origin: performance.timeOrigin }))').then(marks => {
        for (const mark of marks || []) console.log(`[startup] ${mark.name.slice(8)} ${(mark.origin + mark.startTime - performance.timeOrigin).toFixed(1)}ms`);
      }, () => {});
    }
    rendererReady = true; flushExternalMoves(); revealWindow(); openFiles(pendingPdfs.splice(0)); openLinks(pendingLinks.splice(0)); for (const file of pending.splice(0)) {
    if (isPdf(file)) { openFiles([file]); continue; }
    try { send({ action: "opened", document: await store.open(file) }); }
    catch (error) { showError(error); }
  } return true; },
  cancelClose: () => { closing = false; glassDrained = false; },
  recent: () => workspace.recent(),
  recentAction: async (_, action, file) => { if (action !== "open") return workspace.recentAction(action, file); const item = (await workspace.recent()).find(item => item.path === file); if (!item) throw new Error(t("最近项目已移除。")); void workspace.remember(file, item.folder).catch(showError); return item.folder ? store.scan(file) : store.open(file); },
  searchFiles: async (_, query, options) => {
    const inventory = await store.scanWhole();
    const result = await workspace.search(inventory.files.filter(file => !/\.base$/i.test(file.name)), query, { ...options, encodings: Object.fromEntries([...store.records.values()].filter(record => record.path).map(record => [record.path, record.encoding])) });
    return { ...result, partial: Boolean(inventory.truncated || result.timedOut), skipped: result.skipped + inventory.skipped };
  },
  reveal: async (_, file) => shell.showItemInFolder(await workspace.authorize(file, store)),
  // A second file operation waits for the first to release the renderer handshake; refusing it made
  // a quick rename-then-trash lose the trash while the journal was still committing.
  fileOperation: (_, operation) => {
    const run = operationQueue.then(() => fileOperationNow(operation));
    operationQueue = run.catch(() => {});
    return run;
  },
  restore: async () => {
    // Launch-file problems are reported in the window's message bar, never a modal box.
    const restored = await store.restore(), notices = [];
    if (restored?.moved?.length && store.folder) {
      const storeRoot = await findExistingAncestorStore(store.folder, noteScopeOptions()) ?? store.folder;
      const [{ followReadingMove }, { followRename }] = await Promise.all([import("./reading-store.mjs"), import("./canvas-store.mjs")]);
      const home = storeRoot === store.folder ? await canvasHome() : undefined;
      let movedReading = false;
      for (const { fromPath, toPath } of restored.moved) {
        const ok = await followReadingMove(storeRoot, fromPath, toPath).catch(error => {
          debugLog("reading restore move", error.message);
          return false;
        });
        if (ok) movedReading = true;
        await followRename(storeRoot, fromPath, toPath, home)
          .catch(error => console.error(`Omarkie could not move the boards: ${error.message}`));
        if (storeRoot === glassRuntime.root) {
          await glassRuntime.sync?.moved(fromPath, toPath).catch(error => debugLog("glass restore move", error.message));
        }
      }
      if (movedReading) markDeck();
    }
    if (pending.length) {
      const documents = [...(restored?.documents || [])];
      let activeId = restored?.activeId;
      for (const file of pending.splice(0)) {
        if (isPdf(file)) { pendingPdfs.push(file); continue; }
        try {
          const record = await store.open(file), index = documents.findIndex(item => item.id === record.id);
          if (index < 0) documents.push(record); else documents[index] = record;
          activeId = record.id;
          if (record.controlCharacters) notices.push(t("“{{name}}”含有 {{count}} 个控制字符，显示为 ␇ 等符号，保存时原样保留。", { name: record.name, count: record.controlCharacters }));
        } catch (error) { notices.push(error.message); }
      }
      if (documents.length) return { ...restored, documents, activeId, restoreError: [restored?.restoreError, ...notices].filter(Boolean).join(" ") || undefined };
    }
    let result = restored;
    if (!result) {
      const { documents, folder } = await openShowcase(store, showcaseSource(root), path.join(app.getPath("userData"), showcaseFolderName));
      result = { documents, activeId: documents[0].id, folder: folder.folder, readingRecoveryWarning: folder.readingRecoveryWarning };
    }
    prioritizeGlass(result?.documents?.find(document => document.id === result.activeId)?.path);
    return notices.length ? { ...result, restoreError: [result.restoreError, ...notices].filter(Boolean).join(" ") } : result;
  },
  showcase: async () => {
    const { documents, folder } = await openShowcase(store, showcaseSource(root), path.join(app.getPath("userData"), showcaseFolderName), [showcaseDocuments[0]]);
    return { ...folder, document: documents[0] };
  },
  draft: (_, record) => store.registerDraft(record),
  open: async () => {
    const result = await dialog.showOpenDialog(window, {
      title: t("打开 Markdown 文件"),
      properties: ["openFile"],
      filters: [{ name: "Markdown / PDF", extensions: ["md", "markdown", "mdown", "pdf"] }],
    });
    if (result.canceled) return null;
    const file = result.filePaths[0], record = isPdf(file) ? await openPdf(file) : await store.open(file);
    if (!record) return null;
    void workspace.remember(record.path).catch(showError);
    prioritizeGlass(record.path);
    return record;
  },
  folder: async () => {
    const result = await dialog.showOpenDialog(window, {
      title: t("打开笔记文件夹"),
      properties: ["openDirectory"],
    });
    if (result.canceled) return null;
    const scanned = await store.scan(result.filePaths[0]);
    void workspace.remember(scanned.folder, true).catch(showError);
    return scanned;
  },
  scan: () => store.scan(),
  scanWhole: () => store.scanWhole(),
  noteScope: async (_, id) => {
    const scope = await resolveNoteScope(store, id, noteScopeOptions());
    return scope ? { vault: scope.root, note: scope.note, inOpenFolder: scope.inOpenFolder } : null;
  },
  // A note opened on its own gets its folder's layers, Glass and panels: its folder becomes the open folder.
  adoptFolder: async (_, id) => {
    const record = store.require(id).path;
    if (!record || isPdf(record)) return null;
    const file = await realpath(record).catch(() => record), folder = await realpath(path.dirname(file)).catch(() => null);
    if (!folder || (store.pinned ? store.pinned.has(file) : store.folder && path.relative(store.folder, file).split(path.sep)[0] !== "..")) return null;
    // Home, Downloads, Desktop, temp, the file system root and crowded folders are never scanned for one note:
    // the folder lists only the notes opened on their own, and their layers live in app data.
    const broad = await Promise.all([...broadFolders(), path.parse(folder).root]
      .map(place => realpath(place).catch(() => place)));
    const pin = broad.includes(folder) || (await readdir(folder).catch(() => [])).length > adoptEntryLimit;
    const existingStore = await findExistingAncestorStore(folder, noteScopeOptions());
    if (!existingStore) await keepStoresAway(folder);
    const scanned = await store.scan(folder, pin ? [...store.folder === folder && store.pinned || [], file] : null);
    if (!pin) void workspace.remember(scanned.folder, true).catch(showError);
    else void glassRuntime.sync?.scan("pinned").catch(() => {});
    prioritizeGlass(file);
    return scanned;
  },
  token: async (_, token) => { const record = await store.openToken(token); void workspace.remember(record.path).catch(showError); prioritizeGlass(record.path); return record; },
  reopen: (_, id) => store.reload(id),
  writeClipboard: (_, text) => clipboard.writeText(String(text)),
  readClipboard: () => clipboard.readText(),
  chooseImage: async (_, id, options) => {
    store.require(id);
    const result = await dialog.showOpenDialog(window, { title: t("插入图片"), properties: ["openFile"], filters: [{ name: t("图片"), extensions: ["png", "jpg", "jpeg", "gif", "webp"] }] });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    return { path: await store.importImage(id, new Uint8Array(await readFile(file)), path.basename(file), options), alt: path.basename(file) };
  },
  html: async (_, name, html) => {
    const result = await dialog.showSaveDialog(window, { title: t("导出 HTML"), defaultPath: String(name).replace(/\.(?:md|markdown|mdown)$/i, "") + ".html", filters: [{ name: "HTML", extensions: ["html"] }] });
    if (result.canceled) return null;
    await atomicWrite(await exportTarget(result.filePath), String(html)); return result.filePath;
  },
  png: async (_, name, html, options = {}) => {
    if (typeof html !== "string" || html.length > 150 * 1024 * 1024) throw new Error(t("资源过大。"));
    const result = await dialog.showSaveDialog(window, { title: t("Export image"), defaultPath: String(name).replace(/\.(?:md|markdown|mdown)$/i, "") + ".png", filters: [{ name: "PNG", extensions: ["png"] }] });
    if (result.canceled) return null;
    const { captureImage, imageScale } = await import("./image-export.mjs");
    await atomicWrite(await exportTarget(result.filePath), await captureImage(html, imageScale(options?.scale), t("This note is too long for one image. Export PDF instead, or select fewer lines.")));
    return result.filePath;
  },
  confirmClose: async (_, name) => {
    const result = await dialog.showMessageBox(window, { type: "question", message: t("保存对“{{name}}”所做的修改？", { name: String(name).slice(0,150) }), buttons: [t("保存"), t("取消"), t("不保存")], defaultId: 0, cancelId: 1 });
    return ["save", "cancel", "discard"][result.response];
  },
  save: async (_, id, text, saveAs, force, options) => {
    const record = store.require(id);
    let destination;
    if (!record.path || saveAs) {
      const result = await dialog.showSaveDialog(window, {
        title: t("保存 Markdown 文件"),
        // The note's own name would only be refused when the file changed outside: offer a new one.
        defaultPath: record.path
          ? path.join(path.dirname(record.path), t("{{name}} copy", { name: path.parse(record.path).name }) + path.extname(record.path))
          : path.join(store.folder ?? app.getPath("documents"), record.name),
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (result.canceled) return null;
      destination = result.filePath;
    }
    if (force) {
      const result = await dialog.showMessageBox(window, {
        type: "warning",
        message: t("覆盖磁盘上的修改？"),
        detail: t("当前草稿将替换磁盘文件。也可以取消并另存为副本。"),
        buttons: [t("取消"), t("覆盖")],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return null;
    }
    const began = performance.now();
    debugLog("save received");
    const { path: previousPath, savedContent: previousContent, diskHash: previousHash } = store.require(id);
    const preferencesAtSave = readPreferences();
    try {
      const saved = await store.save(id, text, destination, force, options);
      debugLog("save done", elapsed(began));
      readiness.update({ saves: readinessState.saves + 1 });
      if (previousHash && saved.path === previousPath &&
          saved.savedContent !== previousContent && saved.diskHash !== previousHash) {
        const scope = await resolveNoteScope(store, id, noteScopeOptions()).catch(() => null);
        if (scope) {
          void (async () => {
            const routeKey = JSON.parse(preferencesAtSave ?? "null")?.foldAutoRefold?.[JSON.stringify([scope.root, scope.note])];
            if (typeof routeKey !== "string") return;
            await glassServiceFor(scope.root);
            const isCurrent = () => Boolean(glassServiceSync(scope.root));
            if (!isCurrent()) return;
            const fold = await foldHost();
            if (isCurrent()) await fold.refreshAfterSave({ vault: scope.root, note: scope.note, diskHash: saved.diskHash, routeKey, isCurrent });
          })().catch(error => debugLog("automatic Fold skipped", error?.code ?? ""));
        }
      }
      return saved;
    } catch (error) {
      debugLog("save failed", elapsed(began), error.code || "");
      readiness.update({ saveFailures: readinessState.saveFailures + 1, lastSaveError: `${error.code || ""} ${error.message}`.trim() });
      throw error;
    }
  },
  persist: (_, value) => store.persist(value),
  check: async (_, id, expectedHash) => {
    const fromPath = store.records.get(id)?.path ?? null;
    const result = await store.check(id, expectedHash);
    if (result?.moved && fromPath && result.path && store.folder) {
      const storeRoot = await findExistingAncestorStore(store.folder, noteScopeOptions()) ?? store.folder;
      const { followReadingMove } = await import("./reading-store.mjs");
      const movedReading = await followReadingMove(storeRoot, fromPath, result.path).catch(error => {
        debugLog("reading follow move", error.message);
        return false;
      });
      const { followRename } = await import("./canvas-store.mjs");
      await followRename(storeRoot, fromPath, result.path, storeRoot === store.folder ? await canvasHome() : undefined)
        .catch(error => console.error(`Omarkie could not move the boards: ${error.message}`));
      if (storeRoot === glassRuntime.root) {
        await glassRuntime.sync?.moved(fromPath, result.path).catch(error => debugLog("glass follow move", error.message));
      } else if (outsideGlass.has(storeRoot)) {
        const outsideService = outsideGlass.get(storeRoot)?.service;
        if (outsideService && !outsideService.readOnly) {
          const fromRel = path.relative(storeRoot, fromPath).split(path.sep).join("/");
          const toRel = path.relative(storeRoot, result.path).split(path.sep).join("/");
          const note = outsideService.notesByPath.get(fromRel);
          if (note) await outsideService.recordMove(note, toRel).catch(error => debugLog("outside glass follow move", error.message));
        }
      }
      if (movedReading) markDeck();
      return { ...result, fromPath };
    }
    return result;
  },
  reload: (_, id, encoding) => store.reload(id, encoding),
  acceptDisk: async (_, id, content, hash) => {
    const disk = await store.check(id, null);
    if (!disk || disk.content !== content || disk.diskHash !== hash)
      throw new Error(t("磁盘内容已再次变化。"));
    return store.acceptDisk(id, content, hash, disk.bom, disk.encoding);
  },
  peek: (_, token) => store.peek(token),
  resolveConflict: async (_, id, request) => {
    const copy = ["drop-copy", "use-copy"].includes(request?.action) && store.fileTokens.get(request.token);
    const result = await store.resolve(id, request, file => shell.trashItem(file), moveExclusive);
    // Git sync asks again about a copy that vanished without this. The choice is already on disk, so a miss here must not undo it on screen.
    if (copy && glassRuntime.root) await syncEngine().then(engine => engine.chosen(copy)).catch(error => console.warn("Sync choice:", error.message));
    return result;
  },
  image: (_, id, bytes, name, options) => store.importImage(id, bytes, name, options),
  pdf: async (_, options = {}) => {
    const title = typeof options.title === "string" && options.title ? options.title : t("文档");
    const result = await dialog.showSaveDialog(window, {
      title: t("导出 PDF"),
      defaultPath: title.replace(/\.(?:md|markdown|mdown)$/i, "") + ".pdf",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (result.canceled) return null;
    const margin = Math.max(18, Math.min(100, Number(options.margin) || 36)) / 72;
    const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    // Same ${title}/${pageNo}/${totalPages}/${date} variables as the macOS exporter.
    const band = template => `<div style="font-size:9px;color:gray;width:100%;padding:0 ${margin}in">${escape(typeof template === "string" ? template : "").replaceAll("${title}", escape(title)).replaceAll("${pageNo}", '<span class="pageNumber"></span>').replaceAll("${totalPages}", '<span class="totalPages"></span>').replaceAll("${date}", '<span class="date"></span>')}</div>`;
    const data = await window.webContents.printToPDF({
      printBackground: true,
      pageSize: options.paper === "letter" ? "Letter" : "A4",
      margins: { top: margin, bottom: margin, left: margin, right: margin },
      displayHeaderFooter: Boolean(options.header || options.footer),
      headerTemplate: band(options.header), footerTemplate: band(options.footer),
    });
    await atomicWrite(await exportTarget(result.filePath), data);
    return result.filePath;
  },
  link: async (_, url) => {
    const parsed = new URL(url);
    if (!["https:", "http:", "mailto:"].includes(parsed.protocol))
      throw new Error(t("链接类型不受支持。"));
    const result = await dialog.showMessageBox(window, {
      message: t("在浏览器中打开链接？"),
      detail: parsed.href,
      buttons: [t("取消"), t("打开")],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response === 1) await shell.openExternal(parsed.href);
  },
  documentLink: async (_, id, address, wiki = false) => {
    const record = store.require(id), [file, ...fragment] = String(address).split("#"), relative = decodeURIComponent(file);
    let anchor = fragment.join("#");
    try { anchor = decodeURIComponent(anchor); } catch { /* A stray % is part of the heading. */ }
    if (!record.path || path.isAbsolute(relative) || relative.includes(":") || relative.includes("\\")) throw new Error(t("请先保存文档，并使用相对 Markdown 文件路径。"));
    const base = await realpath(path.dirname(record.path));
    // A link may leave the extension out, as it may in an indexed folder. A wiki link's name may hold a dot: [[Dr. Nap]].
    const names = (wiki ? /\.(?:md|markdown|mdown)$/i : /\.[^/]+$/).test(relative) ? [relative] : [".md", ".markdown", ".mdown"].map(extension => relative + extension);
    let target;
    for (const name of names) target ??= await realpath(path.resolve(base, name)).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (!target) throw new Error(t("未找到目标"));
    if (!target.startsWith(base + path.sep)) throw new Error(t("链接位于当前文档目录之外，请用“打开文件”选择目标。"));
    send({ action: "opened", document: await store.open(target), anchor });
  },
  readPdf: async (_, id, address) => {
    const record = store.require(id);
    const target = await resolveDocumentPdf(record.path, store.folder, String(address ?? ""));
    const sourcePdf = isOfficeDocument(target.logical)
      ? await renderOfficeToPdf(target.resolved, store.dataDir, await (await interchange()).libreOfficePath(), 120 * 1000, target.logical)
      : target.resolved;
    const buffer = await readFile(sourcePdf);
    if (!buffer.subarray(0, 1024).includes("%PDF-")) throw new Error(t("未找到目标"));
    return { name: path.basename(target.logical), bytes: new Uint8Array(buffer) };
  },
  openPdfExternal: async (_, id, address) => {
    const record = store.require(id);
    const target = await resolveDocumentPdf(record.path, store.folder, String(address ?? ""));
    const failure = await shell.openPath(target.resolved);
    if (failure) throw new Error(failure);
  },
  discard: async (_, name) => {
    const result = await dialog.showMessageBox(window, {
      type: "question",
      message: t("关闭「{{name}}」？", { name: String(name).slice(0, 150) }),
      detail: t("尚未保存的修改将从当前会话移除。"),
      buttons: [t("取消"), t("关闭")],
      defaultId: 0,
      cancelId: 0,
    });
    return result.response === 1;
  },
  dirty: (_, value) => {
    if (dirty !== Boolean(value)) { debugLog("dirty", Boolean(value)); readiness.update({ dirty: Boolean(value) }); }
    dirty = Boolean(value);
    if (process.platform === "darwin") window?.setDocumentEdited(dirty);
  },
};
app
  .whenReady()
  .then(async () => {
    startupMark("main-process-ready");
    if (process.platform !== "darwin" && !app.hasSingleInstanceLock()) return;
    if (app.hasSingleInstanceLock()) void import("./lecture-stream.mjs").then(module => module.clearStreams(app.getPath("userData"))).catch(() => {});
    store = new DocumentStore(app.getPath("userData"));
    workspace = new Workspace(app.getPath("userData"));
    // Independent reads run together: the window waits only for the slowest one.
    const [, pandoc, savedLanguage] = await Promise.all([
      rm(path.join(store.dataDir, "learning-index"), { recursive: true, force: true }).catch(showError),
      process.env.OMARKIE_PANDOC ? null : readFile(path.join(store.dataDir, "pandoc-path"), "utf8").catch(() => ""),
      process.env.OMARKIE_LANGUAGE ? null : readFile(path.join(store.dataDir, "language"), "utf8").catch(() => "auto"),
    ]);
    if (!process.env.OMARKIE_PANDOC) process.env.OMARKIE_PANDOC = pandoc;
    applyLanguage(process.env.OMARKIE_LANGUAGE || savedLanguage.trim());
    ipcMain.on("app:language", event => { event.returnValue = event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame ? { language, choice: languageChoice } : null; });
    // Settings reach disk before the renderer's call returns: an abrupt exit or crash cannot drop the last change.
    await Promise.all([["app:preferences", "preferences.json"], ["app:plugin-preferences", "plugin-preferences.json"], ["app:settings", "settings.json"]].map(async ([channel, name]) => {
      const file = path.join(store.dataDir, name);
      let saved = await readFile(file, "utf8").catch(error => {
        if (error.code !== "ENOENT") console.error(error);
        return null;
      });
      let pending = saved;
      if (channel === "app:preferences") readPreferences = () => pending;
      ipcMain.on(channel, (event, update) => {
        if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
          event.returnValue = null;
          return;
        }
        if (update === undefined) { event.returnValue = pending; return; }
        event.returnValue = null;
        if (typeof update !== "string" || update.length > 128 * 1024) return;
        try {
          const value = JSON.parse(update);
          if (!value || typeof value !== "object" || Array.isArray(value)) return;
        } catch { return; }
        pending = update;
        if (pending === saved) return;
        try { atomicWriteSync(file, pending); saved = pending; } catch (error) { showError(error); }
      });
    }));
    // Unfinished typed text. Written as it is typed, off the input path: newer text waits for the write in flight,
    // and quitting waits for the last one.
    const keptFile = path.join(store.dataDir, "kept-drafts.json");
    let keptSaved = await readFile(keptFile, "utf8").catch(error => {
      if (error.code !== "ENOENT") console.error(error);
      return null;
    });
    let keptPending = keptSaved, keptWriting = null;
    ipcMain.on("app:kept", (event, update) => {
      const trusted = event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame;
      if (update === undefined) { event.returnValue = trusted ? keptPending : null; return; }
      if (!trusted || typeof update !== "string" || update.length > 64 * 1024 * 1024) return;
      try {
        const value = JSON.parse(update);
        if (!value || typeof value !== "object" || Array.isArray(value)) return;
      } catch { return; }
      keptPending = update;
      keptWriting ??= (async () => {
        while (keptPending !== keptSaved) {
          const next = keptPending;
          await atomicWrite(keptFile, next);
          keptSaved = next;
        }
      })().catch(showError).finally(() => { keptWriting = null; });
    });
    app.on("will-quit", event => {
      if (!keptWriting) return;
      event.preventDefault();
      void quitWait("kept drafts", keptWriting).then(() => app.quit());
    });
    // Glass records append asynchronously; a quit right after a click must not drop the last ones.
    // Every quit attempt waits while Glass is open, starting or closing. The second quit of a normal exit
    // (window-all-closed, right after app:close) arrives while the first one's close runs and the runtime
    // already reads empty; will-quit is the last gate for work that began after before-quit let go.
    let quitAfterGlass = null;
    const holdQuitForGlass = event => {
      if (!quitAfterGlass && (glassDrained || !canDrainWrites()) && !glassWork.size && !glassRuntime.service && !glassRuntime.close && !glassRuntime.folder && !outsideGlass.size && !foldRuntime) return;
      event.preventDefault();
      firstWindowShown();
      quitAfterGlass ??= (async () => {
        // The writes the page still holds go in before the latch refuses Glass requests or the window closes.
        await drainGlassWrites();
        glassDrained = true;
        // No Glass start while the quit runs: a renderer request would reopen it and hold the next quit, forever.
        glassQuitting = true;
        await closeGlassRuntime().catch(() => {});
        while (glassWork.size) await quitWait("other Glass work", Promise.allSettled([...glassWork]));
        quitAfterGlass = null;
        app.quit();
      })();
    };
    app.on("before-quit", holdQuitForGlass);
    protocol.handle("omarkie", async request => {
      try {
        const url = new URL(request.url);
        if (url.host === "app" && url.pathname.startsWith("/excalidraw-assets/")) {
          const dist = path.resolve(root, "dist"), file = path.resolve(dist, decodeURIComponent(url.pathname.slice(1)));
          if (!file.startsWith(dist + path.sep)) throw new Error("Resource path invalid.");
          const mime = { ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".css": "text/css" }[path.extname(file).toLowerCase()] ?? "application/octet-stream";
          return new Response(await readFile(file), { headers: { "Content-Type": mime, "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" } });
        }
        if (url.searchParams.get("token") !== pluginToken) throw new Error(t("插件会话无效。"));
        const { bytes, mime } = await (await resources()).pluginResource(request.url, store.dataDir);
        const headers = { "Content-Type": mime, "X-Content-Type-Options": "nosniff" };
        const origin = request.headers.get("origin");
        if (origin === "null" || origin === "file://" || (development && origin === new URL(development).origin)) headers["Access-Control-Allow-Origin"] = origin;
        return new Response(bytes, { headers });
      } catch { return new Response("Resource unavailable", { status: 404 }); }
    });
    let photoModule;
    const photoPreviews = () => photoModule ??= import("./photo-previews.mjs").then(({ PhotoPreviews, chromiumPreview, previewWidths }) => ({ previewWidths,
      previews: new PhotoPreviews(path.join(store.dataDir, "photo-previews"), (file, width) => chromiumPreview(window.webContents, file, width), file => shell.trashItem(file)) }));
    // Cold preview requests carry whole JPEGs. Give the first body a head start
    // without making later requests depend on an abandoned or stalled response.
    let previewTail = Promise.resolve();
    function reservePreview(signal) {
      const turn = previewTail;
      let release;
      const sent = new Promise(resolve => { release = resolve; });
      previewTail = turn.then(() => {
        if (signal.aborted) return;
        let timeout;
        const deadline = new Promise(resolve => { timeout = setTimeout(resolve, 1500); });
        return Promise.race([sent, deadline]).finally(() => clearTimeout(timeout));
      });
      return { turn, release };
    }
    let tracedAssets = 0;
    protocol.handle("omarkie-asset", async (request) => {
      try {
        const traced = (traceStartup || debugLogFile) && tracedAssets < 8 ? ++tracedAssets : 0, mark = (name, detail) => { if (traced) startupMark(name, { request: traced, ...detail }); };
        mark("photo-request");
        const url = new URL(request.url), width = Number(url.searchParams.get("preview"));
        // OM-162: a picked audio or video file, by its token only; any size, seekable by range.
        if (url.hostname === "media") {
          const file = await (await attachedMedia()).file(url.pathname.slice(1));
          if (!file) return new Response("Media unavailable", { status: 404 });
          const { mediaMime } = await import("./media-attach.mjs"), { size } = await stat(file), type = mediaMime(file);
          const span = byteRange(request.headers.get("Range"), size);
          if (span === null) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
          if (!span) return new Response(Readable.toWeb(createReadStream(file)), { headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size) } });
          return new Response(Readable.toWeb(createReadStream(file, span)), { status: 206, headers: { "Content-Type": type, "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${span.start}-${span.end}/${size}`, "Content-Length": String(span.end - span.start + 1) } });
        }
        if (url.hostname === "vault-media") {
          const [id, ...rest] = url.pathname.slice(1).split("/");
          const record = store.require(decodeURIComponent(id));
          const { resolveDocumentMedia } = await import("./vault-media.mjs");
          const target = await resolveDocumentMedia(record.path, store.folder, decodeURIComponent(rest.join("/")));
          if (!target) return new Response("Media unavailable", { status: 404 });
          const span = byteRange(request.headers.get("Range"), target.size);
          if (span === null) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${target.size}` } });
          if (!span) return new Response(Readable.toWeb(createReadStream(target.resolved)), { headers: { "Content-Type": target.mime, "Accept-Ranges": "bytes", "Content-Length": String(target.size) } });
          return new Response(Readable.toWeb(createReadStream(target.resolved, span)), { status: 206, headers: { "Content-Type": target.mime, "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${span.start}-${span.end}/${target.size}`, "Content-Length": String(span.end - span.start + 1) } });
        }
        const [id, ...rest] = url.pathname.slice(1).split("/");
        const file = await store.asset(
          decodeURIComponent(id),
          decodeURIComponent(rest.join("/")),
        );
        const { previews, previewWidths } = await photoPreviews();
        const original = /\.jpe?g$/i.test(file) && previewWidths.includes(width);
        // The size check runs beside the cache lookup: one fewer file-system round trip before the first byte.
        const [served, info] = await Promise.all([previews.get(file, width), original ? stat(file) : null]);
        const source = pathToFileURL(served).href;
        mark("photo-authorized", { preview: width || 0, cached: served !== file });
        if (served === file && original) {
          const { size } = info;
          const abort = new AbortController(), { signal } = abort;
          const { turn, release } = reservePreview(signal);
          // One read once this body's turn comes, then 1 MB slices on demand: relaying net.fetch
          // chunks cost hundreds of main-thread hops per 15 MB photo. Backpressure still decides
          // when the next queued photo starts.
          let bytes, offset = 0;
          const body = new ReadableStream({
            async pull(controller) {
              try {
                if (!bytes) {
                  await turn;
                  if (signal.aborted) return;
                  mark("photo-turn");
                  bytes = await readFile(file, { signal });
                  if (signal.aborted) return;
                }
                if (offset < bytes.length) {
                  controller.enqueue(bytes.subarray(offset, offset += 1024 * 1024));
                  if (offset < bytes.length) return;
                }
                mark("photo-read", { bytes: size });
                controller.close();
                release();
              } catch (error) {
                controller.error(error);
                release();
              }
            },
            cancel() { abort.abort(); release(); },
          }, { highWaterMark: 0 });
          return new Response(body, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(size), "Cache-Control": "no-store" } });
        }
        const response = await net.fetch(source);
        // Audio and video seek by byte range; without a 206 Chromium sees only the first fragment of a recording.
        const range = served === file ? request.headers.get("Range") : null;
        if (range) {
          const { size } = await stat(file), span = byteRange(range, size);
          if (span !== undefined) {
            void response.body?.cancel();
            if (!span) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
            return new Response(Readable.toWeb(createReadStream(file, span)), { status: 206, headers: {
              "Content-Type": response.headers.get("Content-Type") ?? "application/octet-stream", "Accept-Ranges": "bytes",
              "Content-Range": `bytes ${span.start}-${span.end}/${size}`, "Content-Length": String(span.end - span.start + 1) } });
          }
        }
        mark("photo-turn", { direct: true });
        if (!url.searchParams.has("preview") || served !== file) return response;
        // The original stands in until the preview exists; keep Chromium from reusing it for this preview URL.
        const headers = new Headers(response.headers); headers.set("Cache-Control", "no-store");
        return new Response(response.body, { status: response.status, headers });
      } catch {
        return new Response("Image unavailable", { status: 404 });
      }
    });
    session.defaultSession.setSpellCheckerDictionaryDownloadURL(dictionaryDownloadURL(dictionarySource(root)));
    const devOrigin = development ? new URL(development).origin : null;
    const subFrame = details => { try { return details.resourceType === "subFrame" || !!details.frame && details.frame !== window?.webContents.mainFrame; } catch { return false; } };
    session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) =>
      callback({ cancel: !!window && details.webContentsId === window.webContents.id && blocksRequest(details.url, devOrigin, remoteImages || remoteEmbeds && subFrame(details)) }));
    for (const [name, handler] of Object.entries(handlers))
      ipcMain.handle(`document:${name}`, async (event, ...args) => {
        if (
          event.sender !== window?.webContents ||
          event.senderFrame !== window.webContents.mainFrame
        )
          return { ok: false, error: t("来源无效。") };
        try {
          return { ok: true, value: await handler(event, ...args) };
        } catch (error) {
          return { ok: false, error: error.message, code: error.code, ...(Array.isArray(error.conflicts) ? { conflicts: error.conflicts } : {}) };
        }
        finally {
          if (bibliography && bibliography.root !== store.folder) releaseBibliography();
          void syncGlass(store?.folder ?? null).catch(() => { /* the glass handler reports its own error */ });
        }
      });
    // Fold routes (design §4.1): the route, egress and never-online checks run in main, never in the renderer.
    for (const [channel, runtime, name] of [...["get", "run", "cancel", "ask", "verify"].map(name => ["fold", foldHost, name]),
      ...["get", "run", "cancel", "local"].map(name => ["study-plan", studyPlanHost, name])])
      ipcMain.handle(`${channel}:${name}`, async (event, request) => {
        if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame) return { ok: false, error: t("来源无效。") };
        try {
          if (name !== "cancel" && request?.action !== "cancel") {
            if (channel === "fold" && request?.vault) {
              await glassServiceFor(request.vault);
            } else {
              if (glassRuntime.error) { glassRuntime.folder = null; glassRuntime.error = null; }
              await syncGlass(store?.folder ?? null);
            }
          }
          return { ok: true, value: await (await runtime())[name](request) };
        } catch (error) {
          return { ok: false, error: error.message, code: error.code, ...(error.route ? { route: error.route } : {}) };
        }
      });
    function createWindow() {
      window = new BrowserWindow({
        show: process.env.OMARKIE_TEST_HIDDEN !== "1",
        width: 1380,
        height: 960,
        minWidth: 660,
        minHeight: 500,
        title: "Omarkie",
        ...(process.platform === "darwin" ? {
          titleBarStyle: "hiddenInset", trafficLightPosition: { x: 12, y: 9 },
        } : {}),
        ...(process.platform === "linux" ? { icon: path.join(root, "icon.png") } : {}),
        backgroundColor: "#FFFFFF",
        webPreferences: {
          backgroundThrottling: process.env.OMARKIE_TEST_HIDDEN !== "1",
          preload: path.join(root, "electron/preload.cjs"),
          v8CacheOptions: "code",
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const created = window;
      startupMark("window-created");
      if (traceStartup) created.webContents.once("did-finish-load", () => startupMark("document-loaded"));
      // A first document asks for image sizes and photos right after it restores.
      created.webContents.once("did-finish-load", () => { void photoPreviews().catch(() => {}); void resources().catch(() => {}); });
      let paintReady = false, revealing = false;
      revealWindow = () => {
        if (!paintReady || !rendererReady || revealing || created.isDestroyed()) return;
        revealing = true;
        void created.webContents.executeJavaScript('getComputedStyle(document.documentElement).getPropertyValue("--paper").trim()').catch(() => "").then(color => {
          if (created.isDestroyed()) return;
          if (/^#[0-9a-f]{3,8}$/i.test(color)) created.setBackgroundColor(color);
          if (process.env.OMARKIE_TEST_HIDDEN !== "1") { created.show(); startupMark("window-shown"); }
          firstWindowShown();
        });
      };
      created.once("ready-to-show", () => { startupMark("ready-to-show"); paintReady = true; revealWindow(); });
      // G21, OM-164: voice needs the microphone; a lecture may add the camera. Main frame, local app origin only.
      const appContents = contents => {
        if (!contents || contents !== created.webContents) return false;
        const url = contents.getURL();
        return url.startsWith("file:") || !!development && url.startsWith(development);
      };
      const mediaPermission = (contents, details) => {
        if (!appContents(contents)) return false;
        const allowed = type => type === "audio" || type === "video";
        if (details?.mediaType !== undefined) return allowed(details.mediaType);
        return Array.isArray(details?.mediaTypes) && details.mediaTypes.length > 0 && details.mediaTypes.every(allowed);
      };
      session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
        callback(permission === "media" && mediaPermission(contents, details)),
      );
      session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
        permission === "media" && mediaPermission(contents, details),
      );
      // OM-164: Record lecture with screen. On Wayland the portal shows the system picker and returns the one source chosen;
      // elsewhere a person picks among the sources here.
      session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
        if (!appContents(request.frame && webContents.fromFrame(request.frame)) || request.frame !== request.frame.top) { callback(null); return; }
        desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } }).then(async sources => {
          if (sources.length < 2) { callback(sources[0] ? { video: sources[0] } : null); return; }
          const shown = sources.slice(0, 12);
          const { response } = await dialog.showMessageBox(window, { type: "question", message: t("Record which screen or window?"),
            buttons: [...shown.map(source => source.name || source.id), t("Cancel")], cancelId: shown.length, defaultId: 0 });
          callback(shown[response] ? { video: shown[response] } : null);
        }).catch(() => callback(null));
      }, { useSystemPicker: true });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      const contents = created.webContents;
      // A dead renderer leaves the window blank in its paper colour, and a dirty flag it can no longer clear
      // would keep that window from closing. Say why it died, then load the page again from the saved session;
      // a renderer that keeps dying is left alone after three tries in a minute.
      let reloads = [];
      contents.on("render-process-gone", (_event, details) => {
        stopSpeech(); detachTutor(contents); firstWindowShown();
        console.error(`Omarkie renderer gone: ${details.reason} (exit ${details.exitCode})`);
        debugLog("renderer gone", details.reason, details.exitCode);
        rendererReady = false;
        if (dirty) { dirty = false; readiness.update({ dirty: false }); }
        if (details.reason === "clean-exit" || closing || created.isDestroyed()) return;
        const now = Date.now();
        reloads = reloads.filter(at => now - at < 60_000);
        if (reloads.length >= 3) return;
        reloads.push(now);
        debugLog("renderer reload");
        contents.reload();
      });
      created.on("unresponsive", () => { console.error("Omarkie window unresponsive"); debugLog("window unresponsive"); });
      created.on("responsive", () => { console.error("Omarkie window responsive again"); debugLog("window responsive"); });
      contents.on("did-fail-load", () => firstWindowShown());
      contents.on("did-start-navigation", details => { if (details.isMainFrame && !details.isSameDocument) detachTutor(contents); });
      window.webContents.on("will-navigate", (event) => event.preventDefault());
      if (process.platform === "linux") window.setMenuBarVisibility(false);
      if (development) window.loadURL(development);
      else window.loadFile(path.join(root, "dist/index.html"));
      window.on("close", (event) => {
        if (!closing && dirty) {
          event.preventDefault();
          glassDrained = false;
          send("quit");
          // The unsaved note keeps the app open: Glass, closed for the quit, comes back.
          if (glassQuitting) { glassQuitting = false; void syncGlass(store?.folder ?? null).catch(() => { /* scheduleGlassRetry retries it */ }); }
        } else if (!glassDrained && canDrainWrites()) {
          event.preventDefault();
          const closed = window;
          void drainGlassWrites().then(() => { glassDrained = true; if (closed === window && !closed.isDestroyed()) closed.close(); });
        }
      });
      window.on("focus", () => { void glassRuntime.sync?.focus().catch(() => {}); });
      window.on("closed", () => {
        timedOutPrepares.clear();
        glassDrained = false;
        pageDrain = null;
        stopSpeech();
        detachTutor(contents);
        window = null;
        rendererReady = false;
        firstWindowShown();
        releaseBibliography();
      });
    }
    ipcMain.handle("app:close", (event) => {
      if (event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame) {
        closing = true;
        window.close();
        app.quit();
      }
    });
    // The Glass bridge exists before the document is usable; an agent's first CLI call never races a cold start.
    void syncGlass(store?.folder ?? null).catch(() => { /* scheduleGlassRetry retries it */ });
    createWindow();
    const command = (action) => item => {
      if (item?.type === "checkbox") item.checked = viewChecked[action] === true;
      send(action);
    };
    const groups = JSON.parse(await readFile(path.join(root, "shared/commands.json"), "utf8"));
    menuDefinitions = groups.flatMap(group => group.items);
    const roles = { "cut:": "cut", "copy:": "copy", "paste:": "paste", "selectAll:": "selectAll" };
    // A bare letter would become an application accelerator and swallow typing; the renderer
    // binds those itself so text fields keep priority.
    const accelerator = key => /^[A-Za-z]$/.test(key ?? "") ? undefined : key?.replaceAll("Mod-", "CommandOrControl+").replaceAll("Ctrl-", "Control+").replaceAll("Alt-", "Alt+").replaceAll("Shift-", "Shift+").replace(/Arrow(Up|Down|Left|Right)$/, "$1");
    buildMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: "Omarkie", submenu: [{ label: t("关于 Omarkie"), click: command("about") }, { label: t("偏好设置…"), accelerator: "CommandOrControl+,", click: command("preferences") }, ...(process.platform === "darwin" ? [{ type: "separator" }, { role: "hide", label: t("隐藏 Omarkie") }, { role: "hideOthers", label: t("隐藏其他应用") }] : []), { type: "separator" }, { label: t("退出 Omarkie"), accelerator: "CommandOrControl+Q", click: command("quit") }] },
      ...groups.map(group => ({ label: t(group.title), submenu: group.items.filter(item => !["preferences", "newWindow", "newTab"].includes(item.action)).map(item => ({ id: item.action, label: t(item.label), enabled: commandEnabled(item), ...(checkedActions.includes(item.action) ? { type: "checkbox", checked: viewChecked[item.action] === true } : {}), accelerator: accelerator(process.platform === "darwin" ? item.key : item.pcKey ?? item.key), ...(item.selector ? { role: roles[item.selector] } : { click: command(item.action) }) })) })),
      { role: "windowMenu", label: t("窗口") }
    ]));
    buildMenu();
    if (process.platform === "linux") watchOmarchyTheme(() => send("omarchy-theme"));
    app.on("activate", () => {
      if (!window) {
        closing = false;
        createWindow();
      }
    });
    // GPU, network and other helper processes: Chromium restarts them itself, the line says which one went and why.
    app.on("child-process-gone", (_event, details) => {
      console.error(`Omarkie ${details.type} process gone: ${details.reason} (exit ${details.exitCode})`);
      debugLog("child gone", details.type, details.reason, details.exitCode);
    });
    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });
    app.on("will-quit", event => {
      holdQuitForGlass(event);
      if (event.defaultPrevented) return;
      glassQuitting = true;
      void tutorSessions?.closeAll?.().catch(() => {});
    });
  })
  .catch((error) => {
    console.error(error);
    app.quit();
  });
