import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { commandGroups, commandKey, commandOff, commandsByAction, shortcutLabel, type CommandDefinition } from "../commands";
import { t } from "../i18n";
import { readWorkspaces } from "../components/workspaces";
// Linux hides the native menu bar (its font cannot follow the theme); this one renders the same commands with theme styles.
// Clipboard roles run in the main process: Chromium refuses a scripted paste.
const appMenu = { title: "Omarkie", items: [{ label: "关于 Omarkie", action: "about" }, ...["preferences", "plugins", "close-window"].map(action => commandsByAction.get(action)!)] };
const menus = [appMenu, ...commandGroups.map(group => ({ ...group, items: group.items.filter(item => !["preferences", "plugins", "close-window"].includes(item.action)) }))];
export function MenuBar({ command, rendered, disabled, context, checked = {} }: { command(action: string): void; rendered: boolean; disabled: boolean; context: string; checked?: Record<string, boolean> }) {
  const [open, setOpen] = useState<number | null>(null), root = useRef<HTMLElement>(null);
  const keyboardOpen = useRef(false);
  const trigger = useCallback((index: number) => root.current?.querySelectorAll<HTMLButtonElement>(".menu-bar-item > button")[index]?.focus(), []);
  useLayoutEffect(() => {
    if (open === null || !keyboardOpen.current) return;
    keyboardOpen.current = false;
    (root.current?.querySelector<HTMLElement>(".menu-bar-panel button:not([disabled])") ?? root.current?.querySelector<HTMLElement>(".menu-bar-panel[tabindex]"))?.focus();
  }, [open]);
  useEffect(() => {
    if (open === null) return;
    const dismiss = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(null); };
    // Read on the way down: the key belongs to the open menu, not to the Explode view, board or tool under it.
    const keyboard = (event: KeyboardEvent) => {
      if (["Escape", "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); if (root.current?.contains(document.activeElement)) trigger(open); setOpen(null); }
      else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault(); keyboardOpen.current = true;
        setOpen(index => ((index ?? 0) + (event.key === "ArrowRight" ? 1 : menus.length - 1)) % menus.length);
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [...(root.current?.querySelectorAll<HTMLButtonElement>(".menu-bar-panel button:not([disabled])") ?? [])], index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index < 0 ? (event.key === "ArrowDown" ? 0 : items.length - 1) : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", dismiss); document.addEventListener("keydown", keyboard, true);
    return () => { document.removeEventListener("mousedown", dismiss); document.removeEventListener("keydown", keyboard, true); };
  }, [open, trigger]);
  const saved = open === null ? {} : readWorkspaces();
  const slotOf = (item: CommandDefinition) => Number(/^workspace-(\d)$/.exec(item.action)?.[1] ?? 0);
  const labelOf = (item: CommandDefinition) => {
    const slot = slotOf(item), name = slot > 3 ? saved[slot]?.name : slot ? t(["Reader", "Study", "Draw"][slot - 1]) : undefined;
    return name ? `${t(item.label)}: ${name}` : t(item.label);
  };
  // An empty workspace slot has nothing to open yet; its key says so.
  const visible = (menu: (typeof menus)[number]) => menu.items.filter(item => slotOf(item) > 3 ? !!saved[slotOf(item)] : !["newWindow", "newTab"].includes(item.action) || window.desktop?.windowAction);
  // A panel whose items are all disabled (e.g. Table outside a table) still needs a keyboard stop to scroll it at narrow widths.
  const off = (item: CommandDefinition) => commandOff(item, rendered, disabled, context);
  // A keyboard-chosen item leaves focus on its menu's trigger, not on the unmounted item (dialogs return focus there).
  const run = (item: CommandDefinition) => { if (open !== null && root.current?.contains(document.activeElement)) trigger(open); setOpen(null); command(item.action); };
  // mousedown default would move focus out of the editor and drop its selection before the command runs.
  return <nav className="menu-bar" ref={root} aria-label={t("菜单栏")} onMouseDown={event => event.preventDefault()}>
    {menus.map((menu, index) => <div className="menu-bar-item" key={menu.title}>
      <button type="button" aria-haspopup="menu" aria-expanded={open === index} onClick={event => { keyboardOpen.current = event.detail === 0; setOpen(open === index ? null : index); }} onMouseEnter={() => open !== null && setOpen(index)}>{menu === appMenu ? menu.title : t(menu.title)}</button>
      {open === index && <div className="more-menu menu-bar-panel" role="menu" aria-label={menu === appMenu ? menu.title : t(menu.title)} tabIndex={visible(menu).every(off) ? 0 : undefined}>
        {visible(menu).map(item => <Fragment key={item.action}>{item.divider && <hr />}<button type="button" role={item.action in checked ? "menuitemcheckbox" : "menuitem"} aria-label={labelOf(item)} aria-checked={checked[item.action]} disabled={off(item)} onClick={() => run(item)}><span>{item.action in checked && (checked[item.action] ? "✓ " : "")}{labelOf(item)}</span><kbd>{shortcutLabel(commandKey(item))}</kbd></button></Fragment>)}
      </div>}
    </div>)}
  </nav>;
}
