import test from "node:test";
import assert from "node:assert/strict";
import { defaultPreferences, loadPreferences, readPreferences } from "../src/preferences.ts";
import { language } from "../src/i18n.ts";

test("reading preferences round-trip and reject invalid types and unsafe ranges", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage"); let saved = "{}";
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved } });
  try {
    saved = JSON.stringify({ lineHeight: 1.9, editorColumns: 96, fontSize: 21, toolbarTransparency: 25, sourceLineNumbers: true, codeLineNumbers: true });
    let preferences = loadPreferences(); assert.equal(defaultPreferences.toolbarTransparency, 8); assert.equal(preferences.toolbarTransparency, 25); assert.equal(preferences.lineHeight, 1.9); assert.equal(preferences.editorColumns, 96); assert.equal(preferences.fontSize, 21); assert.equal(preferences.sourceLineNumbers, true); assert.equal(preferences.codeLineNumbers, true);
    saved = JSON.stringify({ lineHeight: -3, editorColumns: 1e6, toolbarTransparency: 90, sourceLineNumbers: "true", codeLineNumbers: 1 }); preferences = loadPreferences();
    assert.equal(preferences.toolbarTransparency, 40); assert.equal(preferences.lineHeight, 1); assert.equal(preferences.editorColumns, 160); assert.equal(preferences.sourceLineNumbers, false); assert.equal(preferences.codeLineNumbers, false);
    for (const [scale, expected] of [[1, 1], [1.5, 1.5], [2, 2], [3, 2], [4, 2]]) {
      saved = JSON.stringify({ standaloneImageScale: scale });
      assert.equal(loadPreferences().standaloneImageScale, expected);
    }
  } finally { if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor); else Reflect.deleteProperty(globalThis, "localStorage"); }
});

test("spellcheck defaults include the interface language and English; saved language selections round-trip", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage"); let saved = "{}";
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved } });
  try {
    const locale = { en: "en-US", es: "es-ES", ca: "ca", ro: "ro-RO", zh: "zh-CN" }[language];
    assert.deepEqual(loadPreferences().spellcheckLanguages, [...new Set([locale, "en-US"])]);
    saved = JSON.stringify({ spellcheckLanguages: ["es-ES", "ca", "es-419", "sr-Latn-RS", "ca", 42, "../../invalid"] });
    assert.deepEqual(loadPreferences().spellcheckLanguages, ["es-ES", "ca", "es-419", "sr-Latn-RS"]);
    saved = JSON.stringify({ spellcheckLanguages: "es-ES" });
    assert.deepEqual(loadPreferences().spellcheckLanguages, defaultPreferences.spellcheckLanguages);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("Fold preferences keep the default stop and consent only for the exact configured route", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const note = JSON.stringify(["fixture-vault", "note.md"]);
  const route = JSON.stringify(["ladder", "payload", "https://fixture.example.test/v1/chat/completions", "fixture-model"]);
  const saved = { foldDefaultStop: "topic", foldAutoRefold: { [note]: route },
    payloadBaseUrl: "https://fixture.example.test/v1/", payloadModel: "fixture-model", payloadAllowedOrigins: ["https://fixture.example.test"],
    foldSlots: { ladder: { route: "payload", allow: "https://fixture.example.test" } } };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => JSON.stringify(saved) } });
  try {
    const preferences = loadPreferences();
    assert.equal(preferences.foldDefaultStop, "topic");
    assert.deepEqual(preferences.foldAutoRefold, { [note]: route });
    saved.foldDefaultStop = "invalid";
    saved.payloadBaseUrl = "https://fixture.example.test/other/v1";
    const changed = loadPreferences();
    assert.equal(changed.foldDefaultStop, "key");
    assert.deepEqual(changed.foldAutoRefold, {});
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("every saved preference round-trips through its own check; invalid values and unreadable stores keep defaults", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window"); let saved = "{}";
  Object.defineProperty(globalThis, "window", { configurable: true, value: { desktop: { loadPreferences: () => saved } } });
  try {
    saved = JSON.stringify({ backgroundOpacity: 140, backgroundBlur: -4, backgroundPosition: "top", backgroundSize: "repeat",
      imageAutoUpload: true, imageUploader: "http://127.0.0.1:1/upload", imageFolder: "pictures", pdfHeader: "H", pdfFooter: "F",
      payloadModernLimit: true, grammarUrl: "http://127.0.0.1:8081/v2", grammarOrigin: "http://127.0.0.1:8081", pdfPaper: "letter",
      smartPunctuation: "es", level: "simple", focusScope: "sentence", pdfMargin: 500, readingSpeed: 10, fontSize: 99, tabSize: 4, documentFont: "pt-serif", interfaceFont: "open-sans" });
    let preferences = loadPreferences();
    assert.deepEqual([preferences.backgroundOpacity, preferences.backgroundBlur, preferences.backgroundPosition, preferences.backgroundSize], [100, 0, "top", "repeat"]);
    assert.deepEqual([preferences.imageAutoUpload, preferences.imageUploader, preferences.imageFolder, preferences.pdfHeader, preferences.pdfFooter], [true, "http://127.0.0.1:1/upload", "pictures", "H", "F"]);
    assert.deepEqual([preferences.payloadModernLimit, preferences.grammarUrl, preferences.grammarOrigin, preferences.pdfPaper], [true, "http://127.0.0.1:8081/v2", "http://127.0.0.1:8081", "letter"]);
    assert.deepEqual([preferences.smartPunctuation, preferences.focusScope, preferences.pdfMargin, preferences.readingSpeed, preferences.fontSize, preferences.tabSize], ["es", "sentence", 100, 50, 28, 4]);
    assert.deepEqual([preferences.documentFont, preferences.interfaceFont, preferences.headingFont], ["pt-serif", "open-sans", "theme"]);
    saved = JSON.stringify({ backgroundOpacity: "18", backgroundPosition: "middle", backgroundSize: "fill", imageFolder: "x".repeat(501), pdfPaper: "a3",
      smartPunctuation: "fr", focusScope: "word", tabSize: 3, grammarUrl: 7, payloadModernLimit: "yes", documentFont: "missing-font" });
    preferences = loadPreferences();
    for (const key of ["backgroundOpacity", "backgroundPosition", "backgroundSize", "imageFolder", "pdfPaper", "smartPunctuation", "focusScope", "tabSize", "payloadModernLimit", "documentFont"])
      assert.deepEqual(preferences[key], defaultPreferences[key], key);
    assert.equal(preferences.grammarUrl, undefined);
    saved = "{not json";
    assert.deepEqual(loadPreferences(), defaultPreferences);
  } finally { if (descriptor) Object.defineProperty(globalThis, "window", descriptor); else Reflect.deleteProperty(globalThis, "window"); }
});

test("a stored Simple / Student / Research choice is dropped: no level loads, every control shows, and the next save forgets it", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window"); let saved = "{}";
  Object.defineProperty(globalThis, "window", { configurable: true, value: { desktop: { loadPreferences: () => saved } } });
  try {
    for (const level of ["simple", "student", "research"]) {
      saved = JSON.stringify({ level, fontSize: 20 });
      const { preferences, retired } = readPreferences();
      assert.equal(Object.hasOwn(preferences, "level"), false, level);
      assert.equal(preferences.fontSize, 20, level);
      assert.equal(retired, true, level);
      assert.deepEqual(loadPreferences(), preferences, level);
      assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(preferences)), "level"), false, `${level}: the saved form drops it`);
    }
    saved = JSON.stringify({ fontSize: 20 });
    assert.equal(readPreferences().retired, false);
    saved = "{not json";
    assert.deepEqual(readPreferences(), { preferences: defaultPreferences, retired: false });
  } finally { if (descriptor) Object.defineProperty(globalThis, "window", descriptor); else Reflect.deleteProperty(globalThis, "window"); }
});
