import {
  PanelLeft,
  ScanLine,
  Code2,
  Sparkles,
  Layers,
  Cloud,
  Smartphone,
  NotebookTabs,
  ScrollText,
  Moon,
  Sun,
  History,
  FoldHorizontal,
  UnfoldHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { commandKey, commandsByAction, shortcutLabel } from "../commands";
import { MenuBar } from "./MenuBar";
import { t } from "../i18n";
import "./page-only.css";
// A bottom-bar panel: `reason` keeps the button visible but inert and says why it cannot open.
// A docked panel sits beside the page, so its button toggles it rather than opening a dialog.
interface Panel { open: boolean; show(): void; reason?: string; docked?: boolean }
interface Props {
  name: string;
  // Two or more notes open: tabs replace the title.
  tabs?: ReactNode;
  edited: boolean;
  rendered: boolean;
  setRendered(value: boolean): void;
  sidebar(): void;
  command(action: string): void;
  disabled: boolean;
  context: string;
  checked?: Record<string, boolean>;
  learning?: boolean;
  theme: string;
  toggleTheme(): void;
  tutor?: { open: boolean; show(): void };
  // Fold on: the page shows a shorter version, so editing waits on the full page.
  fold?: { stop: string; close(): void };
  payload?: Panel;
  cockpit?: Panel;
  sync?: Panel & { companion?: boolean };
  history: Panel;
  children: ReactNode;
}
// The tooltip names the button's job and its shortcut; a reason replaces the shortcut while it cannot run.
export const tip = (label: string, action?: string, reason?: string) => {
  if (reason) return `${label}: ${reason}`;
  const command = action ? commandsByAction.get(action) : undefined, key = command && shortcutLabel(commandKey(command));
  return key ? `${label} (${key})` : label;
};
function PanelButton({ panel, label, icon, testId }: { panel: Panel; label: string; icon: ReactNode; testId?: string }) {
  return <button type="button" className="icon-button" data-testid={testId} aria-label={label} title={tip(label, undefined, panel.reason)}
    aria-disabled={!!panel.reason || undefined} aria-description={panel.reason} aria-haspopup={panel.docked ? undefined : "dialog"} aria-expanded={panel.open}
    onClick={() => { if (!panel.reason) panel.show(); }}>{icon}</button>;
}
export function Toolbar(props: Props) {
  const view = props.disabled ? t("Open a note first.") : undefined;
  const syncLabel = props.sync?.companion ? t("Phone companion") : t("Sync");
  return (
    <>
      <header className="toolbar">
        {/* macOS and Windows show the native menu; Linux hides it and the browser has none, so the window draws its own. */}
        {(!window.desktop || /Linux/.test(navigator.platform)) && <MenuBar command={props.command} rendered={props.rendered} disabled={props.disabled} context={props.context} checked={props.checked} />}
        <span className="document-title" title={props.name}><span className="document-title-text">
          {props.tabs ?? (props.name || "Omarkie")}
          {props.edited && <span className="title-edited"> — {t("已编辑")}</span>}
        </span></span>
        {props.fold && <span className="toolbar-fold">{t("Fold on · {{stop}}", { stop: props.fold.stop })}
          <button type="button" onClick={props.fold.close}>{t("Show full page")}</button></span>}
        {props.learning !== undefined && <div className="study-toolbar">
          {props.tutor && <button type="button" className="reading-layers-toggle tutor-toggle"
            aria-label={t("Tutor")} title={t("Tutor")} aria-expanded={props.tutor.open} onClick={props.tutor.show}><Sparkles size={14} /><span className="toolbar-label">{t("Tutor")}</span></button>}
          <button type="button" className="reading-layers-toggle" data-testid="learning-mode-toggle"
            aria-label={t("Learning mode")}
            title={tip(t("Learning mode"), "reading-layers")}
            aria-pressed={props.learning} onClick={() => props.command("reading-layers")}>
            <Layers size={15} /><span className="toolbar-label">{t("Learning mode")}</span>
          </button>
        </div>}
        <button type="button" className="reading-layers-toggle page-only-toggle" data-testid="page-only-toggle" aria-label={t("Page only")}
          title={props.checked?.["page-only"] ? t("Show everything · Esc") : tip(t("Page only"), "page-only", view)}
          aria-pressed={!!props.checked?.["page-only"]} aria-disabled={props.disabled || undefined} aria-description={view}
          onClick={() => { if (!props.disabled) props.command("page-only"); }}>
          {props.checked?.["page-only"] ? <FoldHorizontal size={15} /> : <UnfoldHorizontal size={15} />}<span className="toolbar-label">{t("Page only")}</span></button>
      </header>
      {props.children}
      {/* One job per button, grouped by purpose. Every command lives in the menu bar; this bar never repeats it as a menu. */}
      <nav className="quick-actions" aria-label={t("Quick actions")}>
        <div role="group" className="quick-group" aria-label={t("View")}>
          <button type="button" className="icon-button sidebar-toggle" title={tip(t("切换侧栏"), "sidebar")} aria-label={t("切换侧栏")}
            onClick={props.sidebar}><PanelLeft size={17} /></button>
          <button type="button" className="icon-button source-toggle" aria-label={t("源码模式")} title={tip(t("源码模式"), "source", view)}
            aria-pressed={!props.rendered} aria-disabled={props.disabled || undefined} aria-description={view}
            onClick={() => { if (!props.disabled) props.setRendered(!props.rendered); }}><Code2 size={16} /></button>
          <button type="button" className="icon-button focus-toggle" aria-label={t("专注模式")} title={tip(t("专注模式"), "focus", view)}
            aria-pressed={!!props.checked?.focus} aria-disabled={props.disabled || undefined} aria-description={view}
            onClick={() => { if (!props.disabled) props.command("focus"); }}><ScanLine size={16} /></button>
          <button type="button" className="icon-button theme-toggle" aria-label={t("切换明暗主题")} title={tip(t("切换明暗主题"), "theme")}
            onClick={props.toggleTheme}>{props.theme === "dark" ? <Moon size={16} /> : <Sun size={16} />}</button>
          <PanelButton panel={props.history} label={t("History")} testId="history-button" icon={<History size={16} />} />
        </div>
        {(props.cockpit || props.payload) && <div role="group" className="quick-group" aria-label={t("Study")}>
          {props.cockpit && <PanelButton panel={props.cockpit} label={t("Study cockpit")} testId="cockpit-button" icon={<NotebookTabs size={16} />} />}
          {props.payload && <PanelButton panel={props.payload} label={t("Payload")} icon={<ScrollText size={16} />} />}
        </div>}
        {props.sync && <div role="group" className="quick-group" aria-label={t("Sync")}>
          <PanelButton panel={props.sync} label={syncLabel} testId="sync-button" icon={props.sync.companion ? <Smartphone size={16} /> : <Cloud size={16} />} />
        </div>}
      </nav>
    </>
  );
}
