import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const vendorRoot = realpathSync(fileURLToPath(new URL("../node_modules/@excalidraw/excalidraw/", import.meta.url)));
const lookup = (catalog, key) => key.split(".").reduce((value, part) => value?.[part], catalog);
const flatten = (catalog, prefix = "", result = {}) => {
  for (const [part, value] of Object.entries(catalog)) {
    const key = prefix ? `${prefix}.${part}` : part;
    if (typeof value === "string") result[key] = value;
    else flatten(value, key, result);
  }
  return result;
};
const placeholders = text => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort();
const tags = text => [...text.matchAll(/<\/?[\w]+\s*\/?>/g)].map(match => match[0]).sort();
const unchanged = {
  "labels.normal": "Spanish cognate",
  "labels.zigzag": "Spanish cognate",
  "errorDialog.title": "Spanish cognate",
  "helpDialog.editor": "Spanish cognate",
  "stats.total": "Spanish cognate",
  "stats.generalStats": "Spanish cognate",
  "imageExportDialog.button.exportToPng": "File format identifier",
  "imageExportDialog.button.exportToSvg": "File format identifier",
  "element.iframe": "HTML element identifier",
  "overwriteConfirm.action.excalidrawPlus.title": "Product name",
};

function catalogFile(mode, locale) {
  const folder = path.join(vendorRoot, "dist", mode, "locales");
  const files = readdirSync(folder).filter(file => new RegExp(`^${locale}-[A-Z0-9]+\\.js$`).test(file));
  assert.equal(files.length, 1, `${mode}/${locale} must have a single installed catalog`);
  return path.join(folder, files[0]);
}

async function configuredPlugin() {
  const config = (await import("../vite.config.ts")).default;
  const plugins = config.plugins.flat(Infinity);
  const plugin = plugins.find(value => value?.name === "omarkie-excalidraw-es");
  assert.ok(plugin, "The actual Vite build must install the Spanish catalog overlay");
  assert.equal(plugin.apply, "build");
  assert.equal(plugin.enforce, "pre");
  assert.ok(plugins.some(value => value?.name === "omarkie-excalidraw-assets"));
  assert.ok(plugins.some(value => value?.name === "omarkie-companion-worker"));
  assert.equal(config.base, "./");
  assert.deepEqual(config.build.rollupOptions.input, ["index.html", "project-diagrams.html"]);
  await plugin.buildStart();
  return plugin;
}

test("Vite build supplies complete Spanish catalogs through the vendor's real namespace and default exports", async () => {
  const plugin = await configuredPlugin();
  for (const mode of ["dev", "prod"]) {
    const englishFile = catalogFile(mode, "en"), spanishFile = catalogFile(mode, "es-ES");
    const englishBytes = readFileSync(englishFile), spanishBytes = readFileSync(spanishFile);
    const english = await import(pathToFileURL(englishFile).href);
    const original = await import(pathToFileURL(spanishFile).href);
    const englishBefore = structuredClone(english.default), spanishBefore = structuredClone(original.default);
    const loaded = plugin.load(spanishFile);
    assert.ok(loaded?.code, `${mode} Spanish module must be intercepted`);
    const translated = await import(`data:text/javascript;base64,${Buffer.from(loaded.code).toString("base64")}`);
    const expected = flatten(english.default);
    assert.ok(Object.keys(expected).length > 500, "Exercise the installed full vendor catalog, not a fixture subset");
    for (const [key, text] of Object.entries(expected)) {
      const value = lookup(translated, key);
      assert.equal(typeof value, "string", `${mode}/${key} must be available in the imported namespace`);
      assert.ok(value, `${mode}/${key} must not fall back to English`);
      assert.equal(value, lookup(translated.default, key), `${mode}/${key}: default and named exports must agree`);
      assert.deepEqual(placeholders(value), placeholders(text), `${mode}/${key}: preserve semantic placeholders`);
      assert.deepEqual(tags(value), tags(text), `${mode}/${key}: preserve rich text slots`);
      if (/[A-Za-z]/.test(text) && !unchanged[key]) assert.notEqual(value, text, `${mode}/${key}: untranslated UI text`);
      if (unchanged[key]) assert.equal(value, text, `${mode}/${key}: preserve ${unchanged[key]}`);
    }
    for (const name of Object.keys(original).filter(name => name !== "default")) {
      assert.ok(Object.hasOwn(translated, name), `Preserve the official ${mode}/${name} export`);
      assert.equal(translated[name], translated.default[name]);
    }
    assert.deepEqual(english.default, englishBefore, "Never mutate the English catalog");
    assert.deepEqual(original.default, spanishBefore, "Never mutate the installed Spanish catalog");
    assert.deepEqual(readFileSync(englishFile), englishBytes, "Never rewrite dependency files");
    assert.deepEqual(readFileSync(spanishFile), spanishBytes, "Never rewrite dependency files");
  }
});

test("Spanish catalog hook leaves Catalan, other languages and arbitrary authored drawings untouched", async () => {
  const plugin = await configuredPlugin();
  const folder = mkdtempSync(path.join(tmpdir(), "omarkie-board-locale-"));
  try {
    const drawing = path.join(folder, "es-ES-USER.js");
    const authored = JSON.stringify({ elements: [{ type: "text", text: "Change stroke color" }, { type: "text", text: "AI card" }], title: "Clear canvas" });
    writeFileSync(drawing, authored);
    assert.equal(plugin.load(drawing), null);
    assert.equal(readFileSync(drawing, "utf8"), authored);
    for (const mode of ["dev", "prod"]) {
      for (const locale of ["en", "ca-ES", "ro-RO", "zh-CN"]) assert.equal(plugin.load(catalogFile(mode, locale)), null, `${locale} is not a Spanish overlay target`);
      const spanishFile = catalogFile(mode, "es-ES");
      assert.deepEqual(plugin.load(`${spanishFile}?v=cache-key`), plugin.load(spanishFile));
      assert.equal(plugin.load(`${spanishFile}.map`), null);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("Spanish catalog build fails closed for unsupported versions and missing or ambiguous catalog modules", async t => {
  const { excalidrawSpanishCatalog } = await import("../vite.config.ts");
  assert.equal(typeof excalidrawSpanishCatalog, "function");
  for (const scenario of ["version", "missing", "ambiguous"]) {
    await t.test(scenario, async () => {
      const folder = mkdtempSync(path.join(tmpdir(), "omarkie-board-catalog-"));
      try {
        writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name: "@excalidraw/excalidraw", version: scenario === "version" ? "0.18.2" : "0.18.1" }));
        if (scenario !== "version") {
          for (const mode of ["dev", "prod"]) {
            const catalogDir = path.join(folder, "dist", mode, "locales");
            mkdirSync(catalogDir, { recursive: true });
            for (const name of scenario === "missing" ? ["en-ONE.js"] : ["en-ONE.js", "es-ES-ONE.js", "es-ES-two.js"]) writeFileSync(path.join(catalogDir, name), "export default {};\n");
          }
        }
        const plugin = excalidrawSpanishCatalog(folder);
        const expected = scenario === "version" ? /requires @excalidraw\/excalidraw 0\.18\.1/ : scenario === "missing" ? /es-ES catalog, found 0/ : /es-ES catalog, found 2/;
        await assert.rejects(() => plugin.buildStart(), expected);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
});

test("Spanish overlay completeness gate rejects a newly missing or untranslated genuine UI key", async () => {
  const { overlayExcalidrawSpanish } = await import("../src/excalidraw-es.ts");
  const english = (await import(pathToFileURL(catalogFile("prod", "en")).href)).default;
  const spanish = (await import(pathToFileURL(catalogFile("prod", "es-ES")).href)).default;
  const future = structuredClone(english);
  future.labels.futureDrawingAction = "New drawing action";
  assert.throws(() => overlayExcalidrawSpanish(future, spanish), /Incomplete Excalidraw Spanish translation: labels\.futureDrawingAction/);
  const enFlat = flatten(english), esFlat = flatten(spanish);
  const key = Object.keys(enFlat).sort().find(key => typeof esFlat[key] === "string" && esFlat[key] !== enFlat[key] && /[A-Za-z]/.test(enFlat[key]));
  assert.ok(key, "The installed catalog must include an existing translated UI label");
  const damaged = structuredClone(spanish), parts = key.split("."), leaf = parts.pop();
  lookup(damaged, parts.join("."))[leaf] = enFlat[key];
  assert.throws(() => overlayExcalidrawSpanish(english, damaged), error => error.message === `English left in Excalidraw Spanish translation: ${key}`);
});
