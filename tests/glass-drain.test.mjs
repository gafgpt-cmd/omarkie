import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { glassDrainer } from "../electron/glass-drain.mjs";

// The page side of the handshake: webContents is an EventEmitter that emits "destroyed" once and receives send().
function page() {
  const contents = new EventEmitter(), asked = [];
  contents.send = (channel, id) => asked.push({ channel, id });
  return { contents, asked, destroy: () => contents.emit("destroyed") };
}
const settledYet = async promise => {
  let settled = false;
  void promise.then(() => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  return settled;
};

test("a drain asks the page on glass:drain and ends on its answer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const drains = glassDrainer(), { contents, asked } = page();
  const drain = drains.drain(contents);
  assert.deepEqual(asked.map(ask => ask.channel), ["glass:drain"]);
  assert.equal(await settledYet(drain), false, "the drain waits for the page");
  drains.drained(asked[0].id);
  assert.equal(await settledYet(drain), true);
  assert.equal(contents.listenerCount("destroyed"), 0, "an answered drain stops listening for the page's end");
});

// Bug: a quit with an unsaved note sent two drains at once; the first answer closed the window, and the
// second drain waited its whole 5 s for an answer the destroyed page could never send.
test("a drain still open when the page is destroyed ends then, not at its timeout", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const drains = glassDrainer(), { contents, asked, destroy } = page();
  const first = drains.drain(contents), second = drains.drain(contents);
  drains.drained(asked[0].id);
  assert.equal(await settledYet(first), true);
  assert.equal(await settledYet(second), false);
  destroy();
  assert.equal(await settledYet(second), true, "no timer ran: the page's end released the drain");
});

test("a page that stays up and never answers releases the drain after the wait", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const drains = glassDrainer({ wait: 5000 }), { contents } = page();
  const drain = drains.drain(contents);
  t.mock.timers.tick(4999);
  assert.equal(await settledYet(drain), false);
  t.mock.timers.tick(1);
  assert.equal(await settledYet(drain), true);
});

test("a page that cannot be sent to releases the drain at once", async () => {
  const drains = glassDrainer(), { contents } = page();
  contents.send = () => { throw new Error("Render frame was disposed before WebFrameMain could be accessed"); };
  assert.equal(await settledYet(drains.drain(contents)), true);
});
