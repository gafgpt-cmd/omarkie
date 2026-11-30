import assert from "node:assert/strict";
import { test, after } from "node:test";
import { readFileSync, realpathSync } from "node:fs";
import { registerHooks, createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { createElement, act, createRef } from "react";
import { JSDOM } from "jsdom";
import { parse } from "@babel/parser";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const vendor = realpathSync(`${root}node_modules/@excalidraw/excalidraw`);
const widgetUrl = new URL("../src/excalidraw-widgets.tsx", import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./i18n.ts" && context.parentURL?.startsWith(widgetUrl.href)) return next(new URL(`./i18n.ts${new URL(context.parentURL).search}`, context.parentURL).href, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith(widgetUrl.href)) return next(url, context);
    return { format: "module", shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX }, fileName: fileURLToPath(new URL(url)) }).outputText };
  },
});
after(() => hook.deregister());
async function widgets(language) {
  const previous = process.env.OMARKIE_LANGUAGE;
  process.env.OMARKIE_LANGUAGE = language;
  try { return await import(`${widgetUrl.href}?language=${language}`); }
  finally { if (previous === undefined) delete process.env.OMARKIE_LANGUAGE; else process.env.OMARKIE_LANGUAGE = previous; }
}
const key = property => property.key?.name ?? property.key?.value;
const property = (node, name) => node?.properties?.find(item => item.type === "ObjectProperty" && key(item) === name);
function walk(node, visit, ancestors = []) {
  if (!node || typeof node !== "object" || typeof node.type !== "string") return;
  visit(node, ancestors);
  ancestors.push(node);
  for (const name in node) {
    if (["loc", "start", "end", "comments", "tokens", "extra"].includes(name)) continue;
    const value = node[name];
    if (Array.isArray(value)) { for (const child of value) walk(child, visit, ancestors); }
    else if (value && typeof value === "object") walk(value, visit, ancestors);
  }
  ancestors.pop();
}
function contracts(code, ast) {
  const callbacks = [], styles = [];
  walk(ast, node => {
    if (node.type !== "ObjectProperty") return;
    if (/^on[A-Z]/.test(key(node) ?? "")) callbacks.push(code.slice(node.value.start, node.value.end));
    if (key(node) === "style" || key(node) === "className") styles.push(code.slice(node.value.start, node.value.end));
  });
  return { callbacks, styles };
}
async function plugin() {
  const config = (await import("../vite.config.ts")).default;
  const adapter = config.plugins.flat(Infinity).find(value => value?.name === "omarkie-excalidraw-es");
  assert.equal(typeof adapter?.transform, "function", "The actual build must adapt the confirmed native controls");
  await adapter.buildStart();
  return adapter;
}

for (const mode of ["prod", "dev"]) test(`actual ${mode} build output gives native widgets usable names without changing callbacks or styling`, async () => {
  const adapter = await plugin(), filename = `${vendor}/dist/${mode}/index.js`;
  const original = readFileSync(filename, "utf8"), output = adapter.transform(original, filename)?.code;
  assert.ok(output);
  const before = parse(original, { sourceType: "module", attachComment: false }), after = parse(output, { sourceType: "module", attachComment: false });
  assert.deepEqual(contracts(output, after), contracts(original, before), "Preserve all native event handlers, styles and classes");
  const { nativeWidgetT } = await widgets("es");
  const translate = "__omarkieNativeWidgetT", nativeButton = "__omarkieNativeFontButton", dialogLabel = "__omarkieNativeDialogLabel";
  const found = { color: 0, font: 0, menu: 0, shade: 0, placeholder: 0, trigger: 0, popup: 0, colorPopup: 0, fontPopup: 0 };
  walk(after, (node, ancestors) => {
    if (node.type !== "ObjectExpression") return;
    const parent = ancestors.at(-1), tag = parent?.type === "CallExpression" && parent.arguments[1] === node ? parent.arguments[0] : undefined;
    const classes = property(node, "className")?.value, aria = property(node, "aria-label")?.value;
    const value = expression => runInNewContext(output.slice(expression.start, expression.end), { [translate]: nativeWidgetT });
    if (classes?.type === "StringLiteral" && classes.value === "color-picker-container") {
      assert.equal(aria?.type, "Identifier");
      assert.equal(runInNewContext(output.slice(aria.start, aria.end), { [aria.name]: "Trazo original" }), "Trazo original");
      found.color++;
    }
    if (classes?.type === "StringLiteral" && classes.value === "FontPicker__container") { assert.notEqual(value(aria), "Font picker"); assert.ok(value(aria)); found.font++; }
    if (classes?.type === "StringLiteral" && classes.value === "main-menu-trigger") { assert.equal(value(aria), "Menú del tablero Canvas"); found.menu++; }
    if (aria?.type === "CallExpression" && aria.callee.name === translate && aria.arguments[0].value === "Shade {{number}}") {
      const ordinal = aria.arguments[1];
      for (const index of [0, 4]) {
        const label = runInNewContext(output.slice(aria.start, aria.end), { [translate]: nativeWidgetT, [ordinal.left.name]: index });
        assert.notEqual(label, "Shade"); assert.notEqual(label, `Shade ${index + 1}`); assert.ok(label.includes(String(index + 1)));
      }
      found.shade++;
    }
    if (classes?.type === "StringLiteral" && classes.value.endsWith("--no-focus-visible")) { assert.equal(tag.value, "span"); assert.equal(property(node, "type"), undefined); assert.equal(property(node, "tabIndex"), undefined); found.placeholder++; }
    if (tag?.type === "Identifier" && tag.name === nativeButton) {
      const triggerProps = ancestors.at(-3), trigger = ancestors.at(-4), layoutProps = ancestors.at(-6), layout = ancestors.at(-7);
      const asChild = property(triggerProps, "asChild").value;
      assert.equal(runInNewContext(output.slice(asChild.start, asChild.end)), true);
      assert.equal(trigger.arguments[0].property.name, "Trigger");
      assert.equal(layout.arguments[0].value, "div");
      assert.equal(property(layoutProps, "children").value, trigger);
      assert.equal(layoutProps.properties.length, 1, "Layout wrapper does not receive button/ARIA semantics");
      found.trigger++;
    }
    if (aria?.type === "Identifier" && aria.name === dialogLabel) { assert.equal(tag.property.name, "Content"); found.popup++; }
    if (property(node, "container") && aria) {
      if (classes?.type === "StringLiteral" && classes.value === "properties-content") { assert.notEqual(value(aria), "Font picker"); found.fontPopup++; }
      else if (!classes && aria.type === "Identifier") { assert.equal(runInNewContext(output.slice(aria.start, aria.end), { [aria.name]: "Fond du dessin" }), "Fond du dessin"); found.colorPopup++; }
    }
  });
  assert.deepEqual(found, { color: 1, font: 1, menu: 1, shade: 1, placeholder: 1, trigger: 1, popup: 1, colorPopup: 1, fontPopup: 1 });
  assert.equal(readFileSync(filename, "utf8"), original, "The installed vendor file remains untouched");
  const authored = JSON.stringify({ elements: [{ type: "text", text: "Shade" }], title: "Font picker", className: "color-picker-container" });
  assert.equal(adapter.transform(authored, `${root}notes/drawing.excalidraw.json`), null, "Never interpret drawing/user text as widget code");
});

test("native widget catalog labels localize supported languages and keep unsupported Catalan native controls English", async () => {
  for (const language of ["en", "es", "ro", "zh", "ca"]) {
    const { nativeWidgetT } = await widgets(language);
    for (const key of ["Font picker", "Canvas board menu"]) { const value = nativeWidgetT(key); assert.ok(value); if (["en", "ca"].includes(language)) assert.equal(value, key); else assert.notEqual(value, key); }
    const shade = nativeWidgetT("Shade {{number}}", 5);
    assert.ok(shade.includes("5")); assert.ok(!shade.includes("{{"));
    if (["en", "ca"].includes(language)) assert.equal(shade, "Shade 5"); else assert.notEqual(shade, "Shade 5");
  }
});

test("native font trigger forwards real Radix attributes, ref and composed events to a single native button", async t => {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", { url: "https://board.test/", pretendToBeVisual: true });
  const previous = new Map();
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })) { previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); }
  const { createRoot } = await import("react-dom/client");
  const requireVendor = createRequire(`${vendor}/package.json`);
  const { Root, Trigger } = (await import(pathToFileURL(requireVendor.resolve("@radix-ui/react-popover")).href)).default;
  const { NativeFontPickerButton } = await widgets("es");
  const rendered = createRoot(document.querySelector("main")), ref = createRef(), changes = [], clicks = [];
  t.after(async () => { await act(async () => rendered.unmount()); dom.window.close(); for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } });
  await act(async () => rendered.render(createElement(Root, { onOpenChange: value => changes.push(value) }, createElement("div", null, createElement(Trigger, { asChild: true }, createElement(NativeFontPickerButton, { ref, icon: createElement("svg", { "aria-hidden": true }), title: "Selector de fuentes", testId: "font-family-show-fonts", className: "properties-trigger", standalone: true, active: true, onClick: () => clicks.push("clicked") }))))));
  const button = document.querySelector("button");
  assert.equal(document.querySelectorAll("button").length, 1); assert.equal(ref.current, button);
  assert.equal(button.getAttribute("aria-haspopup"), "dialog"); assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.ok(button.getAttribute("aria-controls")); assert.equal(button.getAttribute("data-testid"), "font-family-show-fonts");
  assert.ok(button.classList.contains("active")); assert.ok(button.classList.contains("standalone"));
  assert.equal(document.querySelector("div[aria-haspopup],div[type=button]"), null);
  await act(async () => button.click());
  assert.deepEqual(clicks, ["clicked"]); assert.deepEqual(changes, [true]); assert.equal(button.getAttribute("aria-expanded"), "true");
});

test("pinned widget adapter fails closed on missing or ambiguous controls and unexpected upstream shapes", async () => {
  const adapter = await plugin(), filename = `${vendor}/dist/prod/index.js`, code = readFileSync(filename, "utf8");
  for (const changed of [code.replace('"FontPicker__container"', '"ChangedFontPicker"'), code + '\nconst extra = {"aria-label":"Shade"};', code.replace('"aria-label":"Shade"', '"aria-label":"Already fixed"')]) assert.throws(() => adapter.transform(changed, filename), /Unsupported Excalidraw 0\.18\.1 widget shape/);
});
