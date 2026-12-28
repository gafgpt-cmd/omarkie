import { build } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// One script a test page can import, built from the app's own modules.
export async function bundleForPage(modules) {
  const id = "companion-test-entry.js";
  const [{ output }] = [await build({
    configFile: false, root, logLevel: "silent",
    plugins: [{ name: "companion-test-entry", resolveId: source => source.endsWith(id) ? id : undefined, load: source => source === id ? modules.map(file => `export * from ${JSON.stringify(path.join(root, file))};`).join("\n") : undefined }],
    build: { write: false, minify: false, target: "es2022", lib: { entry: id, formats: ["es"], fileName: "entry" }, rollupOptions: { output: { codeSplitting: false } } },
  })].flat();
  return output.find(file => file.type === "chunk").code;
}
