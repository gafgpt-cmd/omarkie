import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { decode } from "@toon-format/toon";
import electronPath from "electron";
import axe from "axe-core";
import sharp from "sharp";
import { _electron, expect } from "playwright/test";
import playwrightPackage from "playwright/package.json" with { type: "json" };
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { extractUnits } from "../shared/fold-units.mjs";
import { slotChunks } from "../shared/fold-cache.mjs";
import { READ_STORE } from "../shared/fold-personal.mjs";
import commands from "../shared/commands.json" with { type: "json" };
import approval from "./visual-baselines/approval.json" with { type: "json" };
import captureRuntime from "./visual-runtime.json" with { type: "json" };
import { appReady } from "./app-readiness.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { learning, openFold, rich, theme } from "./fold-desktop.mjs";
import { speechWav } from "./lecture-audio.mjs";
import { evidence, outsideCheckout, proofOnly, references, repository, updating } from "./bench.config.mjs";
import { auditThemeSurface } from "./theme-audit.mjs";
import { CHROME, chromeBoxesInPage, maskBoxes, scoped } from "./visual-scope.mjs";

export { learning, openFold, rich };
const views = approval.views;
const copy = {
  en: { title: "Canal lock", lead: "Close the upstream gate before opening the downstream gate.", first: "Close the upstream gate.", next: "Open the downstream gate.",
    typical: "A vessel waits in the lock chamber.", never: "Never move both gates together.", why: "Water levels must stay separate.",
    measure: "Wait 5 min for the water to settle.", result: "for the water to settle", unit: "Wait", table: "Gate directions", column: "Action",
    left: "Upstream", right: "Downstream", leftAction: "Turn clockwise.", rightAction: "Turn counterclockwise." },
  es: { title: "Esclusa del canal", lead: "Cierra la compuerta superior antes de abrir la inferior.", first: "Cierra la compuerta superior.", next: "Abre la compuerta inferior.",
    typical: "Una barca espera en la cámara.", never: "Nunca muevas ambas compuertas a la vez.", why: "Los niveles de agua deben quedar separados.",
    measure: "Espera 5 min para que se asiente el agua.", result: "para que se asiente el agua", unit: "Espera", table: "Sentidos de giro", column: "Acción",
    left: "Superior", right: "Inferior", leftAction: "Gira a la derecha.", rightAction: "Gira a la izquierda." },
};
const captureMetadata = path.join(references, "capture.json");
let referenceCapture = null;
// Each pixel-compared journey launches twice; the first launch's frames stay here for the second launch to match.
export const launches = flow => updating || proofOnly || Object.hasOwn(approval.functionalViews ?? {}, flow) ? 1 : 2;
const firstLaunch = new Map();
try { referenceCapture = JSON.parse(readFileSync(captureMetadata, "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }

export function emitRegression(caseName, ok, message) {
  if (proofOnly)
    console.log(`OMARKIE_REGRESSION_RESULT ${JSON.stringify({ case: caseName, ok, assertion: true, message })}`);
}

function publicIdentifierSites() {
  const file = path.join(repository, "electron/glass-service.mjs");
  const expressions = {
    mergeAccept: 'const mergeId = typeof request.mergeId === "string" && /^mg-[a-z0-9]{6,32}$/.test(request.mergeId) ? request.mergeId : `mg-${randomBytes(6).toString("hex")}`;',
    swapApply: 'const swapId = isSwapId(request.swapId) ? request.swapId : `sw-${randomBytes(6).toString("hex")}`;',
    swapPropose: 'const swapId = `sw-${randomBytes(6).toString("hex")}`;',
  };
  const sites = [];
  let method;
  for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
    method = /^ {2}async (\w+)\(/.exec(line)?.[1] ?? method;
    if (Object.hasOwn(expressions, method) && line.trim() === expressions[method]) sites.push({ method, line: index + 1 });
  }
  assert.equal(new Set(sites.map(site => site.method)).size, sites.length, "Public-ID whitelist must not be ambiguous; unknown expressions delegate unchanged");
  return { file, sites };
}

// Deterministic capture: software raster on one thread, grayscale text, fixed DPR and color profile.
const renderSwitches = ["--disable-gpu", "--disable-partial-raster", "--num-raster-threads=1", "--disable-lcd-text", "--force-color-profile=srgb",
  "--force-device-scale-factor=1", "--disable-checker-imaging", "--disable-threaded-animation", "--disable-threaded-scrolling"];
async function canonicalRuntime(page, app) {
  const image = process.env.OMARKIE_VISUAL_CANONICAL_IMAGE;
  assert.equal(image, captureRuntime.image, "Use the approved canonical image digest");
  assert.match(image ?? "", /^[^\s@]+@sha256:[a-f0-9]{64}$/, "Set OMARKIE_VISUAL_CANONICAL_IMAGE to the approved immutable container image");
  assert.equal(process.platform, "linux");
  assert.equal(process.arch, "x64");
  assert.match(playwrightPackage.version, /^1\.64\./, "The permanent bench requires Playwright 1.64");
  assert.equal(process.versions.node, captureRuntime.nodeVersion, "Use the pinned official Node toolchain");
  const location = new URL(page.url());
  assert.equal(location.protocol, "file:", "Capture the built actual app, not a dev server");
  const root = fileURLToPath(new URL(".", location)), fonts = [];
  const entries = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(?:woff2?|ttf|otf)$/i.test(entry.name))
    .map(entry => path.join(entry.parentPath, entry.name)).sort();
  assert.ok(entries.length, "The actual app distribution must contain its bundled fonts");
  for (const file of entries) fonts.push({ file: path.relative(root, file).split(path.sep).join("/"),
    sha256: createHash("sha256").update(await readFile(file)).digest("hex") });
  return { image, platform: process.platform, arch: process.arch, playwright: playwrightPackage.version,
    driverVersions: process.versions, electronVersions: await app.evaluate(() => process.versions),
    userspace: await readFile("/etc/os-release", "utf8"),
    packageDatabaseSha256: createHash("sha256").update(await readFile("/var/lib/dpkg/status")).digest("hex"),
    rendering: { switches: renderSwitches, ozone: process.env.OMARKIE_TEST_DISPLAY ? "x11" : "headless" }, fonts };
}
function sourceFor(language, flow) {
  const d = copy[language];
  if (flow === "estudio" || flow === "estudio-balance") return `---\nlang: ${language}\n---\n\n# ${d.title}\n\n${d.lead}\n\n${d.typical} ${d.first} ${d.next} ${d.never} ${d.why} ${d.measure} Inspect the walkway, check the pressure gauges, verify the lock chamber valves, confirm the signal lights, and record the gate direction before the vessel moves through the lower channel.\n\n| ${d.table} | ${d.column} |\n| --- | --- |\n| ${d.left} | ${d.leftAction} |\n| ${d.right} | ${d.rightAction} |\n`;
  if (flow === "timeline") return `# ${d.title}\n\n${d.lead}\n\n<audio controls src="lecture.wav"></audio>\n\n[00:00.000] ${d.first}\n\n[00:00.500] ${d.next}\n`;
  // Over ESTUDIO_NOTE_WORDS words: a shorter note is written in one call and has no partial sheet.
  if (flow === "partial") return `---\nlang: ${language}\n---\n\n# ${d.title}\n\n${d.lead}\n\n${Array.from({ length: 32 }, (_, i) => `Section ${i + 1}: ${d.typical} ${d.first} ${d.next} ${d.never} ${d.why} ${d.measure}`).join("\n\n")}\n`;
  if (flow === "fold-short") return `# Short\n\n${d.lead}\n`;
  if (flow === "recall-date") {
    const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(fixtureTime()));
    return `# Recall dates\n\n## Follow-up\n\nPatient remains stable. Continue the plan. Follow up on ${date}.\n\n${d.lead}\n\n${Array.from({ length: 11 }, (_, i) => `## Section ${i + 1}\n\n${d.typical} ${d.first} ${d.next} ${d.never} ${d.why} ${d.measure}`).join("\n\n")}\n`;
  }
  if (flow === "documents") return `# Shell fixtures\n\n${d.lead}\n\n![[related#Related]]\n\n![[reading.base#Unread]]\n\n![[reading.base#All books]]\n\nEN: The keeper said "close first" -- it isn't 'optional'... Open---then wait.\n\nES: Dijo "cierra primero" -- con 'calma'...\n`;
  return `---\nlang: ${language}\ntitle: ${d.title}\n---\n\n# ${d.title}\n\n${d.lead}\n\n${d.typical} ${d.first} ${d.next} ${d.never} ${d.why} ${d.measure}\n\n## ${d.table}\n\n| ${d.table} | ${d.column} |\n| --- | --- |\n| ${d.left} | ${d.leftAction} |\n| ${d.right} | ${d.rightAction} |\n\n## Practice\n\nNoble gas one: ==helium==. Noble gas two: ==neon==.\n\n- [ ] Inspect the walkway\n- [x] Read the chart\n\n[Related note](related.md) and an inline \`code sample\`.\n\n\`\`\`js\n// Synthetic local example\nconst gates = 2;\n\`\`\`\n\n![Gate diagram](diagram.png)\n\n${Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}: inspect the walkway and record the gate direction before the vessel moves.`).join("\n\n")}\n`;
}
export function fixtureTime() {
  const epoch = Number(process.env.SOURCE_DATE_EPOCH ?? referenceCapture?.epoch);
  assert.ok(Number.isSafeInteger(epoch) && epoch > 0, "First capture requires explicit SOURCE_DATE_EPOCH (seconds); later checks reuse visual-baselines/capture.json");
  if (!updating && !proofOnly && referenceCapture) assert.equal(epoch, referenceCapture.epoch, "Check with the captured reference epoch, not a new commit date");
  return epoch * 1000;
}

async function syntheticVault(home, language, flow) {
  const folder = path.join(home, "vault"), source = sourceFor(language, flow), d = copy[language];
  await mkdir(folder, { recursive: true });
  const documents = [];
  const prefix = flow.startsWith("recording") ? "Studies/" : "", note = `${prefix}canal.md`;
  const notes = { [note]: source, [`${prefix}earlier.md`]: source.replace("5 min", "4 min"), [`${prefix}related.md`]: `# Related\n\n[[canal]]\n\n${d.lead}\n` };
  if (flow === "documents") {
    const year = new Date(fixtureTime()).getUTCFullYear();
    for (const [title, author, pages, status] of [["Moby", "Melville", 600, "reading"], ["Dune", "Herbert", 500, "todo"], ["Emma", "Austen", 400, "todo"]])
      notes[`Library/${title}.md`] = `---\nauthor: ${author}\npages: ${pages}\nread: 0\nstatus: ${status}\npublished: ${year}\n---\n# ${author}\n\nSynthetic local reading note.\n`;
    await writeFile(path.join(folder, "reading.base"), await readFile(new URL("./fixtures/bases/reading.base", import.meta.url), "utf8"));
  }
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, "utf8");
    if (!name.startsWith("Library/")) documents.push({ id: name, path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
  }
  const png = await sharp({ create: { width: 480, height: 240, channels: 3, background: "#8ab3d7" } }).png().toBuffer();
  await writeFile(path.join(folder, `${prefix}diagram.png`), png);
  if (flow === "swap") await sharp({ create: { width: 480, height: 240, channels: 3, background: "#bd9a72" } }).png().toFile(path.join(folder, "alternate-diagram.png"));
  if (flow === "timeline") await speechWav(path.join(folder, "lecture.wav"), [[100, 400]], 1, 16_000);
  if (flow.startsWith("recording")) await speechWav(path.join(home, "microphone.wav"), [[100, 400], [800, 1100]], 2, 16_000);
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: note, folder, documents }), "utf8");
  await writeFile(path.join(home, "stt.mjs"), 'process.stdout.write("Synthetic local transcript.");\n', "utf8");
  const line = source.split("\n").indexOf(d.lead) + 1;
  const anchor = { version: 2, landmarks: [{ kind: "block", block: d.lead, headings: [d.title], line }] };
  let now = fixtureTime() - 3_600_000;
  const service = await new GlassService({ root: folder, appData: home, device: "visual-bench", now: () => now++ }).open({ passive: false });
  try {
    const marks = [
      { magnet: "sticky", fields: { kind: "sticky", text: "Check the gate direction", color: "yellow", x: 8, y: 12, w: 200, h: 128, anchor } },
      { magnet: "card", fields: { kind: "card", card: "ai", title: "Gate sequence", question: "Which gate closes first?", answer: d.first, answerAt: new Date(now).toISOString(), folded: true, anchor } },
      { magnet: "clip", fields: { kind: "clip", title: "", text: "Local clipped page\n\nKeep the walkway clear.", folded: true, anchor } },
      { magnet: "ink", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4, parts: [{ box: { kind: "block" }, anchor, points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6]] }] } },
      { magnet: "photo", image: { name: "diagram.png", base64: png.toString("base64") }, fields: { kind: "image", name: "diagram.png", anchor, wrap: "right", x: 0, y: 0, w: 180, h: 90 } },
      { magnet: "sticker", fields: { kind: "sticker", sticker: "star", anchor, x: 340, y: 120, w: 48, h: 48, rotate: 0 } },
      { magnet: "arrow", fields: { kind: "arrow", from: { kind: "magnet", magnet: "sticky" }, to: { kind: "magnet", magnet: "photo" }, style: "straight", color: "red", head: "solid", label: "" } },
    ];
    for (const mark of marks) await service.request({ action: "add", note, ...mark });
    await service.request({ action: "srs-card", note, magnet: "card", front: "Which gate closes first?", back: d.first });
    if (flow === "study") {
      const leech = await service.request({ action: "srs-card", note, magnet: "leech", front: "Which direction does each gate turn after the walkway has been cleared?", back: `${d.left}: ${d.leftAction} ${d.right}: ${d.rightAction}` });
      for (let lapse = 0; lapse < 3; lapse++) for (const grade of ["easy", "again"]) await service.request({ action: "srs-review", id: leech.card.id, grade });
    }
    if (flow === "recording") await service.request({ action: "voice-memo", note, magnet: "memo",
      audio: { mime: "audio/wav", base64: (await readFile(path.join(home, "microphone.wav"))).toString("base64") },
      durationMs: 2000, text: "Synthetic local transcript.", lang: language, anchor, x: 8, y: 180, w: 280 });
    if (flow === "sketch") {
      const board = await service.request({ action: "board", note, magnet: "board", name: "Gate sketch", anchor });
      await service.request({ action: "board", mode: "save", note, magnet: "board", scene: { ...board.scene, elements: [{
        id: "fixture-gate", type: "rectangle", x: 20, y: 20, width: 240, height: 120, angle: 0,
        strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2,
        strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, index: "a0",
        roundness: null, seed: 42, version: 1, versionNonce: 1, isDeleted: false, boundElements: null,
        updated: fixtureTime(), link: null, locked: false,
      }] } });
    }
  } finally { await service.close(); }
  return { folder, source, line, note };
}

export async function launchBench(testInfo, flow) {
  async function closeApp() {
    try {
      await app.evaluate(() => {
        const { mock } = process.getBuiltinModule("node:test");
        mock.restoreAll(); mock.timers.reset();
        process.getBuiltinModule("node:module").syncBuiltinESMExports();
      });
    } finally { await closeElectron(app); }
  }
  const functional = Object.hasOwn(approval.functionalViews ?? {}, flow);
  const declaredViews = functional ? approval.functionalViews[flow] : views[flow];
  const recording = flow === "recording" || flow === "recording-save";
  assert.ok(Array.isArray(declaredViews), `Unknown journey ${flow}`);
  assert.equal(testInfo.config.updateSnapshots, updating ? "all" : "none", "Use OMARKIE_VISUAL_UPDATE=1 for explicit reference updates");
  const epoch = fixtureTime() / 1000;
  const seed = process.env.OMARKIE_VISUAL_SEED ?? referenceCapture?.seed
    ?? (updating || proofOnly || functional ? createHash("sha256").update(randomUUID()).digest("hex") : null);
  assert.match(seed ?? "", /^[a-f0-9]{64}$/, "First reference update records a seed; normal visual mode requires that captured seed");
  if (!updating && !proofOnly && !functional) assert.equal(seed, referenceCapture?.seed, "Use the seed recorded with these references");
  if (updating && !functional && (referenceCapture?.epoch !== epoch || referenceCapture?.seed !== seed)) {
    referenceCapture = { schemaVersion: 1, epoch, seed, status: "pending-captain-eye-approval" };
    await writeFile(captureMetadata, JSON.stringify(referenceCapture, null, 2) + "\n", "utf8");
  }
  const variant = testInfo.project.metadata, t = createTranslator(variant.language);
  assert.equal(process.env.OMARKIE_VISUAL_CONTAINER, "1", "Run the permanent bench through the canonical container launcher");
  assert.equal(process.env.OMARKIE_VISUAL_CANONICAL_IMAGE, captureRuntime.image);
  if (proofOnly || functional) {
    testInfo.annotations.push({ type: functional ? "functional-evidence" : "measurement-only", description: "No visual-regression pass: reference lookup and pixel comparison are not performed." });
    console.log(`OMARKIE_VISUAL_MODE ${JSON.stringify({ purpose: functional ? "functional-recording-save" : "measurement-only", visualRegressionPass: false })}`);
  }
  const root = path.join(evidence, "fixtures", testInfo.project.name);
  await mkdir(root, { recursive: true });
  outsideCheckout(await realpath(root));
  const home = path.join(root, flow);
  try { await rename(home, `${home}.previous-${randomUUID()}`); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  await mkdir(home);
  const fixture = await syntheticVault(home, variant.language, flow);
  const clockFile = path.join(home, "clock.cjs");
  await writeFile(clockFile, 'require("node:test").mock.timers.enable({apis:["Date"],now:Number(process.env.SOURCE_DATE_EPOCH)*1000});\n', "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: variant.language,
    OMARKIE_STT: JSON.stringify([process.execPath, path.join(home, "stt.mjs")]), TZ: "UTC",
    SOURCE_DATE_EPOCH: String(epoch) });
  for (const key of ["OMARKIE_DEV_URL", "ELECTRON_RUN_AS_NODE", "OMARKIE_ENHANCE", "OMARKIE_TEST_GLASS_HOLD"]) delete env[key];
  const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
  const nodeOptions = `${env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(clockFile)}`.trim();
  const electronLauncher = path.join(home, "electron");
  await writeFile(electronLauncher, `#!/bin/sh\nNODE_OPTIONS=${shellQuote(nodeOptions)} exec ${shellQuote(electronPath)} "$@"\n`, "utf8");
  await chmod(electronLauncher, 0o700);
  const media = recording ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${path.join(home, "microphone.wav")}%noloop`] : [];
  const app = await _electron.launch({ executablePath: electronLauncher, args: [repository, ...headlessArguments, ...renderSwitches, ...media], cwd: repository, env,
    locale: variant.language, timezoneId: "UTC", artifactsDir: testInfo.outputPath("artifacts"),
    recordVideo: { dir: testInfo.outputPath("video"), size: { width: variant.width, height: variant.height } } });
  try {
  const page = await app.firstWindow(), errors = [], external = [];
  assert.equal(await app.evaluate(() => Date.now()), fixtureTime(), "Date-only mock starts before app imports; real timers remain live");
  const identifierSeed = createHash("sha256").update(`${seed}\0${testInfo.project.name}\0${flow}`).digest("hex");
  const identifierSites = publicIdentifierSites();
  await app.evaluate((_, { seed, file, sites }) => {
    const crypto = process.getBuiltinModule("node:crypto"), original = crypto.randomBytes;
    let counter = 0;
    process.getBuiltinModule("node:test").mock.method(crypto, "randomBytes", function seededPublicId(...args) {
      if (args.length !== 1 || args[0] !== 6) return Reflect.apply(original, this, args);
      const caller = new Error().stack.split("\n").slice(1)
        .map(line => /(?:\(|at )(?:file:\/\/)?(\/[^():<>,]+):(\d+):\d+\)?$/.exec(line)).find(Boolean);
      if (!caller || caller[1] !== file || !sites.some(site => site.line === Number(caller[2])))
        return Reflect.apply(original, this, args);
      return crypto.createHash("sha256").update(`${seed}\0${++counter}`).digest().subarray(0, 6);
    });
    process.getBuiltinModule("node:module").syncBuiltinESMExports();
  }, { seed: identifierSeed, ...identifierSites });
  async function publicIdentifiers() {
    return app.evaluate((_, { seed, file, sites }) => {
      const crypto = process.getBuiltinModule("node:crypto"), calls = [];
      for (const call of crypto.randomBytes.mock.calls) {
        if (call.arguments.length !== 1 || call.arguments[0] !== 6) continue;
        const caller = String(call.stack?.stack ?? "").split("\n").slice(1)
          .map(line => /(?:\(|at )(?:file:\/\/)?(\/[^():<>,]+):(\d+):\d+\)?$/.exec(line)).find(Boolean);
        const site = caller?.[1] === file && sites.find(site => site.line === Number(caller[2]));
        if (!site) continue;
        calls.push({ method: site.method, line: site.line, identifier: call.result.toString("hex"),
          expected: crypto.createHash("sha256").update(`${seed}\0${calls.length + 1}`).digest("hex").slice(0, 12) });
      }
      return { seed, calls, securityEvidence: false };
    }, { seed: identifierSeed, ...identifierSites });
  }
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => errors.push(error.message));
  const context = app.context();
  await context.route(/^https?:/, async route => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") await route.continue();
    else { external.push(url.href); await route.abort("blockedbyclient"); }
  });
  if (!recording) {
    // Freeze only Date in the renderer; Playwright's page.clock replaces window.performance and empties getEntriesByName().
    const fixed = fixtureTime();
    const freezeDate = now => {
      if (globalThis.__omarkieFixedDateInstalled) return;
      globalThis.__omarkieFixedDateInstalled = true;
      const RealDate = globalThis.Date;
      class FixedDate extends RealDate {
        constructor(...args) { super(...(args.length === 0 ? [now] : args)); }
        static now() { return now; }
      }
      Object.defineProperty(FixedDate, "name", { value: "Date" });
      globalThis.Date = new Proxy(FixedDate, {
        apply(_target, _thisArg, args) {
          return args.length === 0 ? new RealDate(now).toString() : RealDate(...args);
        },
      });
    };
    await page.addInitScript(freezeDate, fixed);
    await page.evaluate(freezeDate, fixed);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await appReady(app, page);
  await theme(page, t, variant.theme);
  const runtime = await canonicalRuntime(page, app);
  const runtimeHash = createHash("sha256").update(JSON.stringify(runtime)).digest("hex");
  if (updating && !functional) {
    if (referenceCapture?.runtimeHash !== runtimeHash) {
      referenceCapture = { ...referenceCapture, runtime, runtimeHash };
      await writeFile(captureMetadata, JSON.stringify(referenceCapture, null, 2) + "\n", "utf8");
    }
  } else if (!proofOnly && !functional) {
    assert.deepEqual(runtime, referenceCapture?.runtime, "Reference userspace, fonts, driver and Electron runtime must match the canonical capture");
    assert.equal(runtimeHash, referenceCapture?.runtimeHash);
  }
  await app.evaluate(({ BrowserWindow }, { width, height, zoom }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setContentSize(width, height);
    window.webContents.setZoomFactor(zoom);
  }, variant);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([variant.width / variant.zoom, variant.height / variant.zoom]);
  await expect(page.locator("html")).toHaveAttribute("lang", variant.language);
  await expect(page.locator("html")).toHaveAttribute("data-theme", variant.theme);
  await expect(page.locator("html")).toHaveAttribute("data-appearance", variant.dark ? "dark" : "light");
  // The app counts the sections on screen as read after a one-second real-time dwell that starts with the note. A slow
  // launch lets that dwell land before the resize above, on the smaller window the display mapped first, and the sections
  // under that fold stay unread: the cockpit and the fold's unread marks then differ between runs. Forget what it recorded
  // and dwell again on the page at its final size.
  await page.evaluate(async prefix => {
    await document.fonts.ready;
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
    document.querySelector(".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])").dispatchEvent(new Event("scroll"));
  }, READ_STORE);
  await expect.poll(() => page.evaluate(prefix => Object.keys(localStorage).some(key => key.startsWith(prefix)), READ_STORE),
    { message: "The page dwell recorded its sections at the final window size" }).toBe(true);
  await page.evaluate(`${axe.source}\n;undefined`);
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
  const captured = [];
  const inventory = [];
  // The native player's seek track draws the recorded length once more. Chromium floors the loaded end, held as a 32-bit
  // float, over the duration: a fully loaded archive shades the whole track or stops one pixel short, by its length in
  // milliseconds alone. Only that track end is boxed; its state stays asserted: rewound and loaded to the full length.
  async function seekTrackEnds(players) {
    await expect.poll(() => players.evaluateAll(nodes => nodes.map(media => media.currentTime === 0 && media.buffered.length === 1
      && media.buffered.start(0) === 0 && media.buffered.end(0) === media.duration)),
    { message: `${flow}: the saved archive is rewound and loaded to its full length` }).toEqual([true]);
    const attribute = (node, name) => { for (let i = 0; i < (node.attributes?.length ?? 0); i += 2) if (node.attributes[i] === name) return node.attributes[i + 1]; };
    const within = (node, pseudo, found = []) => {
      if (attribute(node, "pseudo") === pseudo) found.push(node);
      for (const child of [...node.shadowRoots ?? [], ...node.children ?? []]) within(child, pseudo, found);
      return found;
    };
    const cdp = await page.context().newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
      const tracks = within(root, "-webkit-media-controls-timeline").flatMap(timeline => within(timeline, "-internal-media-controls-segmented-track"));
      assert.equal(tracks.length, 1, `${flow}: one native seek track`);
      const { model: { border: [left, top, , , right, bottom] } } = await cdp.send("DOM.getBoxModel", { nodeId: tracks[0].nodeId });
      assert.ok(right - left > 3 && bottom > top, `${flow}: the native seek track is laid out`);
      return [[Math.floor(right) - 3, top, Math.floor(right), bottom]];
    } finally { await cdp.detach(); }
  }
  async function capture(view) {
    assert.ok(declaredViews.includes(view), `Unlisted view ${flow}/${view}`);
    assert.ok(!captured.includes(view), `Duplicate view ${flow}/${view}`);
    const liveCounter = { recording: ["dictation-recording", "memo-recording", "lecture-recording", "lecture-marked", "lecture-saved"],
      "recording-save": ["dictation-recording", "memo-recording", "memo-saved"] }[flow]?.includes(view) ?? false;
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].filter(image => image.getClientRects().length).map(image => image.decode()));
      await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    // A native player paints its load progress: no shown player may still be fetching when the frame is taken.
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("audio[controls], video[controls]")]
      .filter(media => media.getClientRects().length && media.networkState === HTMLMediaElement.NETWORK_LOADING).length),
    { message: `${flow}/${view}: every shown player finished loading` }).toBe(0);
    const geometry = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return { native: win.getContentSize(), zoom: win.webContents.getZoomFactor() };
    });
    expect.soft(geometry, `${flow}/${view}: real native window and zoom`).toEqual({ native: [variant.width, variant.height], zoom: variant.zoom });
    const renderer = await page.evaluate(() => ({ viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
      language: document.documentElement.lang, theme: document.documentElement.dataset.theme,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      fonts: [...document.fonts].map(font => ({ family: font.family, style: font.style, weight: font.weight, status: font.status })) }));
    expect.soft(renderer.viewport).toEqual([variant.width / variant.zoom, variant.height / variant.zoom]);
    expect.soft(renderer.dpr).toBe(variant.zoom);
    expect.soft(renderer.language).toBe(variant.language);
    expect.soft(renderer.theme).toBe(variant.theme);
    expect.soft(renderer.timeZone).toBe("UTC");
    await writeFile(testInfo.outputPath(`${flow}-${view}-runtime.json`), JSON.stringify({ geometry, renderer, runtimeHash }, null, 2), "utf8");
    const name = `${flow}-${view}.png`;
    const result = await page.evaluate(async () => {
      const { violations, incomplete } = await window.axe.run(document);
      return { violations, incomplete };
    });
    await writeFile(testInfo.outputPath(`${flow}-${view}-axe.json`), JSON.stringify(result, null, 2), "utf8");
    expect.soft(result.violations, `${flow}/${view}: all axe rules`).toEqual([]);
    const styleViolations = await auditThemeSurface(page, { language: variant.language, theme: variant.theme, surface: `${flow}/${view}`,
      onCheck: check => emitRegression(check.case, check.ok, check.message) });
    await writeFile(testInfo.outputPath(`${flow}-${view}-theme.json`), JSON.stringify(styleViolations, null, 2), "utf8");
    expect.soft(styleViolations, `${flow}/${view}: actual theme tokens, fonts, contrast and source ink`).toEqual([]);
    const chromeBoxes = scoped(flow) && !functional ? await page.evaluate(chromeBoxesInPage, CHROME) : [];
    // Presentation-only screenshot instrumentation: no selection, focus, controls or app state changes.
    // Settles again after the audits, then waits two frames so the injected style is painted before capture.
    const presentation = await page.evaluateHandle(async () => {
      const caret = document.createElement("style");
      caret.textContent = "*,*::before,*::after{caret-color:transparent!important}";
      document.head.append(caret);
      const animations = document.getAnimations().filter(animation => animation instanceof CSSAnimation && animation.effect?.getTiming().iterations === Infinity)
        .map(animation => {
          const currentTime = animation.currentTime, running = animation.playState === "running";
          animation.pause(); animation.currentTime = 0;
          return { animation, currentTime, running };
        });
      await document.fonts.ready;
      await Promise.all([...document.images].filter(image => image.getClientRects().length).map(image => image.decode().catch(() => {})));
      await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { caret, animations };
    });
    let png, rawPng;
    try {
      // A frame counts once two consecutive captures match: capturePage can return a frame presented before the last paint.
      for (let attempt = 0, previous; ; attempt++) {
        png = Buffer.from(await app.evaluate(async ({ BrowserWindow }) =>
          (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64")), "base64");
        if (previous?.equals(png)) break;
        assert.ok(attempt < 10, `${flow}/${view}: rendering never settled on two identical frames`);
        previous = png;
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      rawPng = png;
      if (liveCounter) {
        const mode = view.split("-")[0];
        // A saved memo or lecture shows its wall-clock recorded length, which varies like the live counter.
        const counter = view === "lecture-saved" ? page.locator(".glass-timeline [data-glass-player-clock]")
          : view.endsWith("-saved") ? page.locator("[data-voice-memo] [data-voice-clock]")
          : page.locator(`[data-voice-pill="recording"][data-voice-mode="${mode}"] [data-voice-clock]`);
        if (view.endsWith("-saved")) await expect.poll(() => counter.count()).toBeGreaterThan(0);
        else await expect(counter).toHaveCount(1);
        await expect(counter.first()).toBeVisible();
        // Mask the stable frame itself; 2px padding covers glyph ink that overhangs the layout box.
        // The lecture card's clock is as wide as its text ("00:05" or "00:05.3") and pushes the Help button beside it:
        // one fixed box holds the button and the clock at the clock's widest form, whatever length was recorded.
        const boxes = view === "lecture-saved" ? await counter.evaluateAll(nodes => nodes.map(node => {
          const probe = node.cloneNode(false);
          probe.textContent = "00:00.0 / 00:00.0";
          probe.style.cssText = "position:absolute;visibility:hidden";
          node.parentNode.append(probe);
          const widest = probe.getBoundingClientRect().width;
          probe.remove();
          const r = node.getBoundingClientRect(), help = node.parentNode.querySelector("[data-help]").getBoundingClientRect();
          return [r.right - widest - (r.left - help.left), Math.min(r.top, help.top), r.right, Math.max(r.bottom, help.bottom)];
        })) : await counter.evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
        if (view === "lecture-saved") boxes.push(...await seekTrackEnds(page.locator(".glass-timeline audio[data-glass-player]")));
        png = await sharp(rawPng).composite(boxes.map(([left, top, right, bottom]) => {
          const x = Math.max(0, Math.floor(left * renderer.dpr) - 2), y = Math.max(0, Math.floor(top * renderer.dpr) - 2);
          const width = Math.min(variant.width, Math.ceil(right * renderer.dpr) + 2) - x, height = Math.min(variant.height, Math.ceil(bottom * renderer.dpr) + 2) - y;
          return { input: { create: { width, height, channels: 4, background: "#FF00FF" } }, left: x, top: y };
        })).png().toBuffer();
      }
    } finally {
      await presentation.evaluate(({ caret, animations }) => {
        caret.remove();
        for (const { animation, currentTime, running } of animations) {
          animation.currentTime = currentTime;
          if (running) animation.play();
        }
      });
      await presentation.dispose();
    }
    // Shell views compare whole; every other flow compares with the shell's chrome masked in capture and reference alike.
    const compareable = image => maskBoxes(image, chromeBoxes, renderer.dpr, variant.width, variant.height);
    const dimensions = await sharp(png).metadata();
    expect.soft([dimensions.width, dimensions.height], "Native capture includes the entire physical window").toEqual([variant.width, variant.height]);
    await writeFile(testInfo.outputPath(`${flow}-${view}-raw.png`), rawPng);
    if (liveCounter) await writeFile(testInfo.outputPath(`${flow}-${view}-comparison.png`), png);
    const key = `${testInfo.project.name}/${name}`;
    inventory.push({ reference: functional ? null : key, surface: `${flow}/${view}`, status: functional ? "functional-evidence-no-pixel-comparison" : proofOnly ? "measurement-only-no-visual-regression-pass" : !updating && Object.hasOwn(approval.approved, key) ? "captain-approved-pixel-compared" : "pending-captain-eye-approval", epoch, seed, runtimeHash, comparisonMask: liveCounter ? view.endsWith("-saved") ? "saved-memo-duration-only" : "captain019-active-audio-counter-only" : null, rawSha256: createHash("sha256").update(rawPng).digest("hex"), sha256: createHash("sha256").update(png).digest("hex") });
    await writeFile(testInfo.outputPath(functional ? "functional-evidence.json" : proofOnly ? "measurements.json" : "pending-approval.json"), JSON.stringify(inventory, null, 2), "utf8");
    const compared = !updating && !proofOnly && !functional && Object.hasOwn(approval.approved, key);
    if (!updating && !proofOnly && !functional && !compared)
      testInfo.annotations.push({ type: "pending-captain-eye-approval", description: `${key}: listed, not pixel-compared` });
    if (compared) {
      let baseline;
      try { baseline = await readFile(path.join(references, key)); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      expect.soft(!!baseline, `Missing checked-in reference ${key}; capture only with OMARKIE_VISUAL_UPDATE=1`).toBe(true);
      if (baseline) {
        expect.soft(approval.approved[key], `Captain approval required for ${key}`).toEqual({ sha256: createHash("sha256").update(baseline).digest("hex"), epoch, seed, runtimeHash });
        const actual = await sharp(await compareable(png)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const expected = await sharp(await compareable(baseline)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const sameSize = actual.info.width === expected.info.width && actual.info.height === expected.info.height;
        const exactPixels = sameSize && actual.data.equals(expected.data);
        if (!exactPixels && sameSize) await sharp(await compareable(png)).composite([{ input: await compareable(baseline), blend: "difference" }]).png().toFile(testInfo.outputPath(`${flow}-${view}-exact-diff.png`));
        expect.soft(exactPixels, `${key}: every decoded RGBA pixel must match, including antialiasing`).toBe(true);
      }
    }
    if ((updating && !functional) || (compared && !chromeBoxes.length)) expect.soft(png, `${flow}/${view}: exact native window screenshot`).toMatchSnapshot(name);
    if (launches(flow) > 1) {
      const first = firstLaunch.get(key), current = await compareable(png);
      if (!first) firstLaunch.set(key, current);
      else if (!first.equals(current)) {
        await writeFile(testInfo.outputPath(`${flow}-${view}-first-launch.png`), first);
        // Approved views gate; a view nobody approved yet is only reported, like the rest of its audit.
        if (compared) expect.soft(false, `${key}: the same view from a second fresh launch must match the first, byte for byte`).toBe(true);
        else testInfo.annotations.push({ type: "unstable-unapproved-view", description: `${key}: differs between two fresh launches` });
      }
    }
    captured.push(view);
  }
  async function close() {
    try {
      expect.soft(captured, `${flow}: every declared view captured`).toEqual(declaredViews);
      expect.soft(errors, "Renderer exceptions").toEqual([]);
      expect.soft(external, "No external network").toEqual([]);
      const identifiers = await publicIdentifiers();
      await writeFile(testInfo.outputPath("public-identifiers.json"), JSON.stringify(identifiers, null, 2), "utf8");
      for (const call of identifiers.calls) expect.soft(call.identifier, `${call.method}: seeded public identifier`).toBe(call.expected);
      if (flow === "swap") expect.soft(identifiers.calls.some(call => call.method === "swapApply"), "Swap preview actually used approved seeded public identifiers").toBe(true);
      await context.tracing.stop({ path: testInfo.outputPath("trace.zip") });
      await writeFile(testInfo.outputPath("environment.json"), JSON.stringify({ variant, epoch, seed, identifierSeed, runtimeHash, runtime,
        purpose: functional ? "functional-recording-save-no-pixel-comparison" : proofOnly ? "measurement-only" : "visual-regression",
        host: { kernel: os.release(), hostname: os.hostname() }, fonts: await page.evaluate(() => [...document.fonts].map(font => ({ family: font.family, status: font.status }))) }, null, 2), "utf8");
    } finally {
      await closeApp();
    }
  }
  return { app, page, env, t, ...fixture, d: copy[variant.language], capture, close, publicIdentifiers };
  } catch (error) {
    try { await closeApp(); }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], "App setup and teardown failed", { cause: cleanupError }); }
    throw error;
  }
}

export function syntheticAgent(env, folder) {
  return async (...args) => {
    const { stdout } = await promisify(execFile)(electronPath, [
      path.join(repository, "electron/omarkie-axi.mjs"), "fold", ...args,
    ], { cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1", OMARKIE_LANGUAGE: "en" }, timeout: 10_000 });
    return decode(stdout);
  };
}

export async function command(page, t, action) {
  const index = commands.findIndex(group => group.items.some(item => item.action === action));
  if (action === "about" || action === "plugins" || action === "preferences") {
    await page.locator(".menu-bar-item > button").first().click();
    const label = action === "about" ? "关于 Omarkie" : action === "plugins" ? "插件管理…" : "偏好设置…";
    await page.locator(".menu-bar-panel").getByRole("menuitem", { name: t(label), exact: true }).click();
  } else {
    assert.notEqual(index, -1, `Unknown shell command ${action}`);
    await page.locator(".menu-bar-item > button").nth(index + 1).click();
    const item = commands[index].items.find(item => item.action === action);
    await page.locator(".menu-bar-panel").getByRole("menuitem", { name: t(item.label), exact: true }).click();
  }
}
export async function sidebar(page) {
  if (!await page.locator(".sidebar").isVisible()) await page.keyboard.press("Control+Shift+L");
  await expect(page.locator(".sidebar")).toBeVisible();
}
export async function glass(page, t) {
  await learning(page, t);
  await rich(page).focus();
  await openGlassFromSaved(page);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
}
export async function stop(page, name, key) {
  await page.locator(".fold-view [role=slider]").press(key);
  await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", name);
}
export async function selectWords(page, paragraph) {
  await paragraph.scrollIntoViewIfNeeded();
  const box = await paragraph.boundingBox();
  assert.ok(box && box.width > 100, "A real paragraph is available for pointer selection");
  await page.mouse.move(box.x + 4, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(160, box.width - 4), box.y + 10, { steps: 8 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString().length ?? 0)).toBeGreaterThan(0);
}

export async function estudioServer(language, { partial = false } = {}) {
  const d = copy[language], calls = [], pending = new Set();
  const chunks = partial ? slotChunks(extractUnits(sourceFor(language, "partial")), "estudio") : [];
  const firstId = chunks[0]?.unitIds[0];
  let disconnect = !partial, held = partial, mode = "valid", last = "valid";
  const server = createServer(async (request, response) => {
    try {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(JSON.parse(body).messages[1].content);
      calls.push(payload.slot);
      assert.equal(payload.slot, "estudio");
      assert.equal(payload.outLang, language);
      // The question after a refused fact gets the same answer: a corrected one would leave nothing to warn about.
      const selected = partial ? "partial" : payload.retry ? last : mode; last = selected; mode = "valid";
      if (disconnect) { disconnect = false; response.destroy(); return; }
      if (held) {
        const gate = { ...Promise.withResolvers(), first: payload.units.some(unit => unit.elementId === firstId) };
        pending.add(gate);
        await gate.promise;
        pending.delete(gate);
        if (response.destroyed) return;
      }
      const evidenceFor = quote => {
        const unit = payload.units.flatMap(unit => unit.cells ?? [unit]).find(unit => unit.text.includes(quote));
        assert.ok(unit, `Synthetic quote exists: ${quote}`);
        return [{ elementId: unit.elementId, quote }];
      };
      const fact = text => ({ text, stars: 0, evidence: evidenceFor(text) });
      const unit = selected === "partial" ? payload.units.find(unit => unit.text.length > 30) : null;
      if (selected === "partial") assert.ok(unit, "Partial chunk contains an actual source sentence");
      const reply = selected === "partial" ? { oneLiner: fact(unit.text.split(". ")[0]), caso: [], vs: [], numeros: [], flujo: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], gaps: [], cards: [] }
        : selected === "left-only" ? { caso: [{ ...fact(d.typical), entity: d.title }], vs: [], numeros: [], flujo: [],
          bloques: [{ kind: "tx", bullets: [fact(d.first)] }], nunca: [], buzzwords: [], mnemonics: [], gaps: [], cards: [] }
        : selected === "invalid" ? [] : { oneLiner: fact(d.lead), caso: [{ ...fact(d.typical), entity: d.title }],
        vs: [{ title: d.table, columns: [d.column], rows: [[d.left, d.leftAction], [d.right, d.rightAction]].map(([label, text]) => ({
          label, stars: 0, cells: [{ text, evidence: [...evidenceFor(text), ...evidenceFor(label), ...evidenceFor(d.column), ...evidenceFor(d.table)] }],
        })) }],
        numeros: [{ label: d.unit, value: "5", unit: "min", consequence: d.result, decisive: true, stars: 1, evidence: evidenceFor(d.measure) }],
        flujo: [{ title: d.title, nodes: [{ id: "close", text: d.first, evidence: evidenceFor(d.first) }, { id: "open", text: d.next, evidence: evidenceFor(d.next) }], edges: [{ from: "close", to: "open" }] }],
        bloques: [], nunca: [{ ...fact(d.never), why: d.why, evidence: evidenceFor(`${d.never} ${d.why}`) }], buzzwords: [], mnemonics: [], gaps: [],
        cards: [[d.left, d.leftAction], [d.right, d.rightAction]].map(([q, a]) => ({ q, a, evidence: [...evidenceFor(q), ...evidenceFor(a)] })),
      };
      if (selected === "warning") reply.oneLiner = { ...reply.oneLiner, text: "Wait 900 min." };
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content: typeof reply === "string" ? reply : JSON.stringify(reply) } }] }));
    } catch (error) { calls.push(`ERROR: ${error.message}`); response.writeHead(500).end(); }
  });
  const port = Number(process.env.OMARKIE_BENCH_PORT ?? 48164);
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536, "OMARKIE_BENCH_PORT must be a fixed local fixture port");
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const release = () => { held = false; for (const gate of pending) gate.resolve(); };
  return { origin: `http://127.0.0.1:${server.address().port}/v1`, calls, total: chunks.length,
    hold: () => { held = true; }, release, reply: value => { mode = value; },
    releaseFirst: () => { const first = [...pending].find(gate => gate.first); assert.ok(first, "The first source chunk reached the synthetic endpoint"); first.resolve(); },
    close: async () => { release(); server.closeAllConnections(); server.close(); await once(server, "close"); } };
}
