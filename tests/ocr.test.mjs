import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { ocrAvailable, runOcr } from "../electron/ocr.mjs";
import { useLanguage } from "../electron/i18n.mjs";
import { tesseractStandIn } from "./tesseract-stand-in.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function command(script) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-ocr-"));
  scratch.push(home);
  const file = path.join(home, "hook.mjs");
  await writeFile(file, script);
  return { ...process.env, OMARKIE_OCR: JSON.stringify([process.execPath, file, "{image}"]) };
}

test("OCR text keeps multi-byte characters when a chunk ends mid-character", async () => {
  const environment = await command(`
const text = "café — 神经";
const bytes = Buffer.from(text, "utf8");
for (let index = 0; index < bytes.length; index += 1) {
  process.stdout.write(bytes.subarray(index, index + 1));
  await new Promise(resolve => setTimeout(resolve, 2));
}
`);
  const result = await runOcr(png, "en", { environment });
  assert.equal(result.text, "café — 神经");
});

test("OCR text is trimmed and its line endings are normalised", async () => {
  const environment = await command(`process.stdout.write("\\n first line \\r\\nsecond line \\n\\n");`);
  const result = await runOcr(png, "en", { environment });
  assert.equal(result.text, "first line \nsecond line");
});

// Intent, from the feature request: with OMARKIE_OCR unset the app reads ink with the Tesseract on PATH, in the app's
// language, and says plainly when that language's data is missing; OMARKIE_OCR wins when set.
async function installed(data, reads = `printf 'read as %s\\n' "$4"`) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-ocr-"));
  scratch.push(home);
  await tesseractStandIn(home, data, reads);
  return { PATH: home };
}

test("Tesseract on PATH reads ink in the app's language with nothing set", async () => {
  const environment = await installed(["cat", "chi_sim", "eng", "osd", "ron", "spa"]);
  for (const [language, data] of [["en", "eng"], ["es", "spa"], ["ca", "cat"], ["ro", "ron"], ["zh", "chi_sim"]]) {
    assert.equal((await ocrAvailable(language, environment)).available, true, language);
    assert.equal((await runOcr(png, language, { environment })).text, `read as ${data}`);
  }
});

test("Tesseract without the app's language says which data is missing, until it is installed", async () => {
  useLanguage("en");
  const environment = await installed(["eng", "osd", "spa_old"]);
  const missing = "Tesseract is installed on this computer, but its language data for Español (spa) is missing. Install that data to read ink.";
  assert.deepEqual(await ocrAvailable("es", environment), { available: false, reason: missing });
  await assert.rejects(runOcr(png, "es", { environment }), { message: missing });
  await tesseractStandIn(environment.PATH, ["eng", "osd", "spa"], "echo leído");
  assert.equal((await ocrAvailable("es", environment)).available, true);
  assert.equal((await runOcr(png, "es", { environment })).text, "leído");
});

test("OMARKIE_OCR wins over an installed Tesseract, even when it names no program", async () => {
  const tesseract = await installed(["eng"]);
  const chosen = await command(`process.stdout.write("read by the chosen program");`);
  assert.equal((await runOcr(png, "en", { environment: { ...chosen, ...tesseract } })).text, "read by the chosen program");
  assert.equal((await ocrAvailable("en", { ...tesseract, OMARKIE_OCR: "no-such-reader" })).available, false);
});

test("No Tesseract, or a launcher that starts none, is no reader and no missing language", async () => {
  const none = { available: false, reason: undefined };
  assert.deepEqual(await ocrAvailable("en", { PATH: path.join(os.tmpdir(), "omarkie-no-programs") }), none);
  const launcher = await installed([]);
  await writeFile(path.join(launcher.PATH, "tesseract"), "#!/bin/sh\necho 'mise ERROR No version is set for shim: tesseract' >&2\nexit 1\n");
  assert.deepEqual(await ocrAvailable("en", launcher), none);
});
