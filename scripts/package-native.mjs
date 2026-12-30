import { mkdir, cp, writeFile, rm, readdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { licenseNotices } from "./license-notices.mjs";
import { describeBuild, stampBuild } from "./build-version.mjs";
import { loadReleaseNotes } from "./release-notes.mjs";
const build = describeBuild();
const preview = process.argv.includes("--preview");
const app = path.resolve(
    preview
      ? "release/preview/Omarkie Preview.app"
      : "release/native/Omarkie.app",
  ),
  contents = path.join(app, "Contents"),
  resources = path.join(contents, "Resources");
await mkdir(path.join(contents, "MacOS"), { recursive: true });
await mkdir(resources, { recursive: true });
execFileSync(
  "/usr/bin/xcrun",
  [
    "swiftc",
    "-swift-version",
    "5",
    "-O",
    "-target",
    `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macos14.0`,
    "native/DocumentStore.swift",
    "native/Workspace.swift",
    "native/Interchange.swift",
    "native/ImageActions.swift",
    "native/App.swift",
    "native/PDFExporter.swift",
    "native/LearningTools.swift",
    "native/ReadingStore.swift",
    "native/Bibliography.swift",
    "native/Speech.swift",
    "-framework",
    "JavaScriptCore",
    "-o",
    path.join(contents, "MacOS/Omarkie"),
    "-framework",
    "AppKit",
    "-framework",
    "WebKit",
  ],
  { stdio: "inherit" },
);
await rm(path.join(resources, "dist"), { recursive: true, force: true });
await cp("dist", path.join(resources, "dist"), { recursive: true });
const index = path.join(resources, "dist/index.html");
const notes = build.channel === "test" ? [] : (await loadReleaseNotes(build)).items;
await writeFile(index, stampBuild(await readFile(index, "utf8"), { ...build, notes }));
await cp("native/bridge.js", path.join(resources, "bridge.js"));
await rm(path.join(resources, "showcase"), { recursive: true, force: true });
await cp("docs/showcase", path.join(resources, "showcase"), { recursive: true });
await cp("shared/commands.json", path.join(resources, "commands.json"));
await cp("third-party/csl", path.join(resources, "csl"), { recursive: true });
await cp("shared/plugin-loader.js", path.join(resources, "plugin-loader.js"));
await cp("shared/reading-core.cjs", path.join(resources, "reading-core.cjs"));
await cp("shared/locales", path.join(resources, "locales"), { recursive: true });
await cp("shared/payload-recipe.json", path.join(resources, "payload-recipe.json"));
await cp("shared/tutor-verbs.json", path.join(resources, "tutor-verbs.json"));
await cp("shared/tts-limit.json", path.join(resources, "tts-limit.json"));
await cp("build/icon.icns", path.join(resources, "icon.icns"));
await cp("LICENSE", path.join(resources, "LICENSE"));
await cp(
  "node_modules/@fontsource/open-sans/LICENSE",
  path.join(resources, "Open-Sans-OFL.txt"),
);
await cp(
  "node_modules/@mathjax/src/LICENSE",
  path.join(resources, "MathJax-Apache-2.0.txt"),
);
await writeFile(
  path.join(resources, "THIRD-PARTY-NOTICES.txt"),
  "MathJax 4.1.3 and MathJax New Computer Modern font 4.1.3: Apache-2.0, https://github.com/mathjax/MathJax-src and https://github.com/mathjax/MathJax-fonts.\nOpen Sans: OFL-1.1, see Open-Sans-OFL.txt.\n",
);
await licenseNotices(path.join(resources, "ThirdPartyLicenses"));
await cp("third-party/typora-plugins", path.join(resources, "ThirdPartyLicenses/typora-plugins"), { recursive: true });
await cp("third-party/textfold", path.join(resources, "ThirdPartyLicenses/textfold"), { recursive: true });
await cp("third-party/obsidian-ports", path.join(resources, "ThirdPartyLicenses/obsidian-ports"), { recursive: true });
const plist = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Omarkie</string><key>CFBundleDisplayName</key><string>Omarkie</string><key>CFBundleIdentifier</key><string>org.omarkie.desktop</string><key>CFBundleExecutable</key><string>Omarkie</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${build.core}</string><key>CFBundleVersion</key><string>${build.core}</string><key>CFBundleIconFile</key><string>icon.icns</string><key>LSMinimumSystemVersion</key><string>14.0</string><key>CFBundleDevelopmentRegion</key><string>zh_CN</string><key>CFBundleLocalizations</key><array><string>zh_CN</string><string>en</string></array><key>NSHighResolutionCapable</key><true/><key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>Markdown document</string><key>CFBundleTypeRole</key><string>Editor</string><key>CFBundleTypeExtensions</key><array><string>md</string><string>markdown</string><string>mdown</string></array></dict></array></dict></plist>`;
const loopbackTransport = `<key>NSAppTransportSecurity</key><dict><key>NSExceptionDomains</key><dict>${["localhost", "127.0.0.1", "::1"].map(host => `<key>${host}</key><dict><key>NSExceptionAllowsInsecureHTTPLoads</key><true/></dict>`).join("")}</dict></dict>`;
const infoPlist = plist.replace("</dict></plist>", `${loopbackTransport}</dict></plist>`);
await writeFile(
  path.join(contents, "Info.plist"),
  preview
    ? infoPlist
        .replaceAll("Omarkie", "Omarkie Preview")
        .replace("org.omarkie.desktop", "org.omarkie.desktop.preview")
    : infoPlist,
);
execFileSync(
  "/usr/bin/codesign",
  ["--force", "--sign", "-", "--timestamp=none", app],
  { stdio: "inherit" },
);
execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], {
  stdio: "inherit",
});
console.log(`Native AppKit/WebKit bundle: ${app}`);

if (!preview) {
  const archive = path.resolve(
    `release/native/Omarkie-${build.version}-${process.arch}.zip`,
  );
  execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, archive], {
    stdio: "inherit",
  });
  // Keep only this release's archive after packaging has succeeded.
  for (const name of await readdir(path.dirname(archive))) {
    if (/^Omarkie-[\d.]+(?:-alpha\.\d+)?-(?:arm64|x64)\.zip$/.test(name)
      && name !== path.basename(archive))
      await rm(path.join(path.dirname(archive), name));
  }
  console.log(`Archive: ${archive}`);
}
