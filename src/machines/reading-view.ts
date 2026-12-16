import { assign, setup } from "xstate";

// What the reading surface keeps over the page: a fold and a clean layer, each for one note, as independent layers.
// Opening the fold on a note drops that note's clean layer; opening a clean layer closes the fold. The fold belongs to
// the note it opened on and closes when another note becomes active; a clean layer stays with its note and shows again
// on return, even after a fold opened on another note in between.
interface ViewContext { fold: string | null; clean: string | null }
export type ViewEvent =
  | { type: "OPEN_FOLD"; doc: string }
  | { type: "OPEN_CLEAN"; doc: string }
  | { type: "CLOSE_FOLD" }
  | { type: "CLOSE_CLEAN" }
  | { type: "ACTIVE"; doc: string | null };

export const readingViewMachine = setup({
  types: {} as { context: ViewContext; events: ViewEvent },
  actions: {
    openFold: assign({ fold: ({ event }) => event.type === "OPEN_FOLD" ? event.doc : null }),
    openClean: assign({ clean: ({ event }) => event.type === "OPEN_CLEAN" ? event.doc : null }),
    closeFold: assign({ fold: null }),
    closeClean: assign({ clean: null }),
  },
}).createMachine({
  id: "readingView",
  context: { fold: null, clean: null },
  type: "parallel",
  states: {
    fold: {
      initial: "closed",
      states: {
        closed: {
          on: {
            OPEN_FOLD: { target: "open", actions: "openFold" },
            OPEN_CLEAN: {},
            CLOSE_FOLD: {},
            ACTIVE: {},
          },
        },
        open: {
          on: {
            OPEN_FOLD: { actions: "openFold" },
            OPEN_CLEAN: { target: "closed", actions: "closeFold" },
            CLOSE_FOLD: { target: "closed", actions: "closeFold" },
            ACTIVE: { guard: ({ context, event }) => event.doc !== context.fold, target: "closed", actions: "closeFold" },
          },
        },
      },
    },
    clean: {
      initial: "closed",
      states: {
        closed: {
          on: {
            OPEN_CLEAN: { target: "open", actions: "openClean" },
            OPEN_FOLD: {},
            CLOSE_CLEAN: {},
          },
        },
        open: {
          on: {
            OPEN_CLEAN: { actions: "openClean" },
            OPEN_FOLD: { guard: ({ context, event }) => event.doc === context.clean, target: "closed", actions: "closeClean" },
            CLOSE_CLEAN: { target: "closed", actions: "closeClean" },
          },
        },
      },
    },
  },
});
