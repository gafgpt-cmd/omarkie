import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { linuxArtifacts } from "../scripts/linux-artifacts.mjs";
import { packageVersions } from "../scripts/build-version.mjs";

assert.equal(process.platform,"linux");
const { deb, AppImage: image, version } = await linuxArtifacts("release/linux");
const debVersion = execFileSync("dpkg-deb", ["--field", deb, "Version"], { encoding: "utf8" }).trim();
assert.equal(debVersion, packageVersions(version).deb, `DEB Version field must sort properly for ${version}`);
const dependencies = execFileSync("dpkg-deb", ["--field", deb, "Depends"], { encoding: "utf8" }).trim().split(",").map(group => group.split("|").map(entry => entry.trim().split(/[\s(:]/)[0]));
for (const name of ["libgbm1", "libasound2", "libx11-xcb1"]) assert.ok(dependencies.some(group => group.includes(name)), `DEB must install Electron runtime dependency: ${name}`);
if (process.argv.includes("--metadata-only")) {
  console.log("PASS: checksum-selected DEB declares GBM, ALSA and X11/XCB runtime dependencies");
  process.exit(0);
}
const qa = process.env.OMARKIE_QA_DIR || path.join(os.tmpdir(),"omarkie-linux-qa");
await mkdir(qa,{recursive:true});
const run = (command,args,options={}) => execFileSync(command,args,{stdio:"inherit",...options});
const exercise = async (executable,kind) => {
  const evidence = path.join(qa,kind); await mkdir(evidence,{recursive:true});
  const env = {...process.env, MONKEY_SEED:process.env.MONKEY_SEED || "20261215", OMARKIE_EXECUTABLE:executable, OMARKIE_QA_DIR:evidence, OMARKIE_EXPECTED_VERSION:version};
  run(process.execPath, ["tests/packaged-axi.mjs", path.join(path.dirname(executable), "omarkie-axi")]);
  run(process.execPath, ["scripts/electron-checklist.mjs", "--fuses", executable]);
  // The seeded monkey runs once, on the installed DEB, to keep the release lane bounded.
  for (const file of ["desktop.mjs","electron-shell.mjs","parity-desktop.mjs","compatibility-desktop.mjs","ime-desktop.mjs","plugin-package-desktop.mjs",...(kind==="deb"?["monkey-desktop.mjs"]:[])]) run(process.execPath,[`tests/${file}`],{env});
  const {dataDir} = JSON.parse(await readFile(path.join(evidence,"desktop-results.json"),"utf8"));
  const session = path.join(dataDir,"session.json");
  return {session,hash:createHash("sha256").update(await readFile(session)).digest("hex")};
};
run("sudo",["apt-get","install","-y",deb]);
const installed = "/opt/Omarkie/omarkie";
await stat(installed);
const desktop = await readFile("/usr/share/applications/omarkie.desktop","utf8");
assert.match(desktop,/Exec=.*omarkie.*%[fFuU]/);
assert.match(desktop,/MimeType=.*text\/markdown/);
const retained = await exercise(installed,"deb");
run("sudo",["apt-get","remove","-y","omarkie"]);
await assert.rejects(stat(installed),{code:"ENOENT"});
assert.equal(createHash("sha256").update(await readFile(retained.session)).digest("hex"),retained.hash);

// Extract the AppImage to test its actual payload without requiring FUSE on a
// headless runner. Do not disable Chromium's sandbox in either distribution.
const extraction = await mkdtemp(path.join(os.tmpdir(),"omarkie-appimage-"));
run(image,["--appimage-extract"],{cwd:extraction,stdio:"ignore"});
const sandbox = path.join(extraction,"squashfs-root/chrome-sandbox");
run("sudo",["chown","root:root",sandbox]); run("sudo",["chmod","4755",sandbox]);
await exercise(path.join(extraction,"squashfs-root/omarkie"),"appimage");
await writeFile(path.join(qa,"installer-results.json"),JSON.stringify({version,debInstall:true,debUninstall:true,recoveryPreserved:true,desktopAssociation:true,appImageExtractedPayload:true,fuseMountTested:false,sandboxDisabled:false},null,2));
console.log("PASS: installed DEB, AppImage payload, PDF/edit/save/recovery, file association and uninstall");
