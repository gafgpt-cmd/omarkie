import { build, Platform, Arch } from "electron-builder";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import pkg from "../package.json" with { type: "json" };
import { prepareElectronApplication } from "./prepare-electron.mjs";
import { describeBuild } from "./build-version.mjs";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Build Windows x64 releases on a Windows x64 machine.");
const identity = describeBuild(), { version } = identity;
console.log(`Windows packages ${version}, commit ${identity.commit}`);
const application = await prepareElectronApplication("windows", identity);
await build({
  targets: Platform.WINDOWS.createTarget(["nsis", "zip"], Arch.x64),
  publish: "never",
  config: {
    appId: pkg.build.appId, productName: pkg.build.productName,
    directories: { app: application, output: "release/windows" },
    files: ["**/*"], asar: true, asarUnpack: ["**/*.node"], npmRebuild: false,
    electronVersion: pkg.devDependencies.electron,
    fileAssociations: pkg.build.fileAssociations, protocols: pkg.build.protocols,
    win: { icon: "build/icon.ico", artifactName: `Omarkie-${version}-windows-\${arch}.\${ext}` },
    nsis: {
      artifactName: `Omarkie-${version}-windows-\${arch}-Setup.\${ext}`,
      oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true, runAfterFinish: false,
      deleteAppDataOnUninstall: false, installerLanguages: ["en_US"],
    },
  },
});
const names = [`Omarkie-${version}-windows-x64-Setup.exe`, `Omarkie-${version}-windows-x64.zip`];
const sums = [];
for (const name of names) {
  const bytes = await readFile(path.join("release/windows", name));
  if (bytes.length < 1024 * 1024) throw new Error(`Unexpectedly small Windows package: ${name}`);
  sums.push(`${createHash("sha256").update(bytes).digest("hex")}  ${name}`);
}
await writeFile("release/windows/SHA256SUMS-windows-x64.txt", sums.join("\n") + "\n");
for (const name of await readdir("release/windows")) {
  if (/^Omarkie-\d[\w.-]*\.(exe|zip|blockmap)$/.test(name) && !names.includes(name) && !name.startsWith(`Omarkie-${version}-`)) await rm(path.join("release/windows", name));
}
console.log(sums.join("\n"));
