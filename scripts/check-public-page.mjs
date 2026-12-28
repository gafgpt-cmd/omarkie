// Stops a publication whose files hold a home folder path, a key, or a file the app does not need.
// Usage: node scripts/check-public-page.mjs <folder>
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const served = /\.(?:css|html|jpe?g|m?js|png|svg|ttf|txt|wasm|webmanifest|webp|woff2?)$/;
const text = /\.(?:css|html|m?js|svg|txt|webmanifest)$/;
// web_user is the made-up home folder Emscripten writes into every WebAssembly build.
const privateText = [
  ["home folder path", /(?:\/home\/|\/Users\/|[A-Za-z]:\\+Users\\+)(?!you\b|user\b|name\b|me\b|web_user\b)[A-Za-z0-9_][\w.-]*/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{16}/],
  ["access token", /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{20,})\b/],
];
// Excalidraw's own package carries the public address of its cloud board store. The app never calls it.
const excalidrawStore = /"apiKey":"[\w-]+","authDomain":"excalidraw-[\w.-]+"/g;
export function publicPageProblems(folder) {
  const problems = [];
  for (const name of readdirSync(folder, { recursive: true }).sort()) {
    const file = path.join(folder, name);
    if (!statSync(file).isFile()) continue;
    if (!served.test(name)) problems.push(`${name}: not a file the page needs`);
    else if (text.test(name)) {
      const content = readFileSync(file, "utf8").replace(excalidrawStore, "");
      // The match itself stays out of the public log.
      for (const [kind, pattern] of privateText) if (pattern.test(content)) problems.push(`${name}: ${kind}`);
    }
  }
  return problems;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = publicPageProblems(process.argv[2]);
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exitCode = 1;
  else console.log("Public page: no home path, key or unexpected file");
}
