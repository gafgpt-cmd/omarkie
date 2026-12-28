// What the monkey (tests/monkey-desktop.mjs) runs the app inside: a scratch home and vault, a PATH with no agent CLI
// and no rclone, a main process whose dialogs, shell and network calls are stubbed, a page where no SKIP control acts,
// page watchers that turn errors into problems, the step recorder that writes the step list a failure saves,
// and the close that ends each trial's app.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectInstalledAgents, TUTOR_AGENT_CATALOG } from "../electron/tutor-agents.mjs";
import { closeElectron, isolatedEnvironment } from "./desktop-window.mjs";
import { withoutCommands } from "./path-shadow.mjs";

const roots = [];
process.once("exit", () => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

export const ORACLE = "# Oracle\n\nIntro with **bold**, *italic* and `code`.\n\n- first item\n- second item\n  - nested item\n\n1. one\n2. two\n\n| Term | Meaning |\n| --- | --- |\n| lever | force trade |\n\n> A quote line.\n\nLast paragraph.\n";
const notes = {
  "alpha.md": "# Alpha\n\nSpaced retrieval improves retention across three study weeks.\n\n- [ ] First task\n- [x] Done task\n\n> A quote with **bold** and *italic*.\n\nSee [[beta]].\n",
  "beta.md": "# Beta\n\n| Term | Meaning |\n| --- | --- |\n| lever | force trade |\n\n```js\nconst x = 1;\n```\n\n## Section\n\nText under a section.\n",
  "gamma.md": `# Gamma\n\n${Array.from({ length: 60 }, (_, index) => `Line ${index + 1} of a long note to scroll through.`).join("\n\n")}\n`,
  "delta.md": "# Delta\n\n1. One\n2. Two\n   - Nested\n\nInline `code`, $x^2$ math and a [link](https://example.com).\n",
};

export async function freshHome() {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-monkey-"));
  roots.push(home);
  const vault = path.join(home, "vault");
  await mkdir(vault);
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(vault, name);
    await writeFile(file, content, "utf8");
    documents.push({ id: name.replace(".md", ""), path: file, name, content, savedContent: content, diskHash: "0".repeat(64), lineEnding: "\n" });
  }
  const oracle = path.join(vault, "oracle.md");
  await writeFile(oracle, ORACLE, "utf8");
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: documents[0].id, folder: vault, documents }), "utf8");
  // HOME points into the scratch dir so the Tutor finds no local agent CLI to start; the PATH keeps none either,
  // but keeps every other program, since GTK and the converters run tools from the same folders.
  // rclone goes too: Connect a Google account has it open the login in a real browser, past the shell stub.
  const isolated = await isolatedEnvironment({ ...process.env, HOME: home, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0",
    OMARKIE_TUTOR_STUB: "Monkey tutor reply." });
  delete isolated.OMARKIE_DEV_URL; delete isolated.ELECTRON_RUN_AS_NODE; delete isolated.npm_config_prefix; delete isolated.NPM_CONFIG_PREFIX;
  const env = await withoutCommands(isolated, [...TUTOR_AGENT_CATALOG.map(agent => agent.command), "rclone"], home);
  const left = await detectInstalledAgents({ env });
  if (left.length) throw new Error(`monkey: agent CLIs still reachable: ${left.map(agent => agent.path).join(", ")}`);
  return { env, oracle };
}

// Quitting, closing and printing controls, by how their name starts: the lifecycle and export suites own them.
// Every UI language is listed, since the monkey can switch language in Preferences.
export const SKIP = new RegExp(`^(${["quit|close window|new window|print|exit", "退出|关闭窗口|新建窗口|打印", "salir|cerrar ventana|nueva ventana|imprimir",
  "sortir|tancar la finestra|obrir una finestra nova|imprimeix", "ieși|închide fereastra|fereastră nouă|tipărește"].join("|")})`, "i");
// Runs in the page. Space, Enter and a click at any point all reach a control as a click. Quick Open is the exception:
// Enter in its search field runs the option aria-activedescendant names, with no click, so Enter is read on its own.
function blockSkipped(skip) {
  const block = event => {
    if (event.type === "keydown" && event.key !== "Enter" || !(event.target instanceof Element)) return;
    const active = event.type === "keydown" && document.getElementById(event.target.getAttribute("aria-activedescendant") ?? "");
    const node = active || event.target.closest("button, a[href], summary, [role^=menuitem], [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=option]");
    const name = (node?.getAttribute("aria-label") || node?.textContent || node?.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    if (new RegExp(skip, "i").test(name)) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  addEventListener("click", block, true);
  addEventListener("keydown", block, true);
}

// No control SKIP names acts in the first window; dialogs answer cancel, shell, trash and relaunch calls do nothing,
// remote requests fail; uncaught main errors and gone renderers are recorded for the checks.
export async function stubMain(app) {
  // The init script covers reloads (a language switch is one); the page already loaded needs the direct call.
  const page = await app.firstWindow();
  await page.addInitScript(blockSkipped, SKIP.source);
  await page.evaluate(blockSkipped, SKIP.source);
  await app.evaluate(({ app, dialog, shell, session, net }) => {
    const errors = globalThis.monkeyMainErrors = [];
    const cancel = name => (...args) => {
      const options = args.find(arg => arg && typeof arg === "object" && !arg.webContents) ?? {};
      if (name.startsWith("showMessageBox")) {
        const response = options.cancelId ?? Math.max(0, (options.buttons?.length ?? 1) - 1);
        return name.endsWith("Sync") ? response : Promise.resolve({ response, checkboxChecked: false });
      }
      return name.endsWith("Sync") ? undefined : Promise.resolve({ canceled: true, filePaths: [], filePath: undefined });
    };
    for (const name of ["showOpenDialog", "showOpenDialogSync", "showSaveDialog", "showSaveDialogSync", "showMessageBox", "showMessageBoxSync"]) dialog[name] = cancel(name);
    dialog.showErrorBox = (title, content) => { errors.push(`showErrorBox: ${title}: ${content}`); };
    shell.openExternal = async () => {}; shell.openPath = async () => ""; shell.showItemInFolder = () => {}; shell.trashItem = async () => {};
    app.relaunch = () => {};
    process.on("uncaughtException", error => errors.push(`main uncaughtException: ${error?.stack ?? error}`));
    process.on("unhandledRejection", error => errors.push(`main unhandledRejection: ${error?.stack ?? error}`));
    app.on("render-process-gone", (_, __, details) => errors.push(`render-process-gone: ${details.reason}`));
    app.on("child-process-gone", (_, details) => { if (details.type === "GPU" && details.reason !== "clean-exit") errors.push(`gpu-process-gone: ${details.reason}`); });
    const local = url => !/^(https?|wss?):/.test(url) || /^(https?|wss?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);
    const guard = fetch => (input, init) => local(String(input?.url ?? input)) ? fetch(input, init) : Promise.reject(new TypeError("monkey: network blocked"));
    globalThis.fetch = guard(globalThis.fetch.bind(globalThis)); net.fetch = guard(net.fetch.bind(net));
    session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => callback({ cancel: !local(details.url) }));
  });
}

// Chromium logs a console error for each remote request stubMain's network block cancels: the stub's line, not the app's.
// The monkey's watch and the launcher's error check (desktop-launch.mjs, silentErrors.allow) both pass it over.
export const blockedRequests = { pattern: /ERR_BLOCKED_BY_CLIENT/, reason: "the monkey's network block cancels every remote request, and Chromium logs each cancel" };

// The monkey watches its first window and every window the app opens; the first may be reported both ways.
const watched = new WeakSet();
export function watch(page, problems) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on("pageerror", error => problems.push(`renderer uncaught: ${error.stack ?? error.message}`));
  page.on("console", message => { if (message.type() === "error" && !blockedRequests.pattern.test(message.text())) problems.push(`console.error: ${message.text()}`); });
  page.on("crash", () => problems.push("renderer crashed"));
  page.on("dialog", dialog => dialog.dismiss().catch(() => {}));
  // A file input's chooser is Chromium's, not Electron's dialog module, so stubMain never sees it; a listener here keeps
  // Chromium from opening the native one. The answer is cancel, the way Chromium reports Esc: a bubbling cancel event.
  page.on("filechooser", chooser => chooser.element().dispatchEvent("cancel", { bubbles: true }).catch(() => {}));
}

// The timer is cleared once the race settles: a pending one would keep Node alive for up to its full wait after the last step.
export const within = (promise, ms, what) => {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not answer in ${ms} ms`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

// Ends a trial's app without throwing: a throw from a trial's cleanup replaces its problems and step list.
// The process is read before closing: once Electron has exited, Playwright's app.process() throws
// "Cannot read properties of undefined (reading '_object')".
// The launcher's close fails when the app reported an error during the run, one "  - " line per error; each becomes a problem.
// A close still pending after `wait` (an app that will not quit) is killed, and that kill is no problem of its own.
export async function closeTrial(app, problems, wait = 15_000) {
  let main;
  try { main = app.process(); } catch { return; }
  const closed = closeElectron(app).then(() => null, error => error);
  const failure = await within(closed, wait, "closing").catch(() => {
    main.kill("SIGKILL");
    return within(closed, wait, "closing").catch(() => null);
  });
  if (!failure) return;
  const reported = failure.message.split("\n").filter(line => line.startsWith("  - ")).map(line => `app reported: ${line.slice(4)}`);
  problems.push(...(reported.length ? reported : [`closing failed: ${failure.message}`]));
}

// act(label, run) plays one step: its action, then every check by name. The log gets one line per step, the line the
// action returns or, when the action fails, its label. A check failing after the action ran names itself, not the step:
// the step's line already says what ran, and a crash issue is titled by its first problem.
// Every check runs even after one fails, so main process errors still reach the problems when the renderer hangs.
export function stepRecorder({ page, log, problems, checks }) {
  return async (label, run) => {
    let line;
    try { line = await within(run(), 30_000, label); }
    catch (error) {
      log.push(`${log.length + 1}: ${label}`);
      problems.push(page.isClosed() ? "main window closed" : `${label} failed: ${error.message}`);
      return;
    }
    log.push(`${log.length + 1}: ${line}`);
    for (const [name, check] of Object.entries(checks)) {
      try { await check(); }
      catch (error) { problems.push(page.isClosed() ? "main window closed" : `${name} check failed: ${error.message}`); }
    }
  };
}
