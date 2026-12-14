import { t } from "../i18n";

// One meaning per key, every tool (plan N.4). Help sheets and "?" popovers print from here.
export type ModifierKey = "shift" | "alt" | "ctrl" | "space" | "esc" | "arrows";
export const modifierKeys: readonly ModifierKey[] = ["shift", "alt", "ctrl", "space", "esc", "arrows"];

export function modifierRow(key: ModifierKey): { key: string; meaning: string } {
  switch (key) {
    case "shift": return { key: "Shift", meaning: t("Constrain: straight line, 15° steps, keep ratio, lock one axis") };
    case "alt": return { key: "Alt", meaning: t("Copy: Alt-drag leaves the original and moves a copy") };
    case "ctrl": return { key: "Ctrl", meaning: t("No snap, no attach") };
    case "space": return { key: t("Space"), meaning: t("Hold to pan") };
    case "esc": return { key: "Esc / Enter", meaning: t("Cancel / commit") };
    case "arrows": return { key: t("Arrows"), meaning: t("Nudge 1 px; with Shift 10 px") };
  }
}
