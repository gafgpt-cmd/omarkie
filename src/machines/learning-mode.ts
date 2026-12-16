import { assign, setup } from "xstate";
import type { Command } from "../types";

// Learning mode on or off. Every door (toggle, study, fold, cockpit, plugins) sends here, so presses that land
// before the next render each see where the mode stands. `persist` mirrors the mode into plugin preferences.
// An edit command while on turns the mode off and waits as `pendingEdit` until the editor is writable; turning
// the mode back on drops it, so a stale edit never runs later.
interface LearningContext { pendingEdit: Command | null; start: boolean }
export type LearningEvent =
  | { type: "TOGGLE" }
  | { type: "ENABLE" }
  | { type: "DISABLE" }
  | { type: "EDIT"; command: Command }
  | { type: "EDIT_RAN" }
  // Preferences changed outside this window (another window's storage write): follow without writing back.
  | { type: "SYNC"; enabled: boolean };

export const learningModeMachine = setup({
  types: {} as { context: LearningContext; events: LearningEvent; input: { enabled: boolean } },
  actions: { persist: (_, enabled: boolean) => void enabled },
  guards: { syncOn: ({ event }) => event.type === "SYNC" && event.enabled },
}).createMachine({
  id: "learningMode",
  context: ({ input }) => ({ pendingEdit: null, start: input.enabled }),
  initial: "boot",
  states: {
    boot: { always: [{ guard: ({ context }) => context.start, target: "on" }, { target: "off" }] },
    off: {
      on: {
        TOGGLE: { target: "on", actions: { type: "persist", params: true } },
        ENABLE: { target: "on", actions: { type: "persist", params: true } },
        DISABLE: {},
        EDIT: {},
        EDIT_RAN: { actions: assign({ pendingEdit: null }) },
        SYNC: { guard: "syncOn", target: "on" },
      },
    },
    on: {
      entry: assign({ pendingEdit: null }),
      on: {
        TOGGLE: { target: "off", actions: { type: "persist", params: false } },
        ENABLE: {},
        DISABLE: { target: "off", actions: { type: "persist", params: false } },
        EDIT: { target: "off", actions: [assign({ pendingEdit: ({ event }) => event.command }), { type: "persist", params: false }] },
        EDIT_RAN: {},
        SYNC: { guard: ({ event }) => !event.enabled, target: "off" },
      },
    },
  },
});
