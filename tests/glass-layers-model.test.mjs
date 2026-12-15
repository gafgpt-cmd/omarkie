import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { GlassService } from "../electron/glass-service.mjs";
import { readGlass, writeGlass } from "../electron/glass-state.mjs";
import { glassLayerIds } from "../shared/glass-layers.mjs";
import { propertyOptions } from "./race-harness.mjs";

// Model-based run over one note's Glass: magnets, layers, undo, redo and the Glass on/off switch, in random order.
// The model keeps the screens the person saw. Undo must bring back the screen before the last change, Redo the one after,
// a step that changes nothing must leave history alone, and a new change must drop the redo branch.
const anchor = { version: 2, landmarks: [{ kind: "block", block: "A paragraph.", headings: ["Note"] }] };

async function vault() {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-layers-model-"));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data");
  await mkdir(root); await mkdir(appData);
  await writeFile(path.join(root, "note.md"), "# Note\n\nA paragraph.\n");
  const service = await new GlassService({ root, appData, device: "model-device" }).open();
  const request = (action, value = {}) => service.request({ note: "note.md", action, ...value });
  return { root, appData, request, async close() { await service.close(); await rm(home, { recursive: true, force: true }); } };
}

// What a person sees: live magnets with their fields and layer, the trash, and the layer panel.
async function screen(request) {
  const list = await request("list");
  const panel = await request("layers");
  const magnets = list.magnets.map(magnet => ({ id: magnet.id, kind: magnet.kind, fields: magnet.fields }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const trash = list.trash.map(item => item.id).sort();
  return { magnets, trash, layers: panel.layers, stack: panel.stack, counts: panel.counts, members: panel.members };
}

const pick = (items, at) => items.length ? items[at % items.length] : undefined;

class Model {
  constructor() { this.next = 0; this.layers = 0; this.undo = []; this.redo = []; this.screen = null; this.glass = false; }
  manual() { return this.screen.stack.filter(layer => layer.manual).map(layer => layer.id); }
  live() { return this.screen.magnets.map(magnet => magnet.id); }
}

// A change the service records: compare the new screen with the old one to know whether history must move.
async function change(model, real, label, work) {
  const before = model.screen;
  await work();
  const after = await screen(real.request);
  const history = await real.request("history");
  const changed = !isSame(before, after);
  if (changed) {
    model.undo.push(before);
    model.redo = [];
  }
  assert.equal(history.undoDepth, model.undo.length, `${label}: undo depth (changed: ${changed})`);
  assert.equal(history.redoDepth, model.redo.length, `${label}: redo depth`);
  model.screen = after;
  return after;
}

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class AddMagnet {
  constructor(text) { this.text = text; }
  check() { return true; }
  async run(model, real) {
    const id = `m${model.next++}`;
    const after = await change(model, real, this.toString(), () => real.request("add", { magnet: id, fields: { kind: "sticky", text: this.text, anchor } }));
    assert.equal(after.magnets.find(magnet => magnet.id === id)?.fields.text, this.text, "a new sticky shows its text");
  }
  toString() { return `add(${JSON.stringify(this.text)})`; }
}

class EditMagnet {
  constructor(at, text) { this.at = at; this.text = text; }
  check(model) { return model.live().length > 0; }
  async run(model, real) {
    const id = pick(model.live(), this.at);
    const after = await change(model, real, this.toString(), () => real.request("set", { magnet: id, fields: { text: this.text } }));
    assert.equal(after.magnets.find(magnet => magnet.id === id)?.fields.text, this.text);
  }
  toString() { return `edit(${this.at}, ${JSON.stringify(this.text)})`; }
}

class RemoveMagnet {
  constructor(at) { this.at = at; }
  check(model) { return model.live().length > 0; }
  async run(model, real) {
    const id = pick(model.live(), this.at);
    const after = await change(model, real, this.toString(), () => real.request("delete", { magnet: id }));
    assert.ok(after.trash.includes(id) && !after.magnets.some(magnet => magnet.id === id), "a removed sticky sits in the trash");
  }
  toString() { return `remove(${this.at})`; }
}

class MoveMagnet {
  constructor(at, layer) { this.at = at; this.layer = layer; }
  check(model) { return model.live().length > 0; }
  async run(model, real) {
    const id = pick(model.live(), this.at), layer = pick(model.manual(), this.layer) ?? "notes";
    const after = await change(model, real, this.toString(), () => real.request("set", { magnet: id, fields: { layer } }));
    assert.equal(after.members[id] ?? "notes", layer, `${id} sits on ${layer}`);
  }
  toString() { return `move(${this.at}, ${this.layer})`; }
}

class ToggleLayer {
  constructor(at, field, value) { this.at = at; this.field = field; this.value = value; }
  check() { return true; }
  async run(model, real) {
    const layer = pick([...glassLayerIds, ...model.manual()], this.at);
    const after = await change(model, real, this.toString(), () => real.request("layer", { layer, [this.field]: this.value }));
    assert.equal(after.layers[layer][this.field], this.value);
  }
  toString() { return `toggle(${this.at}, ${this.field}=${this.value})`; }
}

class AddLayer {
  constructor(name, order) { this.name = name; this.order = order; }
  check() { return true; }
  async run(model, real) {
    const id = `user-l${model.layers++}`;
    const after = await change(model, real, this.toString(), () => real.request("layer", { layer: id, name: this.name, order: this.order }));
    assert.equal(after.stack.find(layer => layer.id === id)?.name, this.name);
  }
  toString() { return `addLayer(${JSON.stringify(this.name)}, ${this.order})`; }
}

class RemoveLayer {
  constructor(at) { this.at = at; }
  check(model) { return model.manual().length > 0; }
  async run(model, real) {
    const id = pick(model.manual(), this.at);
    const after = await change(model, real, this.toString(), () => real.request("layer", { layer: id, removed: true }));
    assert.ok(!after.stack.some(layer => layer.id === id), "a removed layer leaves the panel");
  }
  toString() { return `removeLayer(${this.at})`; }
}

class Undo {
  check() { return true; }
  async run(model, real) {
    await real.request("undo");
    const after = await screen(real.request);
    if (model.undo.length) {
      const back = model.undo.pop();
      model.redo.push(model.screen);
      assert.deepEqual(after, back, "undo brings back the screen before the last change");
    } else assert.deepEqual(after, model.screen, "undo with nothing to take back changes nothing");
    model.screen = after;
    const history = await real.request("history");
    assert.deepEqual([history.undoDepth, history.redoDepth], [model.undo.length, model.redo.length]);
  }
  toString() { return "undo"; }
}

class Redo {
  check() { return true; }
  async run(model, real) {
    await real.request("redo");
    const after = await screen(real.request);
    if (model.redo.length) {
      const again = model.redo.pop();
      model.undo.push(model.screen);
      assert.deepEqual(after, again, "redo puts the undone change back");
    } else assert.deepEqual(after, model.screen, "redo with nothing to put back changes nothing");
    model.screen = after;
    const history = await real.request("history");
    assert.deepEqual([history.undoDepth, history.redoDepth], [model.undo.length, model.redo.length]);
  }
  toString() { return "redo"; }
}

// Turning Glass off and on is a view switch: it keeps every magnet, layer and history step.
class ModeSwitch {
  check() { return true; }
  async run(model, real) {
    model.glass = !model.glass;
    await writeGlass(real.root, model.glass, { appData: real.appData });
    assert.equal(await readGlass(real.root, { appData: real.appData }), model.glass);
    assert.deepEqual(await screen(real.request), model.screen, "the switch leaves the note's Glass as it was");
    const history = await real.request("history");
    assert.deepEqual([history.undoDepth, history.redoDepth], [model.undo.length, model.redo.length]);
  }
  toString() { return "glassSwitch"; }
}

const text = fc.constantFrom("One", "Two", "Three", "Remember");
const commands = [
  text.map(value => new AddMagnet(value)),
  fc.tuple(fc.nat(7), text).map(([at, value]) => new EditMagnet(at, value)),
  fc.nat(7).map(at => new RemoveMagnet(at)),
  fc.tuple(fc.nat(7), fc.nat(3)).map(([at, layer]) => new MoveMagnet(at, layer)),
  fc.tuple(fc.nat(7), fc.oneof(
    fc.tuple(fc.constant("visible"), fc.boolean()),
    fc.tuple(fc.constant("locked"), fc.boolean()),
    fc.tuple(fc.constant("opacity"), fc.constantFrom(0, 35, 100)),
  )).map(([at, [field, value]]) => new ToggleLayer(at, field, value)),
  fc.tuple(fc.constantFrom("Draft", "Review"), fc.integer({ min: -2, max: 8 })).map(([name, order]) => new AddLayer(name, order)),
  fc.nat(3).map(at => new RemoveLayer(at)),
  fc.constant(new Undo()),
  fc.constant(new Undo()),
  fc.constant(new Redo()),
  fc.constant(new ModeSwitch()),
];

test("Glass layers, magnets, undo, redo and the Glass switch agree with the model in any order", async t => {
  await fc.assert(fc.asyncProperty(fc.commands(commands, { maxCommands: 18 }), async program => {
    const real = await vault();
    try {
      const model = new Model();
      model.screen = await screen(real.request);
      await fc.asyncModelRun(() => ({ model, real }), program);
    } finally { await real.close(); }
  }), propertyOptions(t, { numRuns: 30 }));
});
