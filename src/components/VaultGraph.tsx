import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { t } from "../i18n";
import type { WholeVault } from "../types";
import type { Preferences } from "../preferences";
import { around, filterOf, neighbours, type Graph } from "../vaultGraph";
import { graphView } from "./vaultGraphView";
import type { GraphAnswer, GraphRequest } from "./VaultGraph.worker";

const page = 100;
export default function VaultGraph({ vault, syntax, current, open }: {
  vault: WholeVault; syntax: Partial<Preferences>; current?: string; open(token: string): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null), view = useRef<ReturnType<typeof graphView>>(null), worker = useRef<Worker>(null), drawn = useRef("");
  const [read, setRead] = useState<{ vault: WholeVault; graph: Graph } | null>(null), [failed, setFailed] = useState(false);
  const [layout, setLayout] = useState<{ id: number; places: Float32Array; settled: boolean } | null>(null);
  const [query, setQuery] = useState(""), [near, setNear] = useState(false), [steps, setSteps] = useState(1), [listed, setListed] = useState(page);
  const request = useRef(0), [asked, setAsked] = useState(0);

  useEffect(() => {
    const created = new Worker(new URL("./VaultGraph.worker.ts", import.meta.url), { type: "module" });
    // Until the notes settle the picture would keep moving: with reduced motion only the finished one shows.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    created.onmessage = ({ data }: MessageEvent<GraphAnswer>) => {
      // Places belong to the notes they were settled for: a refreshed vault starts without any.
      if (data.kind === "graph") { setRead({ vault, graph: data.graph }); setLayout(null); setFailed(false); }
      else if (data.id === request.current && (data.settled || !still)) setLayout(data);
    };
    created.onerror = () => setFailed(true);
    created.postMessage({ kind: "read", notes: vault.notes, syntax } satisfies GraphRequest);
    worker.current = created;
    return () => { created.terminate(); worker.current = null; };
  }, [vault, syntax]);

  const graph = read?.graph, links = useMemo(() => graph && neighbours(graph), [graph]);
  const origin = graph && current ? graph.notes.findIndex(note => note.token === current) : -1;
  const members = useMemo(() => near && links && origin >= 0 ? around(links, origin, steps) : null, [links, near, origin, steps]);
  useEffect(() => {
    if (!graph) return;
    const id = ++request.current;
    setAsked(id);
    worker.current?.postMessage({ kind: "arrange", id, members } satisfies GraphRequest);
  }, [graph, members]);

  const shown = useMemo(() => {
    if (!graph) return [];
    const wanted = filterOf(query);
    return (members ?? graph.notes.keys().toArray()).filter(place => wanted(graph.notes[place]));
  }, [graph, members, query]);
  const joined = useMemo(() => { const visible = new Set(shown); return graph?.links.filter(([from, to]) => visible.has(from) && visible.has(to)).length ?? 0; }, [graph, shown]);
  const settled = !!graph && read.vault === vault && layout?.id === asked && layout.settled;

  const choose = useEffectEvent((place: number) => open(graph!.notes[place].token));
  useEffect(() => {
    const created = view.current = graphView(canvas.current!, place => choose(place));
    return () => { created.destroy(); view.current = null; };
  }, []);
  useEffect(() => {
    if (!graph || !links || !layout) return;
    const scene = JSON.stringify([layout.id, query]);
    view.current?.show({ graph, near: links, shown, places: layout.places, current: origin }, drawn.current !== scene);
    drawn.current = scene;
  }, [graph, links, layout, shown, origin, query]);

  const count = (value: number) => value.toLocaleString(document.documentElement.lang || undefined);
  return <section className="vault-graph" role="group" aria-label={t("知识库图谱")} aria-busy={!settled && !failed}>
    <div className="vault-graph-controls">
      <input type="search" aria-label={t("Filter notes")} placeholder={t("Filter by name, folder, alias or #tag")} value={query} onChange={event => { setQuery(event.target.value); setListed(page); }} />
      {origin >= 0 && <div role="group" aria-label={t("Notes shown")}>
        <button aria-pressed={!near} onClick={() => { setNear(false); setListed(page); }}>{t("Every note")}</button>
        <button aria-pressed={near} onClick={() => { setNear(true); setListed(page); }}>{t("Around the open note")}</button>
      </div>}
      {near && origin >= 0 && <label>{t("Links away")}<select value={steps} onChange={event => { setSteps(Number(event.target.value)); setListed(page); }}>{[1, 2, 3].map(value => <option key={value}>{value}</option>)}</select></label>}
    </div>
    {failed && <p role="alert">{t("The graph could not be drawn. Refresh the vault index to try again.")}</p>}
    {vault.truncated && <p role="alert">{t("Part of this folder could not be listed, so some notes may be missing here.")}</p>}
    {vault.unread > 0 && <p role="alert">{t("Notes whose text could not be read, shown without links: {{number}}", { number: count(vault.unread) })}</p>}
    <p className="vault-graph-count" role="status">{!graph ? !failed && t("Reading links…")
      : !shown.length ? t("No notes match this filter.")
      : `${t("Notes: {{shown}} of {{total}}", { shown: count(shown.length), total: count(graph.notes.length) })}\u2003${t("Links: {{links}}", { links: count(joined) })}`}</p>
    <div className="vault-graph-stage">
      <canvas ref={canvas} tabIndex={0} role="img" aria-label={t("Graph picture. Arrow keys move it, + and - zoom, 0 fits it. The notes are listed below.")} />
      <div className="vault-graph-zoom">
        <button aria-label={t("Zoom in")} title={t("Zoom in")} onClick={() => view.current?.zoomIn()}><Plus size={16} aria-hidden /></button>
        <button aria-label={t("Zoom out")} title={t("Zoom out")} onClick={() => view.current?.zoomOut()}><Minus size={16} aria-hidden /></button>
        <button aria-label={t("Fit the graph")} title={t("Fit the graph")} onClick={() => view.current?.fit()}><Maximize size={16} aria-hidden /></button>
      </div>
    </div>
    {graph && <ul>{shown.slice(0, listed).map(place => { const note = graph.notes[place]; return <li key={note.token}><button onClick={() => open(note.token)}>{note.relative}</button></li>; })}</ul>}
    {shown.length > listed && <button onClick={() => setListed(listed + page)}>{t("Show more notes ({{number}} left)", { number: count(shown.length - listed) })}</button>}
  </section>;
}
