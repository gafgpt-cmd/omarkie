// One modifier map for every Glass tool, Photoshop / Excalidraw conventions.
// A tool honours a rule only once its code does: add the tool to `tools` then, so tooltips and Help stay true.
export type ModifierRule = "constrain" | "duplicate" | "center" | "select" | "nudge" | "pan";
export type ModifierTool = "pen" | "highlighter" | "arrow" | "card" | "sticky" | "sticker" | "image";

export interface Modifier {
  rule: ModifierRule;
  keys: string;
  when: string;
  does: string;
  tools: readonly ModifierTool[];
}

export const modifiers: readonly Modifier[] = [
  { rule: "constrain", keys: "Shift", when: "While drawing or resizing", does: "Straight line in 45° steps; keep the aspect ratio", tools: ["highlighter", "image"] },
  { rule: "duplicate", keys: "Alt", when: "While dragging", does: "Drag a copy, leave the original", tools: [] },
  { rule: "center", keys: "Alt", when: "While drawing or moving", does: "No snapping; boxes draw from the center", tools: ["sticker", "image"] },
  { rule: "select", keys: "Ctrl", when: "While a drawing tool is on", does: "Select and move while held", tools: [] },
  { rule: "nudge", keys: "Ctrl+Arrow", when: "With a mark selected", does: "Fine nudge, one pixel", tools: [] },
  { rule: "pan", keys: "Space", when: "Hold and drag", does: "Pan the page", tools: [] },
];

export const modifierFor = (tool: ModifierTool, rule: ModifierRule) =>
  modifiers.find(item => item.rule === rule && item.tools.includes(tool));
