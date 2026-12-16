import assert from "node:assert/strict";
import test from "node:test";

const { didStep, forgetSteps, goToStep, historyList, ownHistory, redidStep, redoLast, undidStep, undoLast } = await import("../src/app-history.ts");
const { glassStepName, textStepName } = await import("../src/history-names.ts");

// A fake owner that keeps its own stack, like the editor does: the shown value is the last applied step.
function fakeOwner(owner) {
  const applied = [], undone = [];
  const release = ownHistory(owner, {
    undo() { undone.push(applied.pop()); undidStep(owner); },
    redo() { applied.push(undone.pop()); redidStep(owner); },
  });
  return {
    applied,
    step(value, name) { applied.push(value); undone.length = 0; didStep(owner, name); },
    release() { release(); forgetSteps(); },
  };
}

const names = ["Type text", "Highlight", "Add card", "Delete mark", "Paste", "Format text", "Change layer", "Add sticky note", "Draw", "Delete text"];

function record(owner, count) {
  for (let index = 1; index <= count; index += 1) owner.step(index, names[index % names.length]);
}

test("20 steps are all listed by name, and going to step 7 shows the state after step 7", async () => {
  const owner = fakeOwner("text");
  try {
    record(owner, 20);
    const { steps, at } = historyList();
    assert.equal(steps.length, 20);
    assert.equal(at, 20);
    steps.forEach((step, index) => assert.equal(step.name, names[(index + 1) % names.length]));

    assert.equal(await goToStep(steps[6]), true);
    assert.deepEqual(owner.applied, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(historyList().at, 7);
    assert.equal(historyList().steps.length, 20, "later steps stay listed");

    assert.equal(await goToStep(steps[14]), true, "a later, greyed step can be gone back to");
    assert.equal(owner.applied.at(-1), 15);
    assert.equal(historyList().at, 15);

    assert.equal(await goToStep(), true, "Start takes every step back");
    assert.deepEqual(owner.applied, []);
    assert.equal(historyList().at, 0);

    assert.equal(await goToStep(steps[1]), true, "a greyed step can be gone to from Start");
    assert.deepEqual(owner.applied, [1, 2]);
    assert.equal(historyList().at, 2);
  } finally { owner.release(); }
});

test("a new step after going back cuts the greyed steps", async () => {
  const owner = fakeOwner("text");
  try {
    record(owner, 10);
    await goToStep(historyList().steps[3]);
    assert.equal(historyList().steps.length, 10);
    owner.step(99, "Paste");
    const { steps, at } = historyList();
    assert.equal(steps.length, 5);
    assert.equal(at, 5);
    assert.equal(steps.at(-1).name, "Paste");
    assert.deepEqual(owner.applied, [1, 2, 3, 4, 99]);
    owner.step(100, { kind: "typing", inserted: true });
    assert.deepEqual(historyList().steps.at(-1), { owner: "text", text: { kind: "typing", inserted: true } }, "a page edit keeps its change kind for the panel to name");
  } finally { owner.release(); }
});

test("Undo and Redo keys move the History marker, and the panel follows them", async () => {
  const text = fakeOwner("text"), glass = fakeOwner("glass");
  try {
    text.step("a", "Type text");
    glass.step("card", "Add card");
    text.step("b", "Type text");
    assert.equal(historyList().at, 3);
    assert.equal(await undoLast(), true);
    assert.equal(historyList().at, 2);
    assert.equal(await undoLast(), true);
    assert.equal(historyList().at, 1);
    assert.deepEqual(glass.applied, []);
    assert.equal(await redoLast(), true);
    assert.equal(historyList().at, 2);
    assert.deepEqual(glass.applied, ["card"]);
    assert.equal(historyList().steps.length, 3);

    await goToStep(historyList().steps[0]);
    assert.equal(historyList().at, 1);
    assert.equal(await redoLast(), true, "Redo after a click goes on from the clicked step");
    assert.equal(historyList().at, 2);
  } finally { text.release(); glass.release(); }
});

test("steps get readable names", () => {
  assert.equal(textStepName("typing", true), "Type text");
  assert.equal(textStepName("paste", true), "Paste");
  assert.equal(textStepName("typing", false), "Delete text");
  assert.equal(glassStepName({ action: "add", fields: { kind: "card" } }), "Add card");
  assert.equal(glassStepName({ action: "add", fields: { layer: "highlight" } }), "Highlight");
  assert.equal(glassStepName({ action: "delete" }), "Delete mark");
});
