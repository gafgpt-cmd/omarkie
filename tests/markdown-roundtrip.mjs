// Open -> rich render -> source mode -> rich mode -> save, on the real store and editor classes in jsdom.
// The mode switches follow setMode/syncSource in src/editor/MarkdownEditor.tsx.
import { JSDOM } from "jsdom";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://editor.test/" });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "HTMLElement", "HTMLInputElement", "HTMLTableCellElement", "HTMLTableRowElement", "MutationObserver", "DOMParser", "getComputedStyle", "Window"])
  globalThis[key] = dom.window[key];
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { RichEditor } = await import("../src/editor/RichEditor.ts");
const loader = await import("../src/editor/loadCodeMirror.ts");
const { DocumentStore } = await import("../electron/store.mjs");
// Fences open in CodeMirror only once it has loaded; loading it first makes every run render the same way.
await loader.loadCodeMirror();
const { codeMirror } = loader;

const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-roundtrip-"));
const store = new DocumentStore(path.join(directory, "recovery"));
let count = 0;
export const removeNotes = () => rm(directory, { recursive: true, force: true });

// Returns the saved bytes and every edit the views made on the way; an untouched document has none.
export async function roundTrip(bytes) {
  const file = path.join(directory, `note-${++count}.md`);
  await writeFile(file, bytes);
  const record = await store.open(file);
  const container = document.createElement("div"), root = document.createElement("div");
  container.append(root);
  document.body.append(container);
  const doc = new MarkdownDocument(record.content, record.lineEnding || "\n");
  const edits = [];
  doc.onHistory = step => edits.push(step);
  // An oversized document opens in source mode only, as richAllowed does.
  const richAllowed = !doc.oversized();
  let rich, source;
  try {
    if (richAllowed) {
      rich = new RichEditor(root, doc, record.id, { change() {}, cursor() {}, images() {}, link() {}, compositionFinished() {} });
      // Rich -> source.
      doc.closeGroup();
      doc.selection = rich.bookmark();
      rich.releaseFence();
    }
    let syncing = false;
    source = new codeMirror.EditorView({
      parent: container,
      state: codeMirror.EditorState.create({
        doc: doc.text,
        extensions: [
          codeMirror.sourceLanguage,
          codeMirror.EditorView.updateListener.of(update => {
            if (!syncing && update.docChanged) edits.push("source-view");
          }),
        ],
      }),
    });
    syncing = true;
    source.dispatch({
      changes: source.state.doc.toString() === doc.text ? undefined : { from: 0, to: source.state.doc.length, insert: doc.text },
      selection: { anchor: doc.selection.anchor, head: doc.selection.head },
    });
    syncing = false;
    if (source.state.doc.toString() !== doc.text) edits.push("source-text");
    if (richAllowed) {
      // Source -> rich.
      const s = source.state.selection.main;
      doc.selection = { anchor: s.anchor, head: s.head };
      doc.refreshCaret();
      rich.render(false);
    }
    await store.save(record.id, doc.toMarkdown());
    return { saved: await readFile(file), edits, rich: richAllowed };
  } finally {
    source?.destroy();
    rich?.destroy();
    container.remove();
  }
}
