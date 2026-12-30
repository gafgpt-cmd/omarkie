// Feature coverage: every menu command and every desktop (IPC) feature maps to a UI entry a user can reach.
// `node scripts/feature-coverage.mjs` rewrites docs/feature-coverage.md; tests/feature-coverage.test.mjs checks it.
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const doc = path.join(root, "docs/feature-coverage.md");

// Each desktop feature: `command` = reached through that menu command; `ui` + `anchor` = a control in the window
// (`anchor` is a string the test finds in src/); `internal` = plumbing with no user action of its own, and why.
export const ipc = {
  viewState: { internal: "restores window size and panes on launch" },
  language: { command: "preferences" },
  loadPreferences: { internal: "reads settings at startup" },
  savePreferences: { command: "preferences" },
  loadPluginPreferences: { internal: "reads plugin settings at startup" },
  savePluginPreferences: { command: "plugins" },
  loadSettings: { internal: "reads app settings at startup" },
  saveSettings: { command: "autosave" },
  loadKept: { internal: "reads unsent text kept for each note" },
  saveKept: { internal: "keeps unsent text for each note" },
  payloadRequest: { ui: "Bottom bar > Study > AI summary", anchor: 'label={t("Payload")}' },
  payloadKey: { command: "preferences" },
  readResource: { command: "pdf" },
  imageSizes: { internal: "measures images the editor shows" },
  background: { command: "preferences" },
  plugins: { command: "plugins" },
  themes: { command: "theme" },
  spellcheckLanguages: { command: "preferences" },
  readAloud: { command: "tts-paragraph" },
  voice: { ui: "Glass toolbar > Media > Voice memo", anchor: 't("Voice memo")' },
  spelling: { command: "spellcheck" },
  checkGrammar: { command: "preferences" },
  ready: { internal: "tells the main process the window can show" },
  cancelClose: { command: "close-window" },
  fileOperation: { ui: "Sidebar > file right-click menu", anchor: 't("移到废纸篓")' },
  recent: { command: "recent" },
  recentAction: { command: "recent" },
  searchFiles: { command: "global-search" },
  reveal: { ui: "Sidebar > file right-click > Show in folder", anchor: 't("在文件夹中显示")' },
  onFileOperation: { internal: "reports file moves made by the main process" },
  onExternalMoves: { internal: "reports external file and folder moves detected by GlassSync" },
  restore: { internal: "restores the last session" },
  registerDraft: { internal: "keeps unsaved drafts recoverable" },
  open: { command: "open" },
  openFolder: { command: "folder" },
  showcase: { command: "showcase" },
  scan: { internal: "lists the open folder" },
  scanWhole: { internal: "lists every note in the open folder for search, Quick Open and embeds" },
  noteScope: { internal: "resolves a saved note's own layer vault" },
  adoptFolder: { command: "folder" },
  readingStore: { command: "reading-layers" },
  glassState: { internal: "loads Glass marks for the note" },
  onGlass: { internal: "Glass change events" },
  tutorBridge: { ui: "Toolbar > Tutor", anchor: 'aria-label={t("Tutor")}' },
  onTutor: { ui: "Toolbar > Tutor", anchor: 'aria-label={t("Tutor")}' },
  learningSearch: { ui: "Study > More > Search scraps", anchor: 't("Search scraps")' },
  glass: { command: "glass" },
  canvas: { command: "canvas-boards" },
  canvasDrop: { command: "canvas-boards" },
  glassConsent: { ui: "Glass > Swap panel > go online", anchor: "glassConsent" },
  sync: { ui: "Bottom bar > Sync", anchor: 'testId="sync-button"' },
  captureRegion: { ui: "Glass toolbar > Sticky > Scissors", anchor: '"cutout"' },
  ocrAvailable: { ui: "Glass toolbar > Sticky > Scissors", anchor: '"cutout"' },
  glassOcr: { ui: "Glass toolbar > Sticky > Scissors", anchor: '"cutout"' },
  exportGlass: { command: "glass-export" },
  importGlass: { command: "glass-export" },
  anki: { ui: "Study > More > Export notes and cards > Anki", anchor: 't("Export to Anki…")' },
  sharedGlass: { command: "shared-glass" },
  sharedGlassState: { internal: "loads shared Glass for the note" },
  onGlassChanged: { internal: "Glass change events" },
  onGlassDrain: { internal: "a quit or a reload waits for Glass writes still queued" },
  onGlassStorage: { internal: "Glass storage events" },
  foldGet: { command: "fold" },
  foldRun: { command: "fold" },
  foldCancel: { command: "fold" },
  foldAsk: { ui: "Fold > Ask", anchor: 't("Ask one question about this text")' },
  foldVerify: { command: "fold" },
  onFoldProgress: { command: "fold" },
  studyPlanGet: { ui: "Board > AI study plan", anchor: 't("AI study plan")' },
  studyPlanRun: { ui: "Board > AI study plan", anchor: 't("AI study plan")' },
  studyPlanLocal: { ui: "Board > AI study plan", anchor: 't("AI study plan")' },
  studyPlanCancel: { ui: "Board > AI study plan", anchor: 't("AI study plan")' },
  onStudyPlanProgress: { ui: "Board > AI study plan", anchor: 't("AI study plan")' },
  vaultSnapshot: { command: "document-tools" },
  wholeVault: { command: "graph" },
  readNotes: { ui: "Sidebar > folder right-click > Fold a whole course", anchor: 't("Fold a whole course")' },
  writeNote: { ui: "Base > click a value", anchor: 't("Edit {{property}}", { property: label })' },
  courseRecall: { ui: "Sidebar > folder right-click > Fold a whole course", anchor: 't("Fold a whole course")' },
  bibliography: { command: "document-tools" },
  exportBundle: { command: "document-tools" },
  cleanConverted: { command: "clean-converted" },
  openToken: { internal: "opens files passed by the OS or a second launch" },
  reopen: { command: "encoding" },
  chooseImage: { command: "image" },
  exportHtml: { command: "html" },
  exportImage: { command: "image-export" },
  writeClipboard: { command: "copy" },
  readClipboard: { command: "paste" },
  confirmClose: { command: "close-window" },
  save: { command: "save" },
  persist: { internal: "autosaves the session" },
  check: { internal: "watches the note on disk" },
  reload: { ui: "Changed-on-disk banner > Reload", anchor: 't("文件在磁盘上已改变。当前草稿已保留。")' },
  acceptDisk: { ui: "Changed-on-disk banner", anchor: 't("文件在磁盘上已改变。当前草稿已保留。")' },
  peek: { ui: "Changed-on-disk banner > Compare versions", anchor: 't("Compare versions")' },
  resolveConflict: { ui: "Changed-on-disk banner", anchor: 't("文件在磁盘上已改变。当前草稿已保留。")' },
  importImage: { command: "image" },
  exportPdf: { command: "pdf" },
  openLink: { command: "link" },
  openDocumentLink: { command: "link" },
  readPdf: { ui: "Note > PDF/Office link > PDF viewer", anchor: 'aria-label={t("PDF viewer")}' },
  openPdfExternal: { ui: "PDF viewer > Open in system PDF viewer", anchor: 'aria-label={t("Open in system PDF viewer")}' },
  confirmDiscard: { command: "close-window" },
  setDirty: { internal: "marks the window edited for the OS" },
  closeWindow: { command: "close-window" },
  onCommand: { internal: "delivers native menu commands" },
  reportError: { internal: "sends a renderer crash stack to the main log" },
  reloadWindow: { ui: "Error screen > Reload", anchor: 't("重新载入")' },
};

// Bottom-bar and toolbar buttons that run a menu command too: the same feature, one name.
export const buttons = { "global-search": "Sidebar > Navigate", recent: "Sidebar > Navigate", folder: "Sidebar > Navigate", sidebar: "Bottom bar > View", source: "Bottom bar > View", focus: "Bottom bar > View", theme: "Bottom bar > View", "history-panel": "Bottom bar > View", "reading-layers": "Toolbar > Layers", "study-bar": "Toolbar > Study", glass: "Toolbar > Draw", explode: "Toolbar > Board", "canvas-boards": "Toolbar > Board > All boards", files: "Toolbar > Files", tutor: "Toolbar > Tutor", "right-outline": "Toolbar > Outline", "page-only": "Toolbar > Reader" };

const json = async file => JSON.parse(await readFile(path.join(root, file), "utf8"));
async function english() {
  const folder = path.join(root, "shared/locales/en"), catalog = {};
  for (const file of await readdir(folder)) Object.assign(catalog, await json(path.join("shared/locales/en", file)));
  return key => catalog[key] ?? key;
}
export async function exposed() {
  const preload = await readFile(path.join(root, "electron/preload.cjs"), "utf8");
  return [...preload.matchAll(/^ {2}([a-zA-Z]+):/gm)].map(([, name]) => name);
}

export async function render() {
  const t = await english(), groups = await json("shared/commands.json");
  const label = action => { for (const group of groups) for (const item of group.items) if (item.action === action) return `${t(group.title)} > ${t(item.label).replace(/…$/, "")}`; };
  const lines = ["# Feature coverage", "", "Generated by `node scripts/feature-coverage.mjs`. Do not edit by hand.", "",
    "- Every menu command: reachable from the menu bar (Linux, browser) or the native menu (macOS, Windows).",
    "- Every desktop feature: reachable through a command or a window control, or marked internal.",
    "- `tests/feature-coverage.test.mjs` fails on a feature with no entry or a stale table.", "",
    "## Menu commands", "", "| Command | Menu entry | Also on |", "|---|---|---|"];
  for (const group of groups) for (const item of group.items)
    lines.push(`| \`${item.action}\` | ${label(item.action)} | ${buttons[item.action] ?? ""} |`);
  lines.push("", "## Desktop features", "", "| Feature | Reached from |", "|---|---|");
  for (const name of await exposed()) {
    const entry = ipc[name];
    lines.push(`| \`${name}\` | ${!entry ? "**missing**" : entry.command ? `Menu: ${label(entry.command) ?? `**unknown command ${entry.command}**`}` : entry.ui ?? `internal: ${entry.internal}`} |`);
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await writeFile(doc, await render(), "utf8");
