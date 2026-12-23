import { t } from "../i18n";
import type { ReferenceIndex } from "../../shared/references.mjs";
export default function VaultGraph({ index, open }: { index: ReferenceIndex; open(token: string): void }) {
  const notes = index.notes.slice(0, 200), positions = new Map<string, [number, number]>(notes.map((note, at) => [note.relative, [300 + 240 * Math.cos(2 * Math.PI * at / notes.length), 280 + 220 * Math.sin(2 * Math.PI * at / notes.length)]]));
  // Past this many, names drawn all at once run into each other: one shows at a time, in full, towards the middle.
  const crowded = notes.length > 24;
  return <section><p>{t("图谱最多显示 200 篇笔记。选择节点即可打开。")}</p><svg className={crowded ? "vault-graph-crowded" : undefined} viewBox="0 0 600 560" role="group" aria-label={t("知识库图谱")} style={{ width: "100%", maxHeight: "55vh" }}>
    {index.edges.filter(edge => !edge.ref.image && edge.candidates.length === 1).map((edge, at) => {
      const from = positions.get(edge.source.relative), to = positions.get(edge.candidates[0].relative);
      return from && to ? <line key={at} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke="currentColor" opacity=".25" /> : null;
    })}
    {notes.map((note: { relative: string; token: string }) => {
      const [x, y] = positions.get(note.relative)!;
      const left = x < 300 !== crowded, labelX = x + (x < 300 !== crowded ? -8 : 8), room = left ? labelX - 8 : 592 - labelX;
      const limit = Math.max(1, Math.floor(room / 10)), characters = Array.from(note.relative);
      const label = !crowded && characters.length > limit ? characters.slice(0, limit - 1).join("") + "…" : note.relative;
      return <g key={note.token} role="button" tabIndex={0} aria-label={note.relative} onClick={() => open(note.token)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(note.token); } }}>
        <title>{note.relative}</title><circle cx={x} cy={y} r={6} fill="currentColor" />
        <text x={labelX} y={y} textAnchor={left ? "end" : "start"} fill="currentColor" fontSize={10}>{label}</text>
      </g>;
    })}
  </svg><ul>{notes.map(note => <li key={note.token}><button onClick={() => open(note.token)}>{note.relative}</button></li>)}</ul></section>;
}
