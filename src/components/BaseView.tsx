import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Dialog } from "./Dialog";
import { BaseSource } from "./BaseSource";
import { loadBase, renderBase, type BaseState } from "../editor/bases";
import { onEmbedsChanged } from "../editor/embeds";
import { host } from "../host";
import { t } from "../i18n";

// A `.base` file as a view; its text can be edited where the host can save it. Re-evaluates when notes, drafts or the base itself change; a slower earlier
// load never overwrites a newer one.
export function BaseView({ relative, close, open, saved }: { relative: string; close(): void; open(relative: string): void; saved?(): void }) {
  const [view, setView] = useState<string>();
  const [state, setState] = useState<BaseState>();
  const [revision, setRevision] = useState(0);
  const [source, setSource] = useState<string>(), [failed, setFailed] = useState("");
  const surface = useRef<HTMLDivElement>(null), request = useRef(0);
  useEffect(() => onEmbedsChanged(() => setRevision(value => value + 1)), []);
  useEffect(() => {
    const id = ++request.current;
    void loadBase(relative, view).then(next => { if (id === request.current) setState(next); });
  }, [relative, view, revision]);
  const actions = useRef({ close, open });
  useLayoutEffect(() => { actions.current = { close, open }; }, [close, open]);
  useEffect(() => { if (state && surface.current) renderBase(surface.current, state, path => { actions.current.close(); actions.current.open(path); }); }, [state, source]);
  const edited = useRef(false);
  const leave = async () => { if (!edited.current || await host.confirmDiscard(relative.split("/").at(-1)!)) close(); };
  // Read now, not from the drawn view: a save compares with the text it started from.
  const edit = () => void host.readNotes!([relative]).then(([file]) => { if (file) setSource(file.content); }, failure => setFailed((failure as Error).message));
  const current = state?.result?.view ?? undefined, views = state?.views ?? [];
  const tabs = useRef<HTMLDivElement>(null);
  const step = (event: KeyboardEvent, at: number) => {
    const next = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 : null;
    if (next === null || !views.length) return;
    event.preventDefault();
    const target = (next + views.length) % views.length;
    setView(views[target].name);
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[target]?.focus();
  };
  return <Dialog title={relative.split("/").at(-1)?.replace(/\.base$/i, "") || t("Base")} close={() => void leave()}>
    <div className="base-dialog">
      <p className="base-path">{relative}{!host.saveBase && ` · ${t("Read-only")}`}</p>
      {source !== undefined ? <BaseSource relative={relative} source={source} done={() => { edited.current = false; setSource(undefined); }} changed={() => saved?.()} edited={dirty => { edited.current = dirty; }} /> : <>
      {host.saveBase && state && state.error !== "missing" && <button type="button" className="base-edit" onClick={edit}>{t("Edit source")}</button>}
      {failed && <p className="form-error" role="alert">{failed}</p>}
      {views.length > 1 && <div ref={tabs} className="base-tabs" role="tablist" aria-label={t("Views")}>
        {views.map((item, at) => <button key={item.name} type="button" role="tab" aria-selected={item.name === current} tabIndex={item.name === current ? 0 : -1} onClick={() => setView(item.name)} onKeyDown={event => step(event, at)}>{item.name}</button>)}
      </div>}
      {!state && <p className="base-count" role="status">{t("Loading notes…")}</p>}
      <div ref={surface} className="base-surface" role={views.length > 1 ? "tabpanel" : undefined} />
      </>}
    </div>
  </Dialog>;
}
