import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { GitSync } from "../electron/git-sync.mjs";
import { gitHttpServer } from "./git-http.mjs";

// The Sync dialog on the desktop: a failed git sync replaces the old success line, and the Google Drive
// panel drives rclone found on PATH. A stand-in rclone answers the setup calls and reports Drive offline;
// when a real rclone 1.66+ is installed, the same panel then joins the folder with a local stand-in for Drive.
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const tokenStub = { readToken: async () => null, hasToken: async () => false, keychain: () => ({ available: true, backend: "os", secure: true }) };
const realRclone = process.platform === "linux" ? (process.env.PATH ?? "").split(path.delimiter).map(dir => path.join(dir, "rclone")).find(file => {
  try { accessSync(file, constants.X_OK); } catch { return false; }
  const version = execFileSync(file, ["version"], { encoding: "utf8" }).match(/v(\d+)\.(\d+)/);
  return !!version && (Number(version[1]) > 1 || Number(version[2]) >= 66);
}) : undefined;
if (process.platform !== "linux") { console.log("SKIP: the stand-in rclone is a shell script"); process.exit(0); }
if (!realRclone && process.env.OMARKIE_REQUIRE_RCLONE === "1") throw new Error("OMARKIE_REQUIRE_RCLONE=1 but no rclone 1.66 or newer on PATH");

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-drive-sync-"));
const vault = path.join(home, "vault"), appData = path.join(home, "appdata"), drive = path.join(home, "drive"), bin = path.join(home, "bin");
const online = path.join(home, "online"), calls = path.join(home, "calls.log");
const source = "# Plan\n\nPack the charts.\n";
await mkdir(vault, { recursive: true });
await mkdir(drive);
await mkdir(bin);
await writeFile(path.join(vault, "Plan.md"), source);
await writeFile(path.join(home, "rclone.conf"), "");
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
await writeFile(path.join(bin, "rclone"), `#!/bin/sh
echo "$1" >> ${quote(calls)}
case "$1" in
  version) echo "rclone v1.70.0"; exit 0 ;;
  listremotes) echo "gdrive: drive"; exit 0 ;;
esac
if [ -e ${quote(online)} ]; then exec ${quote(realRclone ?? "false")} "$@"; fi
echo "2026/01/01 00:00:00 ERROR : dial tcp: lookup www.googleapis.com: no such host" >&2
exit 1
`);
await chmod(path.join(bin, "rclone"), 0o755);

git(home, "init", "--bare", path.join(home, "remote.git"));
git(path.join(home, "remote.git"), "config", "http.receivepack", "true");
git(path.join(home, "remote.git"), "symbolic-ref", "HEAD", "refs/heads/main");
git(vault, "init", "-b", "main");
git(vault, "config", "user.name", "Test");
git(vault, "config", "user.email", "test@example.com");
const server = await gitHttpServer(home);
git(vault, "remote", "add", "origin", `${server.url}/remote.git`);
const seed = new GitSync({ root: vault, appData, tokenStore: tokenStub });
await seed.setRemote(`${server.url}/remote.git`, "main");

const record = { id: "plan", path: path.join(vault, "Plan.md"), name: "Plan.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({
  ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
  RCLONE_CONFIG: path.join(home, "rclone.conf"), RCLONE_CONFIG_GDRIVE_TYPE: "alias", RCLONE_CONFIG_GDRIVE_REMOTE: drive,
  // The Sync dialog opens before the folder does: its one status request must wait for the folder, not fail.
  OMARKIE_TEST_GLASS_DELAY_MS: "3000",
});
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 30_000 });
let serverOpen = true;
try {
  const page = await app.firstWindow();
  const errors = [], network = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/^(https?|wss?):/.test(request.url())) network.push(request.url()); });
  await expect(page.locator(".document-editor:not([hidden]) .rich-document").getByRole("heading", { name: "Plan", exact: true })).toBeVisible();
  await page.locator('[data-testid="sync-button"]').click();
  const dialog = page.getByRole("dialog", { name: "Sync", exact: true });
  await expect(dialog).toBeVisible();

  // Git: a failure after a success must not leave "Last sync: Pushed local changes." on screen.
  const gitLast = dialog.getByTestId("sync-status").locator(".sync-last");
  const syncNow = dialog.getByTestId("sync-now");
  await expect(syncNow).toBeEnabled({ timeout: 20_000 });
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "ok", { timeout: 30_000 });

  // The same note changes on another device and here: it is settled in the compare dialog, then sync completes.
  const other = path.join(home, "other");
  git(home, "clone", path.join(home, "remote.git"), other);
  await writeFile(path.join(other, "Plan.md"), "# Plan\n\nPack the stethoscope.\n");
  git(other, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-am", "other device");
  git(other, "push", "origin", "HEAD:main");
  await writeFile(path.join(vault, "Plan.md"), "# Plan\n\nPack the gloves.\n");
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "conflict", { timeout: 30_000 });
  // The copy removed by hand is not a choice: Compare brings it back.
  const copy = (await readdir(vault)).find(name => name.includes(".omarkie-conflict-"));
  await rename(path.join(vault, copy), path.join(home, "removed-by-hand.md"));
  await dialog.getByRole("button", { name: "Compare versions of Plan.md" }).click();
  const compare = page.getByRole("dialog", { name: "Compare versions", exact: true });
  await expect(compare).toContainText("From the other device");
  await expect(compare).toContainText("Pack the stethoscope.");
  await expect(compare).toContainText("Pack the gloves.");
  await compare.getByRole("button", { name: "Use other version" }).click();
  await expect(compare).toBeHidden();
  assert.equal(await readFile(path.join(vault, "Plan.md"), "utf8"), "# Plan\n\nPack the stethoscope.\n");
  await page.locator('[data-testid="sync-button"]').click();
  await expect(dialog).toContainText("Chosen. Choose Sync now to finish.");
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "ok", { timeout: 30_000 });
  assert.equal(git(path.join(home, "remote.git"), "show", "main:Plan.md"), "# Plan\n\nPack the stethoscope.\n");

  // "Keep this note" leaves the note as it was, so only the recorded choice lets the next sync send it.
  git(other, "pull", "-q");
  await writeFile(path.join(other, "Plan.md"), "# Plan\n\nPack the torch.\n");
  git(other, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-am", "other device again");
  git(other, "push", "-q", "origin", "HEAD:main");
  await writeFile(path.join(vault, "Plan.md"), "# Plan\n\nPack the pens.\n");
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "conflict", { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Compare versions of Plan.md" }).click();
  await expect(compare).toContainText("Pack the torch.");
  await compare.getByRole("button", { name: "Keep this note" }).click();
  await expect(compare).toBeHidden();
  await page.locator('[data-testid="sync-button"]').click();
  await expect(dialog).toContainText("Chosen. Choose Sync now to finish.");
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "ok", { timeout: 30_000 });
  assert.equal(git(path.join(home, "remote.git"), "show", "main:Plan.md"), "# Plan\n\nPack the pens.\n");

  await writeFile(path.join(vault, "Plan.md"), `${source}\nBook the room.\n`);
  await server.close();
  serverOpen = false;
  await syncNow.click();
  await expect(gitLast).toHaveAttribute("data-state", "error", { timeout: 30_000 });
  await expect(gitLast).toContainText("Last sync failed:");

  // Drive: rclone on PATH lists the account; the folder defaults under Omarkie/; offline keeps the work local.
  const panel = dialog.getByTestId("drive-sync");
  await expect(panel.getByRole("combobox", { name: "Google account" })).toHaveValue("gdrive");
  await expect(panel.getByRole("textbox", { name: "Drive folder" })).toHaveValue("Omarkie/vault");
  await panel.getByRole("textbox", { name: "Drive folder" }).fill("Notes");
  const first = panel.getByTestId("drive-sync-now");
  await expect(first).toHaveText("First sync");
  await first.click();
  await expect(panel.locator(".sync-last")).toHaveAttribute("data-state", "error", { timeout: 30_000 });
  await expect(panel.locator(".sync-last")).toContainText("Google Drive is unreachable. Work stays local; try again when online.");
  await expect(first).toHaveText("First sync");
  assert.equal(await readFile(path.join(vault, "Plan.md"), "utf8"), `${source}\nBook the room.\n`);
  assert.ok(!(await readFile(calls, "utf8")).split("\n").includes("config"), "the panel never touched the rclone config");

  if (realRclone) {
    await writeFile(online, "");
    await first.click();
    await expect(panel.locator(".sync-last")).toHaveAttribute("data-state", "ok", { timeout: 60_000 });
    await expect(panel.locator(".sync-last")).toContainText("Joined this folder with Google Drive.");
    await expect(first).toHaveText("Sync Drive now");
    assert.equal(await readFile(path.join(drive, "Notes", "Plan.md"), "utf8"), `${source}\nBook the room.\n`);
    await writeFile(path.join(drive, "Notes", "From phone.md"), "# From phone\n");
    await first.click();
    await expect(panel.locator(".sync-last")).toContainText("Synced with Google Drive.", { timeout: 60_000 });
    assert.equal(await readFile(path.join(vault, "From phone.md"), "utf8"), "# From phone\n");
    await expect(panel.getByText("Replaced and deleted files are kept in")).toBeVisible();
  } else console.log("SKIP: Drive round trip needs rclone 1.66 or newer on PATH");

  assert.deepEqual(network, [], `the dialog stays local, saw ${network.join(", ")}`);
  assert.deepEqual(errors, [], `renderer errors: ${errors.join(" | ")}`);
  console.log("PASS: a failed git sync shows the failure; the Drive panel runs rclone and keeps work local while offline");
} finally {
  await closeElectron(app);
  if (serverOpen) await server.close();
}
