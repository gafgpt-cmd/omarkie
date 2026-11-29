import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { languages } from "../shared/languages.mjs";

// Add shared/locales/<language>/<feature>.json, never append to another feature's catalog.
export function compileLocales(directory) {
  const catalogs = new Map();
  for (const [language] of languages) {
    const catalog = Object.create(null);
    const folder = path.join(directory, language);
    for (const file of readdirSync(folder).filter(file => file.endsWith(".json")).sort()) {
      const fragment = JSON.parse(readFileSync(path.join(folder, file), "utf8"));
      if (!fragment || Array.isArray(fragment) || typeof fragment !== "object") throw new Error(`${language}/${file}: expected a translation object`);
      for (const [key, value] of Object.entries(fragment)) {
        if (typeof value !== "string") throw new Error(`${language}/${file}: non-string translation for ${key}`);
        if (Object.hasOwn(catalog, key)) throw new Error(`${language}/${file}: duplicate translation for ${key}`);
        catalog[key] = value;
      }
    }
    catalogs.set(language, Object.fromEntries(Object.keys(catalog).sort().map(key => [key, catalog[key]])));
  }
  // Validate every language before replacing any compiled catalog.
  for (const [language, catalog] of catalogs) writeFileSync(path.join(directory, `${language}.json`), JSON.stringify(catalog, null, 2) + "\n", "utf8");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) compileLocales(fileURLToPath(new URL("../shared/locales", import.meta.url)));
