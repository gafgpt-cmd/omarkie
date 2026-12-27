import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// L4: one sentence in the Tutor box, an agent connected. Local drafts and the agent's pieces share one run id,
// the drafts tray opens, one Undo takes the run back, and "only cards, no videos" leaves only cards.
if (process.platform === "win32") process.exit(0);
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-tutor-")));
const vault = path.join(home, "vault"), doc = "sepsis.md", file = path.join(vault, doc);
const intro = "**Sepsis** is organ dysfunction caused by a dysregulated host response to infection.";
const source = `# Sepsis

${intro} Screen with qSOFA at the bedside and repeat it after every change in care.

## Recognition

Lactate: a marker of tissue hypoperfusion that guides fluid resuscitation and tells you when to escalate.

Septic shock is sepsis with a vasopressor need to keep **MAP** at 65 mmHg or more and a lactate above 2 mmol/L despite fluids.

## Treatment

Give 30 mL/kg of crystalloid within the first 3 hours for hypotension or a high lactate, and reassess after each bolus.

Start a vasopressor when MAP stays below 65 mmHg after fluids; norepinephrine is first line and vasopressin is the second agent.

Give broad antibiotics within the first hour once cultures are drawn; narrow them when the culture results come back.

## Source control

Drain the abscess, remove the infected line and debride dead tissue as early as the patient allows.
`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: hash(source), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = path.resolve("electron/omarkie-axi.mjs");
const axi = async (...args) => decode((await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 })).stdout);
const agentPieces = [
  { kind: "sticky", near: "qSOFA", text: "qSOFA: breathing rate, mental state, systolic pressure." },
  { kind: "cover", near: "30 mL/kg" },
  { kind: "sticker", near: "norepinephrine is first line", sticker: "star" },
  { kind: "card", near: "within the first hour", question: "When do antibiotics start?", answer: "Within the first hour, after cultures." },
  { kind: "card", near: "norepinephrine is first line", question: "Which vasopressor, in which order?", answer: "| Order | Drug |\n|---|---|\n| First | norepinephrine |\n| Second | vasopressin |" },
  { kind: "link", near: "Drain the abscess", url: "https://youtu.be/abc123", title: "Source control" },
];

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const panel = page.getByRole("complementary", { name: "Tutor" });
const glass = request => page.evaluate(request => window.desktop.glass({ note: "sepsis.md", ...request }), request);
const drafts = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted && magnet.fields?.proposed);
const typeOf = magnet => magnet.kind === "card" ? magnet.fields.card : magnet.kind !== "sticky" ? magnet.kind
  : /^Not defined/.test(magnet.fields.text) ? "gap" : /^Outline/.test(magnet.fields.text) ? "outline" : "note";
// One study run: the sentence goes in, a waiting agent claims the ask and answers with pieces quoting the note.
async function study(sentence) {
  const waiting = axi("poll", "--owner", "Test agent", "--wait");
  await expect(panel).toContainText("Test agent", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Study it up", exact: true }).click();
  await panel.getByRole("textbox", { name: "One sentence: what to make (optional)" }).fill(sentence);
  await panel.getByRole("button", { name: "Send: Study it up", exact: true }).click();
  const { ask } = await waiting;
  assert.equal(ask.verb, "study");
  assert.equal(ask.question, sentence);
  assert.ok((await axi("ask", "view", ask.id, "--full")).ask.paragraph.includes("## Source control"), "the agent reads the whole note");
  await axi("reply", ask.id, "--text", JSON.stringify({ pieces: agentPieces }));
  await expect(panel.getByText("The agent's drafts joined the run. Review them in the drafts tray.")).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await drafts()).some(magnet => magnet.fields.by === "Test agent"), { timeout: 15_000 }).toBe(true);
  return drafts();
}

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich.getByRole("heading", { name: "Sepsis", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const toggle = page.getByRole("button", { name: "Layers", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await expect(page.locator("html")).toHaveAttribute("data-study-selection", "ready");
  await rich.getByText("Drain the abscess", { exact: false }).selectText();
  await page.keyboard.press("Alt+Enter");
  await page.getByRole("group", { name: "Selection actions" }).getByRole("button", { name: "Ask Tutor", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Study it up", exact: true })).toHaveAttribute("title", /works offline/);

  // Run 1: everything. One run id over local and agent pieces, >= 8 piece types, the tray opens.
  const marks = await study("study this up for the exam");
  const runs = new Set(marks.map(magnet => magnet.fields.run));
  assert.equal(runs.size, 1, `one run id: ${[...runs]}`);
  const types = new Set(marks.map(typeOf));
  assert.ok(types.size >= 8, `piece types: ${[...types]}`);
  assert.ok(marks.some(magnet => magnet.fields.by === "local") && marks.some(magnet => magnet.fields.by === "Test agent"));
  await expect(page.locator("[data-draft-tray-toggle]")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("[data-draft-tray-toggle]")).toBeInViewport();

  // Better draft cards: the study task lets a card answer with a table, so it shows as one; a plain answer stays as typed.
  const prompt = question => page.getByRole("region", { name: question, exact: true });
  await prompt("Which vasopressor, in which order?").getByRole("button", { name: "Show answer", exact: true }).click();
  await expect(prompt("Which vasopressor, in which order?").getByRole("row", { name: "Second vasopressin", exact: true })).toBeVisible();
  await prompt("When do antibiotics start?").getByRole("button", { name: "Show answer", exact: true }).click();
  await expect(prompt("When do antibiotics start?").getByText("Within the first hour, after cultures.", { exact: true })).toBeVisible();
  await expect(prompt("When do antibiotics start?").getByRole("table")).toHaveCount(0);

  // One Undo takes the whole run back; the note never changed.
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));

  // Run 2: "only cards, no videos" keeps cards only, local and agent alike.
  const cards = await study("only cards, no videos");
  assert.ok(cards.length >= 3);
  assert.deepEqual([...new Set(cards.map(typeOf))].sort(), ["fold", "prompt"]);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("study up tutor desktop: ok");
