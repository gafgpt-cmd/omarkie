// Menu commands while a board covers the page. "run": it does not touch the page. "done": the board took it.
// "leave": it works on the page, so the board is written and closed first.
const stays = new Set(["about", "preferences", "plugins", "close-window", "newWindow", "save", "theme", "tts-stop",
  "canvas-boards", "note-board", "user-guide", "keyboard-modifiers"]);
const keys: Record<string, KeyboardEventInit> = {
  undo: { key: "z", code: "KeyZ" }, redo: { key: "z", code: "KeyZ", shiftKey: true }, "select-all": { key: "a", code: "KeyA" }, find: { key: "f", code: "KeyF" },
};
const textEdits: Record<string, string> = { undo: "undo", redo: "redo", "select-all": "selectAll" };

export function boardCommand(action: string): "run" | "leave" | "done" {
  if (stays.has(action)) return "run";
  const board = [...document.querySelectorAll<HTMLElement>(".board-shell")].at(-1);
  if (!board) return "leave";
  const focused = document.activeElement instanceof HTMLElement && board.contains(document.activeElement) ? document.activeElement : null;
  if (["cut", "copy", "paste"].includes(action)) {
    if (!focused) board.focus({ preventScroll: true });
    void window.desktop?.editRole(action);
    return "done";
  }
  if (!(action in keys)) return "leave";
  if (action in textEdits && focused?.matches("input, textarea, [contenteditable='true']")) document.execCommand(textEdits[action]);
  else (board.querySelector(".excalidraw") ?? board).dispatchEvent(new KeyboardEvent("keydown", { ...keys[action], ctrlKey: true, bubbles: true, cancelable: true }));
  return "done";
}
