import { useEffect, useState } from "react";
import { cardLink } from "../../shared/board-links.mjs";
import { recallScene, type RecallScene } from "../../shared/board-recall.mjs";
import { parseCanvas, type CanvasRect } from "../../shared/json-canvas.mjs";
import { cardWords } from "../board/note-board";
import { host } from "../host";
import { t } from "../i18n";
import "./spatial-recall.css";

// OM-170: a review card that is also on its note's board asks where it was. The card waits in the middle;
// Show answer flies it to its place among its (blurred) neighbours, then shows its words. Grading is untouched.
export default function SpatialRecall({ note, magnet, revealed }: { note?: string; magnet?: string; revealed: boolean }) {
  const [scene, setScene] = useState<{ key: string; scene: RecallScene | null }>();
  const key = `${note ?? ""}\0${magnet ?? ""}`;
  useEffect(() => {
    if (!note || !magnet || !host.canvas) return;
    let current = true;
    void host.canvas({ action: "pair", note, peek: true })
      .then(board => { if (current) setScene({ key, scene: recallScene(parseCanvas(board.text).canvas, { note, magnet }) }); })
      .catch(() => { if (current) setScene({ key, scene: null }); });
    return () => { current = false; };
  }, [key, note, magnet]);
  const found = scene?.key === key ? scene.scene : null;
  if (!found) return null;
  const { frame, target, neighbours } = found;
  const place = (rect: CanvasRect) => ({
    left: `${(rect.x - frame.x) / frame.width * 100}%`, top: `${(rect.y - frame.y) / frame.height * 100}%`,
    width: `${rect.width / frame.width * 100}%`, height: `${rect.height / frame.height * 100}%`,
  });
  const link = cardLink(target);
  const words = link ? cardWords({ node: target, link }) : String(target.text ?? "");
  const middle = { x: frame.x + frame.width / 2 - target.width / 2, y: frame.y + frame.height / 2 - target.height / 2, width: target.width, height: target.height };
  const ratio = Math.min(2.4, Math.max(1.2, frame.width / frame.height));
  return <figure className="spatial-recall" data-spatial-recall={target.id} data-revealed={revealed || undefined}>
    <div className="spatial-recall-map" style={{ aspectRatio: String(ratio) }} aria-hidden={!revealed}>
      {neighbours.map(node => <span key={node.id} className="spatial-recall-near" style={place(node)} />)}
      <span className="spatial-recall-card" data-spatial-recall-card style={place(revealed ? target : middle)}>{revealed ? words : "?"}</span>
    </div>
    <figcaption>{revealed ? t("Here on the note board") : t("Where was it on the note board?")}</figcaption>
  </figure>;
}
