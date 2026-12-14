// The live lecture recording's elapsed time, read by the scratchpad so a doubt carries when it was asked.
let clock: (() => number) | undefined;
export function setRecordingClock(next: (() => number) | undefined) { clock = next; }
export function recordingElapsed() { return clock?.(); }
