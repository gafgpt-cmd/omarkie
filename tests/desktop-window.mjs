import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, open, readdir, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundledPlugins } from "../src/plugins/catalog.ts";

// Playwright's app.close() resolves on the Electron process's "close" event: every stdio pipe at EOF, not the exit.
// Chromium's zygote, GPU, utility and renderer helpers inherit those pipes and the process group Playwright spawns
// Electron in. A helper still running after the main process exits holds the pipes open and close() never returns:
// the suite prints PASS, then hangs until the CI job timeout. Once the main process is gone its helpers serve nothing:
// name them, end the group, and let close() finish.
export async function closeElectron(application, grace = 10_000) {
  let main;
  // Playwright throws here once its connection to the app is gone; nothing is left to close.
  try { main = application.process(); } catch { return; }
  let closed = false, timer;
  const closing = application.close().finally(() => { closed = true; });
  if (main.exitCode === null && main.signalCode === null) await Promise.race([closing, once(main, "exit")]);
  if (!closed) await Promise.race([closing, new Promise(resolve => { timer = setTimeout(resolve, grace); })]);
  clearTimeout(timer);
  if (!closed && process.platform !== "win32") {
    console.warn(`closeElectron: Electron exited, its helpers still held its output ${grace} ms later; ending them: ${processGroup(main.pid).join(", ")}`);
    try { process.kill(-main.pid, "SIGKILL"); } catch { /* the group emptied meanwhile */ }
  }
  await closing;
}

function processGroup(group) {
  const members = [];
  let pids = [];
  try { pids = readdirSync("/proc").filter(name => /^\d+$/.test(name)); } catch { /* no /proc */ }
  for (const pid of pids) {
    try {
      if (Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[2]) !== group) continue;
      const type = /--type=([\w-]+)/.exec(readFileSync(`/proc/${pid}/cmdline`, "utf8"))?.[1];
      members.push(`${pid} ${type ?? readFileSync(`/proc/${pid}/comm`, "utf8").trim()}`);
    } catch { /* exited while listed */ }
  }
  return members;
}

export const headlessArguments = process.platform === "linux" ? [
  `--ozone-platform=${process.env.OMARKIE_TEST_DISPLAY ? "x11" : "headless"}`,
  ...(process.env.OMARKIE_VISUAL_CONTAINER === "1" ? ["--no-sandbox"] : []),
] : [];

// Playwright injects CDPScreenshotNewSurface through its electron loader only when launching the repository app; packaged-payload launches via executablePath miss it, so pass it explicitly there. As a plain command-line argument on repository launches it broke menu-desktop under headless ozone (the second menu-bar group never expanded), so repository launches rely on Playwright's injection instead. The packaged-payload screenshot hang reproduced locally without it; with it ime-desktop passes unchanged against the packaged payload and captures the evidence screenshot. The tagged-run ime-desktop timeout was stuck at 'waiting for fonts to load', so the mechanism connecting this flag to that stall is unproven.
export const packagedScreenshotArguments = process.platform === "linux" ? [...headlessArguments, "--enable-features=CDPScreenshotNewSurface"] : headlessArguments;
// A fresh profile turns every bundled plugin on. Suites start from a stored all-off profile so each proves its own feature;
// suites about the fresh-profile default pass { pluginDefaults: true }. A profile the suite already wrote stays.
const pluginsOff = JSON.stringify(Object.fromEntries(bundledPlugins.filter(plugin => !plugin.renderer).map(plugin => [plugin.id, { enabled: false }])));
export async function seedPluginsOff(directory) {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "plugin-preferences.json"), pluginsOff, { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
}
const fontconfigFile = fileURLToPath(new URL("./fontconfig/fonts.conf", import.meta.url));
// The app starts with its left column closed. Suites drive that column, so their profile remembers it open; suites about the
// first start pass { filesClosed: true }.
const filesOpen = JSON.stringify({ sequence: 1, values: { "omarkie-files-column": "shown" } });
export async function seedFilesOpen(directory) {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "settings.json"), filesOpen, { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
}
export async function isolatedEnvironment(environment, { pluginDefaults = false, filesClosed = false } = {}) {
  if (!filesClosed && environment.OMARKIE_DATA_DIR) await seedFilesOpen(environment.OMARKIE_DATA_DIR);
  if (!pluginDefaults && environment.OMARKIE_DATA_DIR) await seedPluginsOff(environment.OMARKIE_DATA_DIR);
  if (process.platform !== "linux") return environment;
  const directory = environment.OMARKIE_DATA_DIR;
  const runtime = path.join(directory, "runtime");
  await mkdir(runtime, { recursive: true, mode: 0o700 });
  const display = environment.OMARKIE_TEST_DISPLAY;
  // The app keeps its glass index under the cache base directory, so that one is isolated like the others.
  // The GPU driver's shader cache is content-addressed and stays where it was, so a launch does not recompile it.
  const sharedCache = environment.XDG_CACHE_HOME || path.join(environment.HOME || homedir(), ".cache");
  const isolated = { MESA_SHADER_CACHE_DIR: sharedCache, ...environment, OMARKIE_TEST_HIDDEN: environment.OMARKIE_TEST_HIDDEN ?? (display ? "0" : "1"), XDG_RUNTIME_DIR: runtime, XDG_CONFIG_HOME: path.join(directory, "config"), XDG_STATE_HOME: path.join(directory, "state"), XDG_DATA_HOME: path.join(directory, "share"), XDG_CACHE_HOME: path.join(directory, "cache") };
  // mise shims for converter tools refuse to run when their trust store moves with the isolated XDG dirs, so keep mise on the real user dirs.
  const home = environment.HOME || homedir();
  // Read the user's XDG dirs from the real process env: callers already redirect XDG_* in `environment` to the isolated launch dirs.
  const userDirs = { config: process.env.XDG_CONFIG_HOME || path.join(home, ".config"), state: process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), data: process.env.XDG_DATA_HOME || path.join(home, ".local", "share") };
  Object.assign(isolated, { MISE_CONFIG_DIR: environment.MISE_CONFIG_DIR ?? path.join(userDirs.config, "mise"), MISE_STATE_DIR: environment.MISE_STATE_DIR ?? path.join(userDirs.state, "mise"), MISE_DATA_DIR: environment.MISE_DATA_DIR ?? path.join(userDirs.data, "mise") });
  // A desktop session's GDK_SCALE=2 makes Chromium draw at 2x on X11, so shots stop matching baselines captured at 1x.
  for (const key of ["DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "XAUTHORITY", "GDK_SCALE", "GDK_DPI_SCALE"]) delete isolated[key];
  // Omarchy themes name JetBrainsMono Nerd Font first and its machines install it; CI falls back to the unhinted bundled JetBrains Mono.
  // The repo fontconfig hides the Nerd Font so both hosts rasterize the same family.
  isolated.FONTCONFIG_FILE ??= fontconfigFile;
  if (display) {
    isolated.DISPLAY = display;
    if (environment.XAUTHORITY) isolated.XAUTHORITY = environment.XAUTHORITY;
  }
  return isolated;
}

// The app uses some programs it finds on PATH, so a launch expecting "none here" sees PATH with those shadowed out.
export async function withoutPrograms(environment, programs) {
  const folders = [];
  for (const [index, folder] of (environment.PATH ?? "").split(path.delimiter).filter(Boolean).entries()) {
    const names = await readdir(folder).catch(() => []);
    if (!names.some(name => programs.includes(name))) { folders.push(folder); continue; }
    const shadow = path.join(environment.OMARKIE_DATA_DIR, "path", `${programs[0]}-${index}`);
    await mkdir(shadow, { recursive: true });
    await Promise.all(names.filter(name => !programs.includes(name)).map(name => symlink(path.join(folder, name), path.join(shadow, name)).catch(error => { if (error.code !== "EEXIST") throw error; })));
    folders.push(shadow);
  }
  return { ...environment, PATH: folders.join(path.delimiter) };
}

export async function withoutSystemVoice(environment) {
  const isolated = await withoutPrograms(environment, ["spd-say", "espeak-ng", "espeak"]);
  const { offlineVoice } = await import("../electron/tts.mjs");
  assert.equal(await offlineVoice(isolated.PATH), "", "a system voice is still on PATH");
  return isolated;
}

// Without a window manager (Xvfb, nested X) Chromium sizes new windows to their minimum, which collapses the sidebar.
export async function fullSize(application, page) {
  // Tiling compositors (Hyprland) resize the window after it first maps and ignore setBounds.
  const shell = page.locator(".app-shell"); await shell.waitFor();
  if (await page.evaluate(() => innerWidth > 760)) return;
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1380, height: 960 }));
  await page.reload(); await shell.waitFor();
  if (await shell.evaluate(element => element.classList.contains("sidebar-hidden"))) await page.getByRole("button", { name: "切换侧栏", exact: true }).click();
}

export { menuCommand } from "./menu-command.mjs";

// Press G only when the saved glass state is off.  Checking .glass-layer.count() is racy after a
// restart: the async glassState read may not have landed yet, so a G press could toggle glass off.
export async function openGlassFromSaved(page) {
  if (!await page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible === true)) {
    await page.keyboard.press("g");
  }
}

// Screenshot graders shrink both pictures to 320 px wide, which hides a 2x render. Compare the stored pixel size first.
async function pngSize(file) {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(24);
    await handle.read(header, 0, 24, 0);
    assert.equal(header.toString("latin1", 1, 4), "PNG", `${file} is not a PNG`);
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  } finally { await handle.close(); }
}
export async function assertSameRawSize(shot, baseline, name) {
  const [fresh, expected] = await Promise.all([pngSize(shot), pngSize(baseline)]);
  assert.deepEqual(fresh, expected, `${name}: raw picture size differs from the baseline (a 2x render?)`);
}
