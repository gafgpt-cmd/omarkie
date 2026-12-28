import { randomUUID } from "node:crypto";

// A quit, a window close or a reload asks the page for the Glass writes it still queues and waits for its answer,
// `wait` ms at most. A quit with an unsaved note closes the window and quits in the same breath, so two
// drains go out together; the first answer lets the window close, and the page is gone before the second
// answer can arrive. A page that is destroyed has no writes left to send, so its drains end there.
export function glassDrainer({ wait = 5000 } = {}) {
  const pending = new Map();
  return {
    drain(contents) {
      return new Promise(resolve => {
        const id = randomUUID();
        const finish = () => {
          clearTimeout(timer);
          pending.delete(id);
          contents.off("destroyed", finish);
          resolve();
        };
        const timer = setTimeout(finish, wait);
        pending.set(id, finish);
        contents.once("destroyed", finish);
        try { contents.send("glass:drain", id); } catch { finish(); }
      });
    },
    drained(id) { pending.get(id)?.(); },
  };
}
