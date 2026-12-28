// `study-plan:*` IPC behind the board's AI study plan. It reads the picked notes and, on Send only, hands their text to the
// reader's own signed-in program. It holds no write path: a piece is saved by the board, once the reader accepts it.

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  LINK_INSTRUCTIONS, NOTE_INSTRUCTIONS, buildPlan, linkRequest, localPlan, noteSize, noteTitle, readLinkReply, readNoteReply, sentText, splitNote,
} from "../shared/study-plan.mjs";
import { readGlassSettings } from "./glass-state.mjs";
import { t } from "./i18n.mjs";
import { decodeText } from "./store.mjs";
import { TUTOR_AGENT_CATALOG, agentSearchPath, detectInstalledAgents, runAgentProgram } from "./tutor-agents.mjs";

const programs = TUTOR_AGENT_CATALOG.filter(entry => ["claude", "codex", "gemini"].includes(entry.id));
const requestLimitMs = 180_000, statusLimitMs = 20_000;
const fail = (message, code) => Object.assign(new Error(message), { code });
const hashOf = text => createHash("sha256").update(text).digest("hex");
const isMissing = error => ["ENOENT", "ENOTDIR"].includes(error?.code) || /not found in this vault/u.test(error?.message ?? "");

// A key or another address would bill a key or send the notes elsewhere, so none reaches the program. What is left is its own
// sign-in: CLAUDE_CODE_OAUTH_TOKEN is the plan's token, and a work account on Gemini needs its project's name.
const keptNames = new Set(["CODEX_HOME", "GEMINI_CLI_HOME", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT_ID"]);
const removedNames = /^(?:ANTHROPIC|OPENAI|CODEX|GEMINI|GOOGLE|CODE_ASSIST|AZURE_OPENAI)_|^CLAUDE_CODE_USE_|API_?KEY|(?:^|_)(?:AUTH|ACCESS|BEARER)_?TOKEN/i;
export function planEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => keptNames.has(name.toUpperCase()) || !removedNames.test(name)));
}

const codexOff = ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "hooks", "image_generation", "browser_use", "computer_use",
  "multi_agent", "tool_suggest", "code_mode_host", "goals", "sleep_tool"];
const geminiSettings = {
  security: { auth: { selectedType: "oauth-personal", enforcedType: "oauth-personal" } },
  tools: { core: [] }, hooksConfig: { enabled: false }, skills: { enabled: false },
  experimental: { enableAgents: false }, privacy: { usageStatisticsEnabled: false },
};

/** How each program answers once with its tools off, away from the reader's own settings. `folder` is empty and its own. */
export function planInvocation(id, instructions, text, folder) {
  if (id === "claude") return { stdin: text, args: ["-p", "--output-format", "text", "--no-session-persistence", "--tools", "",
    "--strict-mcp-config", "--restricted", "--setting-sources", "", "--disable-slash-commands", "--system-prompt", instructions] };
  if (id === "codex") return { stdin: `${instructions}\n\nThe text:\n\n${text}`, args: ["exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check",
    "--color", "never", "--ignore-user-config", "--ignore-rules", "--web-search", "disabled", "--no-subagents", "--no-read-memories",
    ...["skills.include_instructions=false", "include_environment_context=false", "include_permissions_instructions=false", "project_doc_max_bytes=0"].flatMap(value => ["-c", value]),
    ...codexOff.flatMap(name => ["--disable", name]), "-"] };
  // The empty .env is found before the one in the home folder, whose keys Gemini CLI would load. It reads neither file
  // unless the folder is trusted by the environment: its --skip-trust flag comes too late for that.
  if (id === "gemini") return { stdin: text, args: ["-p", instructions, "--output-format", "text", "--skip-trust",
    "--policy", path.join(folder, "no-tools.toml"), "-e", "none", "--allowed-mcp-server-names", "none"],
  env: { GEMINI_CLI_TRUST_WORKSPACE: "true", NO_BROWSER: "true" },
  files: { ".gemini/settings.json": JSON.stringify(geminiSettings), ".gemini/.env": "", "no-tools.toml": "[[rule]]\ntoolName = \"*\"\ndecision = \"deny\"\npriority = 999\n" } };
  throw fail(t("Choose Claude Code, Codex or Gemini CLI."), "VALIDATION_ERROR");
}

const signedOut = name => fail(t("{{program}} is not signed in to a plan. Sign in inside {{program}}, then send again. Nothing was saved, and your picks are kept.", { program: name }), "PLAN_SIGNED_OUT");
const offline = () => fail(t("This computer is offline, or the program could not reach its service. Your picks are kept; send again once you are online."), "PLAN_OFFLINE");
const cancelled = () => fail(t("Cancelled. Nothing was saved, and your picks are kept."), "PLAN_CANCELLED");

/** What a failed run means to the reader. */
export function planFailure(error, program) {
  if (error?.name === "AbortError") return cancelled();
  const said = `${error?.stdout ?? ""}\n${error?.stderr ?? ""}`;
  if (error?.exitCode === 41 || /not logged in|please run \/login|manual authorization is required/i.test(said)) return signedOut(program.label);
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|getaddrinfo|waiting for network|error sending request/i.test(said)) return offline();
  if (error?.code === "AGENT_TIMEOUT") return fail(t("{{program}} did not answer within 3 minutes, so it was stopped. Nothing was saved, and your picks are kept.", { program: program.label }), "PLAN_TIMEOUT");
  if (error?.code === "AGENT_MISSING") return missing(program.label);
  const line = said.trim().split("\n").map(text => text.trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? error?.message ?? "";
  if (/(?:usage|rate) limit|limit reached|hit your [^\n]{0,40}limit|quota|too many requests/i.test(said)) return fail(t("{{program}} says your plan has no allowance left for now: “{{reason}}” Nothing was saved, and your picks are kept.", { program: program.label, reason: line }), "PLAN_LIMIT");
  if (/unknown option|unexpected argument|unknown argument|unknown feature/i.test(said)) return fail(t("This version of {{program}} is too old to run with its tools off. Update it, then send again.", { program: program.label }), "PLAN_OLD_PROGRAM");
  return fail(t("{{program}} stopped: {{reason}} Nothing was saved, and your picks are kept.", { program: program.label, reason: line }), "PLAN_FAILED");
}
const missing = name => fail(t("{{program}} is not installed on this computer. Choose another program, or plan without AI.", { program: name }), "PLAN_NO_PROGRAM");

export class StudyPlanHost {
  /**
   * @param {object} options
   * @param {() => any} options.glass the open GlassService of the current vault, or null.
   * @param {(event: object) => void} options.send progress sink.
   * @param {() => boolean} options.online whether the computer has a network at all.
   */
  constructor({ glass, send, appData, online = () => true, env = process.env, platform = process.platform, limitMs = requestLimitMs }) {
    Object.assign(this, { glass, send, appData, online, env, platform, limitMs });
    this.running = null;
    this.settled = this.stopped = null;
    // Answers of a run that stopped halfway, so sending again does not spend the plan twice on the same text.
    this.answers = { root: null, byText: new Map() };
  }

  #vault(vault) {
    const glass = this.glass();
    if (!glass || vault !== glass.root) throw fail(t("Open a note folder before planning."), "PLAN_NO_VAULT");
    return glass;
  }

  async #neverOnline(glass) {
    return (await readGlassSettings(glass.root, { appData: this.appData })).neverOnline;
  }

  async #read(glass, name) {
    const { note, file } = await glass.validateNote(name);
    const markdown = decodeText(await readFile(file)).content;
    return { note, markdown, sent: sentText(markdown) };
  }

  #picked(request) {
    const notes = request?.notes;
    if (!Array.isArray(notes) || !notes.length || notes.length > 5000 || !notes.every(note => typeof note === "string") || new Set(notes).size !== notes.length)
      throw fail(t("Pick at least one note."), "VALIDATION_ERROR");
    return notes;
  }

  /** What the panel names before Send: the programs here, and each picked note's size as it would be sent. Starts no program. */
  async get(request) {
    const glass = this.#vault(request?.vault), notes = [];
    for (const name of this.#picked(request)) {
      try {
        const { note, markdown, sent } = await this.#read(glass, name);
        notes.push({ note, ...noteSize(markdown), hash: hashOf(sent) });
      } catch (error) {
        if (!isMissing(error)) throw error;
        notes.push({ note: name, missing: true });
      }
    }
    const installed = await detectInstalledAgents({ env: this.env, platform: this.platform, catalog: programs });
    return { notes, neverOnline: await this.#neverOnline(glass), programs: installed.map(({ id, label }) => ({ id, label })) };
  }

  /** Folder order and offline cards. Starts no program and needs no network. */
  async local(request) {
    const glass = this.#vault(request?.vault), notes = [];
    for (const name of this.#picked(request)) notes.push(await this.#read(glass, name));
    return { plan: localPlan(notes, { labels: { placeholder: "[…]" } }), unread: [], dropped: 0 };
  }

  cancel(request) {
    // A run still waiting for its folder to open is not here yet: its id stops it on arrival.
    this.stopped = request?.id ?? null;
    this.running?.abort();
    return { cancelled: this.running !== null };
  }

  /** Stops the program, and waits until its temporary folder is gone. */
  async close() {
    this.cancel();
    await this.settled;
  }

  /** `run {vault, program, notes, hashes}`: sends the picked notes. `hashes` are the ones the panel counted. */
  async run(request) {
    if (this.running) throw fail(t("A study plan is already being made."), "PLAN_BUSY");
    const controller = this.running = new AbortController(), { promise, resolve } = Promise.withResolvers();
    this.settled = promise;
    if (request?.id && request.id === this.stopped) controller.abort();
    let folder = null;
    try {
      const glass = this.#vault(request?.vault), names = this.#picked(request);
      const allowed = async () => {
        if (controller.signal.aborted) throw cancelled();
        this.#vault(glass.root);
        if (await this.#neverOnline(glass)) throw fail(t("This folder never goes online, so nothing was sent. You can plan without AI."), "PLAN_NEVER_ONLINE");
        if (controller.signal.aborted) throw cancelled();
      };
      await allowed();
      const chosen = programs.find(entry => entry.id === request.program);
      if (!chosen) throw fail(t("Choose Claude Code, Codex or Gemini CLI."), "VALIDATION_ERROR");
      const [program] = await detectInstalledAgents({ env: this.env, platform: this.platform, catalog: [chosen] });
      if (!program) throw missing(chosen.label);
      if (!this.online()) throw offline();

      const notes = [];
      for (const [at, name] of names.entries()) {
        const note = await this.#read(glass, name);
        if (hashOf(note.sent) !== request.hashes?.[at]) throw fail(t("A picked note changed since it was counted. Check the count, then send again. Nothing was sent."), "PLAN_CHANGED");
        notes.push({ ...note, parts: splitNote(note.sent), title: noteTitle(note.note, note.sent), quotes: [], cards: [] });
      }
      if (!notes.some(note => note.parts.length)) throw fail(t("The picked notes have no text to send."), "PLAN_EMPTY");

      if (this.answers.root !== glass.root) this.answers = { root: glass.root, byText: new Map() };
      const env = planEnvironment(this.env);
      if (this.platform !== "win32") env.PATH = agentSearchPath(this.env, this.platform).join(":");
      folder = await mkdtemp(path.join(os.tmpdir(), "omarkie-plan-"));
      const start = (invocation, timeoutMs) => runAgentProgram({ binary: program.path, name: program.label, cwd: folder, signal: controller.signal, timeoutMs,
        args: invocation.args, stdin: invocation.stdin ?? null, env: { ...env, ...invocation.env } });
      const ask = async (instructions, text) => {
        const key = hashOf(JSON.stringify([program.id, instructions, text])), known = this.answers.byText.get(key);
        if (known !== undefined) return known;
        const invocation = planInvocation(program.id, instructions, text, folder);
        for (const [name, content] of Object.entries(invocation.files ?? {})) {
          await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
          await writeFile(path.join(folder, name), content);
        }
        await allowed();
        let reply;
        try { reply = await start(invocation, this.limitMs); }
        catch (error) { throw planFailure(error, program); }
        this.answers.byText.set(key, reply);
        return reply;
      };
      await this.#signedIn(program, start);

      const progress = event => this.send({ id: request.id, ...event });
      const unread = [];
      let dropped = 0;
      for (const [at, note] of notes.entries()) {
        for (const [part, text] of note.parts.entries()) {
          progress({ stage: "note", note: note.note, state: "reading", part: part + 1, parts: note.parts.length, done: at, count: notes.length });
          const read = readNoteReply(note.markdown, note.sent, await ask(NOTE_INSTRUCTIONS, text));
          if (read) { note.quotes.push(...read.quotes); note.cards.push(...read.cards); dropped += read.dropped; }
          else if (!unread.includes(note.note)) unread.push(note.note);
        }
        progress({ stage: "note", note: note.note, state: unread.includes(note.note) ? "unread" : "read", done: at + 1, count: notes.length });
      }
      if (unread.length === notes.filter(note => note.parts.length).length && !notes.some(note => note.cards.length || note.quotes.length)) {
        this.answers.byText.clear();
        throw fail(t("{{program}} answered, but not with a plan Omarkie can read. Nothing was saved, and your picks are kept.", { program: program.label }), "PLAN_UNREADABLE");
      }

      let linked = { order: notes.map(({ note }) => ({ note })), links: [], dropped: 0 };
      if (notes.filter(note => note.quotes.length).length > 1) {
        progress({ stage: "links", done: notes.length, count: notes.length });
        const { text, ids } = linkRequest(notes);
        linked = readLinkReply(notes, ids, await ask(LINK_INSTRUCTIONS, text));
      }
      if (controller.signal.aborted) throw cancelled();
      this.answers.byText.clear();
      return { plan: buildPlan(notes, linked), unread, dropped: dropped + linked.dropped };
    } finally {
      this.running = null;
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => { /* an empty temporary folder the system clears later */ });
      resolve();
    }
  }

  // Asked before any note text leaves. Gemini CLI has no such question: it refuses by itself, with exit code 41.
  async #signedIn(program, start) {
    const args = { claude: ["auth", "status"], codex: ["login", "status"] }[program.id];
    if (!args) return;
    let said;
    try { said = await start({ args }, statusLimitMs); }
    catch (error) {
      // Codex answers this on stderr, so a good answer arrives as an empty reply.
      if (error?.code !== "AGENT_EMPTY" && error?.exitCode !== 1) throw planFailure(error, program);
      said = `${error.stdout}\n${error.stderr}`;
    }
    // An account that pays by key is refused as well: the panel promises the plan's allowance and never a paid key.
    const plan = program.id === "claude" ? /"authMethod":\s*"(?:claude\.ai|oauth_token)"/.test(said) && /"loggedIn":\s*true/.test(said)
      : /^Logged in using ChatGPT\b/m.test(said);
    if (!plan) throw signedOut(program.label);
  }
}
