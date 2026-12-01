import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findKeys, getTranslations } from "i18next-cli";
import { createTranslator } from "../shared/i18n.mjs";

register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.endsWith("?typora-plugin")) return { url: "data:text/javascript,export default () => ({})", shortCircuit: true };
  try { return await next(specifier, context); } catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error; return next(specifier + ".ts", context); }
}`)}`);
const { bundledPlugins } = await import("../src/plugins/catalog.ts");

// Forward slashes: the extractor takes glob patterns, and a URL pathname is "/D:/..." on Windows.
const root = fileURLToPath(new URL("..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");
const cjk = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
const languages = ["en", "es", "ca", "ro", "zh"];
const config = {
  locales: languages,
  extract: {
    input: ["src/**/*.{ts,tsx}", "electron/*.mjs", "shared/*.mjs"].map(pattern => `${root}/${pattern}`), ignore: [`${root}/src/demo/**`],
    output: `${root}/shared/locales/{{language}}.json`, functions: ["t"], defaultNS: false,
    keySeparator: false, nsSeparator: false, contextSeparator: "_", pluralSeparator: "_", extractFromComments: false,
  },
};
const quiet = { info() {}, warn() {}, error() {} };

// Strings reach t() as data too: command labels and titles, and the bundled plugins' display names.
async function dynamicKeys() {
  const keys = new Set(bundledPlugins.map(plugin => plugin.name));
  // stickerName's public return type is string: collect its finite valid inputs,
  // rather than letting cross-file inference confuse unrelated local `names` maps.
  const { stickerIds, stickerName } = await import("../src/glass/sticker-model.ts");
  for (const sticker of stickerIds) keys.add(stickerName({ sticker }));
  keys.add(stickerName({ image: "custom" }));
  const walk = value => { if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === "object") { for (const field of ["label", "title"]) if (typeof value[field] === "string") keys.add(value[field]); Object.values(value).forEach(walk); } };
  walk(JSON.parse(await readFile(path.join(root, "shared/commands.json"), "utf8")));
  for (const key of Object.keys(JSON.parse(await readFile(path.join(root, "shared/locales/en/glass-runtime.json"), "utf8")))) {
    if (!/_(zero|one|two|few|many|other)$/.test(key)) keys.add(key);
  }
  return keys;
}
const placeholders = text => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join(",");
const pluralBase = form => form.replace(/_(zero|one|two|few|many|other)$/, "");
// Agent prompts stay English on purpose; the agent answers in the note's language.
const agentPrompt = /Answer with JSON:/;

// Every defect in one list: an early CI run names all of them, not just the first.
function catalogueDefects(results, extra) {
  const defects = [];
  for (const { locale, newTranslations, existingTranslations: catalogue } of results) {
    for (const form of new Set([...Object.keys(newTranslations), ...extra])) {
      // Chinese source keys are the zh text; only English-keyed strings need a zh entry.
      if (locale === "zh" && cjk.test(form)) continue;
      const value = catalogue[form];
      if (typeof value !== "string") { defects.push(`${locale}: missing ${form}`); continue; }
      if (placeholders(value) !== placeholders(form)) defects.push(`${locale}: placeholders differ for ${form}`);
      if (locale !== "zh" && cjk.test(value.replace("中文", ""))) defects.push(`${locale}: Chinese left in ${form}`);
      if (locale !== "en" && /[a-z]+ [a-z]+/i.test(form) && !agentPrompt.test(form) && value === pluralBase(form)) defects.push(`${locale}: English left in ${form}`);
    }
    if (locale === "ro" && /[şţŞŢ]/.test(JSON.stringify(catalogue))) defects.push("Romanian must use comma-below ș ț");
  }
  return defects;
}

test("every UI string the i18next extractor finds has a complete translation in each language", async t => {
  const errors = [], { allKeys, objectKeys } = await findKeys(config, quiet, errors);
  assert.deepEqual(errors, []);
  assert.ok(allKeys.size > 500);
  assert.ok([...allKeys.values()].some(({ key }) => key === "文件_sidebar"), "context keys are extracted with the _ separator");
  const results = await getTranslations(allKeys, objectKeys, config, { logger: quiet }), extra = await dynamicKeys();
  assert.deepEqual(results.map(result => result.locale).sort(), [...languages].sort());
  assert.ok(extra.size > bundledPlugins.length);
  assert.deepEqual(catalogueDefects(results, extra), []);
  const forms = locale => Object.keys(results.find(result => result.locale === locale).newTranslations).filter(key => key.startsWith("{{count}} 词_")).sort();
  assert.deepEqual(forms("ro"), ["{{count}} 词_few", "{{count}} 词_one", "{{count}} 词_other"]);
  assert.deepEqual(forms("es"), ["{{count}} 词_many", "{{count}} 词_one", "{{count}} 词_other"]);

  // The same contract on a damaged copy of one catalogue: each defect class is named.
  const damaged = (locale, change) => {
    const copy = results.map(result => result.locale === locale ? { ...result, existingTranslations: { ...result.existingTranslations } } : result);
    change(copy.find(result => result.locale === locale).existingTranslations);
    return catalogueDefects(copy, extra);
  };
  await t.test("a missing plural form fails", () => {
    assert.deepEqual(damaged("es", catalogue => { delete catalogue["{{count}} 词_many"]; }), ["es: missing {{count}} 词_many"]);
  });
  await t.test("a missing or extra placeholder fails", () => {
    assert.deepEqual(damaged("ca", catalogue => { catalogue["{{count}} 词_one"] = catalogue["{{count}} 词_one"].replace("{{count}}", "1"); }), ["ca: placeholders differ for {{count}} 词_one"]);
    assert.deepEqual(damaged("en", catalogue => { catalogue["{{count}} 词_one"] += " {{total}}"; }), ["en: placeholders differ for {{count}} 词_one"]);
  });
  await t.test("a bundled plugin without a catalogue entry fails", () => {
    const [{ name }] = bundledPlugins;
    assert.deepEqual(damaged("ro", catalogue => { delete catalogue[name]; }), [`ro: missing ${name}`]);
  });
  await t.test("raw font names are not translation calls and every stock sticker label is covered", async () => {
    const inferred = new Set([...allKeys.values()].map(({ key }) => key));
    const { fontChoices } = await import("../src/fonts.ts");
    for (const font of fontChoices(null).filter(font => font.group !== "system" && font.id !== "omarchy")) {
      assert.ok(!inferred.has(font.name), `${font.name} is rendered verbatim, never passed to t()`);
    }
    const { stickerIds, stickerName } = await import("../src/glass/sticker-model.ts");
    const names = [...stickerIds.map(sticker => stickerName({ sticker })), stickerName({ image: "custom" })];
    for (const language of ["es", "ca", "ro", "zh"]) {
      const translate = createTranslator(language);
      for (const name of names) {
        const label = translate(name);
        assert.ok(label.trim() && label !== name, `${language} translates the English sticker label ${name}`);
      }
    }
  });
});

test("translator falls back to English, then to the source text", () => {
  assert.equal(createTranslator("zh")("保存"), "保存");
  assert.notEqual(createTranslator("ro")("保存"), "保存");
  assert.equal(createTranslator("es")("not a known key"), "not a known key");
  assert.match(createTranslator("ro")("{{count}} 词", { count: 20 }), /^20 de /);
});

test("messages carrying user text are shown verbatim", () => {
  assert.equal(createTranslator("en")("file $t(保存).md failed"), "file $t(保存).md failed");
});
