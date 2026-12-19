import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { installCrashLogging } from "../electron/crash-log.mjs";

// Intent: the main process logs unhandled errors and keeps crash dumps local (no-silent-error step 1).
function install() {
  const started = [], lines = [], app = new EventEmitter(), processEvents = new EventEmitter();
  installCrashLogging({ app, crashReporter: { start: options => started.push(options) }, processEvents, log: line => lines.push(line) });
  return { started, lines, app, processEvents };
}

test("crash dumps stay local", () => {
  assert.equal(install().started[0].uploadToServer, false);
});

test("an unhandled rejection and an uncaught exception reach the main log with their stack", () => {
  const { lines, processEvents } = install();
  processEvents.emit("unhandledRejection", new Error("lost promise"));
  processEvents.emit("uncaughtException", new TypeError("thrown"));
  processEvents.emit("unhandledRejection", "plain reason");
  assert.match(lines[0], /^Omarkie unhandled rejection: Error: lost promise\n\s+at /);
  assert.match(lines[1], /^Omarkie uncaught exception: TypeError: thrown\n\s+at /);
  assert.equal(lines[2], "Omarkie unhandled rejection: plain reason");
});

test("a crashed process is logged and a clean exit is not", () => {
  const { lines, app } = install();
  app.emit("render-process-gone", {}, { getURL: () => "file:///app/index.html" }, { reason: "crashed", exitCode: 139 });
  app.emit("child-process-gone", {}, { type: "GPU", reason: "launch-failed", exitCode: 1 });
  app.emit("child-process-gone", {}, { type: "Utility", reason: "clean-exit", exitCode: 0 });
  assert.deepEqual(lines, ["Omarkie render process gone (crashed, exit 139): file:///app/index.html", "Omarkie GPU process gone (launch-failed, exit 1)"]);
});

// Intent: all desktop suites launch the app through the shared helper, so none can skip the error watch.
test("no desktop suite launches Electron around the shared helper", async () => {
  const direct = [];
  for (const name of await readdir(new URL(".", import.meta.url))) {
    if (!/\.mjs$/.test(name) || name === "desktop-launch.mjs" || name === "bench-ui.mjs" || name === "coverage-hooks.mjs") continue;
    const source = await readFile(new URL(name, import.meta.url), "utf8");
    if (/import\s*\{[^}]*\b_electron\b[^}]*\}\s*from\s*["']playwright(?:\/test)?["']/.test(source)) direct.push(name);
  }
  assert.deepEqual(direct, []);
});
