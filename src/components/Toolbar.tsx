import {
  PanelLeft,
  MoreHorizontal,
  Check,
  ScanLine,
  Code2,
  Sparkles,
  Layers,
  Cloud,
  Smartphone,
  NotebookTabs,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { commandGroups, commandKey, commandsByAction, shortcutLabel } from "../commands";
import { MenuBar } from "./MenuBar";
import { version } from "../../package.json";
import { t } from "../i18n";
interface Props {
  name: string;
  edited: boolean;
  rendered: boolean;
  setRendered(value: boolean): void;
  sidebar(): void;
  command(action: string): void;
  autosave: boolean;
  disabled: boolean;
  context: string;
  checked?: Record<string, boolean>;
  learning?: boolean;
  tutor?: { open: boolean; show(): void };
  // Fold on: the page shows a shorter version, so editing waits on the full page.
  fold?: { stop: string; close(): void };
  payload?: { open: boolean; show(): void };
  cockpit?: { open: boolean; show(): void };
  sync?: { open: boolean; show(): void; companion?: boolean };
  children: ReactNode;
}
const onBar = ["sidebar", "source", "focus", "close-window"];
export function Toolbar(props: Props) {
  const [open, setOpen] = useState(false),
    root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (root.current?.contains(document.activeElement)) root.current.querySelector<HTMLButtonElement>(":scope > button")?.focus();
      setOpen(false);
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", keyboard);
    };
  }, [open]);
  // One job per bottom-bar button; its tooltip names the shortcut.
  const tip = (label: string, action: string) => { const command = commandsByAction.get(action), key = command && shortcutLabel(commandKey(command)); return key ? `${label} (${key})` : label; };
  return (
    <>
      <header className="toolbar">
        {window.desktop && /Linux/.test(navigator.platform) && <MenuBar command={props.command} rendered={props.rendered} disabled={props.disabled} context={props.context} checked={props.checked} />}
        <span className="document-title" title={props.name}>
          {props.name || "Omarkie"}
          {props.edited && <span className="title-edited"> — {t("已编辑")}</span>}
        </span>
        {props.fold && <span className="toolbar-fold" role="status">{t("Fold on · {{stop}}", { stop: props.fold.stop })}
          <button type="button" onClick={props.fold.close}>{t("Show full page")}</button></span>}
        {props.learning !== undefined && <div className="study-toolbar">
          {props.tutor && <button type="button" className="reading-layers-toggle tutor-toggle"
            aria-label={t("Tutor")} title={t("Tutor")} aria-expanded={props.tutor.open} onClick={props.tutor.show}><Sparkles size={14} /><span className="toolbar-label">{t("Tutor")}</span></button>}
          <button type="button" className="reading-layers-toggle" data-testid="learning-mode-toggle"
            aria-label={t("Learning mode")}
            title={`${t("Learning mode")} (${shortcutLabel(commandKey(commandsByAction.get("reading-layers")!))})`}
            aria-pressed={props.learning} onClick={() => props.command("reading-layers")}>
            <Layers size={15} /><span className="toolbar-label">{t("Learning mode")}</span>
          </button>
        </div>}
      </header>
      {props.children}
      <nav className="quick-actions" aria-label={t("编辑操作")}>
        <button
          className="icon-button sidebar-toggle"
          title={tip(t("切换侧栏"), "sidebar")}
          aria-label={t("切换侧栏")}
          onClick={props.sidebar}
        >
          <PanelLeft size={17} />
        </button>
        <span className="quick-divider" aria-hidden="true" />
        <button
          className="icon-button source-toggle"
          aria-label={props.rendered ? t("源码") : t("即时渲染")}
          title={`${t("切换源码模式")} ${shortcutLabel("Mod-/")}`}
          aria-pressed={!props.rendered}
          disabled={props.disabled}
          onClick={() => props.setRendered(!props.rendered)}
        >
          <Code2 size={16} />
        </button>
        <button type="button" className="icon-button focus-toggle" aria-label={t("专注模式")} title={tip(t("专注模式"), "focus")}
          aria-pressed={!!props.checked?.focus} disabled={props.disabled} onClick={() => props.command("focus")}><ScanLine size={16} /></button>
        {(props.cockpit || props.payload) && <span className="quick-divider" aria-hidden="true" />}
        {props.cockpit && <button type="button" className="icon-button" aria-label={t("Study cockpit")}
          aria-haspopup="dialog" aria-expanded={props.cockpit.open} title={t("Study cockpit")} onClick={props.cockpit.show}><NotebookTabs size={17} /></button>}
        {props.payload && <button type="button" className="icon-button" disabled={props.disabled} aria-label={t("Payload")} aria-expanded={props.payload.open} title={t("Payload")} onClick={props.payload.show}><Sparkles size={16} /></button>}
        {props.sync && <span className="quick-divider" aria-hidden="true" />}
        {props.sync && <button type="button" className="icon-button" data-testid="sync-button" aria-label={props.sync.companion ? t("Phone companion") : t("Sync")} aria-expanded={props.sync.open} title={props.sync.companion ? t("Phone companion: import and export a vault") : t("Sync with your git remote")} onClick={props.sync.show}>{props.sync.companion ? <Smartphone size={16} /> : <Cloud size={16} />}</button>}
        <div className="menu-container" ref={root}>
          <button
            onMouseDown={event => { if (window.desktop?.readAloud) event.preventDefault(); }}
            className="icon-button"
            aria-label={t("更多操作")}
            title={t("更多操作")}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <MoreHorizontal size={20} />
          </button>
          {open && (
            <div className="more-menu" role="menu" onKeyDown={event => {
              const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")], index = controls.indexOf(document.activeElement as HTMLButtonElement);
              if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1 : (index + (event.key === "ArrowDown" ? 1 : controls.length - 1)) % controls.length;
                controls[next]?.focus();
              }
            }}>
              {/* The menu bar's menus, in its order: the bottom bar's own buttons are not repeated here. */}
              {commandGroups.map((group, index) => {
                const extra = group.items.filter(item => !item.selector && !onBar.includes(item.action) && (!["newWindow", "newTab"].includes(item.action) || window.desktop?.windowAction) && (!["reading-layers", "fold"].includes(item.action) || props.learning !== undefined) && (!item.action.startsWith("tts-") || window.desktop?.readAloud));
                return <section className="command-group" key={group.title}>{index > 0 && <div className="menu-divider" />}<p>{t(group.title)}</p>{extra.map(item => <button key={item.action} role={item.action in (props.checked || {}) ? "menuitemcheckbox" : "menuitem"} aria-checked={props.checked?.[item.action]} aria-label={t(item.label)} disabled={
                  !!item.context && (props.disabled || (["rich", "table"].includes(item.context) && !props.rendered) || (item.context === "table" && props.context !== "table_open"))
                } onMouseDown={event => { if (item.action.startsWith("tts-")) event.preventDefault(); }} onClick={() => { if (item.action !== "autosave") setOpen(false); props.command(item.action); }}><span className="menu-check">{props.checked?.[item.action] && <Check size={16} />}</span><span>{t(item.label)}</span><kbd>{shortcutLabel(commandKey(item))}</kbd></button>)}</section>;
              })}
              <div className="menu-divider" />
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  props.command("about");
                }}
              >
                <span className="menu-check" />
                <span>{t("关于 Omarkie")}</span>
                <kbd>{import.meta.env.VITE_OMARKIE_VISUAL_VERSION || version}</kbd>
              </button>
            </div>
          )}
        </div>
      </nav>
    </>
  );
}
