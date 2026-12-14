import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Every <button> (and role=button/tab/menuitem/switch) needs a name a pointer can read: visible text, or a
// tooltip (title, aria-label, data-tip). The shared tooltip (src/tooltip.ts) shows aria-label on hover.
const root = fileURLToPath(new URL("..", import.meta.url));
const named = new Set(["title", "aria-label", "data-tip", "aria-labelledby"]);
const controlRoles = new Set(["button", "tab", "menuitem", "switch"]);

async function sources(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "demo") out.push(...await sources(full)); }
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

// Text a reader sees: JSX text, or any expression that is not itself a bare element (an icon).
function hasText(children) {
  return children.some(child => {
    if (ts.isJsxText(child)) return child.text.trim().length > 0;
    if (ts.isJsxExpression(child)) return !!child.expression && !ts.isJsxElement(child.expression) && !ts.isJsxSelfClosingElement(child.expression);
    if (ts.isJsxElement(child)) return hasText([...child.children]);
    if (ts.isJsxFragment(child)) return hasText([...child.children]);
    return false;
  });
}

function namelessButtons(text, file = "x.tsx") {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = node => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
    const props = opening?.attributes.properties ?? [];
    const role = props.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(source) === "role")?.initializer?.getText(source).replace(/^["']|["']$/g, "");
    if (opening && (opening.tagName.getText(source) === "button" || controlRoles.has(role))) {
      const spread = props.some(ts.isJsxSpreadAttribute);
      const hasName = props.some(prop => ts.isJsxAttribute(prop) && named.has(prop.name.getText(source)));
      const text = ts.isJsxElement(node) && hasText([...node.children]);
      if (!spread && !hasName && !text) found.push(source.getLineAndCharacterOfPosition(opening.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("the scan sees an icon-only button and accepts a named one", () => {
  assert.deepEqual(namelessButtons(`const a = <button onClick={go}><X size={12} /></button>;`), [1]);
  assert.deepEqual(namelessButtons(`const a = <button aria-label="Close"><X /></button>;`), []);
  assert.deepEqual(namelessButtons(`const a = <button>{t("Save")}</button>;`), []);
  assert.deepEqual(namelessButtons(`const a = <button><span>Fuse</span></button>;`), []);
  assert.deepEqual(namelessButtons(`const a = <button data-tip="Gather"><Y /></button>;`), []);
  assert.deepEqual(namelessButtons(`const a = <span role="button" onClick={go}><Y /></span>;`), [1]);
});

test("tooltip ratchet at zero: no control without text or tooltip", async () => {
  const nameless = [];
  for (const file of await sources(path.join(root, "src"))) {
    const lines = namelessButtons(await readFile(file, "utf8"), file);
    if (lines.length) nameless.push(`${path.relative(root, file).split(path.sep).join("/")}:${lines.join(",")}`);
  }
  assert.deepEqual(nameless, [], "a control with no visible text needs title, aria-label or data-tip");
});
