import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Stands in for the three programs: it writes down everything it was given, then answers as the real one does.
// The sign-in and failure words are the ones claude 2.1.358, codex 0.180.0 and gemini 0.74.1 print.
const standIn = (bin, name) => `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const bin = ${JSON.stringify(bin)}, name = ${JSON.stringify(name)}, args = process.argv.slice(2);
const mode = fs.readFileSync(path.join(bin, "mode"), "utf8");
const files = fs.readdirSync(".", { recursive: true });
const log = stdin => fs.appendFileSync(path.join(bin, "log.jsonl"), JSON.stringify({ name, args, stdin, env: process.env, files, folder: process.cwd(), pid: process.pid }) + "\\n");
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
  else if (mode === "limit") stop(1, "You've hit your weekly limit · resets Jan 1, 2027, 11am (Europe/Madrid)");
  else if (mode === "hang" || (mode === "hang-second" && sent === 2)) setInterval(() => {}, 1000);
  else if (mode === "chat") stop(0, "I would rather talk about the weather.");
  else if (/^Note 1: /.test(text)) stop(0, JSON.stringify({ order: [{ note: 2, quote: "2.1" }, { note: 1, quote: "1.1" }], links: [{ from: "2.1", to: "1.1", why: "Both open a guide" }, { from: "2.1", to: "9.9", why: "Names a quote nobody gave" }] }));
  else {
    const near = text.split("\\n").find(line => /^[A-Z].*\\w \\w+ \\w/.test(line)).split(" ").slice(0, 5).join(" ");
    stop(0, "\`\`\`json\\n" + JSON.stringify({ quotes: [near, "words the note never says"], cards: [{ near, question: "What comes first?", answer: "The opening line." }, { near: "words the note never says", question: "Q?", answer: "A" }] }) + "\\n\`\`\`");
  }
}
`;

/** Puts the stand-in programs in `bin`. setMode chooses how they answer; calls gives what each was started with. */
export async function installStandIns(bin, ids = ["claude", "codex", "gemini"]) {
  await mkdir(bin, { recursive: true });
  for (const id of ids) { await writeFile(path.join(bin, id), standIn(bin, id)); await chmod(path.join(bin, id), 0o755); }
  const log = path.join(bin, "log.jsonl"), setMode = text => writeFile(path.join(bin, "mode"), text);
  await writeFile(log, "");
  await setMode("ok");
  return { setMode, calls: async () => (await readFile(log, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line)) };
}
