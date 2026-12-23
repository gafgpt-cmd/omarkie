import assert from "node:assert/strict";
import { appendFile, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { laidOut, rich, settle } from "./fold-desktop.mjs";
import { arrowToLine, assertVariant, motionDuring, recordMoment, variants } from "./fold-proof.mjs";
import { stableHost } from "./frame-cadence.mjs";

// docs/fold-eval.md §9.6 "Proof" for the study moments: Pregunta al pliegue, Nueva edición and Cómo creció here;
// Clase plegada and Arrastra el significado in fold-proof-study2-desktop.mjs (twenty recordings do not fit one suite).
// Every moment runs in the four variants of fold-proof.mjs (light/dark, EN/ES, reduced motion) and leaves
// test-results/fold-proof/<moment>-<variant>.webm. A failed gate does not stop the run: every moment × variant reports
// its gates, then the suite exits non-zero without its "ok" line. Expected copy is written out per language, so an
// untranslated label fails in ES; expected content comes from the fixture text.
// OMARKIE_PROOF_ONLY=<moment>[:<variant>] re-records one moment; such a run ends "partial", never "ok".

export function proofSuite(suite) {
  const failed = [], only = process.env.OMARKIE_PROOF_ONLY?.split(":"), started = Date.now();
  const line = (gate, subject, name, value, unit = "") => console.log(`${suite}: ${gate} ${subject} ${name}=${value}${unit}`);
  async function moment(name, variant, setup, drive) {
    if (only && (only[0] !== name || (only[1] && only[1] !== variant.id))) return;
    const subject = `${name}/${variant.id}`, gates = [], pointer = [], began = Date.now();
    const gate = async (label, body) => {
      try { await body(); gates.push([label, null]); }
      catch (error) { gates.push([label, error]); }
    };
    try {
      await recordMoment(name, variant, setup, context => drive({
        ...context, gate, labels: variant.language,
        measure: (label, key, value, unit) => line(label, subject, key, value, unit),
        pointerOnly: label => pointer.push(label),
      }));
    } catch (error) { gates.push(["recording", error]); }
    const video = path.join(process.env.OMARKIE_QA_DIR || "test-results", "fold-proof", `${name}-${variant.id}.webm`), bytes = await stat(video).then(file => file.size, () => 0);
    for (const [label, error] of gates) {
      line(label, subject, "result", error ? "FAIL" : "pass");
      if (error) { failed.push(`${label} ${subject}`); console.error(`${suite}: ${label} ${subject}: ${String(error.message).split("\n").slice(0, 12).join("\n  ")}`); }
    }
    const lost = gates.filter(([, error]) => error).map(([label]) => label);
    console.log(`${suite}: proof ${subject} result=${lost.length ? "FAIL" : "pass"} gates=${gates.length - lost.length}/${gates.length}${lost.length ? ` failed=${lost.join(",")}` : ""}`
      + ` pointer-only=${pointer.join(",") || "none"} video=${video} size=${bytes}B wall=${Date.now() - began}ms`);
  }
  function finish() {
    console.log(`${suite}: suite all wall=${Date.now() - started}ms`);
    if (failed.length) { console.error(`${suite}: ${failed.length} gate(s) failed:\n  ${failed.join("\n  ")}`); process.exitCode = 1; }
    else console.log(only ? `${suite}: partial only=${only.join(":")}` : `${suite}: ok`);
  }
  return { moment, finish };
}

export const ward = await readFile(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url), "utf8");
export const wardLines = ward.split("\n");
const lineOf = start => wardLines.findIndex(text => text.startsWith(start)) + 1;
export const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion");
export const TREATMENT = lineOf("Intravenous furosemide");
const PITFALLS = lineOf("Do not give fluids");
export const unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
export const view = page => page.locator(".fold-view");
export const focusInFold = page => page.evaluate(() => !!document.activeElement?.closest(".fold-view"));

// fold-design §2 Motion: a stop switch glides 180 ms; "Reduced motion: crossfade only, 0 ms glide". The stop switch is
// the control of the probe: with motion allowed it must see the glide it must not see in a reduced variant.
async function motionControl({ page, variant, gate, measure }, [key, stop]) {
  await gate("motion-control", async () => {
    const seen = await motionDuring(page, async () => { await page.keyboard.press(key); await expect(view(page)).toHaveAttribute("data-stop", stop); });
    measure("motion-control", "glides", seen.glides);
    measure("motion-control", "glide", seen.glideMs, "ms");
    // Reduced motion: no moving animation on the stop switch.
    if (variant.reducedMotion) assert.equal(seen.glides, 0, `reduced motion still glides: ${JSON.stringify(seen)}`);
    // Motion allowed: the words glide, for the 180 ms of the design.
    else assert.ok(seen.glides > 0 && seen.glideMs === 180, `stop switch glide: ${JSON.stringify(seen)}`);
  });
  await page.keyboard.press("3");
  await expect(view(page)).toHaveAttribute("data-stop", "key");
  await settle(page);
}

// Keyboard path from the editor into the fold (design §2 Keys): Learning mode, Fold view. Then the variant is checked on
// what is painted, and the motion probe on a stop switch (`control`: the key and the stop it switches to, from Key).
export async function intoFold(context, control = ["4", "takeaway"]) {
  const { page, variant, gate, measure } = context;
  await page.keyboard.press("Control+Shift+Y");
  await expect(rich(page)).toHaveAttribute("contenteditable", "false");
  await page.keyboard.press("Control+Shift+H");
  await expect(view(page)).toBeVisible();
  await laidOut(page);
  // Theme-true and language-true: dark is a dark paper, ES is the Spanish catalog (fold-proof.mjs assertVariant).
  await gate("variant", async () => {
    const palette = await assertVariant(page, variant);
    measure("variant", "paper-luminance", palette.paperLuminance.toFixed(3));
    measure("variant", "ink-luminance", palette.inkLuminance.toFixed(3));
  });
  await motionControl(context, control);
}

// Runs a part of the moment under the animation sampler. In a reduced variant nothing in it may move.
export async function sampled({ page, variant, gate, measure }, label, part) {
  const seen = await motionDuring(page, part);
  measure(label, "glides", seen.glides);
  measure(label, "fades", seen.fades);
  // Reduced motion: crossfade only, no transform animation anywhere in the moment.
  if (variant.reducedMotion) await gate(label, async () => assert.equal(seen.glides, 0, `moved under reduced motion: ${JSON.stringify(seen)}`));
}

// What is painted under `selector`: its ancestors' backgrounds composited in order over the canvas, and its text colour,
// as WCAG relative luminance.
const tone = (page, selector) => page.locator(selector).first().evaluate(element => {
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const read = () => {
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    const linear = channel => { const c = channel / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };
  const paint = colour => { probe.fillStyle = "rgba(0, 0, 0, 0)"; probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1); };
  const chain = [];
  for (let node = element; node; node = node.parentElement) chain.unshift(node);
  paint("#fff");
  for (const node of chain) paint(getComputedStyle(node).backgroundColor);
  const background = read();
  paint(getComputedStyle(element).color);
  const text = read();
  return { background, text, contrast: (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05) };
});
// The moment's own surface follows the theme (design §2 States: tokens only): dark paints dark under light text.
export async function themed({ page, variant, gate, measure }, selector) {
  await gate("theme-surface", async () => {
    const seen = await tone(page, selector);
    measure("theme-surface", "background-luminance", seen.background.toFixed(3));
    measure("theme-surface", "text-contrast", seen.contrast.toFixed(2));
    if (variant.theme.endsWith("dark")) assert.ok(seen.background < 0.18 && seen.text > seen.background + 0.25, `${selector} is not dark: ${JSON.stringify(seen)}`);
    else assert.ok(seen.background > 0.6 && seen.text < seen.background - 0.4, `${selector} is not light: ${JSON.stringify(seen)}`);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Pregunta al pliegue: `?` (keys) and a pen circle (pointer) ask why a line is there and what was dropped.

// Key keeps the first sentence of each paragraph (the card states the rule); the paragraph's other sentences were dropped.
const sentences = line => wardLines[line - 1].match(/[^.]+\.(?=\s|$)/g).map(sentence => sentence.trim());
const ASK = {
  en: { title: "Why this line?", local: "Local · fold rules, no model", why: "Why it is here", dropped: "What was dropped",
    rule: "Key keeps the first sentence of each paragraph.", source: line => `Source · line ${line}`, at: line => `line ${line}` },
  es: { title: "¿Por qué esta línea?", local: "Local · reglas de plegado, sin modelo", why: "Por qué está aquí", dropped: "Qué se ha quitado",
    rule: "Clave conserva la primera frase de cada párrafo.", source: line => `Fuente · línea ${line}`, at: line => `línea ${line}` },
};
const askCard = page => page.locator(".fold-ask-card").evaluate(card => ({
  name: card.getAttribute("aria-label"), line: Number(card.closest(".fold-unit")?.dataset.line),
  by: card.querySelector("[data-by]")?.dataset.by, byText: card.querySelector("[data-by]")?.textContent,
  text: card.textContent,
  kept: [...card.querySelectorAll(".fold-ask-quote q")].map(quote => quote.textContent),
  dropped: [...card.querySelectorAll(".fold-ask-list q")].map(quote => quote.textContent),
  lines: [...card.querySelectorAll(".fold-ask-line")].map(label => label.textContent),
  source: card.querySelector(".fold-peek-meta span")?.textContent,
}));
// Arms the commit probe: from the trigger event (its timeStamp) to the mutation that puts the card in the document.
const armAsk = (page, trigger, key) => page.evaluate(([trigger, key]) => {
  const probe = window.__proofAsk = { down: 0, card: 0 };
  window.addEventListener(trigger, event => { if (!key || event.key === key) probe.down = event.timeStamp; }, { capture: true, once: !key });
  new MutationObserver((_, observer) => {
    if (!document.querySelector(".fold-ask-card")) return;
    probe.card = performance.now();
    observer.disconnect();
  }).observe(document.body, { childList: true, subtree: true });
}, [trigger, key]);
async function askGates({ page, gate, measure, labels }, prefix, line) {
  const budget = stableHost() ? 250 : 500, [kept, ...rest] = sentences(line);
  const probe = await page.evaluate(() => window.__proofAsk), card = await askCard(page), commit = probe.card - probe.down;
  measure(`${prefix}-commit`, "commit", commit.toFixed(1), "ms");
  measure(`${prefix}-commit`, "budget", budget, "ms");
  // Budget: the local answer commits within 250 ms of the input on a stable host (loose logged bound on a loaded one).
  await gate(`${prefix}-commit`, async () => assert.ok(probe.down > 0 && commit >= 0 && commit < budget, `card took ${commit.toFixed(1)} ms (budget ${budget} ms)`));
  await gate(`${prefix}-quotes`, async () => {
    // Asked line: the card opens on the line that was asked about.
    assert.equal(card.line, line);
    // Exact kept quote: the first sentence of the source paragraph, verbatim.
    assert.deepEqual(card.kept, [kept]);
    // Exact dropped quotes: every other sentence of that paragraph, verbatim and in order.
    assert.deepEqual(card.dropped, rest);
    // Every quote says which source line it comes from.
    assert.equal(card.lines.length, 1 + rest.length);
    for (const label of card.lines) assert.match(label, new RegExp(`\\b${line}$`));
    // Local answer: labelled as fold rules, never as a model.
    assert.equal(card.by, "local");
  });
  await gate(`${prefix}-copy`, async () => {
    const copy = ASK[labels];
    // Visible labels in the variant's language.
    assert.equal(card.name, copy.title);
    assert.equal(card.byText, copy.local);
    await expect(page.locator(".fold-ask-card").getByText(copy.why, { exact: true })).toBeVisible();
    await expect(page.locator(".fold-ask-card").getByText(copy.dropped, { exact: true })).toBeVisible();
    assert.ok(card.text.includes(copy.rule), `rule sentence: ${card.text.slice(0, 200)}`);
    assert.deepEqual([...new Set(card.lines)], [copy.at(line)]);
    assert.equal(card.source, copy.source(line));
  });
}
async function pregunta(context) {
  const { page, gate, keyboardOnly, pointerOnly } = context;
  await gate("keyboard-only", () => keyboardOnly(async () => {
    await intoFold(context);
    await arrowToLine(page, DEFINITION);
    // With room under the line, the card has no need to scroll it.
    await unit(page, DEFINITION).evaluate(node => { node.scrollIntoView({ block: "start", behavior: "instant" }); node.closest(".fold-scroller").scrollBy({ top: -120, behavior: "instant" }); });
    const y0 = (await unit(page, DEFINITION).boundingBox()).y;
    await armAsk(page, "keydown", "?");
    await sampled(context, "reduced-motion", async () => {
      await page.keyboard.press("?");
      await page.waitForFunction(() => document.querySelector(".fold-ask-card .fold-ask-chips li"), null, { timeout: 15_000 });
    });
    await askGates(context, "ask", DEFINITION);
    await themed(context, ".fold-ask-card");
    await gate("ask-stays", async () => {
      // The asked line keeps its place and its stop: the answer opens under it (design §2: unit keeps its y).
      assert.ok(Math.abs((await unit(page, DEFINITION).boundingBox()).y - y0) <= 1, "the asked line moved");
      await expect(view(page)).toHaveAttribute("data-stop", "key");
      // Esc closes the card and the line is focused again: the keyboard path goes on from where it was.
      await page.keyboard.press("Escape");
      await expect(page.locator(".fold-ask-card")).toHaveCount(0);
      await expect(unit(page, DEFINITION)).toBeFocused();
    });
  }));

  // Pointer-only segment: the pen circle. Playwright has no stylus, so the ring is PointerEvents of pointerType "pen".
  pointerOnly("pen-circle");
  const box = await unit(page, ASSESSMENT).boundingBox(), centre = { x: box.x + 160, y: box.y + 14 };
  const ring = Array.from({ length: 33 }, (_, step) => ({ x: centre.x + 70 * Math.cos(step / 16 * Math.PI), y: centre.y + 22 * Math.sin(step / 16 * Math.PI) }));
  const pen = (type, { x, y }) => page.evaluate(([type, x, y]) => {
    const target = type === "pointerdown" ? document.elementFromPoint(x, y) : window;
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "pen", pointerId: 9, clientX: x, clientY: y, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  }, [type, x, y]);
  let trail = 0;
  await armAsk(page, "pointerup");
  await sampled(context, "reduced-motion-pen", async () => {
    await pen("pointerdown", ring[0]);
    for (const point of ring.slice(1, 16)) await pen("pointermove", point);
    trail = (await page.locator(".fold-pen-trail polyline").getAttribute("points").catch(() => null))?.split(" ").length ?? 0;
    for (const point of ring.slice(16)) await pen("pointermove", point);
    await pen("pointerup", ring[32]);
    await page.waitForFunction(() => document.querySelector(".fold-ask-card .fold-ask-chips li"), null, { timeout: 15_000 });
  });
  await gate("pen-trail", async () => {
    // The stroke is visible while it is drawn and gone once the question is asked.
    assert.ok(trail > 4, `pen trail had ${trail} points mid-stroke`);
    assert.equal(await page.locator(".fold-pen-trail polyline").getAttribute("points").catch(() => null), null, "the trail stayed after release");
  });
  await askGates(context, "pen", ASSESSMENT);
}

// ---------------------------------------------------------------------------------------------------------------------
// Nueva edición: two editions of a guideline folded together, walked by keyboard.

const edition = name => readFile(new URL(`./fixtures/fold-edition/${name}.md`, import.meta.url), "utf8");
const EDITIONS = {
  en: { older: "ahf-2023.md", newer: "ahf-2025.md", before: await edition("ahf-2023"), after: await edition("ahf-2025"),
    numbers: [["40 mg", "80 mg"], ["6 hours", "2 hours"], ["24 hours", "6 hours"]],
    never: "Never stop beta blockers abruptly unless there is cardiogenic shock.", dropped: "Routine morphine eases dyspnoea and anxiety.",
    goneSection: "Discharge", gone: "Arrange a clinic visit within 2 weeks of discharge and send the summary to the family doctor.", revealed: "Intravenous furosemide 80 mg",
    copy: { picker: "Compare with an earlier edition", title: "New edition", compared: "Compared with ahf-2023.md", back: "Back to fold · Esc", number: "Number", never: "New never-do",
      changed: "Changed", added: "Added", removed: "Removed", counts: count => [`Changed · ${count.changed}`, `Added · ${count.added}`, `Removed · ${count.removed}`], nevers: n => `New never-dos · ${n}` } },
  es: { older: "ica-2023.md", newer: "ica-2025.md", before: await edition("ica-2023"), after: await edition("ica-2025"),
    numbers: [["40 mg", "80 mg"], ["6 horas", "2 horas"], ["24 horas", "6 horas"]],
    never: "Nunca suspender bruscamente los betabloqueantes salvo shock cardiogénico.", dropped: "La morfina sistemática alivia la disnea y la ansiedad.",
    goneSection: "Alta", gone: "Citar en consulta antes de 2 semanas tras el alta y enviar el informe al médico de familia.", revealed: "Furosemida intravenosa 80 mg",
    copy: { picker: "Comparar con una edición anterior", title: "Nueva edición", compared: "Comparada con ica-2023.md", back: "Volver al pliegue · Esc", number: "Cifra", never: "Nuevo «nunca»",
      changed: "Cambiado", added: "Nuevo", removed: "Eliminado", counts: count => [`Cambiados · ${count.changed}`, `Nuevos · ${count.added}`, `Eliminados · ${count.removed}`], nevers: n => `Nuevos «nunca» · ${n}` } },
};
// The oracle is tied to the fixtures: what is called new is only in the later edition, what is called dropped only in the earlier.
for (const { before, after, numbers, never, dropped, gone } of Object.values(EDITIONS)) {
  assert.ok(after.includes(never) && !before.includes(never) && before.includes(dropped) && !after.includes(dropped) && before.includes(gone) && !after.includes(gone));
  for (const [old, now] of numbers) assert.ok(before.includes(old) && after.includes(now));
}
// Oracle for the counts: the two fixtures compared block by block (blank-line separated), without the app's differ.
// A block only in one edition is changed when its section heading is in both, else its section was removed or added.
function blockDiff(before, after) {
  const blocks = text => {
    let section = "";
    return text.trim().split(/\n{2,}/).map(block => { if (/^#+ /.test(block)) section = block; return { block, section }; });
  };
  const old = blocks(before), now = blocks(after), has = (list, key, value) => list.some(item => item[key] === value);
  const gone = old.filter(item => !has(now, "block", item.block)), fresh = now.filter(item => !has(old, "block", item.block));
  return { changed: fresh.filter(item => has(old, "section", item.section)).length, added: fresh.filter(item => !has(old, "section", item.section)).length,
    removed: gone.filter(item => !has(now, "section", item.section)).length };
}
const focusedCard = page => page.evaluate(() => {
  const card = document.activeElement;
  if (!card?.classList.contains("fold-edition-card")) return null;
  const pane = document.querySelector(".fold-edition").getBoundingClientRect(), box = card.getBoundingClientRect();
  return {
    index: Number(card.dataset.index), kind: card.dataset.kind, badge: card.querySelector(".fold-edition-badge").textContent,
    facts: [...card.querySelectorAll(".fold-edition-fact")].map(fact => ({ kind: fact.dataset.class, change: fact.dataset.change, label: fact.getAttribute("aria-label"),
      name: fact.querySelector(".fold-edition-fact-label")?.textContent, old: fact.querySelector("del")?.textContent ?? null, now: fact.querySelector("ins")?.textContent ?? null })),
    struck: [...card.querySelectorAll(".fold-edition-body del")].map(mark => ({ text: mark.textContent, line: getComputedStyle(mark).textDecorationLine })),
    body: card.querySelector(".fold-edition-body").innerText.replace(/\s+/g, " ").trim(),
    onScreen: box.top < pane.bottom - 8 && box.bottom > pane.top + 8 && box.top >= pane.top - 1,
  };
});
async function edicion(context) {
  const { page, gate, measure, keyboardOnly, labels } = context, set = EDITIONS[labels], { copy } = set, expected = blockDiff(set.before, set.after);
  const walked = [];
  await gate("keyboard-only", () => keyboardOnly(async () => {
    await intoFold(context);
    // E opens the picker on the look-alike earlier edition; Enter folds the two.
    await page.keyboard.press("e");
    await expect(page.locator(".fold-edition-pick [aria-selected='true']")).toContainText(set.older);
    const picker = await page.getByRole("dialog").getAttribute("aria-label");
    await sampled(context, "reduced-motion", async () => {
      await page.keyboard.press("Enter");
      await expect(page.locator(".fold-edition")).toBeFocused();
      await expect(page.locator(".fold-edition-card").first()).toBeVisible();
      await expect(page.locator(".fold-edition-body[data-pending]")).toHaveCount(0);
      // The arrows walk every card, top to bottom.
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press("ArrowDown");
        const card = await focusedCard(page);
        if (!card || card.index === walked.at(-1)?.index) break;
        walked.push(card);
      }
    });
    measure("edition-walk", "cards", walked.length);
    await gate("edition-walk", async () => {
      // Keyboard walk: one card per changed, added and removed block of the fixtures, each reached in order and on screen.
      assert.deepEqual(walked.map(card => card.index), Array.from({ length: expected.changed + expected.added + expected.removed }, (_, index) => index));
      assert.deepEqual(walked.filter(card => !card.onScreen).map(card => card.index), [], "focused cards left off screen");
      const kinds = kind => walked.filter(card => card.kind === kind).length;
      assert.deepEqual({ changed: kinds("changed"), added: kinds("added"), removed: kinds("removed") }, expected);
    });
    const facts = walked.flatMap(card => card.facts);
    await gate("edition-numbers", async () => {
      // Changed numbers read old → new, both values from the fixtures.
      for (const [old, now] of set.numbers) assert.ok(facts.some(fact => fact.kind === "number" && fact.change === "changed" && fact.old === old && fact.now === now), `${old} → ${now}: ${JSON.stringify(facts)}`);
    });
    await gate("edition-never", async () => {
      // The new never-do is called out as a fact, with the later edition's sentence verbatim.
      assert.ok(facts.some(fact => fact.kind === "negation" && fact.change === "added" && fact.now === set.never), JSON.stringify(facts));
    });
    await gate("edition-dropped", async () => {
      // The dropped recommendation is struck through (not colour alone) inside a card of the walk.
      const struck = walked.flatMap(card => card.struck).filter(mark => set.dropped.includes(mark.text.trim()) && mark.text.trim());
      assert.equal(struck.map(mark => mark.text.trim()).join(" "), set.dropped);
      for (const mark of struck) assert.match(mark.line, /line-through/);
      // The removed section: its heading and its recommendation each sit in a card of kind "removed".
      const removed = walked.filter(card => card.kind === "removed").map(card => card.body);
      assert.ok(removed.includes(set.goneSection) && removed.includes(set.gone), JSON.stringify(removed));
    });
    await gate("edition-copy", async () => {
      // Visible labels in the variant's language: picker, title, counts, fact names, badges.
      assert.equal(picker, copy.picker);
      await expect(page.locator(".fold-edition-title strong")).toHaveText(copy.title);
      await expect(page.locator(".fold-edition-title span")).toHaveText(copy.compared);
      await expect(page.locator(".fold-edition-leave")).toHaveText(copy.back);
      const counts = (await page.locator(".fold-edition-counts li").allTextContents()).map(text => text.replace(/^[~+−]/, ""));
      for (const count of copy.counts(expected)) assert.ok(counts.includes(count), `${count} in ${JSON.stringify(counts)}`);
      // The never-do count is the number of never-do facts shown.
      assert.ok(counts.includes(copy.nevers(facts.filter(fact => fact.kind === "negation" && fact.change === "added").length)), JSON.stringify(counts));
      const [old, now] = set.numbers[0];
      assert.ok(facts.some(fact => fact.label === `${copy.number}: ${old} → ${now}` && fact.name === copy.number), JSON.stringify(facts));
      assert.ok(facts.some(fact => fact.label === `${copy.never}: ${set.never}` && fact.name === `+${copy.never}`), JSON.stringify(facts));
      for (const kind of ["changed", "added", "removed"]) assert.ok(walked.filter(card => card.kind === kind).every(card => card.badge.endsWith(copy[kind])), `${kind} badges`);
    });
    await themed(context, ".fold-edition-card");
    await gate("edition-reveal", async () => {
      // Source reveal: Shift+Enter on the card of the changed dose opens the later edition at that paragraph.
      const target = walked.find(card => card.facts.some(fact => fact.old === set.numbers[0][0] && fact.kind === "number")).index;
      for (let step = 0; step < 30 && (await focusedCard(page))?.index !== target; step++) await page.keyboard.press("ArrowUp");
      assert.equal((await focusedCard(page))?.index, target);
      await page.keyboard.press("Shift+Enter");
      await expect(view(page)).toHaveCount(0);
      const source = set.after.split("\n"), revealed = source.findIndex(text => text.startsWith(set.revealed)) + 1, flash = rich(page).locator(".fold-reveal-flash");
      await expect(flash).toHaveText(source[revealed - 1]);
      await expect(flash).toBeInViewport();
      await expect(page.getByRole("button", { name: copy.back, exact: true })).toBeVisible();
      // And back (design OM-106: Esc returns): the fold again, with the keys on the line that was revealed.
      await page.keyboard.press("Escape");
      await expect(view(page)).toBeVisible();
      await expect(unit(page, revealed)).toBeFocused();
    });
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Cómo creció: the fold scrubbed and played through the weeks its marks, cards and weak spots were born.

const DAY = 86_400_000, T0 = Math.floor((Date.now() - 30 * DAY) / 60_000) * 60_000, at = days => T0 + days * DAY;
// The seeded story, one entry per thing that happened; the journal lines below write the same story in the store's format.
const HISTORY = [
  { day: 0, born: "sticky-1", kind: "words", line: ASSESSMENT }, { day: 0, born: "clip-1", kind: "clip", line: PITFALLS },
  { day: 3, born: "ink-1", kind: "ink", line: DEFINITION },
  { day: 7, born: "clip-2", kind: "clip", line: PITFALLS }, { day: 7, born: "sticky-2", kind: "words", line: TREATMENT },
  { day: 8, card: "clip-1", line: PITFALLS }, { day: 10, gone: "sticky-2" }, { day: 12, card: "sticky-1", line: ASSESSMENT },
  { day: 23, lapsed: "clip-1", line: PITFALLS }, { day: 30, born: "sticky-now", kind: "words", line: DEFINITION },
];
// Oracle: what stood at each moment, replayed from HISTORY by this reducer (not by the app's journal replay).
const MOMENTS = [...new Set(HISTORY.map(event => event.day))].map(day => {
  const past = HISTORY.filter(event => event.day <= day), gone = new Set(past.filter(event => event.gone).map(event => event.gone));
  const marks = past.filter(event => event.born && !gone.has(event.born)), lines = list => [...new Set(list.map(event => event.line))].sort((a, b) => a - b);
  const cards = past.filter(event => event.card), weak = past.filter(event => event.lapsed);
  return { counts: [marks.length, cards.length, weak.length], words: lines(marks.filter(mark => mark.kind === "words")), ink: lines(marks.filter(mark => mark.kind === "ink")),
    cards: lines(cards), weak: lines(weak) };
});
const GROWTH = {
  en: { group: "How it grew", slider: "Fold history", counts: ([marks, cards, weak]) => `Marks · ${marks}, Cards · ${cards}, Weak spots · ${weak}`, play: "Play", pause: "Pause", back: "Back to now",
    words: "Your words · 1", ink: "Ink: show at full size" },
  es: { group: "Cómo creció", slider: "Historial del pliegue", counts: ([marks, cards, weak]) => `Marcas · ${marks}, Tarjetas · ${cards}, Puntos débiles · ${weak}`, play: "Reproducir", pause: "Pausa", back: "Volver a ahora",
    words: "tus palabras · 1", ink: "Tinta: ver a tamaño completo" },
};
const headings = line => {
  const trail = [];
  for (const text of wardLines.slice(0, line - 1)) {
    const match = /^(#+)\s+(.*)$/.exec(text);
    if (match) { trail.length = match[1].length - 1; trail.push(match[2]); }
  }
  return trail.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: wardLines[line - 1], headings: headings(line), line }] });
const magnet = (id, time, fields) => Object.entries(fields).map(([field, value], counter) =>
  JSON.stringify({ op: "set", magnetId: id, field, value, hlc: `${time.toString(16)}-${counter}`, device: "device-seed" }));
// Staging, as fold-growth-desktop.mjs: today's sticky through the app's own Glass call, then past journal and study lines beside it.
async function seedHistory(page, folder) {
  const reply = await page.evaluate(anchor => window.desktop.glass({ note: "ward.md", action: "add", magnet: "sticky-now",
    fields: { kind: "sticky", text: "Today", color: "yellow", x: 8, y: 12, w: 160, h: 100, anchor } }), anchor(DEFINITION));
  assert.ok(reply?.ok, reply?.error);
  const { journal, location, id } = reply.value, store = location === ".omarkie" ? path.join(folder, ".omarkie") : location;
  const sticky = (text, line) => ({ kind: "sticky", text, color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(line) });
  await appendFile(path.join(store, journal), [
    ...magnet("sticky-1", at(0), sticky("Weigh before the ward round", ASSESSMENT)),
    ...magnet("clip-1", at(0), { kind: "clip", title: "Loop diuretic doses", text: "", anchor: anchor(PITFALLS) }),
    ...magnet("ink-1", at(3), { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] }),
    ...magnet("clip-2", at(7), { kind: "clip", title: "Diuretic titration card", text: "", anchor: anchor(PITFALLS) }),
    ...magnet("sticky-2", at(7), sticky("Ask about home scales", TREATMENT)),
    JSON.stringify({ op: "delete", magnetId: "sticky-2", hlc: `${at(10).toString(16)}-0`, device: "device-seed" }),
  ].join("\n") + "\n");
  const iso = time => new Date(time).toISOString();
  const card = (magnetId, time, front) => JSON.stringify({ op: "card", id: `s-${id}-${magnetId}`, noteId: id, note: "ward.md", magnet: magnetId, front, back: "", created: iso(time) });
  const review = (magnetId, rating, time) => JSON.stringify({ op: "review", id: `s-${id}-${magnetId}`, rating, at: iso(time) });
  await appendFile(path.join(store, "study.jsonl"), [
    card("clip-1", at(8), "First loop diuretic dose in ADHF?"), review("clip-1", "good", at(9)), review("clip-1", "good", at(10)), review("clip-1", "good", at(14)), review("clip-1", "again", at(23)),
    card("sticky-1", at(12), "Why weigh daily?"), review("sticky-1", "good", at(13)),
  ].join("\n") + "\n");
}
// What the fold shows at the scrubbed moment: the strip's counts and, per source line, the riders standing on it.
const grown = page => page.evaluate(() => {
  const range = document.querySelector(".fold-growth-range"), lines = selector => [...new Set([...document.querySelectorAll(`.fold-unit ${selector}`)]
    .map(rider => Number(rider.closest(".fold-unit").dataset.line)))].sort((a, b) => a - b);
  return { index: Number(range.value), text: range.getAttribute("aria-valuetext"),
    counts: [...document.querySelectorAll(".fold-growth-counts span")].map(count => Number(/\d+$/.exec(count.textContent)?.[0])),
    // Ink folds to a glyph on its line and is drawn in place at Full (glass-fold-magic "Glass se pliega"): either is the ink.
    words: lines(".fold-words"), ink: lines(":is(.fold-ink, .fold-glyph)"), cards: lines(".fold-rail-cards"), weak: lines(".fold-rail-cards[data-weak]"),
    labels: [...document.querySelectorAll(".fold-unit :is(.fold-words, .fold-glyph)")].map(rider => rider.getAttribute("aria-label")) };
});
async function crecio(context) {
  const { page, folder, gate, measure, keyboardOnly, labels } = context, copy = GROWTH[labels], last = MOMENTS.length - 1;
  // Staging (no reader input): the Glass layer on, so the fold has marks to grow; the page reloads with it.
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await gate("keyboard-only", () => keyboardOnly(async () => {
    await page.keyboard.press("Control+Shift+Y");
    await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
    await seedHistory(page, folder);
    await page.keyboard.press("Control+Shift+Y");
    await intoFold(context);
    const strip = page.locator(".fold-growth"), range = page.locator(".fold-growth-range"), seen = [];
    await sampled(context, "reduced-motion", async () => {
      // T opens the strip on now, focus on the history slider; Home and the arrows scrub it.
      await page.keyboard.press("t");
      await expect(range).toBeFocused();
      seen.push(await grown(page));
      await page.keyboard.press("Home");
      for (let index = 0; index <= last; index++) {
        await expect(range).toHaveValue(String(index));
        await expect.poll(async () => (await grown(page)).counts).toEqual(MOMENTS[index].counts);
        seen.push(await grown(page));
        await page.keyboard.press("ArrowRight");
      }
    });
    await gate("growth-scrub", async () => {
      // T opens on now: the newest moment, one stop per day of the story.
      assert.equal(seen[0].index, last);
      assert.equal(await range.getAttribute("max"), String(last));
      // Replay: at every moment the fold shows the marks, cards and weak spots that stood then, on their source lines.
      for (const [index, expected] of MOMENTS.entries()) {
        const { counts, words, ink, cards, weak } = seen[index + 1];
        assert.deepEqual({ counts, words, ink, cards, weak }, expected, `moment ${index}`);
      }
      // ArrowRight on the newest moment stays there.
      await expect(range).toHaveValue(String(last));
    });
    await gate("growth-copy", async () => {
      // Visible labels in the variant's language: strip, slider, counts in its value text, riders, buttons.
      assert.equal(await strip.getAttribute("aria-label"), copy.group);
      assert.equal(await range.getAttribute("aria-label"), copy.slider);
      for (const [index, expected] of MOMENTS.entries()) assert.ok(seen[index + 1].text.endsWith(copy.counts(expected.counts)), `${seen[index + 1].text} / ${copy.counts(expected.counts)}`);
      assert.deepEqual([...new Set(seen[2].labels)].sort(), [copy.ink, copy.words].sort());
      await expect(strip.locator(".fold-growth-play")).toHaveText(copy.play);
      await expect(strip.locator(".fold-growth-back")).toHaveText(copy.back);
    });
    await themed(context, ".fold-growth");
    await gate("growth-play", async () => {
      // Playback: from the first moment, Play (reached with Shift+Tab) shows every moment once, in order, and stops on now.
      await page.keyboard.press("Home");
      await page.keyboard.press("Shift+Tab");
      await expect(strip.locator(".fold-growth-play")).toBeFocused();
      await page.evaluate(() => {
        const range = document.querySelector(".fold-growth-range"), played = window.__proofPlayed = { values: [], at: range.value, start: performance.now(), end: 0 };
        new MutationObserver(() => {
          if (played.at === range.value) return;
          played.values.push(played.at = range.value);
          played.end = performance.now();
        }).observe(range, { attributes: true });
      });
      await sampled(context, "reduced-motion-play", async () => {
        await page.keyboard.press("Enter");
        await expect(strip.locator(".fold-growth-play")).toHaveText(copy.pause);
        await expect(range).toHaveValue(String(last), { timeout: 20_000 });
        await expect(strip.locator(".fold-growth-play")).toHaveAttribute("aria-pressed", "false");
      });
      const played = await page.evaluate(() => window.__proofPlayed);
      measure("growth-play", "steps", played.values.length);
      measure("growth-play", "playback", (played.end - played.start).toFixed(0), "ms");
      assert.deepEqual(played.values, Array.from({ length: last }, (_, index) => String(index + 1)));
      assert.deepEqual((await grown(page)).counts, MOMENTS[last].counts);
    });
    await gate("growth-close", async () => {
      // Esc leaves the history: the strip closes, the keys are back on the fold, and the note on disk was never touched.
      await page.keyboard.press("Escape");
      await expect(strip).toHaveCount(0);
      assert.ok(await focusInFold(page), "focus is outside the fold after closing the history");
      assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), ward);
    });
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const suite = proofSuite("fold-proof-study-desktop");
  for (const variant of variants) {
    await suite.moment("pregunta", variant, { notes: { "ward.md": ward } }, pregunta);
    const set = EDITIONS[variant.language];
    await suite.moment("edicion", variant, { notes: { [set.newer]: set.after, [set.older]: set.before } }, edicion);
    await suite.moment("crecio", variant, { notes: { "ward.md": ward } }, crecio);
  }
  suite.finish();
}
