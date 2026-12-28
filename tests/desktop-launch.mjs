import path from "node:path";
import { _electron } from "playwright/test";

// One launch path for every desktop suite. A suite that launches the app through it fails when the app reports an
// error nobody asserted on: a page error, a console.error line, a gone renderer or child process, or an unhandled
// rejection / uncaught exception that the main process wrote to its log. The failure is thrown by app.close(), which
// every suite reaches in its cleanup, so a suite cannot pass while the app was logging one.
//
// A suite that provokes an error on purpose lists it with a reason:
//   launch({ ..., silentErrors: { allow: [{ pattern: /expected message/, reason: "the suite asserts the failure path" }] } })
// `allow` matches the text of page errors, console.error lines and main-log lines. A process that goes away on
// purpose lists its reason under `allowGone`. An allow entry without a reason is rejected.

// Main-process log lines the app writes for errors it could not show in place (electron/crash-log.mjs, app:renderer-error).
const mainLogMarkers = /Omarkie (?:renderer error|unhandled rejection|uncaught exception)/;
// Written by quitWait in electron/main.mjs.
const quitWaitLine = /^Omarkie quit wait (began|ended): (.+)$/;

// Console errors the app itself cannot avoid. Each entry carries the reason it is reviewed and allowed.
const reviewedConsoleErrors = [
  { pattern: /gvt1\.com\/edgedl\/chrome\/dict\/[\w-]+\.bdic[\s\S]*Content Security Policy|Content Security Policy[\s\S]*gvt1\.com\/edgedl\/chrome\/dict/, reason: "a checkout without the bundled dictionaries (npm run dictionaries not run) makes Chromium ask its servers for one; the page policy refuses the request, and packaged builds ship the dictionaries" },
];

function checkedAllow(entries = [], label) {
  for (const entry of entries) {
    if (!(entry?.pattern instanceof RegExp) || typeof entry.reason !== "string" || entry.reason.trim() === "") throw new TypeError(`${label}: each entry needs a pattern (RegExp) and a reason`);
  }
  return entries;
}

// OMARKIE_EXECUTABLE runs a suite that launches this checkout against an installed build instead, such as a release
// package's launcher: it stands for the Electron binary, the checkout path the suite passes as the app goes (or becomes
// OMARKIE_APP), and OMARKIE_NO_SANDBOX=1 adds --no-sandbox where the sandbox cannot start. A suite that already names
// its own executablePath keeps it. On Linux the screenshot surface flag goes in too: Playwright injects it only for a
// checkout launch, and packaged screenshots hang without it (packagedScreenshotArguments in desktop-window.mjs).
export function installedLaunch(options, env = process.env, root = process.cwd()) {
  const executable = env.OMARKIE_EXECUTABLE?.trim();
  if (!executable || options.executablePath) return options;
  const checkout = path.resolve(root);
  const args = (options.args ?? []).filter(arg => arg.startsWith("-") || path.resolve(root, arg) !== checkout);
  const extra = [
    ...(process.platform === "linux" && !args.some(arg => arg.includes("CDPScreenshotNewSurface")) ? ["--enable-features=CDPScreenshotNewSurface"] : []),
    ...(env.OMARKIE_NO_SANDBOX === "1" && !args.includes("--no-sandbox") ? ["--no-sandbox"] : []),
  ];
  return { ...options, executablePath: executable, args: [...(env.OMARKIE_APP ? [env.OMARKIE_APP] : []), ...args, ...extra] };
}

export async function launchDesktop(options) {
  const { silentErrors = {}, ...launchOptions } = installedLaunch(options ?? {});
  const { allow, allowGone } = silentErrors;
  const allowed = [...reviewedConsoleErrors, ...checkedAllow(allow, "silentErrors.allow")];
  const goneAllowed = checkedAllow(allowGone, "silentErrors.allowGone");
  const application = await _electron.launch({ ...launchOptions, env: { ...(launchOptions.env ?? process.env), OMARKIE_TEST_QUIT_WAITS: "1" } });
  const failures = [];
  let closing = false;
  const record = (source, text) => {
    if (closing) return;
    const message = String(text);
    if (allowed.some(entry => entry.pattern.test(message))) return;
    failures.push(`${source}: ${message.length > 600 ? `${message.slice(0, 600)}…` : message}`);
  };
  const watched = new WeakSet();
  const watch = page => {
    if (watched.has(page)) return;
    watched.add(page);
    page.on("pageerror", error => record("page error", error.stack || error.message));
    page.on("console", message => { if (message.type() === "error") record("console.error", `${message.text()} (${message.location().url})`); });
    page.on("crash", () => record("renderer crashed", page.url()));
  };
  application.on("window", watch);
  for (const page of application.windows()) watch(page);
  // Chunks split lines anywhere, so keep the unfinished tail until its newline comes.
  let tail = "";
  const quitWaits = new Map();
  application.process().stderr?.on("data", chunk => {
    const lines = (tail + chunk).split("\n");
    tail = lines.pop();
    for (const line of lines) {
      if (mainLogMarkers.test(line)) record("main log", line);
      const wait = quitWaitLine.exec(line.trimEnd());
      if (wait) quitWaits.set(wait[2], wait[1]);
    }
  });
  await application.evaluate(({ app }) => {
    globalThis.__omarkieGone = [];
    // "clean-exit" is a process that ended on its own after its work; everything else is a crash, kill or launch failure.
    app.on("render-process-gone", (_event, contents, details) => { if (details.reason !== "clean-exit") globalThis.__omarkieGone.push(`render process gone (${details.reason}, exit ${details.exitCode}) ${contents.getURL()}`); });
    app.on("child-process-gone", (_event, details) => { if (details.reason !== "clean-exit") globalThis.__omarkieGone.push(`${details.type} process gone (${details.reason}, exit ${details.exitCode})`); });
  });

  const close = application.close.bind(application);
  async function drain() {
    const gone = await application.evaluate(() => globalThis.__omarkieGone?.splice(0) ?? []).catch(() => []);
    for (const entry of gone) if (!goneAllowed.some(item => item.pattern.test(entry))) failures.push(entry);
  }
  application.silentErrors = { failures, drain };
  application.close = async (...rest) => {
    const slow = setTimeout(() => {
      const named = state => [...quitWaits].filter(([, value]) => value === state).map(([name]) => name).join(", ") || "none";
      console.warn(`app.close() still waits 10 s later; quit waits that never ended: ${named("began")}; ended: ${named("ended")}`);
    }, 10_000);
    try {
      if (!closing) await drain();
      closing = true;
      await close(...rest);
    } finally { clearTimeout(slow); }
    if (failures.length) {
      const reported = failures.splice(0);
      throw new Error(`The app reported ${reported.length} unhandled error${reported.length === 1 ? "" : "s"} during the run:\n${reported.map(line => `  - ${line}`).join("\n")}`);
    }
  };
  return application;
}

// Suites keep their `electron.launch(...)` call sites: this stands where Playwright's `_electron` was imported.
export const desktopElectron = { launch: launchDesktop };
