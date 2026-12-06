import assert from "node:assert/strict";
import test from "node:test";
import { resolveLanguage } from "../shared/languages.mjs";

test("a saved choice wins, then the first supported system locale, then English", () => {
  assert.equal(resolveLanguage("ca", ["es-ES"]), "ca");
  assert.equal(resolveLanguage("xx", ["fr-FR", "es_ES.UTF-8", "ro"]), "es");
  assert.equal(resolveLanguage(undefined, ["ZH-cn"]), "zh");
  assert.equal(resolveLanguage("xx", ["fr", "de"]), "en");
  assert.equal(resolveLanguage("xx"), "en");
});
