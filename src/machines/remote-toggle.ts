import { assign, fromPromise, setup } from "xstate";

// A switch the host stores: the screen flips at once, one write is on its way at a time.
// Presses during a write are queued (the newest value is written when it settles); host news during a write is ignored.
// The host's news and its answer to a write can arrive in either order; `order` is the host's own count, and news older
// than what the switch last heard from the host is dropped.
// A write that never answers gives up after WRITE_TIMEOUT and the switch goes back to what the host last confirmed.
const WRITE_TIMEOUT = 10_000;
export type ToggleProblem = { reason: "failed"; message: string } | { reason: "timeout" };
interface ToggleContext { value: boolean; confirmed: boolean; generation: number; queued: boolean; order: number }
export type HostAnswer = { value: boolean; order?: number };
export type ToggleEvent =
  | { type: "TOGGLE" }
  // A read the host answered; `generation` is the context's generation when it was asked, so a press, a settled write
  // or host news since then wins.
  | { type: "LOADED"; value: boolean; generation: number }
  // A change another window or process made.
  | { type: "BROADCAST"; value: boolean; order?: number }
  // The store behind the switch changed (another folder): drop the write on its way and any read asked before.
  | { type: "RESET" };

const problem = (error: unknown): ToggleProblem => ({ reason: "failed", message: error instanceof Error ? error.message : String(error) });

export const remoteToggleMachine = setup({
  types: {} as { context: ToggleContext; events: ToggleEvent; input: { value?: boolean } | undefined },
  actors: { write: fromPromise<HostAnswer, { value: boolean }>(() => Promise.reject(new Error("No writer"))) },
  actions: {
    flip: assign({ value: ({ context }) => !context.value, generation: ({ context }) => context.generation + 1 }),
    bump: assign({ generation: ({ context }) => context.generation + 1, queued: false }),
    hear: assign(({ context }, answer: HostAnswer) => ({ confirmed: answer.value, order: answer.order ?? context.order })),
    revert: assign({ value: ({ context }) => context.confirmed, queued: false }),
    report: (_, problem: ToggleProblem) => void problem,
  },
  delays: { writeTimeout: WRITE_TIMEOUT },
}).createMachine({
  id: "remoteToggle",
  context: ({ input }) => ({ value: input?.value === true, confirmed: input?.value === true, generation: 0, queued: false, order: 0 }),
  initial: "idle",
  states: {
    idle: {
      on: {
        TOGGLE: { target: "writing", actions: "flip" },
        LOADED: { guard: ({ context, event }) => event.generation === context.generation, actions: assign({ value: ({ event }) => event.value, confirmed: ({ event }) => event.value }) },
        BROADCAST: { guard: ({ context, event }) => (event.order ?? Infinity) > context.order,
          actions: ["bump", { type: "hear", params: ({ event }) => event }, assign({ value: ({ event }) => event.value })] },
        RESET: { actions: "bump" },
      },
    },
    writing: {
      entry: assign({ queued: false }),
      invoke: {
        id: "write",
        src: "write",
        input: ({ context }) => ({ value: context.value }),
        onDone: [
          { guard: ({ context, event }) => context.queued && event.output.value !== context.value, target: "writing", reenter: true, actions: ["bump", { type: "hear", params: ({ event }) => event.output }] },
          { target: "idle", actions: ["bump", { type: "hear", params: ({ event }) => event.output }, assign({ value: ({ event }) => event.output.value })] },
        ],
        onError: { target: "idle", actions: ["revert", { type: "report", params: ({ event }) => problem(event.error) }] },
      },
      after: { writeTimeout: { target: "idle", actions: ["revert", { type: "report", params: { reason: "timeout" } }] } },
      on: {
        TOGGLE: { actions: ["flip", assign({ queued: true })] },
        LOADED: {},
        BROADCAST: {},
        RESET: { target: "idle", actions: ["revert", "bump"] },
      },
    },
  },
});
