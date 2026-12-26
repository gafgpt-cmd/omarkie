import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { host } from "../host";
import { t } from "../i18n";
import { spellingScan } from "../../shared/spelling.mjs";
import { walkMenu } from "../components/walk-menu";
import "./grammar.css";

type Surface = { root: HTMLElement; range(from: number, to: number): Range | null; selectAll(): void };
type Word = { from: number; to: number; word: string };
// The right-click menu of the text: spelling answers for a misspelled word, then cut, copy and paste.
type Menu = { text: string; word: Word | null; x: number; y: number; selection: Range | null };
/** A right-click on selected words, offered to the study views first: they answer with their own menu and put `edit` on top. */
export type WordsMenu = { x: number; y: number; edit(close: () => void): ReactNode };
const editActions = [["cut", "剪切"], ["copy", "复制"], ["paste", "粘贴"], ["selectAll", "全选"]] as const;

// Shared across editors: a word's verdict only changes with the dictionary language or "Add to dictionary".
const verdicts = new Map<string, boolean>();

type Scan = { words: string[]; spans: Int32Array };
let scanner: Promise<Worker | null> | null = null, scans = 0;
const waiting = new Map<number, { text: string; resolve(scan: Scan): void }>();
// Inline (a blob worker): the desktop page loads from file://, where a module worker URL cannot start.
async function scan(text: string): Promise<Scan> {
  scanner ??= import("./spelling.worker?worker&inline").then(({ default: Scanner }) => {
    const worker = new Scanner();
    worker.onmessage = ({ data }: MessageEvent<Scan & { id: number }>) => { waiting.get(data.id)?.resolve(data); waiting.delete(data.id); };
    // A worker that dies hands its pending scans, and every later one, to the main thread.
    worker.onerror = () => {
      worker.terminate(); scanner = Promise.resolve(null);
      for (const { text, resolve } of waiting.values()) resolve(spellingScan(text));
      waiting.clear();
    };
    return worker;
  }).catch(() => null);
  const worker = await scanner;
  if (!worker) return spellingScan(text);
  const id = ++scans;
  return new Promise(resolve => { waiting.set(id, { text, resolve }); worker.postMessage({ id, text }); });
}

interface EditRowsProps extends ComponentProps<"div"> {
  menu: Menu; locked: boolean; close(): void;
  pick(replacement: string): void; learn(word: string): void; edit(role: (typeof editActions)[number][0]): void;
}
function EditRows({ menu: { word, selection }, locked, close, pick, learn, edit, ...props }: EditRowsProps) {
  const rows = useRef<HTMLDivElement>(null);
  const [suggestions, setSuggestions] = useState<string[] | null>(word ? null : []);
  useEffect(() => {
    if (!word) return;
    let open = true;
    void host.spelling!({ suggest: word.word }).catch(() => []).then(found => { if (open) setSuggestions(Array.isArray(found) ? found.slice(0, 6) : []); });
    return () => { open = false; };
  }, [word]);
  useLayoutEffect(() => { if (suggestions) rows.current?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true }); }, [suggestions]);
  const empty = selection?.collapsed ?? true;
  return <div {...props} ref={rows} role="menu" aria-label={word ? t("Spelling suggestions") : t("编辑")}>
    {word && suggestions?.length === 0 && <p>{t("No spelling suggestions")}</p>}
    {!locked && suggestions?.map(word => <button type="button" key={word} role="menuitem" onClick={() => { close(); pick(word); }}>{word}</button>)}
    {word && suggestions && <button type="button" role="menuitem" onClick={() => { close(); learn(word.word); }}>{t("Add to dictionary")}</button>}
    {window.desktop?.editRole && <>
      {word && <hr />}
      <div className="edit-line">{editActions.map(([role, label]) => <button type="button" key={role} role="menuitem" onClick={() => { close(); edit(role); }}
        disabled={locked && (role === "cut" || role === "paste") || empty && (role === "cut" || role === "copy")}>{t(label)}</button>)}</div>
    </>}
  </div>;
}

export default function SpellCheck({ spelling, languages, locked, reading, whenWritable, snapshot, surface, apply }: {
  spelling: boolean; languages: string;
  /** `locked`: the text cannot change at all. `reading`: it can, once `whenWritable` has closed the study views. */
  locked: boolean; reading: boolean; whenWritable?(run: () => void): void;
  snapshot(): string | null; surface(): Surface | null;
  apply(text: string, word: Word, replacement: string): boolean;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const current = useRef({ snapshot, surface, locked, reading, whenWritable, apply });
  useLayoutEffect(() => { current.current = { snapshot, surface, locked, reading, whenWritable, apply }; }, [snapshot, surface, locked, reading, whenWritable, apply]);
  const [learned, setLearned] = useState(0);
  const change = (run: () => void) => { if (current.current.reading) current.current.whenWritable?.(run); else run(); };
  const pick = ({ text, word }: Menu, replacement: string) => change(() => current.current.apply(text, word!, replacement));
  const learn = (word: string) => void host.spelling!({ learn: word }).then(() => setLearned(value => value + 1)).catch(() => {});
  const edit = ({ selection: range }: Menu, role: (typeof editActions)[number][0]) => {
    const run = () => {
      const view = current.current.surface();
      if (!view) return;
      view.root.focus({ preventScroll: true });
      // Read-only text is not an editing host: the native role would take the whole window.
      if (role === "selectAll" && current.current.reading) { view.selectAll(); return; }
      // Leaving the study views can also switch rich text and source. The editor carries the selection over then, and this range belongs to the hidden view.
      if (range && view.root.contains(range.commonAncestorContainer)) { const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range); }
      void window.desktop?.editRole(role);
    };
    if (role === "cut" || role === "paste") change(run); else run();
  };
  // Latest closures for the listeners below, which stay bound across renders.
  const actions = useRef({ pick, learn, edit });
  useLayoutEffect(() => { actions.current = { pick, learn, edit }; });

  useLayoutEffect(() => {
    verdicts.clear();
    const view = current.current.surface();
    if (!view) return;
    let text: string | null = null, words: Word[] = [], ranges: { range: Range; word: Word }[] = [], timer = 0, disposed = false;
    const paint = () => {
      ranges = current.current.snapshot() === text ? words.flatMap(word => {
        const range = view.range(word.from, word.to);
        return range ? [{ range, word }] : [];
      }) : [];
      if (typeof Highlight !== "undefined") CSS.highlights.set("omarkie-spelling", new Highlight(...ranges.map(({ range }) => range)));
    };
    const check = async () => {
      if (!spelling) return;
      const next = current.current.snapshot();
      if (next === null) return;
      if (next === text) { paint(); return; }
      const { words: seen, spans } = await scan(next);
      if (disposed || current.current.snapshot() !== next) return;
      const unknown = seen.filter(word => !verdicts.has(word));
      if (unknown.length) {
        const answers = await host.spelling!({ words: unknown }).catch(() => null);
        if (disposed || !Array.isArray(answers)) return;
        unknown.forEach((word, index) => verdicts.set(word, answers[index] === true));
      }
      if (disposed || current.current.snapshot() !== next) return;
      text = next; words = [];
      for (let at = 0; at < spans.length; at += 3) if (verdicts.get(seen[spans[at + 2]])) words.push({ from: spans[at], to: spans[at + 1], word: seen[spans[at + 2]] });
      paint();
    };
    const schedule = () => { clearTimeout(timer); timer = window.setTimeout(() => void check(), 250); };
    const open = (event: MouseEvent, word: Word | null) => {
      const selection = window.getSelection(), range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
      const menu: Menu = { text: text ?? "", word, x: event.clientX, y: event.clientY, selection: range };
      // The menu key has no pointer to miss with: it acts on whatever is selected.
      const onSelection = range && !range.collapsed && view.root.contains(range.commonAncestorContainer) && (event.button !== 2 ||
        [...range.getClientRects()].some(rect => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
      const { locked } = current.current, detail: WordsMenu = { x: menu.x, y: menu.y, edit: close => <EditRows key={event.timeStamp} className="layers-edit" menu={menu} locked={locked} close={close}
        pick={replacement => actions.current.pick(menu, replacement)} learn={word => actions.current.learn(word)} edit={role => actions.current.edit(menu, role)} /> };
      if (onSelection && !view.root.dispatchEvent(new CustomEvent("omarkie:words-menu", { bubbles: true, cancelable: true, detail }))) setMenu(null);
      else setMenu(menu);
    };
    // Pictures and anything that already answered the right click keep their own menu.
    const editMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || !window.desktop?.editRole || (event.target as Element).closest("img, video, audio, [data-mark=image]")) return;
      event.preventDefault();
      open(event, null);
    };
    const contextMenu = (event: MouseEvent) => {
      for (const { range, word } of ranges) {
        for (const rect of range.getClientRects()) {
          if (event.clientX < rect.left || event.clientX > rect.right + 1 || event.clientY < rect.top || event.clientY > rect.bottom) continue;
          event.preventDefault(); event.stopPropagation();
          open(event, word);
          return;
        }
      }
    };
    const observer = new MutationObserver(schedule);
    observer.observe(view.root, { childList: true, characterData: true, subtree: true });
    view.root.addEventListener("contextmenu", contextMenu, true);
    view.root.addEventListener("contextmenu", editMenu);
    void check();
    return () => {
      disposed = true; clearTimeout(timer);
      observer.disconnect();
      view.root.removeEventListener("contextmenu", contextMenu, true);
      view.root.removeEventListener("contextmenu", editMenu);
      CSS.highlights?.delete("omarkie-spelling");
    };
  }, [spelling, languages, learned]);

  useLayoutEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        event.stopPropagation();
      } else if (event.type === "pointerdown" && popup.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  if (!menu) return null;
  return <div ref={popup}><EditRows key={`${menu.x}:${menu.y}:${menu.word?.from}`} className="spelling-menu" menu={menu} locked={locked || reading} close={() => setMenu(null)}
    pick={replacement => pick(menu, replacement)} learn={learn} edit={role => edit(menu, role)}
    style={{ left: Math.max(8, Math.min(menu.x, innerWidth - 230)), top: Math.max(8, Math.min(menu.y, innerHeight - 260)) }}
    onKeyDown={event => walkMenu(event, ["ArrowUp"], ["ArrowDown"])} /></div>;
}
