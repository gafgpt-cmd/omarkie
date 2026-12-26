import type { Hand } from "./ink-tools";

// The tool menu at rest, in order. A family button holds the tool of its group that was used last; Media and Page open a list.
export const toolMenu = [
  ["select", "sticky", "picture", "media"], ["pen", "highlighter", "eraser", "arrow", "sticker"],
  ["card", "exam", "ask", "page"], ["undo", "redo", "trash", "help"],
] as const;
export type MenuButton = typeof toolMenu[number][number];

export const families = {
  sticky: ["sticky", "clip", "extra-page", "cutout"],
  picture: ["image", "sketch", "label", "trace", "measure", "compare"],
  ask: ["ask", "ask-here", "study-up", "study-find"],
} as const;
export type Family = keyof typeof families;
export type FamilyTool = typeof families[Family][number];
export const familyNames = Object.keys(families) as Family[];
export const familyOf = (tool: string): Family | undefined =>
  familyNames.find(name => (families[name] as readonly string[]).includes(tool));

export type LastUsed = { readonly [name in Family]: FamilyTool };
const firstUse: LastUsed = { sticky: "sticky", picture: "image", ask: "ask" };
export function lastUsedFrom(saved: unknown): LastUsed {
  const kept = saved && typeof saved === "object" ? saved as Record<string, unknown> : {};
  return Object.fromEntries(familyNames.map(name => [name, familyOf(String(kept[name])) === name ? kept[name] : firstUse[name]])) as LastUsed;
}
export function keepLastUsed(last: LastUsed, tool: string): LastUsed {
  const name = familyOf(tool);
  return name && last[name] !== tool ? { ...last, [name]: tool } : last;
}

// What a family's button shows: its tool in hand, else the one used last.
export const shownTool = (name: Family, hand: Hand, last: LastUsed): FamilyTool => familyOf(hand) === name ? hand as FamilyTool : last[name];

const mediaHands: readonly Hand[] = ["voice", "memo", "lecture"];
// The one button that looks picked: the tool in hand, or the button whose list holds it. A page's own pen is picked on that page.
export function pickedButton(hand: Hand, draw: "pen" | "highlighter" | "eraser"): MenuButton | undefined {
  if (hand === "page-pen") return undefined;
  if (hand === "ink" || hand === "read" || hand === "board") return draw;
  if (hand === "tile") return "page";
  if (mediaHands.includes(hand)) return "media";
  return familyOf(hand) ?? hand as "select" | "card" | "sticker" | "arrow";
}

export interface PageSwitches { grid: boolean; tiles: boolean; labelsHidden: boolean }
// A dot says something inside is on, which is not the same as being the tool in hand.
export const pageDot = (on: PageSwitches): boolean => on.grid || on.tiles || on.labelsHidden;
