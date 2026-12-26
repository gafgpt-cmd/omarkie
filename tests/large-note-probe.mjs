// A note that is only too large turns the whole window to source. One the app judges slow (over 250 ms by the clock)
// opens as source by itself and leaves the window rich, so a busy computer swaps the first case for the second.
// Suites that need the first pin the judged time; the limits on the note's shape still count.
export async function pinProbeTime(page) {
  const pin = () => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      set onmessage(take) {
        super.onmessage = take && (event => take(["rich", "source"].includes(event.data?.kind) ? { data: { ...event.data, ms: 0 } } : event));
      }
    };
  };
  await page.addInitScript(pin);
  await page.evaluate(pin);
}
