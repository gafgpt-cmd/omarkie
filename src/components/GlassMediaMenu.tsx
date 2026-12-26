import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Clapperboard } from "lucide-react";
import { t } from "../i18n";

export interface ToolItem {
  id: string;
  label: string;
  title: string;
  icon: ReactNode;
  // The word on the button when this tool is the one its family shows.
  word?: string;
  keys?: string;
  // The marker tests and other code find this control by, wherever it sits.
  hook: Record<`data-${string}`, string | boolean | undefined>;
  picked?: boolean;
  // A switch keeps its list open and shows a check mark while on.
  on?: boolean;
  disabled?: boolean;
  busy?: boolean;
  note?: string;
  dialog?: boolean;
  count?: number;
  divider?: boolean;
  // Ask AI reads the words selected on the page, so the button must not take the focus from them.
  keepsSelection?: boolean;
  // Sizes shown side by side on the item's own row, one of them on.
  sizes?: readonly { id: string; name: string; label: string; on: boolean }[];
  pickSize?(id: string): void;
  // `again` lets a second press on the tool in hand put it down.
  run?(again: boolean): void;
}

// A row that does not apply right now is `false`.
type ListItems = readonly (ToolItem | false)[];
type Opened = false | "pointer" | "keyboard";
const itemSelector = '[role^="menuitem"]';

// `spare` leaves room under the list for a row a switch may add, so no row moves from under the pointer.
function ToolList({ open, host, opener, close, name, lead, hint, items, hook, again = true, spare = 0 }: {
  open: Opened; host: Element; opener: RefObject<HTMLButtonElement | null>; close(focus?: boolean): void; name: string; lead?: string; hint?: ReactNode; items: ListItems; hook: Record<`data-${string}`, string | boolean>; again?: boolean; spare?: number;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  const [room] = useState(spare);
  useLayoutEffect(() => {
    const put = () => {
      const from = opener.current?.closest(".glass-tray-slot")?.getBoundingClientRect(), box = menu.current?.getBoundingClientRect();
      if (!from || !box) return;
      setPlace(now => ({
        left: Math.max(8, Math.min(from.left, innerWidth - box.width - 8)),
        top: Math.max(8, Math.min(now?.top ?? from.top - box.height - 6 - room, innerHeight - box.height - 8)),
      }));
    };
    const moved = () => { setPlace(undefined); put(); };
    put();
    const seen = new ResizeObserver(put);
    seen.observe(menu.current!);
    window.addEventListener("resize", moved);
    return () => { seen.disconnect(); window.removeEventListener("resize", moved); };
  }, [opener, room]);
  // A hidden list cannot take focus, so the first item is focused once the list has its place.
  const placed = !!place;
  useEffect(() => { if (open === "keyboard" && placed) menu.current?.querySelector<HTMLElement>(itemSelector)?.focus(); }, [open, placed]);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !opener.current?.contains(target)) close();
    };
    // A list opened by pointer leaves focus where it was, so Escape is heard on the document.
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", escape, true); };
  });
  const row = (item: ToolItem) => {
    if (item.sizes) return <div key={item.id} className="glass-tool-sizes" role="group" aria-label={item.label} aria-description={item.title} title={item.title} {...item.hook}>
      {item.icon}<span aria-hidden="true">{item.label}</span>
      <span>{item.sizes.map(size => <button type="button" role="menuitemradio" tabIndex={-1} key={size.id} data-grid-size={size.id}
        aria-checked={size.on} aria-label={size.label} onClick={() => item.pickSize?.(size.id)}>{size.name}</button>)}</span>
    </div>;
    const toggles = item.on !== undefined;
    return <button type="button" key={item.id} role={toggles ? "menuitemcheckbox" : "menuitem"} aria-checked={item.on} tabIndex={-1} title={item.title} {...item.hook}
      aria-disabled={item.disabled || undefined} aria-busy={item.busy || undefined} aria-description={item.note} aria-haspopup={item.dialog ? "dialog" : undefined}
      data-active={item.picked || undefined} aria-current={item.picked || undefined}
      onClick={() => { if (!toggles) close(open === "keyboard" || !item.keepsSelection); item.run?.(again); }}>
      {item.icon}<span>{item.label}</span>
      {item.count ? <span className="glass-tray-count">{item.count}</span> : null}
      {item.keys && <kbd>{item.keys}</kbd>}
      {item.on && <Check size={14} aria-hidden="true" />}
    </button>;
  };
  // Outside the tray: its transform would move a fixed list, and a short window's tray would cut it off.
  // Inside the tray's landmark, so a screen reader finds the list where its button is.
  return createPortal(<div ref={menu} className="glass-media-menu" role="menu" aria-label={name} data-glass-tool-list {...hook}
    style={place ?? { visibility: "hidden", left: 0, top: 0 }} onMouseDown={event => event.preventDefault()}
    onKeyDown={event => {
      const all = [...menu.current!.querySelectorAll<HTMLElement>(itemSelector)], at = all.indexOf(document.activeElement as HTMLElement);
      const go = (index: number) => all[(index + all.length) % all.length]?.focus();
      const sizes = document.activeElement?.getAttribute("role") === "menuitemradio";
      const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
      if (event.key === "ArrowDown") go(at + 1);
      else if (event.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
      // Kept here on every row: the tray would move the focus to another button behind the open list.
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { if (sizes) go(at + ((event.key === "ArrowRight") === rtl ? -1 : 1)); }
      else if (event.key === "Home") go(0);
      else if (event.key === "End") go(all.length - 1);
      else if (event.key === "Tab") close(true);
      else if (event.key === "Enter" || event.key === " ") { event.stopPropagation(); return; }
      else return;
      event.preventDefault(); event.stopPropagation();
    }}>
    {lead && <p className="glass-tool-lead">{lead}</p>}
    {items.map(item => item && [item.divider && <div role="separator" key={`${item.id}-rule`} />, row(item)])}
    {hint}
  </div>, host);
}

type ListProps = { name: string; lead?: string; hint?: ReactNode; items: ListItems; hook: Record<`data-${string}`, string | boolean>; again?: boolean; spare?: number };
function ListOpener({ list, children, ...button }: { list: ListProps } & ComponentProps<"button"> & Record<`data-${string}`, string | boolean | undefined>) {
  const [open, setOpen] = useState<Opened>(false);
  const [host, setHost] = useState<Element>(document.body);
  const show = (button: HTMLElement, by: Opened) => { setHost(button.closest('[role="complementary"]') ?? document.body); setOpen(by); };
  const opener = useRef<HTMLButtonElement>(null);
  const close = (focus = false) => { setOpen(false); if (focus) opener.current?.focus(); };
  return <>
    <button {...button} type="button" ref={opener} aria-haspopup="menu" aria-expanded={!!open}
      onClick={event => show(event.currentTarget, open ? false : event.detail === 0 ? "keyboard" : "pointer")}
      onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); event.stopPropagation(); show(event.currentTarget, "keyboard"); } }}>{children}</button>
    {open && <ToolList {...list} open={open} host={host} opener={opener} close={close} />}
  </>;
}

// One plain list behind one button: Media and Page.
export function GlassListButton({ name, title, icon, items, picked, dot, on, lead, hint, spare, hook, listHook }: {
  name: string; title: string; icon: ReactNode; items: ListItems; picked?: boolean; dot?: boolean; on?: string; lead?: string; hint?: ReactNode; spare?: number;
  hook: Record<`data-${string}`, string | boolean>; listHook: Record<`data-${string}`, string | boolean>;
}) {
  return <div className="glass-tray-slot">
    <ListOpener list={{ name, lead, hint, items, hook: listHook, spare }} {...hook} aria-label={name} title={title} aria-pressed={picked || undefined} aria-description={on || undefined} data-dot={dot || undefined}>
      {icon}<span className="glass-tray-label" aria-hidden="true">{name}</span><ChevronDown className="glass-tray-chevron" size={11} aria-hidden="true" />
    </ListOpener>
  </div>;
}

export function GlassMediaButton({ items, hint, picked }: { items: ToolItem[]; hint?: string; picked?: boolean }) {
  return <GlassListButton name={t("Media")} title={t("Media: record, attach, transcribe, Timeline")} icon={<Clapperboard size={15} />} items={items} picked={picked}
    hint={hint && <p className="glass-media-hint" data-voice-setup>{hint}</p>} hook={{ "data-glass-media": true }} listHook={{ "data-glass-media-menu": true }} />;
}

// A family: the tool used last sits on the button, and the small arrow lists them all.
export function GlassFamilyButton({ id, name, items, shown, picked }: { id: string; name: string; items: ToolItem[]; shown: string; picked?: boolean }) {
  const face = items.find(item => item.id === shown) ?? items[0];
  return <div className="glass-tray-slot glass-tray-family" data-glass-family={id} data-picked={picked || undefined}>
    <button type="button" {...face.hook} aria-label={face.label} title={face.keys ? `${face.title} (${face.keys})` : face.title} aria-pressed={face.picked}
      aria-busy={face.busy || undefined} aria-description={face.note} aria-haspopup={face.dialog ? "dialog" : undefined}
      onMouseDown={face.keepsSelection ? event => event.preventDefault() : undefined} onClick={() => face.run?.(true)}>
      {face.icon}<span className="glass-tray-label" aria-hidden="true">{face.word ?? face.label}</span>
      {face.count ? <span className="glass-tray-count">{face.count}</span> : null}
    </button>
    <ListOpener list={{ name, items: items.map(item => ({ ...item, picked: item.id === face.id })), hook: { "data-glass-family-menu": id }, again: false }} className="glass-tray-more" data-glass-more={id} aria-label={t("{{name}}: more tools", { name })} title={t("{{name}}: more tools", { name })}
      onMouseDown={event => event.preventDefault()}><ChevronDown size={11} aria-hidden="true" /></ListOpener>
  </div>;
}
