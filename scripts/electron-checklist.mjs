#!/usr/bin/env node
// Electron security checklist (electronjs.org/docs/latest/tutorial/security) asserted on the real code:
// every window keeps sandbox, context isolation and no Node; every window denies new windows and blocks navigation;
// every ipcMain handler checks the sending frame; the app's pages carry a strict CSP; a permission handler exists.
// `--fuses <electron binary>` reads the binary's fuse wire and compares it with electron-checklist.json, where each
// fuse state carries its reason. `self-test` proves each check catches a planted violation.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { FuseState, FuseV1Options, getCurrentFuseWire } from "@electron/fuses";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = JSON.parse(readFileSync(new URL("./electron-checklist.json", import.meta.url), "utf8"));
const windowClasses = new Set(["BrowserWindow", "BrowserView", "WebContentsView"]);
const required = { sandbox: true, contextIsolation: true, nodeIntegration: false };
const forbidden = { nodeIntegrationInSubFrames: true, nodeIntegrationInWorker: true, webSecurity: false, allowRunningInsecureContent: true,
  experimentalFeatures: true, webviewTag: true, enableBlinkFeatures: undefined };
const ipcMethods = new Set(["handle", "handleOnce", "on", "once"]);
const unsafeScript = ["'unsafe-inline'", "'unsafe-eval'", "*", "data:", "http:", "https:", "blob:"];

function walk(node, visit, parents = []) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parents);
  const next = [...parents, node];
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) for (const item of value) walk(item, visit, next);
    else if (value && typeof value === "object") walk(value, visit, next);
  }
}
const name = node => node?.type === "Identifier" ? node.name : node?.type === "StringLiteral" ? node.value : null;
const property = (object, key) => object?.type === "ObjectExpression" ? object.properties.find(item => item.type === "ObjectProperty" && name(item.key) === key) : undefined;
const literal = node => node?.type === "BooleanLiteral" || node?.type === "StringLiteral" || node?.type === "NumericLiteral" ? node.value : Symbol("not a literal");
const member = (node, key) => node?.type === "MemberExpression" && name(node.property) === key ? node.object : null;
const isFunction = node => /Function|ArrowFunction/.test(node.type);

// Violations in one JavaScript source.
function checkSource(file, code) {
  const problems = [], counts = { windows: 0, ipc: 0, permissionHandler: false };
  const ast = parse(code, { sourceType: "unambiguous", errorRecovery: false });
  const at = node => `${file}:${node.loc.start.line}`;
  walk(ast.program, (node, parents) => {
    if (node.type === "NewExpression" && windowClasses.has(name(node.callee))) {
      counts.windows++;
      const preferences = property(node.arguments[0], "webPreferences")?.value;
      if (preferences?.type !== "ObjectExpression") { problems.push(`${at(node)} window: webPreferences must be an inline object`); return; }
      for (const [key, value] of Object.entries(required))
        if (literal(property(preferences, key)?.value) !== value) problems.push(`${at(node)} window: webPreferences.${key} must be ${value}`);
      for (const [key, value] of Object.entries(forbidden)) {
        const entry = property(preferences, key);
        if (entry && (value === undefined || literal(entry.value) !== !value)) problems.push(`${at(node)} window: webPreferences.${key} is not allowed`);
      }
      const parent = parents.at(-1);
      const variable = parent?.type === "VariableDeclarator" ? name(parent.id) : parent?.type === "AssignmentExpression" ? name(parent.left) : null;
      if (!variable) { problems.push(`${at(node)} window: assign it to a variable so its handlers can be checked`); return; }
      const scope = parents.findLast(isFunction) ?? ast.program;
      let opens = false, navigates = false;
      walk(scope, call => {
        if (call.type !== "CallExpression") return;
        const target = member(call.callee, "setWindowOpenHandler") ?? member(call.callee, "on");
        if (name(member(target, "webContents")) !== variable && name(target) !== variable) return;
        if (name(call.callee.property) === "setWindowOpenHandler") opens = true;
        else if (name(call.arguments[0]) === "will-navigate") navigates = true;
      });
      if (!opens) problems.push(`${at(node)} window ${variable}: webContents.setWindowOpenHandler is missing`);
      if (!navigates) problems.push(`${at(node)} window ${variable}: webContents.on("will-navigate") is missing`);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && name(node.callee.object) === "ipcMain" && ipcMethods.has(name(node.callee.property))) {
      counts.ipc++;
      const handler = node.arguments.at(-1);
      if (!handler || !isFunction(handler) || !code.slice(handler.start, handler.end).includes(".senderFrame"))
        problems.push(`${at(node)} ipc ${name(node.arguments[0]) ?? "channel"}: the handler must check event.senderFrame`);
    }
    if (node.type === "CallExpression" && name(node.callee.property) === "setPermissionRequestHandler") counts.permissionHandler = true;
  });
  return { problems, counts };
}

// Violations in one page's Content-Security-Policy meta tag.
function checkPage(file, html) {
  const tag = /<meta\s[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/is.exec(html)?.[0];
  const match = tag && /\scontent=(?:"([^"]*)"|'([^']*)')/is.exec(tag);
  if (!match) return [`${file} csp: no Content-Security-Policy meta tag`];
  const directives = new Map((match[1] ?? match[2]).split(";").map(part => part.trim().split(/\s+/)).filter(([key]) => key).map(([key, ...values]) => [key, values]));
  const problems = [];
  if (!directives.has("default-src")) problems.push(`${file} csp: default-src is missing`);
  const scripts = directives.get("script-src") ?? directives.get("default-src") ?? [];
  for (const value of scripts) if (unsafeScript.includes(value)) problems.push(`${file} csp: script-src allows ${value}`);
  const objects = directives.get("object-src") ?? directives.get("default-src") ?? [];
  if (objects.join(" ") !== "'none'") problems.push(`${file} csp: object-src must be 'none'`);
  return problems;
}

// Differences between a binary's fuse wire and the justified states in electron-checklist.json.
function checkFuses(wire, expected = config.fuses) {
  const problems = [];
  for (const [index, state] of Object.entries(wire)) {
    if (index === "version") continue;
    const fuse = FuseV1Options[index] ?? `fuse ${index}`, entry = expected[fuse];
    const actual = state === FuseState.ENABLE ? "enable" : state === FuseState.DISABLE ? "disable" : "removed";
    if (!entry) problems.push(`fuse ${fuse}: ${actual}, with no justified state in electron-checklist.json`);
    else if (entry.state !== actual) problems.push(`fuse ${fuse}: ${actual}, expected ${entry.state} (${entry.reason})`);
  }
  for (const fuse of Object.keys(expected)) if (!Object.keys(wire).some(index => FuseV1Options[index] === fuse))
    problems.push(`fuse ${fuse}: listed in electron-checklist.json but absent from the binary`);
  return problems;
}

function sources() {
  return readdirSync(path.join(root, "electron")).filter(file => /\.[cm]?js$/.test(file)).map(file => `electron/${file}`).sort();
}

function selfTest() {
  const window = (preferences, extra = "") => `const view = new BrowserWindow({ webPreferences: { ${preferences} } });\n${extra}`;
  const handled = `view.webContents.setWindowOpenHandler(() => ({ action: "deny" })); view.webContents.on("will-navigate", e => e.preventDefault());`;
  assert.deepEqual(checkSource("a.mjs", window("sandbox: true, contextIsolation: true, nodeIntegration: false", handled)).problems, []);
  assert.match(checkSource("a.mjs", window("sandbox: false, contextIsolation: true, nodeIntegration: false", handled)).problems.join(), /sandbox must be true/);
  assert.match(checkSource("a.mjs", window("sandbox: true, contextIsolation: true", handled)).problems.join(), /nodeIntegration must be false/);
  assert.match(checkSource("a.mjs", window("sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: false", handled)).problems.join(), /webSecurity is not allowed/);
  assert.match(checkSource("a.mjs", window("sandbox: true, contextIsolation: true, nodeIntegration: false")).problems.join(), /setWindowOpenHandler is missing.*will-navigate/s);
  assert.match(checkSource("a.mjs", `ipcMain.handle("x", event => event.sender === win);`).problems.join(), /ipc x: the handler must check event.senderFrame/);
  assert.deepEqual(checkSource("a.mjs", `ipcMain.on("x", event => { if (event.senderFrame !== main) return; });`).problems, []);
  assert.deepEqual(checkPage("p.html", `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; object-src 'none'">`), []);
  assert.match(checkPage("p.html", `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval'; object-src 'none'">`).join(), /allows 'unsafe-eval'/);
  assert.match(checkPage("p.html", `<html></html>`).join(), /no Content-Security-Policy/);
  const wire = { version: "1", 0: FuseState.ENABLE, 1: FuseState.DISABLE };
  assert.deepEqual(checkFuses(wire, { RunAsNode: { state: "enable" }, EnableCookieEncryption: { state: "disable" } }), []);
  assert.match(checkFuses(wire, { RunAsNode: { state: "disable", reason: "r" }, EnableCookieEncryption: { state: "disable" } }).join(), /RunAsNode: enable, expected disable/);
  assert.match(checkFuses(wire, { RunAsNode: { state: "enable" } }).join(), /EnableCookieEncryption: disable, with no justified state/);
  console.log("electron checklist self-test passed");
}

async function main() {
  const [command, binary] = process.argv.slice(2);
  if (command === "self-test") return selfTest();
  for (const [fuse, entry] of Object.entries(config.fuses))
    assert.ok(["enable", "disable"].includes(entry.state) && typeof entry.reason === "string" && entry.reason.length > 20, `electron-checklist.json: fuse ${fuse} needs a state and a reason`);
  if (command === "--fuses") {
    assert.ok(binary, "usage: electron-checklist.mjs --fuses <electron binary>");
    const problems = checkFuses(await getCurrentFuseWire(binary));
    if (problems.length) { console.error(`FAIL electron fuses (${binary}):\n  ${problems.join("\n  ")}`); process.exit(1); }
    console.log(`PASS electron fuses: ${Object.keys(config.fuses).length} fuse(s) match their justified states`);
    return;
  }
  assert.ok(command === undefined, "usage: electron-checklist.mjs [self-test | --fuses <electron binary>]");
  const problems = [], total = { windows: 0, ipc: 0, permissionHandler: false };
  for (const file of sources()) {
    const result = checkSource(file, readFileSync(path.join(root, file), "utf8"));
    problems.push(...result.problems);
    total.windows += result.counts.windows; total.ipc += result.counts.ipc; total.permissionHandler ||= result.counts.permissionHandler;
  }
  if (!total.permissionHandler) problems.push("electron: no session.setPermissionRequestHandler");
  for (const page of config.pages) problems.push(...checkPage(page, readFileSync(path.join(root, page), "utf8")));
  if (problems.length) { console.error(`FAIL electron checklist:\n  ${problems.join("\n  ")}`); process.exit(1); }
  console.log(`PASS electron checklist: ${total.windows} window(s), ${total.ipc} ipc handler(s), ${config.pages.length} page(s); fuses are checked on the installed app`);
}

await main();
