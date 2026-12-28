import { execFile, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { access, constants, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { languages } from "../shared/languages.mjs";
import { hookArguments } from "./cli-hook.mjs";
import { t } from "./i18n.mjs";

// G17 text reader: the Tesseract on PATH, in the app's language, unless OMARKIE_OCR names another local
// command; nothing is bundled. The setting is one program, or a JSON list of the program and its arguments:
//   ["tesseract", "{image}", "stdout"]
// The command gets a temporary PNG, either where `{image}` stands or as its last argument, and
// prints the text or Markdown it read: only its standard output is taken. It never touches the network.
export const ocrLimits = { png: 8 * 1024 * 1024, text: 20_000, stdout: 1024 * 1024, stderr: 16 * 1024, timeout: 30_000 };

export const ocrPlaceholder = "{image}";

async function executable(command, environment = process.env) {
  const candidates = path.isAbsolute(command) || /[\\/]/.test(command) ? [command]
    : (environment.PATH || "").split(path.delimiter).filter(Boolean).map(root => path.join(root, command));
  for (const file of candidates) {
    try {
      await access(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch { /* try the next PATH entry */ }
  }
  return null;
}

// Tesseract's own names for the app's languages.
const tesseractData = { en: "eng", es: "spa", ca: "cat", ro: "ron", zh: "chi_sim" };
const installedData = new Map();

async function tesseractReads(file, data) {
  // Only a listing that has the language is kept: data installed while the app runs is found at the next look.
  if (!installedData.get(file)?.includes(data)) {
    const { stdout } = await promisify(execFile)(file, ["--list-langs"], { timeout: 10_000, windowsHide: true });
    installedData.set(file, stdout.split(/\r?\n/).map(line => line.trim()));
  }
  return installedData.get(file).includes(data);
}

/** The command that reads ink, or why there is none: `reason` is set when Tesseract is here without the language. */
async function findReader(language, environment) {
  // A setting that names nothing usable is not replaced by Tesseract: the person chose another program.
  if (environment.OMARKIE_OCR?.trim()) return { argv: hookArguments(environment.OMARKIE_OCR.trim()) };
  const file = await executable(process.platform === "win32" ? "tesseract.exe" : "tesseract", environment);
  if (!file) return { argv: null };
  const data = tesseractData[language];
  try {
    // Page mode 6, one block of text: Tesseract's own page layout finds no words in a single pen stroke.
    if (await tesseractReads(file, data)) return { argv: [file, ocrPlaceholder, "stdout", "-l", data, "--psm", "6"] };
  } catch {
    // A version manager's launcher can outlive the Tesseract it started: that is no reader, not a missing language.
    return { argv: null };
  }
  return { argv: null, reason: t("Tesseract is installed on this computer, but its language data for {{language}} ({{data}}) is missing. Install that data to read ink.",
    { language: new Map(languages).get(language), data }) };
}

export async function ocrAvailable(language, environment = process.env) {
  const { argv, reason } = await findReader(language, environment);
  return { available: !!argv && !!(await executable(argv[0], environment)), reason };
}

function commandLine(argv, image) {
  const args = argv.slice(1).map(part => part === ocrPlaceholder ? image : part);
  if (!argv.slice(1).some(part => part === ocrPlaceholder)) args.push(image);
  return { command: argv[0], args };
}

function run(command, args, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    // A chunk can end mid-character; a decoder carries the partial bytes into the next one.
    const outDecoder = new StringDecoder("utf8"), errDecoder = new StringDecoder("utf8");
    let stdout = "", stderr = "", outBytes = 0, errBytes = 0, overflow = false, settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("The OCR command took too long.")); }, timeout);
    timer.unref?.();
    child.stdout.on("data", chunk => {
      if (overflow) return;
      outBytes += chunk.length;
      if (outBytes > ocrLimits.stdout) { overflow = true; child.kill("SIGKILL"); return; }
      stdout += outDecoder.write(chunk);
    });
    child.stderr.on("data", chunk => {
      if (errBytes >= ocrLimits.stderr) return;
      errBytes += chunk.length;
      stderr += errDecoder.write(chunk);
    });
    child.on("error", error => finish(error.code === "ENOENT"
      ? new Error("The text recognition command was not found. Check OMARKIE_OCR, the setting that names the program reading ink.")
      : new Error(`The OCR command could not start: ${error.message}`)));
    child.once("close", code => {
      stdout += outDecoder.end();
      stderr += errDecoder.end();
      if (overflow) return finish(new Error("The OCR command printed too much text."));
      if (code !== 0) {
        const detail = stderr.trim().split("\n").filter(Boolean).at(-1) ?? `exit ${code}`;
        return finish(new Error(`The OCR command failed: ${detail.slice(0, 200)}`));
      }
      const text = stdout.replace(/\r\n?/g, "\n").trim();
      if (!text) return finish(Object.assign(new Error("The OCR command found no text."), { code: "no-text" }));
      finish(undefined, { text: text.slice(0, ocrLimits.text) });
    });
  });
}

export async function runOcr(png, language, { environment = process.env, timeout = ocrLimits.timeout } = {}) {
  const { argv, reason } = await findReader(language, environment);
  if (!argv) throw new Error(reason ?? "Reading ink needs a text recognition program: install Tesseract, or set OMARKIE_OCR to another program's command.");
  const bytes = Buffer.isBuffer(png) ? png : Buffer.from(String(png ?? ""), "base64");
  if (!bytes.length || bytes.length > ocrLimits.png) throw new Error("The ink image is empty or too large to read.");
  const folder = await mkdtemp(path.join(tmpdir(), "omarkie-ocr-"));
  const image = path.join(folder, "ink.png");
  try {
    await writeFile(image, bytes, { mode: 0o600 });
    const { command, args } = commandLine(argv, image);
    return await run(command, args, timeout);
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

export function dataUrlBytes(value) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof value === "string" ? value : "");
  return match ? Buffer.from(match[1], "base64") : null;
}
