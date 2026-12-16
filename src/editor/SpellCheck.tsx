import { useLayoutEffect, useRef, useState } from "react";
import { host } from "../host";
import { t } from "../i18n";
import { spellingWords } from "../../shared/spelling.mjs";
import "./grammar.css";

type Surface = { root: HTMLElement; range(from: number, to: number): Range | null };
type Word = { from: number; to: number; word: string };
type Menu = { text: string; word: Word; x: number; y: number; suggestions: string[] | null };

// Shared across editors: a word's verdict only changes with the dictionary language or "Add to dictionary".
const verdicts = new Map<string, boolean>();

export default function SpellCheck({ languages, readOnly, snapshot, surface, apply }: {
  languages: string; readOnly: boolean;
  snapshot(): string | null; surface(): Surface | null;
  apply(text: string, word: Word, replacement: string): boolean;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const current = useRef({ snapshot, surface });
  useLayoutEffect(() => { current.current = { snapshot, surface }; }, [snapshot, surface]);
  const [learned, setLearned] = useState(0);

  useLayoutEffect(() => {
    verdicts.clear();
    const view = current.current.surface();
    if (!view || !host.spelling) return;
    let text: string | null = null, words: Word[] = [], ranges: { range: Range; word: Word }[] = [], timer = 0, disposed = false;
    const paint = () => {
      ranges = current.current.snapshot() === text ? words.flatMap(word => {
        const range = view.range(word.from, word.to);
        return range ? [{ range, word }] : [];
      }) : [];
      if (typeof Highlight !== "undefined") CSS.highlights.set("omarkie-spelling", new Highlight(...ranges.map(({ range }) => range)));
    };
    const check = async () => {
      const next = current.current.snapshot();
      if (next === null) return;
      if (next === text) { paint(); return; }
      const found = spellingWords(next), unknown = [...new Set(found.map(item => item.word).filter(word => !verdicts.has(word)))];
      if (unknown.length) {
        const answers = await host.spelling!({ words: unknown }).catch(() => null);
        if (disposed || !Array.isArray(answers)) return;
        unknown.forEach((word, index) => verdicts.set(word, answers[index] === true));
      }
      if (disposed || current.current.snapshot() !== next) return;
      text = next; words = found.filter(item => verdicts.get(item.word));
      paint();
    };
    const schedule = () => { clearTimeout(timer); timer = window.setTimeout(() => void check(), 250); };
    const contextMenu = (event: MouseEvent) => {
      for (const item of ranges) {
        for (const rect of item.range.getClientRects()) {
          if (event.clientX < rect.left || event.clientX > rect.right + 1 || event.clientY < rect.top || event.clientY > rect.bottom) continue;
          event.preventDefault(); event.stopPropagation();
          const word = item.word, open = { text: text!, word, x: event.clientX, y: event.clientY };
          setMenu({ ...open, suggestions: null });
          void host.spelling!({ suggest: word.word }).catch(() => []).then(found => setMenu(menu => menu?.word === word ? { ...menu, suggestions: Array.isArray(found) ? found.slice(0, 6) : [] } : menu));
          return;
        }
      }
    };
    const observer = new MutationObserver(schedule);
    observer.observe(view.root, { childList: true, characterData: true, subtree: true });
    view.root.addEventListener("contextmenu", contextMenu, true);
    void check();
    return () => {
      disposed = true; clearTimeout(timer);
      observer.disconnect();
      view.root.removeEventListener("contextmenu", contextMenu, true);
      CSS.highlights?.delete("omarkie-spelling");
    };
  }, [languages, learned]);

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
  useLayoutEffect(() => { if (menu?.suggestions) popup.current?.querySelector("button")?.focus({ preventScroll: true }); }, [menu?.suggestions]);

  if (!menu) return null;
  const choose = (replacement: string) => { apply(menu.text, menu.word, replacement); setMenu(null); };
  return <div ref={popup} role="menu" aria-label={t("Spelling suggestions")} className="spelling-menu"
    style={{ left: Math.max(8, Math.min(menu.x, innerWidth - 230)), top: Math.max(8, Math.min(menu.y, innerHeight - 260)) }}
    onKeyDown={event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const items = [...popup.current!.querySelectorAll("button")], at = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    }}>
    {menu.suggestions?.length === 0 && <p>{t("No spelling suggestions")}</p>}
    {!readOnly && menu.suggestions?.map(word => <button key={word} role="menuitem" onClick={() => choose(word)}>{word}</button>)}
    {menu.suggestions && <button role="menuitem" onClick={() => {
      const word = menu.word.word;
      setMenu(null);
      void host.spelling!({ learn: word }).then(() => setLearned(value => value + 1)).catch(() => {});
    }}>{t("Add to dictionary")}</button>}
  </div>;
}
