import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { EditRefused, setBaseView, setCell } from "../../shared/base-edit.mjs";
import { parseBase, type BaseSettings } from "../../shared/bases.mjs";
import { BaseOptions } from "./BaseOptions";
import { BaseSource } from "./BaseSource";
import { Dialog } from "./Dialog";
import { baseEdits, type BaseFiles } from "../editor/base-history";
import { loadBase, renderBase, type BaseState } from "../editor/bases";
import { onEmbedsChanged } from "../editor/embeds";
import { host } from "../host";
import { t } from "../i18n";

const failure = (error: unknown) => !(error instanceof EditRefused) ? (error as Error).message
  : error.message === "changed" ? t("This changed in the file meanwhile. Nothing was written.") : t("This cannot be changed here without touching the rest of the file. Nothing was written.");

// A `.base` file as a table or cards. Re-evaluates when notes, drafts or the base itself change; a slower earlier load
// never overwrites a newer one. Opening it writes nothing: only a value typed in, or a choice of columns or groups, does.
// Without `files` it only shows, and its text can be edited where the host can save it.
export function BaseView({ relative, files, fresh = false, notify, close, open, saved }: { relative: string; files?: BaseFiles; fresh?: boolean; notify(message: string): void; close(): void; open(relative: string): void; saved?(): void }) {
  const [view, setView] = useState<string>(), [state, setState] = useState<BaseState>();
  const [revision, reload] = useReducer((value: number) => value + 1, 0), [, redraw] = useReducer((value: number) => value + 1, 0);
  const [options, setOptions] = useState(fresh), [error, setError] = useState("");
  const [source, setSource] = useState<string>(), edited = useRef(false);
  const surface = useRef<HTMLDivElement>(null), tabs = useRef<HTMLDivElement>(null), request = useRef(0), answered = useRef(0);
  // `writing` counts writes under way, `missed` a change told meanwhile; `waiting` is a view loaded while a field was open.
  const work = useRef<{ writing: number; missed: boolean; typing: boolean; waiting?: BaseState; mounted: boolean }>({ writing: 0, missed: false, typing: false, mounted: false });
  const history = files && baseEdits(files), latest = useRef({ history, close, open, notify });
  useLayoutEffect(() => { latest.current = { history, close, open, notify }; });
  useEffect(() => { const at = work.current; at.mounted = true; return () => { at.mounted = false; }; }, []);
  useEffect(() => onEmbedsChanged(() => { if (work.current.writing) work.current.missed = true; else reload(); }), []);
  useEffect(() => {
    const id = ++request.current;
    void loadBase(relative, view).then(next => {
      if (id !== request.current) return;
      answered.current = id;
      if (work.current.typing) work.current.waiting = next; else setState(next);
    });
  }, [relative, view, revision]);

  const write = useCallback(async (run: () => Promise<unknown>) => {
    const at = work.current;
    // What was read before this change would show the old value again, so it is dropped and read anew afterwards: the
    // change it was read for is told only once.
    if (answered.current !== request.current || at.waiting) at.missed = true;
    at.writing += 1; answered.current = ++request.current; at.waiting = undefined;
    setError("");
    let failed = false;
    try { await run(); }
    catch (error) { failed = true; if (at.mounted) setError(failure(error)); else latest.current.notify(failure(error)); }
    at.writing -= 1;
    if (failed || at.missed) at.missed = true;
    if (!at.writing && at.missed) { at.missed = false; reload(); }
    redraw();
  }, []);
  const travel = useCallback((back: boolean) => {
    const { history } = latest.current;
    if (history && (back ? history.canUndo : history.canRedo)) void write(back ? history.undo : history.redo);
  }, [write]);
  const change = (patch: (settings: BaseSettings) => Parameters<typeof setBaseView>[2]) => {
    const at = state?.at ?? 0, name = state?.result?.view;
    // Worked out from the file as it is then, so two quick choices both stay.
    if (history) void write(() => history.edit(relative, text => {
      const shown = parseBase(text).views[at];
      if (shown?.name !== name) throw new EditRefused("changed");
      return setBaseView(text, at, patch(shown.settings), t("Table"));
    }));
  };
  // On the window, ahead of the app's own Undo, which would take back typing in the note behind this dialog.
  useEffect(() => {
    const keyboard = (event: globalThis.KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(event.ctrlKey || event.metaKey) || event.altKey || key !== "z" && key !== "y") return;
      event.stopPropagation();
      if ((event.target as Element).matches?.("textarea,select,input:not([type=checkbox])")) return;
      event.preventDefault();
      travel(key === "z" && !event.shiftKey);
    };
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  }, [travel]);

  const editable = !!files;
  useEffect(() => {
    if (!state || !surface.current) return;
    // A field can open between a view being loaded and this draw, which would take it away with what is typed in it.
    if (work.current.typing) { work.current.waiting = state; return; }
    renderBase(surface.current, state, path => { latest.current.close(); latest.current.open(path); }, false, editable ? {
      commit: (path, property, before, value) => { const { history } = latest.current; if (history) void write(() => history.edit(path, text => setCell(text, property, before, value))); },
      editing: typing => {
        const at = work.current;
        at.typing = typing;
        // A copy: the view that waited may be the state already, and the same one again would not be drawn.
        if (!typing && at.waiting) { setState({ ...at.waiting }); at.waiting = undefined; }
      },
    } : undefined);
  }, [state, source, editable, write]);

  const leave = async () => { if (!edited.current || await host.confirmDiscard(relative.split("/").at(-1)!)) close(); };
  // Read now, not from the drawn view: a save compares with the text it started from.
  const edit = () => { setError(""); void host.readNotes!([relative]).then(([file]) => { if (file) setSource(file.content); }, failed => setError(failure(failed))); };
  const current = state?.result?.view ?? undefined, views = state?.views ?? [];
  const step = (event: KeyboardEvent, at: number) => {
    const next = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 : null;
    if (next === null || !views.length) return;
    event.preventDefault();
    const target = (next + views.length) % views.length;
    setView(views[target].name);
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[target]?.focus();
  };
  const travelButton = (back: boolean, label: string, keys: string, can: boolean) => <button type="button" className="icon-button" aria-label={label} title={`${label} (${keys})`} aria-disabled={!can} onClick={() => travel(back)}>{back ? <Undo2 size={15} /> : <Redo2 size={15} />}</button>;
  return <Dialog title={relative.split("/").at(-1)?.replace(/\.base$/i, "") || t("Base")} close={() => void leave()}>
    <div className="base-dialog">
      <div className="base-head">
        <span className="base-path">{relative}</span>
        {!history && !host.saveBase && <span className="base-state">{t("Read-only")}</span>}
        {history && (history.canUndo || history.canRedo) && <span className="base-travel">{travelButton(true, t("Undo"), "Ctrl+Z", history.canUndo)}{travelButton(false, t("Redo"), "Ctrl+Shift+Z", history.canRedo)}</span>}
        {history && state?.result && <button type="button" className="base-button" aria-expanded={options} onClick={() => setOptions(value => !value)}>{t("Columns and groups")}</button>}
      </div>
      {source !== undefined ? <BaseSource relative={relative} source={source} done={() => { edited.current = false; setSource(undefined); }} changed={() => saved?.()} edited={dirty => { edited.current = dirty; }} /> : <>
      {host.saveBase && state && state.error !== "missing" && <button type="button" className="base-edit" onClick={edit}>{t("Edit source")}</button>}
      {error && <p className="base-notice base-notice-alert" role="alert">{error}</p>}
      {history && options && state?.result && <BaseOptions state={state} fresh={fresh} change={change} />}
      {views.length > 1 && <div ref={tabs} className="base-tabs" role="tablist" aria-label={t("Views")}>
        {views.map((item, at) => <button key={item.name} type="button" role="tab" aria-selected={item.name === current} tabIndex={item.name === current ? 0 : -1} onClick={() => setView(item.name)} onKeyDown={event => step(event, at)}>{item.name}</button>)}
      </div>}
      {!state && <p className="base-count" role="status">{t("Loading notes…")}</p>}
      <div ref={surface} className="base-surface" role={views.length > 1 ? "tabpanel" : undefined} />
      </>}
    </div>
  </Dialog>;
}
