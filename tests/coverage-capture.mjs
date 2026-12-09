import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A load hook that transpiles a source hands Node text that is not on disk. Name the copy by the source's bare path, as
// Vite's SSR runner does, and under scripts/coverage.mjs keep its text so coverage reads it through the inline map.
export function capture(url, code, map) {
  const file = fileURLToPath(url), inline = Buffer.from(JSON.stringify({ ...map, sources: [path.basename(file)] })).toString("base64");
  const source = `${code}\n//# sourceURL=${encodeURI(file)}\n//# sourceMappingURL=data:application/json;base64,${inline}\n`;
  const directory = process.env.OMARKIE_SSR_SOURCES;
  if (directory) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, `${createHash("sha256").update(source).digest("hex")}.js`), source);
  }
  return source;
}
