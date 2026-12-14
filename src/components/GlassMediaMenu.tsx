import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Clapperboard } from "lucide-react";
import { t } from "../i18n";

export interface MediaItem {
  id: string;
  label: string;
  title: string;
  icon: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  divider?: boolean;
}

// OM-161: one Media button with a text label; every audio and video action sits in its menu.
// Items keep the old `data-glass-tool` ids, so tools, shortcuts and tests address them as before.
export function GlassMediaButton({ items, hint, onPick }: { items: MediaItem[]; hint?: string; onPick(id: string): void }) {
  const [open, setOpen] = useState<false | "pointer" | "keyboard">(false);
  const [place, setPlace] = useState<{ left: number; bottom: number }>();
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const close = (focus = false) => { setOpen(false); setPlace(undefined); if (focus) button.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(rect.left, innerWidth - 268)), bottom: Math.max(8, innerHeight - rect.top + 6) });
  }, [open]);
  // A hidden menu cannot take focus, so the first item is focused once the menu has its place.
  useEffect(() => { if (open === "keyboard" && place) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) close();
    };
    // A menu opened by pointer leaves focus on the button, so Escape is heard on the document.
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  const pressed = items.some(item => item.pressed);
  return <>
    <button ref={button} type="button" data-glass-media aria-haspopup="menu" aria-expanded={!!open} aria-pressed={pressed || undefined}
      aria-label={t("Media")} title={t("Media: record, attach, transcribe, Timeline")}
      onClick={event => open ? close() : setOpen(event.detail === 0 ? "keyboard" : "pointer")}
      onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); event.stopPropagation(); setOpen("keyboard"); } }}>
      <Clapperboard size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Media")}</span>
    </button>
    {open && <div ref={menu} className="glass-media-menu" role="menu" aria-label={t("Media")} data-glass-media-menu
      style={place ? { left: place.left, bottom: place.bottom } : { visibility: "hidden" }}
      onKeyDown={event => {
        const all = [...menu.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')], at = all.indexOf(document.activeElement as HTMLElement);
        const go = (index: number) => all[(index + all.length) % all.length]?.focus();
        if (event.key === "ArrowDown") go(at + 1);
        else if (event.key === "ArrowUp") go(at - 1);
        else if (event.key === "Home") go(0);
        else if (event.key === "End") go(all.length - 1);
        else if (event.key === "Escape") close(true);
        else if (event.key === "Tab") close();
        else return;
        event.preventDefault(); event.stopPropagation();
      }}>
      {items.map(item => [
        item.divider && <div role="separator" key={`${item.id}-rule`} />,
        <button type="button" role="menuitem" tabIndex={-1} key={item.id} data-glass-tool={item.id} title={item.title}
          aria-disabled={item.disabled || undefined} data-active={item.pressed || undefined} onClick={() => { close(true); onPick(item.id); }}>
          {item.icon}<span>{item.label}</span>
        </button>,
      ])}
      {hint && <p className="glass-media-hint" data-voice-setup>{hint}</p>}
    </div>}
  </>;
}
