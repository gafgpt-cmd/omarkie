type Reader = (text: string | null) => Promise<void>;
type Settled = (error?: unknown) => void;

export function createSpeechPlayback(read: Reader) {
  let active: { settled: Settled } | undefined;

  function stop() {
    const previous = active;
    active = undefined;
    const stopped = read(null);
    previous?.settled();
    return stopped;
  }

  function play(text: string, settled: Settled) {
    if (active) void stop().catch(() => {});
    const request = active = { settled };
    const finish = (error?: unknown) => {
      if (active !== request) return;
      active = undefined;
      settled(error);
    };
    void read(text).then(() => finish(), finish);
    return () => { if (active === request) void stop().catch(() => {}); };
  }

  return { play, stop };
}
