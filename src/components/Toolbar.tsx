import { flushSync } from "react-dom";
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
  BookOpenText,
  Expand,
  FolderOpen,
  GraduationCap,
  LayoutDashboard,
  ListTree,
  PenTool,
} from "lucide-react";
import type { ReactNode } from "react";
import { commandKey, commandsByAction, shortcutLabel } from "../commands";
import { MenuBar } from "./MenuBar";
import { t } from "../i18n";
import "./page-only.css";
import "./view-words.css";
// A bottom-bar panel: `reason` keeps the button visible but inert and says why it cannot open.
// A docked panel sits beside the page, so its button toggles it rather than opening a dialog.
interface Panel { open: boolean; show(): void; reason?: string; docked?: boolean }
// One word per view of the note: a press shows it, the next press takes it away.
export type ViewId = "files" | "layers" | "study" | "draw" | "explode" | "canvas" | "reader" | "tutor" | "outline";
export interface View { on: boolean; press(): void; reason?: string }
// A press is applied at once, so the next one, however fast, reads the state it left.
const viewWords: { id: ViewId; label: string; action?: string; hint?: string; testId: string; icon: typeof Layers }[] = [
  { id: "files", label: "Files", action: "files", testId: "files-toggle", icon: FolderOpen },
  { id: "layers", label: "Layers", action: "reading-layers", testId: "learning-mode-toggle", icon: Layers },
  { id: "study", label: "Study", action: "study-bar", testId: "study-toggle", icon: GraduationCap },
  { id: "draw", label: "Draw", action: "glass", testId: "draw-toggle", icon: PenTool },
  { id: "explode", label: "Explode", hint: "X", testId: "explode-toggle", icon: Expand },
  { id: "canvas", label: "Canvas", action: "canvas-boards", testId: "canvas-toggle", icon: LayoutDashboard },
  { id: "reader", label: "Reader", action: "page-only", testId: "page-only-toggle", icon: BookOpenText },
  { id: "tutor", label: "Tutor", testId: "tutor-toggle", icon: Sparkles },
  { id: "outline", label: "Outline", testId: "outline-toggle", icon: ListTree },
];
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
  theme: string;
  toggleTheme(): void;
  views: Partial<Record<ViewId, View>>;
  overBoard: boolean;
  leaveBoard(act: () => void): void;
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
  const noNote = props.disabled ? t("Open a note first.") : undefined;
  const syncLabel = props.sync?.companion ? t("Phone companion") : t("Sync");
  return (
    <>
      <header className="toolbar">
        {/* macOS and Windows show the native menu; Linux hides it and the browser has none, so the window draws its own. */}
        {(!window.desktop || /Linux/.test(navigator.platform)) && <MenuBar command={props.command} rendered={props.rendered && !props.overBoard} disabled={props.disabled} context={props.context} checked={props.checked} />}
        <span className="document-title" title={props.name}><span className="document-title-text">
          {props.tabs ?? (props.name || "Omarkie")}
          {props.edited && <span className="title-edited"> — {t("已编辑")}</span>}
        </span></span>
        {props.fold && <span className="toolbar-fold">{t("Fold on · {{stop}}", { stop: props.fold.stop })}
          <button type="button" onClick={props.fold.close}>{t("Show full page")}</button></span>}
        <div className="view-words" role="group" aria-label={t("View")}>
          {viewWords.map(({ id, label, action, hint, testId, icon: Icon }) => {
            const view = props.views[id];
            if (!view) return null;
            const name = t(label, { context: "view" });
            return <button key={id} type="button" className="view-word" data-view={id} data-testid={testId} aria-label={name}
              title={id === "reader" && view.on ? t("Show everything · Esc") : hint && !view.reason ? `${name} (${hint})` : tip(name, action, view.reason)}
              aria-pressed={view.on} aria-disabled={!!view.reason || undefined} aria-description={view.reason}
              onClick={() => {
                if (view.reason) return;
                // Over a board, another view's button puts the board away and then shows that view; Canvas keeps its own press.
                if (props.overBoard && !(id === "canvas" && view.on)) props.leaveBoard(() => { if (!view.on) view.press(); });
                else flushSync(() => view.press());
              }}><Icon size={15} aria-hidden="true" /><span className="toolbar-label">{name}</span></button>;
          })}
        </div>
      </header>
      {props.children}
      {/* One job per button, grouped by purpose. Every command lives in the menu bar; this bar never repeats it as a menu. */}
      <nav className="quick-actions" aria-label={t("Quick actions")}>
        <div role="group" className="quick-group" aria-label={t("View")}>
          <button type="button" className="icon-button sidebar-toggle" title={tip(t("切换侧栏"), "sidebar")} aria-label={t("切换侧栏")}
            onClick={props.sidebar}><PanelLeft size={17} /></button>
          <button type="button" className="icon-button source-toggle" aria-label={t("源码模式")} title={tip(t("源码模式"), "source", noNote)}
            aria-pressed={!props.rendered} aria-disabled={props.disabled || undefined} aria-description={noNote}
            onClick={() => { if (!props.disabled) props.setRendered(!props.rendered); }}><Code2 size={16} /></button>
          <button type="button" className="icon-button focus-toggle" aria-label={t("专注模式")} title={tip(t("专注模式"), "focus", noNote)}
            aria-pressed={!!props.checked?.focus} aria-disabled={props.disabled || undefined} aria-description={noNote}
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
