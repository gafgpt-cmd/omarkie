import { t } from "../i18n";
import "./board-modes.css";

/** The two ways to see one note's board: pulled apart to read, or as saved cards to arrange. */
export function BoardModes({ mode, press }: { mode: "read" | "arrange"; press(): void }) {
  return <span className="board-modes" role="group" aria-label={t("Board view")}>
    {(["read", "arrange"] as const).map(name => <button type="button" key={name} data-board-mode={name} aria-pressed={mode === name}
      onClick={() => { if (mode !== name) press(); }}>{t(name === "read" ? "Read" : "Arrange", { context: "board" })}</button>)}
  </span>;
}
