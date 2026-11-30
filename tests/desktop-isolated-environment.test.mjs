import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isolatedEnvironment } from "./desktop-window.mjs";

// The user-specific base directories of the XDG Base Directory specification.
const baseDirectories = ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"];

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

test("an isolated desktop launch keeps every XDG base directory inside its own data directory",
  { skip: process.platform !== "linux" && "XDG base directories only steer a Linux launch" }, async t => {
    const data = await mkdtemp(path.join(os.tmpdir(), "omarkie-isolated-env-"));
    t.after(() => rm(data, { recursive: true, force: true }));
    const profiles = [
      {},
      { XDG_CACHE_HOME: "/home/someone/.cache", XDG_DATA_HOME: "/home/someone/.local/share", XDG_CONFIG_HOME: "/home/someone/.config" },
    ];
    for (const profile of profiles) {
      const environment = await isolatedEnvironment({ HOME: "/home/someone", OMARKIE_DATA_DIR: data, ...profile });
      for (const key of baseDirectories) {
        assert.equal(typeof environment[key], "string", `${key} is set for the launched app`);
        assert.ok(inside(data, environment[key]), `${key}=${environment[key]} stays inside ${data}`);
      }
    }
  });
