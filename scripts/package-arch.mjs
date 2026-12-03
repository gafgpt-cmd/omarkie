import { createPackageWithOptions } from "@electron/asar";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import pkg from "../package.json" with { type: "json" };
import { prepareElectronApplication } from "./prepare-electron.mjs";
import { archPkgver, describeBuild } from "./arch-electron.mjs";

// An Arch package that runs on the distribution's shared Electron instead of bundling Chromium.
if (process.platform !== "linux") throw new Error("Build the Arch package on Linux.");
const work = path.resolve("release/arch"), sources = path.join(work, "src");
await rm(work, { recursive: true, force: true });
await mkdir(sources, { recursive: true });

const application = await prepareElectronApplication("linux");
const archive = await createPackageWithOptions(path.relative(process.cwd(), application), path.join(sources, "app.asar"), { unpack: "**/*.node" });
await new Promise((resolve, reject) => {
  archive.on("finish", resolve);
  archive.on("error", reject);
});
execFileSync("bsdtar", ["-cf", path.join(sources, "app.asar.unpacked.tar"), "-C", sources, "app.asar.unpacked"]);
execFileSync("bsdtar", ["-cf", path.join(sources, "ThirdPartyLicenses.tar"), "-C", path.join(application, "ThirdPartyLicenses"), "."]);
await copyFile("LICENSE", path.join(sources, "LICENSE"));
await copyFile("build/icon.png", path.join(sources, "omarkie.png"));
await copyFile("packaging/arch/omarkie.desktop", path.join(sources, "omarkie.desktop"));
const pkgver = archPkgver(pkg.version, describeBuild(pkg.version));
console.log(`Arch package version: ${pkgver}`);
const fill = text => text.replaceAll("@PKGVER@", pkgver).replaceAll("@VERSION@", pkg.version).replaceAll("@DESCRIPTION@", pkg.description.replaceAll('"', "'"));
await copyFile("packaging/arch/omarkie", path.join(sources, "omarkie"));
await writeFile(path.join(sources, "PKGBUILD"), fill(await readFile("packaging/arch/PKGBUILD", "utf8")));

// Skip checks for runtime-only dependencies on the build host.
execFileSync("makepkg", ["--force", "--nodeps", "--noconfirm", "--cleanbuild"], { cwd: sources, stdio: "inherit", env: { ...process.env, PKGDEST: work, PKGEXT: ".pkg.tar.zst" } });

const name = (await readdir(work)).find(file => file.endsWith(".pkg.tar.zst"));
if (!name) throw new Error("makepkg produced no package");
const file = path.join(work, name), listing = execFileSync("bsdtar", ["-tf", file], { encoding: "utf8" });
for (const entry of ["usr/bin/omarkie", "usr/bin/omarkie-axi", "usr/lib/omarkie/app.asar", "usr/lib/omarkie/app.asar.unpacked/node_modules/@parcel/watcher-linux-x64-glibc/watcher.node", "usr/share/applications/omarkie.desktop", "usr/share/licenses/omarkie/LICENSE"])
  if (!listing.split("\n").includes(entry)) throw new Error(`Arch package lacks ${entry}`);
const info = execFileSync("bsdtar", ["-xOf", file, ".PKGINFO"], { encoding: "utf8" });
if (!info.split("\n").includes("depend = electron")) throw new Error("Arch package must depend on unversioned Electron");
const sum = `${createHash("sha256").update(await readFile(file)).digest("hex")}  ${name}`;
await writeFile(path.join(work, "SHA256SUMS-arch.txt"), sum + "\n");
console.log(sum);
