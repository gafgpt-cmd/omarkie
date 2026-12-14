import { execFile } from "node:child_process";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const keys = ["accent", "selection", "muted", "background", "dark_background", "lighter_background", "foreground", "dark_foreground", "bright_foreground", "red", "yellow", "orange", "green", "cyan", "blue", "magenta"];

export function omarchyRoot(env = process.env) {
  return path.join(env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "omarchy", "current");
}

// colors.toml is flat `key = "#rrggbb"`; anything else is ignored so a hostile file cannot inject CSS.
export function parseOmarchyColors(text) {
  const colors = {};
  let mode = "dark";
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z_]+)\s*=\s*"([^"]*)"\s*$/.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    if (key === "mode" && (value === "dark" || value === "light")) mode = value;
    else if (keys.includes(key) && /^#[0-9a-f]{6}$/i.test(value)) colors[key] = value.toLowerCase();
  }
  return ["background", "foreground", "accent"].every(key => colors[key]) ? { mode, colors } : null;
}

function monospaceFamily() {
  return new Promise(resolve => execFile("fc-match", ["monospace", "-f", "%{family}"], { timeout: 2000 }, (error, stdout) => {
    const family = error ? "" : stdout.split(",")[0].trim();
    resolve(/^[\w .+-]{1,64}$/.test(family) ? family : null);
  }));
}

// Hyprland window look: border colours, gap and corner sizes. Lua (`local active_border_color = "#7aa2f7"`,
// a gradient table, `gaps_in = 5`) or the older conf (`col.active_border = rgba(33ccffee) 45deg`).
// Only hex digits and small integers leave this function, so the CSS built from it cannot be injected.
const colourOf = text => {
  const match = /(?:#|rgba?\(\s*|0x)([0-9a-f]{8}|[0-9a-f]{6})\b/i.exec(text);
  if (!match) return undefined;
  const hex = match[1].toLowerCase();
  // 0xAARRGGBB puts alpha first; rgba() and # put it last.
  return hex.length === 8 && /0x/i.test(match[0]) ? `#${hex.slice(2)}${hex.slice(0, 2)}` : `#${hex}`;
};
export function parseHyprLook(text) {
  const look = {};
  const code = text.split(/\r?\n/).map(line => line.replace(/--.*$|#(?![0-9a-f]{6})[^"]*$/i, "")).join("\n");
  for (const [name, field] of [["active", "active_border"], ["inactive", "inactive_border"]]) {
    for (const match of code.matchAll(new RegExp(`(?:col\\.)?\\b${field}(?:_color)?\\s*=\\s*(\\{[^}]*\\}|"[^"]*"|[^\\n,}]+)`, "g"))) {
      const colour = colourOf(match[1]);
      if (colour) { look[name] = colour; break; }
    }
  }
  for (const [name, field] of [["rounding", "rounding"], ["gapsIn", "gaps_in"], ["gapsOut", "gaps_out"], ["border", "border_size"]]) {
    const match = new RegExp(`\\b${field}\\s*=\\s*(\\d{1,3})\\b`).exec(code);
    if (match) look[name] = Math.min(64, Number(match[1]));
  }
  return look;
}
const readText = file => readFile(file, "utf8").catch(() => "");
export async function readOmarchyLook(root = omarchyRoot(), env = process.env) {
  const base = env.OMARCHY_PATH || "/usr/share/omarchy", config = env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  // Hyprland's own order: Omarchy defaults, then the theme, then the user's looknfeel overrides.
  const files = [path.join(base, "default", "hypr", "looknfeel.lua"), path.join(base, "default", "hypr", "looknfeel.conf"),
    path.join(root, "theme", "hyprland.lua"), path.join(root, "theme", "hyprland.conf"),
    path.join(config, "hypr", "looknfeel.lua"), path.join(config, "hypr", "looknfeel.conf")];
  const looks = await Promise.all(files.map(async file => parseHyprLook(await readText(file))));
  return Object.assign({}, ...looks);
}

export async function readOmarchyTheme(root = omarchyRoot()) {
  let text;
  try { text = await readFile(path.join(root, "theme", "colors.toml"), "utf8"); }
  catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return null; throw error; }
  const palette = parseOmarchyColors(text);
  return palette && { ...palette, font: await monospaceFamily(), look: await readOmarchyLook(root) };
}

export function fontconfigRoot(env = process.env) {
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "fontconfig");
}

// omarchy-theme-set swaps the whole theme directory, then rewrites theme.name; omarchy-font-set rewrites fonts.conf.
export function watchOmarchyTheme(onChange, root = omarchyRoot(), fonts = fontconfigRoot()) {
  let timer;
  const watchers = [[root, ["theme", "theme.name"]], [fonts, ["fonts.conf"]]].flatMap(([folder, names]) => {
    try {
      const watcher = watch(folder, (_, name) => {
        if (!names.includes(name)) return;
        clearTimeout(timer);
        timer = setTimeout(onChange, 250);
      });
      watcher.on("error", () => watcher.close());
      return [watcher];
    } catch { return []; }
  });
  return () => { clearTimeout(timer); for (const watcher of watchers) watcher.close(); };
}
