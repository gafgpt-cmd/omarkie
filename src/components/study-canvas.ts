import {
  addNode, canvasIds, canvasLimits, canvasNodes, newCanvasId,
  type CanvasNode, type JsonCanvas,
} from "../../shared/json-canvas.mjs";

const sourceKey = "x-omarkie-estudio";
const width = 480, gap = 60, laneStep = width + gap;

export interface StudySnapshot { file: string; text: string }

export function studySource(node: CanvasNode) {
  const file = node[sourceKey];
  return node.type === "text" && typeof file === "string" && file ? file : undefined;
}

export function placeStudySheet(canvas: JsonCanvas, { file, text }: StudySnapshot) {
  const lanes = [0, 0, 0];
  for (const node of canvasNodes(canvas)) {
    if (studySource(node) === file) return { canvas, id: node.id };
    for (let lane = 0; lane < lanes.length; lane++) {
      const left = lane * laneStep;
      if (node.x < left + width + gap && left < node.x + node.width + gap)
        lanes[lane] = Math.max(lanes[lane], node.y + node.height + gap);
    }
  }
  const bottom = Math.min(...lanes);
  const y = Math.ceil(bottom / canvasLimits.grid) * canvasLimits.grid;
  if (y > canvasLimits.coordinate) throw new Error("There is no room to place this study sheet.");
  const x = lanes.indexOf(bottom) * laneStep;
  let rows = 1, column = 0;
  for (let index = 0; index < text.length && rows < 24; index++) {
    if (text.charCodeAt(index) === 10 || ++column === 64) { rows++; column = 0; }
  }
  const height = Math.min(540, Math.max(200, Math.ceil((rows * 18 + 64) / canvasLimits.grid) * canvasLimits.grid));
  const id = newCanvasId(canvasIds(canvas));
  return { canvas: addNode(canvas, { id, type: "text", text, x, y, width, height, color: "6", [sourceKey]: file }), id };
}
