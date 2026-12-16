import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterDocumentPaint } from "../src/plugins/startup.ts";

test("bundled catalog never evaluates disabled modules, and enable imports only its module", async () => {
  const evaluated = [];
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith('?typora-plugin') && !url.includes('/src/plugins/reading/')) return next(url, context);
      return { format: 'module', shortCircuit: true, source: `globalThis.__pluginEvaluated.push(${JSON.stringify(url)}); export default () => class {};` };
    },
  });
  globalThis.__pluginEvaluated = evaluated;
  try {
    const { bundledPlugins, learningPluginId } = await import('../src/plugins/catalog.ts');
    assert.deepEqual(evaluated, []);
    const learning = bundledPlugins.find(plugin => plugin.id === learningPluginId);
    assert.ok(learning?.renderer && !learning.load && !learning.factory);
    assert.ok(bundledPlugins.filter(plugin => !plugin.renderer).every(plugin => !plugin.factory && typeof plugin.load === 'function'));
    await bundledPlugins.find(plugin => plugin.id === 'auto_number').load();
    assert.equal(evaluated.length, 1);
    assert.match(evaluated[0], /auto_number/);
    await bundledPlugins.find(plugin => plugin.id === 'callouts').load();
    assert.equal(evaluated.length, 2);
    assert.match(evaluated[1], /reading\/callouts/);
  } finally { hooks.deregister(); delete globalThis.__pluginEvaluated; }
});

test("startup returns before loading plugins and allows a document paint first; cancellation prevents loading", () => {
  const frames = new Map(); let id = 0, loaded = false;
  globalThis.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const frame = () => { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(); };
  try {
    const cancel = afterDocumentPaint(() => { loaded = true; return new Promise(() => {}); });
    assert.equal(loaded, false);
    frame(); assert.equal(loaded, false);
    frame(); assert.equal(loaded, true);
    cancel(); loaded = false;
    const stop = afterDocumentPaint(() => { loaded = true; });
    frame(); stop(); frame(); assert.equal(loaded, false);
  } finally { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; }
});

test("every bundled plugin is on by default, page-changing modes start armed, and stored choices win", async () => {
  const { bundledPlugins, learningPluginId, loadPluginPreferences } = await import('../src/plugins/catalog.ts');
  const load = stored => { globalThis.window = { desktop: { loadPluginPreferences: () => stored } }; try { return loadPluginPreferences(); } finally { delete globalThis.window; } };
  const runtime = bundledPlugins.filter(plugin => !plugin.renderer);
  for (const stored of [null, "{}", "not json", "[]"]) {
    const fresh = load(stored);
    assert.deepEqual(runtime.filter(plugin => !fresh[plugin.id]?.enabled).map(plugin => plugin.id), [], `fresh profile (${stored}) enables every bundled plugin`);
    assert.equal(fresh[learningPluginId], undefined, "Learning mode is a view the user opens");
    for (const [id, flag] of [["read_only", "READ_ONLY_DEFAULT"], ["no_image", "NO_IMAGE_DEFAULT"], ["blur", "BLUR_DEFAULT"], ["static_markers", "STATIC_DEFAULT"], ["dark", "DARK_DEFAULT"]]) {
      assert.equal(bundledPlugins.find(plugin => plugin.id === id).config[flag], true, `${id} still activates when the user arms it on purpose`);
      assert.equal(fresh[id].config[flag], false, `${id} starts armed, not active`);
    }
  }
  // Existing profiles: a missing key turns on; an explicit off, an explicit on and its config stay as stored.
  const migrated = load(JSON.stringify({ right_outline: { enabled: false }, read_only: { enabled: true }, auto_number: { enabled: false, config: { ENABLE_TOC: true } }, [learningPluginId]: { enabled: true } }));
  assert.deepEqual(migrated.right_outline, { enabled: false });
  assert.deepEqual(migrated.read_only, { enabled: true });
  assert.deepEqual(migrated.auto_number, { enabled: false, config: { ENABLE_TOC: true } });
  assert.deepEqual(migrated[learningPluginId], { enabled: true });
  assert.deepEqual(migrated.callouts, { enabled: true });
});
