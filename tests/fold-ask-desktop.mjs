import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import axe from "axe-core";
import electron from "electron";
import { expect } from "playwright/test";
import { fold, laidOut, launch, learning, openFold, shooter, theme } from "./fold-desktop.mjs";
import { readWork, stableHost, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

// OM-125 "Pregunta al pliegue": `?` or a pen circle asks why a folded line is there and what was dropped.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion");
const KEPT = "Acute decompensated heart failure is a rapid onset of symptoms and signs of congestion or hypoperfusion at rest.";
const DROPPED = "BNP above 100 pg/mL supports the diagnosis, but obesity lowers it and renal failure raises it.";
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-fold-ask-shots-"));
await mkdir(evidence, { recursive: true });
const capture = shooter(evidence, evidence);

const unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
const card = (page, t) => page.getByRole("group", { name: t("Why this line?"), exact: true });
async function noSkippedHeadings(ask) {
  await ask.page().evaluate(axe.source);
  const skipped = await ask.evaluate(async node => {
    const result = await axe.run(document, { runOnly: ["heading-order"] });
    return result.violations.flatMap(rule => rule.nodes.filter(({ target }) => node.contains(document.querySelector(target[0]))).map(({ target }) => target[0]));
  });
  assert.deepEqual(skipped, [], "UiFoldStudy:D18 Ask has no skipped headings");
}
const top = locator => locator.evaluate(element => element.getBoundingClientRect().top);
async function focusUnit(page, line) {
  await unit(page, line).evaluate(element => element.focus({ preventScroll: true }));
  await expect(unit(page, line)).toBeFocused();
}
// Every quote the card shows, local or AI, must be a span of the note itself.
async function exactQuotes(locator) {
  const quotes = await locator.locator("q").allTextContents();
  assert.ok(quotes.length > 0);
  for (const quote of quotes) assert.ok(ward.includes(quote), `not in the note: ${quote}`);
}
// The card with its meaning chips settled: what the reader sees once the worker answers.
async function opened(page, t) {
  await focusUnit(page, DEFINITION);
  await page.keyboard.press("?");
  await expect(card(page, t).locator(".fold-ask-chips")).toContainText("100", { timeout: 15_000 });
}

// Opens the evidence card with its glide held still, looks at what lies over "Why this line?" at every 2 ms of it, then presses the button midway.
async function pressDuringGlide(page, t) {
  const ask = card(page, t);
  await focusUnit(page, DEFINITION);
  await laidOut(page);
  await page.evaluate(() => {
    const animate = Element.prototype.animate, held = [];
    Element.prototype.animate = function (...args) {
      const glide = animate.apply(this, args);
      if (this.closest(".fold-document")) { glide.pause(); held.push(glide); }
      return glide;
    };
    window.__glide = {
      count: () => held.length,
      at(ms) {
        for (const glide of held) glide.currentTime = ms;
        const button = document.querySelector(".fold-peek-open"), rect = button.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { ms, x, y, over: button.contains(hit) ? null : hit?.textContent.trim().slice(0, 40) ?? "nothing" };
      },
      release() { Element.prototype.animate = animate; for (const glide of held) glide.finish(); },
    };
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__glide.count() > 1 && document.querySelector(".fold-peek-open"));
  const steps = await page.evaluate(() => Array.from({ length: 90 }, (_, step) => window.__glide.at(step * 2)));
  assert.deepEqual(steps.filter(step => step.over), [], "no line gliding past lies over the card's button");
  const { x, y } = await page.evaluate(() => window.__glide.at(40));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => window.__glide.at(60));
  await page.mouse.up();
  await expect(ask).toBeVisible();
  await page.evaluate(() => window.__glide.release());
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
}

let { app, page, errors, t } = await launch("en", { "ward.md": ward });
try {
  await learning(page, t);
  await openFold(page, t);
  const view = fold(page, t);
  await expect(view).toHaveAttribute("data-stop", "key");
  const definition = unit(page, DEFINITION);
  await laidOut(page);

  // `?` opens the local answer in the same task as the key, with no long task while the chips load.
  // 250 ms on a stable runner (CI, OMARKIE_STRICT_BUDGETS=1); a loaded dev host logs it under a loose bound, as the other fold budgets do.
  const budget = stableHost() ? 250 : 500;
  await focusUnit(page, DEFINITION);
  // The line starts near the top, so the card has room above the floating bar and no reason to scroll.
  await definition.evaluate(line => { const frame = line.closest(".fold-scroller"); frame.scrollTop += line.getBoundingClientRect().top - frame.getBoundingClientRect().top - 24; });
  await laidOut(page);
  const y0 = await top(definition);
  await watchWork(page);
  await page.evaluate(() => {
    const probe = window.__askProbe = { down: 0, card: 0 };
    window.addEventListener("keydown", event => { if (event.key === "?") probe.down = event.timeStamp; }, { capture: true, once: true });
    new MutationObserver((_, observer) => {
      if (!document.querySelector(".fold-ask-card")) return;
      probe.card = performance.now();
      observer.disconnect();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.press("?");
  // A failed expect poll snapshots the page's whole aria tree (tens of ms per retry): inside the trace the gate waits
  // with waitForFunction, and the role checks follow it.
  await page.waitForFunction(() => document.querySelector(".fold-ask-card .fold-ask-chips")?.textContent.includes("100"), null, { timeout: 15_000 });
  const probe = await page.evaluate(() => window.__askProbe), { longTasks } = await readWork(page);
  const ask = card(page, t);
  await expect(ask).toBeVisible();
  await expect(ask.locator(".fold-ask-chips")).toContainText("100");
  const commit = probe.card - probe.down, over = longTasks.filter(task => task.cpu > budget);
  console.log(`ask card: ${commit.toFixed(1)} ms to commit; slowest task ${Math.max(0, ...longTasks.map(task => task.cpu)).toFixed(0)} ms CPU of ${longTasks.length}`);
  assert.ok(probe.down > 0 && commit < budget, `card took ${commit.toFixed(1)} ms (budget ${budget} ms)`);
  assert.deepEqual(over, [], `no task over ${budget} ms CPU from the key to the meaning chips`);

  // The local answer: labelled as fold rules, the kept and dropped sentences verbatim, the line and the stop unchanged.
  await expect(ask.locator('[data-by="local"]')).toHaveText(t("Local · fold rules, no model"));
  await expect(ask).toContainText(t("{{level}} keeps the first sentence of each paragraph.", { level: t("Key") }));
  await expect(ask.locator(".fold-ask-quote q")).toHaveText(KEPT);
  await expect(ask.locator(".fold-ask-list")).toContainText(DROPPED);
  await expect(ask.locator(".fold-ask-chips")).toContainText(t("Number"));
  await exactQuotes(ask);
  await expect(ask).toContainText(t("Source · line {{line}}", { line: DEFINITION }));
  await noSkippedHeadings(ask);
  // The default route is local: the card says so and offers no model.
  await expect(ask.locator(".fold-ask-model")).toHaveText(t("This slot folds locally: no model is called. Choose a route in Preferences → Fold."));
  await expect(ask.getByRole("button", { name: /^Ask / })).toHaveCount(0);
  await expect(page.locator('[data-by="model"]')).toHaveCount(0);
  await expect(view).toHaveAttribute("data-stop", "key");
  const y1 = await top(definition);
  assert.ok(Math.abs(y1 - y0) <= 1, `the asked line keeps its y: ${y0} → ${y1}`);
  await capture(page, "ask-en-light", { reset: false, baseline: false });
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(definition).toBeFocused();

  // `?` again on the open card closes it; the evidence card swaps to the ask card in place.
  await page.keyboard.press("?");
  await expect(ask).toBeVisible();
  await page.keyboard.press("?");
  await expect(ask).toHaveCount(0);
  await page.keyboard.press("Enter");
  const peek = page.getByRole("group", { name: t("Evidence"), exact: true });
  await peek.getByRole("button", { name: t("Why this line?") }).click();
  await expect(ask).toBeVisible();
  await expect(page.locator(".fold-peek-card")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);

  // A press while the lines below still glide past the new card reaches its button.
  await pressDuringGlide(page, t);

  // Reduced motion: the card appears without its fade.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await opened(page, t);
  assert.equal(await ask.evaluate(element => getComputedStyle(element).animationName), "none");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // A pen circle around a line asks about it; the trail shows while drawing and is gone after.
  const assessment = unit(page, ASSESSMENT), box = await assessment.boundingBox();
  const centre = { x: box.x + 160, y: box.y + 14 }, ring = Array.from({ length: 33 }, (_, step) => {
    const angle = (step / 32) * Math.PI * 2;
    return { x: centre.x + 70 * Math.cos(angle), y: centre.y + 22 * Math.sin(angle) };
  });
  const pen = (type, { x, y }) => page.evaluate(([type, x, y]) => {
    const target = type === "pointerdown" ? document.elementFromPoint(x, y) : window;
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "pen", pointerId: 9, clientX: x, clientY: y, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  }, [type, x, y]);
  await pen("pointerdown", ring[0]);
  for (const point of ring.slice(1, 16)) await pen("pointermove", point);
  assert.ok((await page.locator(".fold-pen-trail polyline").getAttribute("points"))?.split(" ").length > 4, "the pen trail is drawn");
  for (const point of ring.slice(16)) await pen("pointermove", point);
  await pen("pointerup", ring[32]);
  await expect(assessment.locator(".fold-ask-card")).toBeVisible();
  assert.equal(await page.locator(".fold-pen-trail polyline").getAttribute("points"), null, "the trail clears on release");
  await exactQuotes(assessment.locator(".fold-ask-card"));
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  // A straight pen stroke is not a question.
  await pen("pointerdown", { x: box.x + 40, y: box.y + 14 });
  for (let step = 1; step <= 10; step++) await pen("pointermove", { x: box.x + 40 + step * 20, y: box.y + 14 });
  await pen("pointerup", { x: box.x + 240, y: box.y + 14 });
  await expect(ask).toHaveCount(0);

  await theme(page, t, "omarchy-dark");
  await opened(page, t);
  await capture(page, "ask-en-dark", { reset: false, baseline: false });
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Spanish, on an allowed agent route: the offer names the model and destination; the AI answer is labelled
// and keeps only the note's own quotes.
let env, folder;
({ app, page, errors, t, env, folder } = await launch("es", { "ward.md": ward },
  { preferences: { foldSlots: { ladder: { route: "agent", agent: "codex", agentModel: "gpt-5.5", allow: "agent:codex" } } } }));
async function axi(...args) {
  const { stdout } = await promisify(execFile)(electron, [fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url)), ...args],
    { cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1", OMARKIE_LANGUAGE: "en" }, timeout: 15_000 });
  return decode(stdout);
}
try {
  await learning(page, t);
  await openFold(page, t);
  await laidOut(page);
  await opened(page, t);
  const ask = card(page, t);
  assert.equal(t("Why this line?"), "¿Por qué esta línea?");
  await expect(ask.locator('[data-by="local"]')).toHaveText("Local · reglas de plegado, sin modelo");
  await expect(ask).toContainText(t("Meaning dropped at {{level}}", { level: t("Key") }));
  await expect(ask).toContainText(t("Sends this line and the lines it stands for to {{destination}}.", { destination: "agent:codex" }));
  await capture(page, "ask-es-light", { reset: false, baseline: false });

  await ask.getByRole("button", { name: t("Ask {{model}}", { model: "gpt-5.5" }), exact: true }).click();
  await expect(ask.getByRole("status")).toContainText(t("Asking {{model}}…", { model: "gpt-5.5" }));
  let job;
  await expect.poll(async () => (job = await axi("fold", "poll", "--agent", "codex")).job?.task ?? "none", { timeout: 10_000 }).toBe("ask");
  assert.deepEqual([job.rule, job.job.outLang, job.dropped.includes(DROPPED)], ["key", "es", true]);
  const reply = { why: "Clave guarda la primera frase de cada párrafo.", dropped: "Se pierde el umbral: BNP above 100 pg/mL.", quotes: [DROPPED, "BNP is always diagnostic."] };
  assert.equal((await axi("fold", "reply", job.job.id, "--json", JSON.stringify(reply))).status, "done");
  const ai = ask.getByRole("region", { name: t("AI answer"), exact: true });
  await expect(ai.locator('[data-by="model"]')).toHaveText(t("AI · {{route}}", { route: "codex · gpt-5.5" }));
  await expect(ai).toContainText(reply.why);
  await expect(ai).toContainText(reply.dropped);
  await expect(ai).toBeFocused();
  await expect(ai.locator("q")).toHaveText([DROPPED]);
  await expect(ai).toContainText(t("Quotes not found in the note were left out: {{number}}.", { number: 1 }));
  await noSkippedHeadings(ask);
  await exactQuotes(ai);
  await capture(page, "ask-ai-es-light", { reset: false, baseline: false });
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);

  await theme(page, t, "omarchy-dark");
  await opened(page, t);
  await capture(page, "ask-es-dark", { reset: false, baseline: false });
  // Cancel drops the question: the job leaves the bridge and the offer comes back.
  await ask.getByRole("button", { name: t("Ask {{model}}", { model: "gpt-5.5" }), exact: true }).click();
  await ask.getByRole("button", { name: t("Cancel"), exact: true }).click();
  await expect(ask.getByRole("button", { name: t("Ask {{model}}", { model: "gpt-5.5" }), exact: true })).toBeVisible();
  await expect.poll(async () => (await axi("fold")).count).toBe(0);
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log(`PASS: ? and pen circle open the local answer in one task (250 ms budget on stable runners) with exact quotes and meaning chips; local route offers no model; agent answer labelled AI with only note quotes; cancel; EN/ES light/dark shots in ${evidence}`);
