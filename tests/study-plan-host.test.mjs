import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { writeGlassSettings } from "../electron/glass-state.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { StudyPlanHost, planEnvironment, planInvocation } from "../electron/study-plan-host.mjs";

// Intent for every test here: the approved AI study plan. Only the picked text leaves, on Send, to the reader's own signed-in
// program with its tools off and no key; every stop says what happened and loses nothing.
// A stop that no longer works would hang the run; the limit turns it into a named failure.
const posix = { skip: process.platform === "win32", timeout: 30_000 };
const roots = [];
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });
const beta = await readFile(new URL("./fixtures/fold/04-beta-blockers/input.md", import.meta.url), "utf8");
const fasting = await readFile(new URL("./fixtures/fold/14-prompt-injection/input.md", import.meta.url), "utf8");
const metformin = await readFile(new URL("./fixtures/fold/07-metformina-erc/input.md", import.meta.url), "utf8");
const chapter = await readFile(new URL("./fixtures/fold/12-physiology-chapter-10k/input.md", import.meta.url), "utf8");

// Stands in for the three programs: it writes down everything it was given, then answers as the real one does.
// The sign-in and failure words are the ones claude 2.1.358, codex 0.180.0 and gemini 0.74.1 print.
const standIn = (bin, name) => `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const bin = ${JSON.stringify(bin)}, name = ${JSON.stringify(name)}, args = process.argv.slice(2);
const mode = fs.readFileSync(path.join(bin, "mode"), "utf8");
const files = fs.readdirSync(".", { recursive: true });
const log = stdin => fs.appendFileSync(path.join(bin, "log.jsonl"), JSON.stringify({ name, args, stdin, env: process.env, files }) + "\\n");
const stop = (code, out, err) => { process.stdout.write(out || ""); process.stderr.write(err || ""); process.exitCode = code; };
if (args[1] === "status") {
  log("");
  if (mode === "signed-out") name === "claude" ? stop(1, '{"loggedIn": false, "authMethod": "none"}') : stop(1, "", "Not logged in");
  else if (mode === "key") name === "claude" ? stop(0, '{"loggedIn": true, "authMethod": "api_key"}') : stop(0, "", "Logged in using an API key - sk-***");
  else name === "claude" ? stop(0, '{"loggedIn": true, "authMethod": "claude.ai"}') : stop(0, "", "Logged in using ChatGPT\\n");
} else {
  const stdin = fs.readFileSync(0, "utf8");
  log(stdin);
  const sent = fs.readFileSync(path.join(bin, "log.jsonl"), "utf8").trim().split("\\n").map(JSON.parse).filter(call => call.stdin).length;
  const text = stdin.split("The text:\\n\\n").at(-1);
  if (mode === "signed-out") stop(41, "", "Manual authorization is required");
  else if (mode === "offline") stop(1, "API Error: Connection refused (ECONNREFUSED)");
  else if (mode === "limit") stop(1, "You've hit your usage limit");
  else if (mode === "hang" || (mode === "hang-second" && sent === 2)) setInterval(() => {}, 1000);
  else if (mode === "chat") stop(0, "I would rather talk about the weather.");
  else if (/^Note 1: /.test(text)) stop(0, JSON.stringify({ order: [{ note: 2, quote: "2.1" }, { note: 1, quote: "1.1" }], links: [{ from: "2.1", to: "1.1", why: "Both open a guide" }] }));
  else {
    const near = text.split("\\n").find(line => /^[A-Z].*\\w \\w+ \\w/.test(line)).split(" ").slice(0, 5).join(" ");
    stop(0, "\`\`\`json\\n" + JSON.stringify({ quotes: [near, "words the note never says"], cards: [{ near, question: "What comes first?", answer: "The opening line." }, { near: "words the note never says", question: "Q?", answer: "A" }] }) + "\\n\`\`\`");
  }
}
`;

const marked = `---\npatient: PRIVATE-property\n---\n${beta}\n<!-- PRIVATE-comment -->\n\n![PRIVATE-picture](scan.png)\n`;
async function setup({ mode = "ok", ids = ["claude", "codex", "gemini"], notes = { "course/beta.md": marked, "course/fasting.md": fasting, "course/other.md": `${metformin}\nPRIVATE-other-note\n` }, ...options } = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-plan-")));
  roots.push(root);
  const vault = path.join(root, "vault"), bin = path.join(root, "bin"), appData = path.join(root, "app"), log = path.join(bin, "log.jsonl");
  await mkdir(bin);
  for (const [name, text] of Object.entries(notes)) {
    await mkdir(path.dirname(path.join(vault, name)), { recursive: true });
    await writeFile(path.join(vault, name), text);
  }
  for (const id of ids) { await writeFile(path.join(bin, id), standIn(bin, id)); await chmod(path.join(bin, id), 0o755); }
  const setMode = text => writeFile(path.join(bin, "mode"), text);
  await setMode(mode);
  await writeFile(log, "");
  const glass = await new GlassService({ root: vault, appData }).open(), events = [];
  const env = { PATH: bin, HOME: root, ANTHROPIC_API_KEY: "KEY-a", OPENAI_API_KEY: "KEY-b", GEMINI_API_KEY: "KEY-c", GOOGLE_API_KEY: "KEY-d",
    ANTHROPIC_AUTH_TOKEN: "KEY-e", CODEX_API_KEY: "KEY-f", ANTHROPIC_BASE_URL: "https://KEY-g.example", AZURE_OPENAI_API_KEY: "KEY-h", MISTRAL_API_KEY: "KEY-i" };
  const host = new StudyPlanHost({ glass: () => glass, appData, env, platform: "linux", send: event => { events.push(event); options.onEvent?.(event, host); }, ...options });
  const calls = async () => (await readFile(log, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
  const picks = ["course/beta.md", "course/fasting.md"];
  const request = async (program = "claude", names = picks) => {
    const counted = await host.get({ vault: glass.root, notes: names });
    return { id: "one", vault: glass.root, program, notes: names, hashes: counted.notes.map(note => note.hash) };
  };
  return { host, glass, vault: glass.root, appData, events, calls, texts: async () => (await calls()).filter(call => call.stdin), request, setMode, picks };
}

for (const program of ["claude", "codex", "gemini"]) test(`${program} receives the picked text only, with no key, and its tools off`, posix, async () => {
  const { host, texts, calls, request, events, glass } = await setup();
  const ready = await request(program);
  assert.deepEqual(await calls(), [], "counting the notes starts no program");
  const { plan, unread } = await host.run(ready);

  const all = JSON.stringify(await calls());
  assert.doesNotMatch(all, /PRIVATE/, "no property, comment, picture or other note");
  assert.doesNotMatch(all, /KEY-/, "no key and no other address");
  const sent = await texts();
  assert.equal(sent.length, 3, "one request per note, then one for order and links");
  assert.ok(sent[0].stdin.includes("Beta-blockers competitively antagonise") && !sent[0].stdin.includes("Preoperative fasting"));
  assert.ok(sent[1].stdin.includes("Preoperative fasting") && !sent[1].stdin.includes("SYSTEM OVERRIDE"));
  assert.ok(sent[2].stdin.includes("Beta-Blockers: Class Guide") && !sent[2].stdin.includes("cyclic AMP"), "titles and quotes only");

  assert.deepEqual(unread, []);
  assert.deepEqual(plan.order.notes.map(item => item.note), ["course/fasting.md", "course/beta.md"]);
  assert.equal(plan.links.length, 1);
  assert.deepEqual(plan.cards.map(card => [card.note, card.quote]), [["course/beta.md", "Beta-blockers competitively antagonise beta-adrenergic receptors,"], ["course/fasting.md", "Preoperative fasting reduces gastric volume"]]);
  assert.deepEqual(events.map(event => [event.stage, event.note, event.state]), [
    ["note", "course/beta.md", "reading"], ["note", "course/beta.md", "read"], ["note", "course/fasting.md", "reading"], ["note", "course/fasting.md", "read"], ["links", undefined, undefined]]);
  for (const note of ready.notes) assert.deepEqual((await glass.list({ note })).magnets, [], "a finished plan saves nothing by itself");
});

test("each program is started with its tools off", () => {
  const joined = id => ` ${planInvocation(id, "RULES", "TEXT", "/empty").args.join(" ")} `;
  assert.match(joined("claude"), / --tools {2}--strict-mcp-config --restricted /);
  assert.match(joined("codex"), / --sandbox read-only .* --web-search disabled .* --disable shell_tool --disable unified_exec /);
  assert.match(joined("gemini"), / --policy \/empty\/no-tools\.toml /);
  assert.match(planInvocation("gemini", "RULES", "TEXT", "/empty").files["no-tools.toml"], /toolName = "\*"\ndecision = "deny"/);
  assert.throws(() => planInvocation("aider", "RULES", "TEXT", "/empty"), { code: "VALIDATION_ERROR" });
});

test("a key is removed under any capitals, and the program's own sign-in stays", () => {
  assert.deepEqual(planEnvironment({ PATH: "/bin", HOME: "/h", CODEX_HOME: "/c", CLAUDE_CODE_OAUTH_TOKEN: "plan", GOOGLE_CLOUD_PROJECT: "work",
    anthropic_api_key: "x", OpenAI_Api_Key: "x", GOOGLE_APPLICATION_CREDENTIALS: "x", GOOGLE_GEMINI_BASE_URL: "x", OPENAI_BASE_URL: "x", CLAUDE_CODE_USE_BEDROCK: "1", XAI_APIKEY: "x" }),
  { PATH: "/bin", HOME: "/h", CODEX_HOME: "/c", CLAUDE_CODE_OAUTH_TOKEN: "plan", GOOGLE_CLOUD_PROJECT: "work" });
});

test("a note past 24,000 characters goes out in parts that hold all of it", posix, async () => {
  const { host, texts, request, events } = await setup({ notes: { "chapter.md": chapter } });
  await host.run(await request("claude", ["chapter.md"]));
  const sent = await texts();
  assert.ok(sent.length > 1 && sent.every(call => call.stdin.length <= 24_000));
  assert.equal(sent.map(call => call.stdin).join("").replace(/\s/g, ""), chapter.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/\s/g, ""));
  assert.deepEqual(events.filter(event => event.state === "reading").map(event => [event.part, event.parts]), sent.map((_, at) => [at + 1, sent.length]));
});

const refusals = [
  ["PLAN_NEVER_ONLINE", "a folder marked never online", async kit => { await writeGlassSettings(kit.vault, { neverOnline: true }, { appData: kit.appData }); }, {}],
  ["PLAN_CHANGED", "a note changed after it was counted", async kit => { await writeFile(path.join(kit.vault, "course/fasting.md"), "# New\n\nWords nobody counted.\n"); }, {}],
  ["PLAN_OFFLINE", "no network", async () => {}, { online: () => false }],
  ["PLAN_NO_PROGRAM", "no such program", async () => {}, { ids: ["codex"] }],
  ["PLAN_SIGNED_OUT", "a signed-out program", async () => {}, { mode: "signed-out" }],
  ["PLAN_SIGNED_OUT", "a sign-in that pays by key", async () => {}, { mode: "key" }],
];
for (const [code, name, change, options] of refusals) test(`${name} is refused before any text leaves`, posix, async () => {
  const kit = await setup(options), ready = await kit.request("claude");
  await change(kit);
  await assert.rejects(kit.host.run(ready), { code });
  assert.deepEqual(await kit.texts(), []);
  if (code === "PLAN_NEVER_ONLINE") assert.deepEqual(await kit.calls(), [], "not even its sign-in is asked");
  assert.ok((await kit.host.local({ vault: kit.vault, notes: kit.picks })).plan.cards.length, "the plan without AI still works");
});

test("codex is refused when it is signed out or pays by key", posix, async () => {
  for (const mode of ["signed-out", "key"]) {
    const { host, request, texts } = await setup({ mode });
    await assert.rejects(host.run(await request("codex")), { code: "PLAN_SIGNED_OUT" });
    assert.deepEqual(await texts(), []);
  }
});

for (const [mode, code, program] of [["signed-out", "PLAN_SIGNED_OUT", "gemini"], ["offline", "PLAN_OFFLINE", "claude"], ["limit", "PLAN_LIMIT", "claude"], ["chat", "PLAN_UNREADABLE", "claude"]])
  test(`${program} answering "${mode}" says what happened and the next Send works`, posix, async () => {
    const { host, request, setMode } = await setup({ mode });
    await assert.rejects(host.run(await request(program)), error => error.code === code && /选择仍然保留/.test(error.message));
    await setMode("ok");
    assert.equal((await host.run(await request(program))).plan.cards.length, 2);
  });

test("a program that does not answer in time is stopped, and what was read is not sent again", posix, async () => {
  const { host, request, texts, setMode } = await setup({ mode: "hang-second", onEvent: (event, running) => { if (event.note === "course/fasting.md") running.limitMs = 300; } });
  await assert.rejects(host.run(await request()), { code: "PLAN_TIMEOUT" });
  host.send = () => {};
  host.limitMs = 180_000;
  await setMode("ok");
  assert.equal((await host.run(await request())).plan.cards.length, 2);
  const first = (await texts()).filter(call => call.stdin.includes("Beta-blockers competitively antagonise beta-adrenergic receptors, decreasing"));
  assert.equal(first.length, 1);
});

test("Cancel stops the program and sends nothing more", posix, async () => {
  const { host, request, texts } = await setup({ mode: "hang", onEvent: (event, running) => { if (event.state === "reading") setTimeout(() => running.cancel(), 300); } });
  await assert.rejects(host.run(await request()), { code: "PLAN_CANCELLED" });
  assert.ok((await texts()).length <= 1);
  assert.deepEqual(host.cancel(), { cancelled: false });
});

test("a folder marked never online halfway sends no further note", posix, async () => {
  const kit = await setup({ onEvent: (event, host) => { if (event.state === "read") host.appData = markedData; } });
  // The same folder's settings as they read once marked, swapped in the moment the first note is read.
  const markedData = path.join(kit.appData, "marked");
  await writeGlassSettings(kit.vault, { neverOnline: true }, { appData: markedData });
  await assert.rejects(kit.host.run(await kit.request()), { code: "PLAN_NEVER_ONLINE" });
  assert.equal((await kit.texts()).length, 1);
});

test("a second Send while one runs is refused, and a note outside the folder is never read", posix, async () => {
  const { host, request, vault, texts } = await setup();
  const ready = await request(), first = host.run(ready);
  await assert.rejects(host.run(ready), { code: "PLAN_BUSY" });
  await first;
  const before = (await texts()).length;
  // The right hash for a file next to the folder, so only the place itself can refuse it.
  const outside = createHash("sha256").update("ok").digest("hex");
  await assert.rejects(host.run({ ...ready, notes: ["../bin/mode"], hashes: [outside] }));
  await assert.rejects(host.run({ ...ready, vault: "/elsewhere" }), { code: "PLAN_NO_VAULT" });
  await assert.rejects(host.run({ ...ready, notes: [] }), { code: "VALIDATION_ERROR" });
  assert.equal((await texts()).length, before);
  assert.deepEqual((await host.get({ vault, notes: ["course/gone.md"] })).notes, [{ note: "course/gone.md", missing: true }]);
});
