import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { parseHyprLook, parseOmarchyColors, readOmarchyLook, readOmarchyTheme } from "../electron/omarchy.mjs";
import { omarchyTheme, toggledTheme } from "../src/omarchyTheme.ts";

test("Omarchy colors parse only flat hex values", () => {
  const palette = parseOmarchyColors('mode = "light"\naccent = "#205EA6"\nbackground = "#fffcf0"\nforeground = "#100f0f"\nred = "red;}body{x"\nblue = "#12345"\n# cyan = "#000000"\n');
  assert.deepEqual(palette, { mode: "light", colors: { accent: "#205ea6", background: "#fffcf0", foreground: "#100f0f" } });
  assert.equal(parseOmarchyColors('accent = "#7aa2f7"\n'), null);
});

test("Omarchy theme reads the current palette and tolerates a missing install", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-omarchy-"));
  try {
    assert.equal(await readOmarchyTheme(root), null);
    await mkdir(path.join(root, "theme"));
    await writeFile(path.join(root, "theme", "colors.toml"), 'accent = "#7aa2f7"\nbackground = "#1a1b26"\nforeground = "#a9b1d6"\n', "utf8");
    const theme = await readOmarchyTheme(root);
    assert.equal(theme.mode, "dark");
    assert.equal(theme.colors.accent, "#7aa2f7");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Omarchy theme follows palette mode and toggles within the family", () => {
  const light = omarchyTheme({ mode: "light", font: "Iosevka", colors: { background: "#ffffff", foreground: "#000000", accent: "#6e6e6e" } });
  assert.equal(light.dark, false);
  assert.match(light.css, /color-scheme:light/);
  assert.match(light.css, /--chrome-font:"Iosevka"/);
  assert.match(light.css, /--paper:#ffffff/);
  const noOrange = omarchyTheme({ mode: "light", font: null, colors: { background: "#ffffff", foreground: "#000000", accent: "#6e6e6e", yellow: "#4a4a4a" } });
  assert.match(noOrange.css, /\.hljs-literal\{color:#4a4a4a\}/);
  assert.equal(toggledTheme("omarchy"), "omarchy-light");
  assert.equal(toggledTheme("omarchy", false), "omarchy-dark");
  assert.equal(toggledTheme("omarchy-light"), "omarchy-dark");
  assert.equal(toggledTheme("omarchy-rose-pine"), "omarchy-rose-pine-dawn");
  assert.equal(toggledTheme("omarchy-rose-pine-dawn"), "omarchy-rose-pine");
  assert.equal(toggledTheme("light"), "dark");
  // A second press returns to the theme that was left, even outside the family's own pair.
  assert.equal(toggledTheme("omarchy-light", true, { from: "omarchy", to: "omarchy-light" }), "omarchy");
  assert.equal(toggledTheme("dark", true, { from: "omarchy", to: "omarchy-light" }), "light");
});

test("Hyprland look parses Lua and conf borders, gaps and corners, and only lets hex and small numbers out", () => {
  assert.deepEqual(parseHyprLook('local active_border_color = "#7aa2f7"\nlocal inactive_border_color = "rgba(595959aa)"\n-- gaps_in = 40\n'),
    { active: "#7aa2f7", inactive: "#595959aa" });
  assert.deepEqual(parseHyprLook("general {\n  gaps_in = 3\n  border_size = 1\n  col.active_border = rgba(33ccffee) rgba(00ff99ee) 45deg\n}\ndecoration {\n  rounding = 900\n}\n"),
    { active: "#33ccffee", gapsIn: 3, border: 1, rounding: 64 });
  assert.deepEqual(parseHyprLook('col.active_border = 0xee33ccff\nactive_border_color = "red;}body{x"\n'), { active: "#33ccffee" });
});

test("Hyprland look layers Omarchy defaults, then the theme, then the user's looknfeel", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-hypr-"));
  try {
    const base = path.join(root, "omarchy"), config = path.join(root, "config"), current = path.join(root, "current");
    await mkdir(path.join(base, "default", "hypr"), { recursive: true });
    await mkdir(path.join(config, "hypr"), { recursive: true });
    await mkdir(path.join(current, "theme"), { recursive: true });
    await writeFile(path.join(base, "default", "hypr", "looknfeel.lua"), "gaps_in = 5\ngaps_out = 10\nborder_size = 2\nactive_border_color = { colors = { \"rgba(33ccffee)\" } }\n", "utf8");
    await writeFile(path.join(current, "theme", "hyprland.lua"), 'local active_border_color = "#7aa2f7"\n', "utf8");
    await writeFile(path.join(config, "hypr", "looknfeel.lua"), "rounding = 8\n", "utf8");
    assert.deepEqual(await readOmarchyLook(current, { OMARCHY_PATH: base, XDG_CONFIG_HOME: config }),
      { gapsIn: 5, gapsOut: 10, border: 2, active: "#7aa2f7", rounding: 8 });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Omarchy look paints the active ring and corners; no look keeps the plain theme", () => {
  const colors = { background: "#1a1b26", foreground: "#a9b1d6", accent: "#7aa2f7" };
  const plain = omarchyTheme({ mode: "dark", font: null, colors });
  assert.doesNotMatch(plain.css, /--wm-active/);
  assert.match(plain.css, /border-radius:0px!important/);
  const looked = omarchyTheme({ mode: "dark", font: null, colors, look: { active: "#ff0000", inactive: "#333333", rounding: 6, gapsIn: 4, border: 3 } });
  assert.match(looked.css, /--wm-active:#ff0000/);
  assert.match(looked.css, /outline:3px solid #ff0000!important/);
  assert.match(looked.css, /border-radius:6px!important/);
});
