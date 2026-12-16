import { assign, fromPromise, setup } from "xstate";

// One wait at a time: a start while busy is ignored, so the work never runs twice over itself.
// The wait always ends: done, failed, cancelled, or given up after `timeout` ms. A late answer after that is dropped.
export type TaskProblem = { reason: "failed"; message: string } | { reason: "timeout" };
interface TaskContext { timeout: number; request: unknown }
export type TaskEvent = { type: "START"; request?: unknown } | { type: "CANCEL" };

export const busyTaskMachine = setup({
  types: {} as { context: TaskContext; events: TaskEvent; input: { timeout: number } },
  actors: { task: fromPromise<unknown, unknown>(() => Promise.reject(new Error("No task"))) },
  actions: {
    finished: (_, output: unknown) => void output,
    failed: (_, problem: TaskProblem) => void problem,
  },
  delays: { timeout: ({ context }) => context.timeout },
}).createMachine({
  id: "busyTask",
  context: ({ input }) => ({ timeout: input.timeout, request: undefined }),
  initial: "idle",
  states: {
    idle: {
      on: {
        START: { target: "running", actions: assign({ request: ({ event }) => event.request }) },
        CANCEL: {},
      },
    },
    running: {
      invoke: {
        id: "task",
        src: "task",
        input: ({ context }: { context: TaskContext }) => context.request,
        onDone: { target: "idle", actions: { type: "finished", params: ({ event }: { event: { output: unknown } }) => event.output } },
        onError: { target: "idle", actions: { type: "failed", params: ({ event }: { event: { error: unknown } }) => ({ reason: "failed" as const, message: event.error instanceof Error ? event.error.message : String(event.error) }) } },
      },
      after: { timeout: { target: "idle", actions: { type: "failed", params: { reason: "timeout" } } } },
      on: {
        START: {},
        CANCEL: { target: "idle" },
      },
    },
  },
});
