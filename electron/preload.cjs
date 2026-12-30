const { contextBridge, ipcRenderer, webFrame, webUtils } = require("electron");
const call = (name, ...args) => ipcRenderer.invoke(`document:${name}`, ...args);
// A quit or a reload asks for the Glass and study writes the page still holds; with nothing held the answer is immediate.
const glassDrains = new Set();
ipcRenderer.on("glass:drain", (_, id) => {
  void Promise.allSettled(Array.from(glassDrains, drain => Promise.resolve().then(drain))).then(() => ipcRenderer.send("glass:drained", id));
});
// The frame's checker answers from the language dictionaries alone, never from "Add to dictionary": those words are read once and kept here.
let learned = null;
const learnedWords = () => learned ??= call("spelling").then(reply => new Set(reply.value));
async function learnWord(word) {
  const reply = await call("spelling", word);
  if (reply.ok) (await learnedWords()).add(word.trim());
  return reply;
}
async function misspelled(words) {
  const known = await learnedWords();
  // A learned word is right at the start of a sentence too; a learned name keeps its capital.
  return words.map(word => typeof word === "string" && !known.has(word) && !known.has(word.charAt(0).toLowerCase() + word.slice(1)) && webFrame.isWordMisspelled(word));
}
contextBridge.exposeInMainWorld("desktop", {
  viewState: (focus, typewriter, sidebar, checked, disabled, context) => call("viewState", focus, typewriter, sidebar, checked, disabled, context),
  language: () => ipcRenderer.sendSync("app:language"), setLanguage: choice => call("setLanguage", choice),
  loadPreferences: () => ipcRenderer.sendSync("app:preferences"),
  // Main has the change on disk before these return.
  savePreferences: value => ipcRenderer.sendSync("app:preferences", value),
  reportError: report => ipcRenderer.send("app:renderer-error", String(report)),
  reloadWindow: () => ipcRenderer.send("app:reload-window"),
  loadPluginPreferences: () => ipcRenderer.sendSync("app:plugin-preferences"),
  savePluginPreferences: value => ipcRenderer.sendSync("app:plugin-preferences", value),
  loadSettings: () => ipcRenderer.sendSync("app:settings"),
  saveSettings: value => ipcRenderer.sendSync("app:settings", value),
  loadKept: () => ipcRenderer.sendSync("app:kept"),
  saveKept: value => ipcRenderer.send("app:kept", value),
  payloadRequest: request => call("payloadRequest", request),
  payloadKey: (baseUrl, value) => call("payloadKey", baseUrl, value),
  readResource: (address, project) => call("readResource", address, project),
  imageSizes: (id, sources) => call("imageSizes", id, sources),
  background: () => call("background"), chooseBackground: () => call("chooseBackground"), clearBackground: () => call("clearBackground"),
  plugins: () => call("plugins"), installPlugin: folder => call("installPlugin", folder), removePlugin: id => call("removePlugin", id),
  themes: () => call("themes"), omarchyTheme: () => call("omarchyTheme"), editRole: role => call("editRole", role), setRemoteImages: (value, embeds) => call("setRemoteImages", value, embeds), installTheme: () => call("installTheme"), removeTheme: id => call("removeTheme", id), conversionSettings: choose => call("conversionSettings", choose), importDocument: () => call("importDocument"), exportConverted: (id, format, source, html, options) => call("exportConverted", id, format, source, html, options), imageAction: (id, sources, action, options) => call("imageAction", id, sources, action, options),
  spellcheckLanguages: languages => call("spellcheckLanguages", languages),
  // The editor draws its own text, so Chromium never marks it: the page asks the frame's checker word by word.
  spelling: async request => typeof request?.learn === "string" ? learnWord(request.learn)
    : { ok: true, value: Array.isArray(request?.words) ? await misspelled(request.words)
      : typeof request?.suggest === "string" ? webFrame.getWordSuggestions(request.suggest) : null },
  readAloud: text => call("readAloud", text),
  voice: request => call("voice", request),
  checkGrammar: (url, approvedOrigin, text, language) => call("checkGrammar", url, approvedOrigin, text, language),
  ready: () => call("ready"),
  cancelClose: () => call("cancelClose"),
  fileOperation: operation => call("fileOperation", operation),
  recent: () => call("recent"),
  recentAction: (action, path) => call("recentAction", action, path),
  searchFiles: (query, options) => call("searchFiles", query, options),
  reveal: path => call("reveal", path),
  onFileOperation: callback => { const listener = async (_, id, phase, change) => { try { ipcRenderer.send("workspace:prepared", id, await callback(phase, change)); } catch { ipcRenderer.send("workspace:prepared", id, false); } }; ipcRenderer.on("workspace:operation", listener); return () => ipcRenderer.removeListener("workspace:operation", listener); },
  onExternalMoves: callback => { const listener = (_, moves) => callback(moves); ipcRenderer.on("workspace:external-moves", listener); return () => ipcRenderer.removeListener("workspace:external-moves", listener); },
  restore: () => call("restore"),
  registerDraft: (record) => call("draft", record),
  open: () => call("open"),
  openFolder: () => call("folder"),
  showcase: () => call("showcase"),
  scan: () => call("scan"),
  scanWhole: () => call("scanWhole"),
  adoptFolder: id => call("adoptFolder", id),
  noteScope: id => call("noteScope", id),
  readingStore: (id, request) => call("readingStore", id, request),
  glassState: request => call("glassState", request),
  onGlass: callback => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on("glass:event", listener);
    return () => ipcRenderer.removeListener("glass:event", listener);
  },
  tutorBridge: (id, request) => call("tutorBridge", id, request),
  onTutor: callback => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on("tutor:event", listener);
    return () => ipcRenderer.removeListener("tutor:event", listener);
  },
  learningSearch: (id, query) => call("learningSearch", id, query),
  glass: request => call("glass", request),
  canvas: request => call("canvas", request),
  canvasDrop: (request, files) => call("canvasDrop", request, Array.from(files, file => webUtils.getPathForFile(file))),
  glassConsent: request => call("glassConsent", request),
  sync: request => call("sync", request),
  captureRegion: rect => call("captureRegion", rect),
  ocrAvailable: () => call("ocrAvailable"),
  glassOcr: request => call("glassOcr", request),
  exportGlass: request => call("glassExport", request),
  importGlass: () => call("glassImport"),
  anki: (action, request) => call("anki", action, request),
  sharedGlass: (note, vault) => call("sharedGlass", note, vault),
  sharedGlassState: request => call("sharedGlassState", request),
  onGlassChanged: callback => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on("glass:changed", listener);
    return () => ipcRenderer.removeListener("glass:changed", listener);
  },
  onGlassDrain: callback => { glassDrains.add(callback); return () => glassDrains.delete(callback); },
  onGlassStorage: callback => {
    const listener = (_, status) => callback(status);
    ipcRenderer.on("glass:storage", listener);
    return () => ipcRenderer.removeListener("glass:storage", listener);
  },
  foldGet: request => ipcRenderer.invoke("fold:get", request),
  foldRun: request => ipcRenderer.invoke("fold:run", request),
  foldCancel: request => ipcRenderer.invoke("fold:cancel", request),
  foldAsk: request => ipcRenderer.invoke("fold:ask", request),
  foldVerify: request => ipcRenderer.invoke("fold:verify", request),
  onFoldProgress: callback => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on("fold:progress", listener);
    return () => ipcRenderer.removeListener("fold:progress", listener);
  },
  studyPlanGet: request => ipcRenderer.invoke("study-plan:get", request),
  studyPlanRun: request => ipcRenderer.invoke("study-plan:run", request),
  studyPlanLocal: request => ipcRenderer.invoke("study-plan:local", request),
  studyPlanCancel: request => ipcRenderer.invoke("study-plan:cancel", request),
  onStudyPlanProgress: callback => {
    const listener = (_, event) => callback(event);
    ipcRenderer.on("study-plan:progress", listener);
    return () => ipcRenderer.removeListener("study-plan:progress", listener);
  },
  vaultSnapshot: chaptersOnly => call("vaultSnapshot", chaptersOnly),
  wholeVault: () => call("wholeVault"),
  readNotes: (relatives, expectedFolder) => call("readNotes", relatives, expectedFolder),
  writeNote: (relative, before, after, expectedFolder) => call("writeNote", relative, before, after, expectedFolder),
  courseRecall: (vault, notes) => call("courseRecall", vault, notes),
  bibliography: (folder, action, value) => call("bibliography", folder, action, value),
  exportBundle: payload => call("exportBundle", payload),
  cleanConverted: body => call("cleanConverted", body),
  openToken: (token) => call("token", token),
  reopen: id => call("reopen", id),
  chooseImage: (id, options) => call("chooseImage", id, options),
  exportHtml: (name, html) => call("html", name, html),
  exportImage: (name, html, options) => call("png", name, html, options),
  writeClipboard: text => call("writeClipboard", text),
  readClipboard: () => call("readClipboard"),
  confirmClose: name => call("confirmClose", name),
  save: (id, text, saveAs = false, force = false, options) =>
    call("save", id, text, saveAs, force, options),
  persist: (session) => call("persist", session),
  check: (id, expectedHash) => call("check", id, expectedHash),
  reload: (id, encoding) => call("reload", id, encoding),
  acceptDisk: (id, content, hash) => call("acceptDisk", id, content, hash),
  peek: token => call("peek", token),
  resolveConflict: (id, request) => call("resolveConflict", id, request),
  importImage: (id, bytes, name, options) => call("image", id, bytes, name, options),
  exportPdf: (_html, options) => call("pdf", options),
  openLink: (url) => call("link", url),
  openDocumentLink: (id, url, wiki) => call("documentLink", id, url, wiki),
  readPdf: (id, url) => call("readPdf", id, url),
  openPdfExternal: (id, url) => call("openPdfExternal", id, url),
  confirmDiscard: (name) => call("discard", name),
  setDirty: (dirty) => call("dirty", dirty),
  closeWindow: () => ipcRenderer.invoke("app:close"),
  onCommand: (callback) => {
    const listener = (_, command) => callback(command);
    ipcRenderer.on("app:command", listener);
    return () => ipcRenderer.removeListener("app:command", listener);
  },
});
