// `fold:*` IPC behind the renderer (design §4.1): resolves the note, the slot's route and the vault's online rule,
// then drives FoldService. A route that would send note text off the computer runs only when the user allowed that
// destination for the slot, and never in a never-online vault. Progress events go to `send`.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { answerSources, foldLineAnswer, groundAskReply, lostPayload } from "../shared/fold-ask.mjs";
import { foldAutoRouteKey, foldRoute, foldRouteKey } from "../shared/fold-route.mjs";
import { SLOTS } from "../shared/fold-format.mjs";
import { properties } from "../shared/frontmatter.mjs";
import { languages } from "../shared/languages.mjs";
import { foldDocumentLadder } from "../shared/fold-units.mjs";
import { sheetNumberClaims, sheetVerificationJob } from "../shared/fold-verify.mjs";
import { FoldBridge } from "./fold-bridge.mjs";
import { createFoldRunner } from "./fold-runner.mjs";
import { FoldService } from "./fold-service.mjs";
import { readGlassSettings } from "./glass-state.mjs";
import { t } from "./i18n.mjs";
import { requestFoldPayload } from "./payload.mjs";
import { decodeText } from "./store.mjs";

const codes = new Set(languages.map(([code]) => code));
const noteIdPattern = /^[a-z0-9]{4,32}$/;
const askIdPattern = /^[A-Za-z0-9-]{1,64}$/;
const ASK_STOPS = ["full", "brief", "key", "takeaway", "topic"];
const fail = (message, code) => Object.assign(new Error(message), { code });
const sourceHashOf = markdown => createHash("sha256").update(markdown).digest("hex");

/** The user-facing reason a slot cannot fold now. */
export function foldRouteMessage(route) {
  if (route.code === "FOLD_ROUTE_LOCAL") return t("This slot folds locally: no model is called. Choose a route in Preferences → Fold.");
  if (route.code === "FOLD_OFFLINE") return t("This vault never goes online; only a loopback route can fold.");
  if (route.code === "FOLD_MODEL_UNSET") return t("Name a model for this fold slot in Preferences → Fold.");
  if (route.code === "FOLD_PAYLOAD_UNSET") return t("Configure and allow the Payload endpoint in Preferences.");
  if (route.code === "FOLD_EGRESS_UNCONFIRMED") return t("Allow this slot to send note text to {{destination}} in Preferences → Fold first.", { destination: route.egress.destination ?? "?" });
  return null;
}

// What the renderer may show: the route and where text goes. The Payload connection stays in main.
const routeView = route => ({ slot: route.slot, route: route.route, ...(route.agent ? { agent: route.agent } : {}), ...(route.model ? { model: route.model } : {}),
  egress: route.egress, ready: route.ready, code: route.code, message: foldRouteMessage(route) });

const sheetRevision = (cached, markdown) => cached.fold?.estudio?.checks.lines && !cached.stale && !cached.running
  ? createHash("sha256").update(markdown).update("\0").update(JSON.stringify(cached.fold.estudio)).digest("hex") : null;

function verificationRoute(route) {
  if (!route.ready && route.route === "agent") return foldRouteMessage(route);
  return route.route !== "agent" ? t("Choose an allowed agent for Estudio to check published sources.") : null;
}

export class FoldHost {
  /**
   * @param {object} options
   * @param {() => any} options.glass the open GlassService of the current vault, or null.
   * @param {() => object | null} options.preferences parsed app preferences.
   * @param {() => string} options.language app language, the default fold language.
   * @param {(event: object) => void} options.send `fold:progress` sink.
   */
  constructor({ glass, preferences, language, send, appData, payload = requestFoldPayload, bridge = new FoldBridge(), concurrency = 2 }) {
    Object.assign(this, { glass, preferences, language, send, appData, bridge, payload });
    this.asks = new Map();
    this.verifications = new Map();
    this.runner = createFoldRunner({ bridge, payload: call => payload(call) });
    this.concurrency = concurrency;
    this.service = new FoldService({ storeDir: () => glass()?.storeDir ?? null, runner: this.runner, concurrency });
    this.service.on("progress", event => send(event));
    this.extraServices = new Map();
  }

  #serviceFor(glass) {
    if (!glass || glass === this.glass()) return this.service;
    const key = glass.root;
    let service = this.extraServices.get(key);
    if (!service) {
      service = new FoldService({ storeDir: () => this.glass(key)?.storeDir ?? null, runner: this.runner, concurrency: this.concurrency });
      service.on("progress", event => this.send(event));
      this.extraServices.set(key, service);
    }
    return service;
  }

  async #note(note, create, expectedHash, vault) {
    const glass = this.glass(vault);
    if (!glass) throw fail(t("Open a note folder before folding."), "FOLD_NO_STORE");
    const { note: name, file } = await glass.validateNote(note);
    const bytes = await readFile(file);
    const sourceHash = sourceHashOf(bytes);
    if (expectedHash !== undefined && sourceHash !== expectedHash) throw fail(t("Source changed"), "FOLD_SOURCE_CHANGED");
    const { content: markdown } = decodeText(bytes);
    if (!glass.initialized && (create || await glass.existingStore())) await glass.initialize();
    const known = glass.initialized ? (create ? await glass.identify(name) : glass.notesByPath.get(name)) : null;
    return { glass, markdown, sourceHash, noteId: known?.id ?? null, title: known?.title ?? name };
  }

  async #route(glass, slot) {
    if (!SLOTS.includes(slot)) throw fail(t("Unknown fold slot."), "VALIDATION_ERROR");
    const { neverOnline } = await readGlassSettings(glass.root, { appData: this.appData });
    return { ...foldRoute({ slot, preferences: this.preferences(), neverOnline }), neverOnline };
  }

  /** `fold:get {note, slot?}`: cached fold, chunk states and the slot's route. */
  async get(request) {
    const { glass, markdown, sourceHash, noteId, title } = await this.#note(request?.note, false, undefined, request?.vault);
    const slot = request?.slot ?? "ladder";
    const route = await this.#route(glass, slot);
    if (this.glass(request?.vault) !== glass || (request?.vault !== undefined && request.vault !== glass.root))
      throw fail(t("Open a note folder before folding."), "FOLD_NO_STORE");
    const cached = await this.#serviceFor(glass).get({ noteId, title, markdown, slot });
    return { ...cached, sourceHash, route: routeView(route), ...(slot === "estudio" ? {
      sheetRevision: sheetRevision(cached, markdown), verificationUnavailable: verificationRoute(route),
    } : {}) };
  }

  /** `fold:run {note, slot, sections?, visible?, outLang?}`: starts a run; chunks stream as `fold:progress`. */
  async run(request, { automatic = false, isCurrent } = {}) {
    const slot = request?.slot ?? "ladder";
    if (!SLOTS.includes(slot)) throw fail(t("Unknown fold slot."), "VALIDATION_ERROR");
    const sections = request?.sections ?? null, visible = request?.visible ?? null;
    const { chunkIndexes = null, sourceHash, vault, routeKey } = request ?? {};
    if (sourceHash !== undefined && (typeof sourceHash !== "string" || !/^[a-f0-9]{64}$/.test(sourceHash))) throw fail("Invalid fold source.", "VALIDATION_ERROR");
    if (chunkIndexes !== null && (slot !== "ladder" || !sourceHash || !Array.isArray(chunkIndexes) ||
      !chunkIndexes.length || !chunkIndexes.every(index => Number.isSafeInteger(index) && index >= 0))) throw fail("Invalid fold chunks.", "VALIDATION_ERROR");
    if (sections !== null && (!Array.isArray(sections) || sections.length > 1000 || !sections.every(id => typeof id === "string" && id.length <= 64))) throw fail("Invalid fold sections.", "VALIDATION_ERROR");
    if (visible !== null && (typeof visible !== "string" || visible.length > 64)) throw fail("Invalid visible chunk.", "VALIDATION_ERROR");
    if (request?.outLang !== undefined && !codes.has(request.outLang)) throw fail("Invalid fold language.", "VALIDATION_ERROR");
    // The route is decided before the note is touched: a refused route reads nothing and sends nothing.
    const glass = this.glass(vault);
    if (!glass || (vault !== undefined && vault !== glass.root)) throw fail(t("Open a note folder before folding."), "FOLD_NO_STORE");
    const checkRoute = route => {
      if (!route.ready) throw Object.assign(fail(foldRouteMessage(route), route.code), { route: routeView(route) });
      if (routeKey !== undefined && routeKey !== foldRouteKey(route)) throw fail(t("Model route"), "FOLD_ROUTE_CHANGED");
    };
    const stillAllowed = route => !route.neverOnline && routeKey === foldAutoRouteKey(route) &&
      this.preferences()?.foldAutoRefold?.[JSON.stringify([vault, request.note])] === routeKey && (!isCurrent || isCurrent());
    const initialRoute = await this.#route(glass, slot);
    if (automatic && !stillAllowed(initialRoute)) return;
    if (!automatic) checkRoute(initialRoute);
    const { glass: current, markdown, noteId, title } = await this.#note(request.note, true, sourceHash, vault);
    const route = await this.#route(glass, slot);
    if (automatic && (!stillAllowed(route) || this.glass(vault) !== glass)) return;
    if (!automatic) checkRoute(route);
    if (current !== glass || this.glass(vault) !== glass)
      throw fail(t("Source changed"), "FOLD_SOURCE_CHANGED");
    const outLang = request.outLang ?? noteLanguage(markdown) ?? this.language();
    const { runId, done } = this.#serviceFor(glass).run({ noteId, title, markdown, slot, route: route.route, agent: route.agent, model: route.model, outLang,
      sections, chunkIndexes, visible, connection: route.connection ?? null });
    done.catch(error => this.send({ runId, noteId, slot, phase: "error", error: { message: error?.message ?? String(error), code: error?.code ?? "FOLD_FAILED" } }));
    return { runId, noteId, outLang, route: routeView(route) };
  }

  /** `fold:cancel {noteId, slot?}`: stops that slot's run, or every slot's; finished chunks stay, the rest stay local. */
  cancel(request) {
    if (!noteIdPattern.test(String(request?.noteId))) throw fail("Invalid fold note id.", "VALIDATION_ERROR");
    const slot = request?.slot ?? null;
    if (slot !== null && !SLOTS.includes(slot)) throw fail(t("Unknown fold slot."), "VALIDATION_ERROR");
    let cancelled = this.service.cancel({ noteId: request.noteId, slot });
    for (const service of this.extraServices.values()) cancelled = service.cancel({ noteId: request.noteId, slot }) || cancelled;
    return { cancelled };
  }

  async refreshAfterSave({ vault, note, diskHash, routeKey, isCurrent }) {
    const key = JSON.stringify([vault, note]);
    if (isCurrent?.() === false || this.glass()?.root !== vault || !routeKey || this.preferences()?.foldAutoRefold?.[key] !== routeKey) return;
    const snapshot = await this.get({ vault, note, slot: "ladder" });
    if (snapshot.sourceHash !== diskHash || !snapshot.stale || !snapshot.route.ready) return;
    const chunkIndexes = snapshot.chunks.filter(chunk => chunk.state === "stale").map(chunk => chunk.index);
    if (!chunkIndexes.length) return;
    return this.run({ vault, note, slot: "ladder", chunkIndexes, sourceHash: diskHash, routeKey }, { automatic: true, isCurrent });
  }

  /**
   * `fold:ask {id, note, elementId, hash, stop}` (OM-125): one model answer to "why is this line here?", on the Ladder
   * slot's route, started by the user's click. `{id, action: "cancel"}` drops it. The renderer already shows the local
   * answer; a route that is not ready reads nothing and sends nothing.
   */
  async ask(request) {
    const id = String(request?.id ?? "");
    if (!askIdPattern.test(id)) throw fail("Invalid ask id.", "VALIDATION_ERROR");
    if (request.action === "cancel") { this.asks.get(id)?.abort(); return { cancelled: this.asks.delete(id) }; }
    if (typeof request.elementId !== "string" || request.elementId.length > 64 || !/^[a-f0-9]{64}$/.test(String(request.hash)) || !ASK_STOPS.includes(request.stop))
      throw fail("Invalid fold ask.", "VALIDATION_ERROR");
    const glass = this.glass(request?.vault);
    if (!glass) throw fail(t("Open a note folder before folding."), "FOLD_NO_STORE");
    const route = await this.#route(glass, "ladder");
    if (!route.ready) throw Object.assign(fail(foldRouteMessage(route), route.code), { route: routeView(route) });
    const { markdown } = await this.#note(request.note, false, undefined, request?.vault);
    const ladder = foldDocumentLadder(markdown), index = ladder.units.findIndex(unit => unit.elementId === request.elementId);
    if (index < 0 || ladder.units[index].hash !== request.hash) throw fail(t("The saved note differs from this line. Save the note, then ask again."), "FOLD_ASK_STALE");
    const answer = foldLineAnswer(ladder, index, request.stop), sources = answerSources(ladder, answer), shown = ladder.byUnit[index].stops[request.stop];
    const call = { task: "ask", slot: "ladder", route: route.route, agent: route.agent, model: route.model, outLang: noteLanguage(markdown) ?? this.language(),
      ask: { answer, shown, lost: lostPayload(shown, answer.lostText), sources: sources.map(unit => ({ elementId: unit.elementId, markdown: unit.markdown })) } };
    const controller = new AbortController();
    this.asks.get(id)?.abort();
    this.asks.set(id, controller);
    try {
      const reply = route.route === "agent" ? await this.bridge.submit(call, controller.signal)
        : await this.payload({ connection: route.connection, model: route.model, request: call, signal: controller.signal });
      return { route: routeView(route), answer: groundAskReply(reply, sources) };
    } finally { if (this.asks.get(id) === controller) this.asks.delete(id); }
  }

  async verify(request) {
    const id = request?.id;
    if (typeof id !== "string" || !askIdPattern.test(id)) throw fail("Invalid verification id.", "VALIDATION_ERROR");
    if (request.action === "cancel") {
      this.verifications.get(id)?.abort();
      return { cancelled: this.verifications.delete(id) };
    }
    if (typeof request.revision !== "string" || !/^[a-f0-9]{64}$/.test(request.revision))
      throw fail("Invalid sheet revision.", "VALIDATION_ERROR");
    const glass = this.glass(request?.vault);
    if (!glass) throw fail(t("Open a note folder before folding."), "FOLD_NO_STORE");
    const controller = new AbortController();
    this.verifications.get(id)?.abort();
    this.verifications.set(id, controller);
    const fresh = async () => {
      const { markdown, noteId } = await this.#note(request.note, false, undefined, request?.vault);
      const cached = await this.#serviceFor(glass).get({ noteId, markdown, slot: "estudio" });
      if (this.glass(request?.vault) !== glass || sheetRevision(cached, markdown) !== request.revision)
        throw fail(t("The study sheet changed. Update it, then check again."), "FOLD_VERIFY_STALE");
      return cached.fold;
    };
    try {
      const route = await this.#route(glass, "estudio");
      const unavailable = verificationRoute(route);
      if (unavailable) throw fail(unavailable, route.code ?? "FOLD_VERIFY_AGENT");
      const fold = await fresh();
      if (controller.signal.aborted) throw fail("Sheet verification cancelled.", "FOLD_CANCELLED");
      const claims = sheetNumberClaims(fold.estudio), job = sheetVerificationJob(claims);
      const cells = job.claims.length ? await this.bridge.submit({
        ...job, slot: "estudio", agent: route.agent, model: route.model, outLang: fold.meta.outLang, verificationClaims: claims,
      }, controller.signal) : [...claims.keys()].map(id => ({ id, supported: false, sources: [] }));
      if (job.claims.length) await fresh();
      if (controller.signal.aborted) throw fail("Sheet verification cancelled.", "FOLD_CANCELLED");
      return { revision: request.revision, cells };
    } catch (error) {
      if (error.code === "FOLD_NO_AGENT") throw fail(t("No agent picked up the check. Start it with omarkie-axi fold poll --wait."), error.code);
      if (error.code === "FOLD_AGENT_TIMEOUT") throw fail(t("The agent did not finish checking the sheet. Try again."), error.code);
      throw error;
    } finally { if (this.verifications.get(id) === controller) this.verifications.delete(id); }
  }

  async close() {
    for (const controller of this.asks.values()) controller.abort();
    this.asks.clear();
    for (const controller of this.verifications.values()) controller.abort();
    this.verifications.clear();
    const closing = Promise.allSettled([this.service.close(), ...[...this.extraServices.values()].map(service => service.close())]);
    this.extraServices.clear();
    this.bridge.close();
    await closing;
  }
}

function noteLanguage(markdown) {
  try {
    const value = properties(markdown);
    const lang = String(value.lang ?? value.language ?? "").toLowerCase().split(/[-_]/)[0];
    return codes.has(lang) ? lang : null;
  } catch { return null; }
}
