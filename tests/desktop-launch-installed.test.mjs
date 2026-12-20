import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { installedLaunch } from "./desktop-launch.mjs";

// Intent: release acceptance drives the desktop suites through the real UI of the installed package
// (an Arch package's launcher on Arch's own Electron), not only this checkout.
const root = path.resolve("/work/omarkie");
const screenshots = process.platform === "linux" ? ["--enable-features=CDPScreenshotNewSurface"] : [];
const env = { DISPLAY: ":99" };

test("an installed launcher replaces Electron and the checkout path the suite passes", () => {
  const launched = installedLaunch({ args: [root, "--ozone-platform=x11"], env, timeout: 30000 }, { OMARKIE_EXECUTABLE: "/usr/bin/omarkie" }, root);
  assert.deepEqual(launched, { args: ["--ozone-platform=x11", ...screenshots], env, timeout: 30000, executablePath: "/usr/bin/omarkie" });
});

test("a checkout passed as '.' goes too, and OMARKIE_APP names the installed app for a bare Electron", () => {
  const launched = installedLaunch({ args: [".", "--ozone-platform=x11"] }, { OMARKIE_EXECUTABLE: "/usr/lib/electron44/electron", OMARKIE_APP: "/usr/lib/omarkie/app.asar" }, root);
  assert.equal(launched.executablePath, "/usr/lib/electron44/electron");
  assert.deepEqual(launched.args, ["/usr/lib/omarkie/app.asar", "--ozone-platform=x11", ...screenshots]);
});

test("OMARKIE_NO_SANDBOX=1 adds --no-sandbox once", () => {
  const launched = installedLaunch({ args: [root, "--no-sandbox"] }, { OMARKIE_EXECUTABLE: "/usr/bin/omarkie", OMARKIE_NO_SANDBOX: "1" }, root);
  assert.deepEqual(launched.args, ["--no-sandbox", ...screenshots]);
  assert.deepEqual(installedLaunch({ args: [root] }, { OMARKIE_EXECUTABLE: "/usr/bin/omarkie", OMARKIE_NO_SANDBOX: "1" }, root).args, [...screenshots, "--no-sandbox"]);
});

test("a file the suite opens stays; only the checkout itself is the app", () => {
  const note = path.join(root, "tests/fixtures/note.md");
  assert.deepEqual(installedLaunch({ args: [root, note] }, { OMARKIE_EXECUTABLE: "/usr/bin/omarkie" }, root).args, [note, ...screenshots]);
});

test("a suite that names its executable, or a run without OMARKIE_EXECUTABLE, launches as written", () => {
  const own = { executablePath: "/opt/electron/electron", args: [root] };
  assert.equal(installedLaunch(own, { OMARKIE_EXECUTABLE: "/usr/bin/omarkie" }, root), own);
  const checkout = { args: [root, "--ozone-platform=headless"] };
  assert.equal(installedLaunch(checkout, {}, root), checkout);
});
