import { assign, setup } from "xstate";

// What the reading surface shows over the page: the page itself, the fold, or the clean layer, for one note.
// Fold and clean never share the screen: opening one closes the other. The fold belongs to the note it opened on
// and closes when another note becomes active; the clean layer stays with its note and shows again on return.
interface ViewContext { doc: string | null }
export type ViewEvent =
  | { type: "OPEN_FOLD"; doc: string }
  | { type: "OPEN_CLEAN"; doc: string }
  | { type: "CLOSE_FOLD" }
  | { type: "CLOSE_CLEAN" }
  | { type: "ACTIVE"; doc: string | null };

export const readingViewMachine = setup({
  types: {} as { context: ViewContext; events: ViewEvent },
  actions: {
    open: assign({ doc: ({ event }) => "doc" in event ? event.doc : null }),
    close: assign({ doc: null }),
  },
}).createMachine({
  id: "readingView",
  context: { doc: null },
  initial: "page",
  states: {
    page: {
      on: {
        OPEN_FOLD: { target: "fold", actions: "open" },
        OPEN_CLEAN: { target: "clean", actions: "open" },
        CLOSE_FOLD: {},
        CLOSE_CLEAN: {},
        ACTIVE: {},
      },
    },
    fold: {
      on: {
        OPEN_FOLD: { actions: "open" },
        OPEN_CLEAN: { target: "clean", actions: "open" },
        CLOSE_FOLD: { target: "page", actions: "close" },
        CLOSE_CLEAN: {},
        ACTIVE: { guard: ({ context, event }) => event.doc !== context.doc, target: "page", actions: "close" },
      },
    },
    clean: {
      on: {
        OPEN_FOLD: { target: "fold", actions: "open" },
        OPEN_CLEAN: { actions: "open" },
        CLOSE_FOLD: {},
        CLOSE_CLEAN: { target: "page", actions: "close" },
        ACTIVE: {},
      },
    },
  },
});
