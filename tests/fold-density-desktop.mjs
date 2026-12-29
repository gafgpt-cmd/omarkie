// Density gate of fold-design §5.3: "one screen per chunk at 1440 px; no prose paragraph > 2 lines", measured on the
// rendered Estudio sheet of the eight fixtures that carry a recorded reply. No model: a loopback stub answers each chunk
// call with that chunk's share of the recorded reply.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { expect } from "playwright/test";
import { recorded, stageRecordedChunk } from "./fold-density-fixture.mjs";
import { fold, launch, learning, openFold, settle, slider } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const SUITE = "fold-density";
const WIDTH = 1440, HEIGHT = 900;
// The spec's two numbers; nothing below is read from the app.
const SCREENS_PER_CHUNK = 1, PROSE_LINES = 2;
// fold-design §4.3: Estudio takes a note of up to 24 units in one chunk, and no recorded note is longer.
const CHUNK_UNITS = 24;
const fixtureFile = (id, name) => new URL(`./fixtures/fold/${id}/${name}`, import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("./fixtures/fold/manifest.json", import.meta.url), "utf8"));
const fixtures = manifest.fixtures.filter(fixture => existsSync(fixtureFile(fixture.id, "estudio-reply.json")));
// fold-eval §5.3 names eight recorded sheets; a missing one must not shrink the gate silently.
assert.equal(fixtures.length, 8, "eight fixtures carry a recorded Estudio reply");
const evidence = path.resolve(process.env.OMARKIE_QA_DIR || "test-results", SUITE);
await mkdir(evidence, { recursive: true });
const report = (gate, subject, values) => { for (const [name, value] of Object.entries(values)) console.log(`${SUITE}: ${gate} ${subject} ${name}=${value}`); };


// First calls receive their recorded facts; a retry declines only the refused items and never repeats accepted facts.
const failures = [];
let current = null;
const server = createServer(async (request, response) => {
  try {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { messages } = JSON.parse(body);
    const reply = stageRecordedChunk(current, JSON.parse(messages[1].content));
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  } catch (error) { failures.push(error.message); response.writeHead(500).end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}/v1`;

async function quickOpen(page, t, name) {
  await page.keyboard.press("Control+P");
  const quick = page.getByRole("dialog", { name: t("快速打开"), exact: true });
  await quick.getByRole("combobox").fill(name);
  await expect(quick.getByRole("option", { selected: true })).toContainText(name);
  await quick.getByRole("combobox").press("Enter");
  await expect(quick).toHaveCount(0);
}

// Everything is read from layout: box heights, the line boxes of each fact's own words, scroll extents.
const measure = (page, items) => page.evaluate(async items => {
  await document.fonts.ready;
  const pane = document.querySelector(".fold-estudio-pane"), sheet = pane.querySelector(".fold-estudio-page");
  const squash = text => text.replace(/\s+/g, " ").trim();
  // Rendered lines of an element's own words: stars, bolts, mark dots and step numbers are not words.
  const words = element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (/\S/.test(node.nodeValue) && !node.parentElement.closest(".fold-estudio-stars, .fold-estudio-weak, .fold-estudio-marks, .fold-estudio-node")) nodes.push(node);
    return nodes;
  };
  const lines = element => {
    const rects = words(element).flatMap(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const preview = node.parentElement.closest(".fold-estudio-fact-text");
      const visible = preview && getComputedStyle(preview).overflow === "hidden" ? preview.getBoundingClientRect() : null;
      return [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0 && (!visible || (rect.top + rect.bottom) / 2 < visible.bottom));
    }).sort((a, b) => a.top - b.top);
    // A rect whose middle sits below every rect before it starts a new line; bold and plain runs of one line share it.
    let count = 0, bottom = -Infinity;
    for (const rect of rects) {
      if ((rect.top + rect.bottom) / 2 > bottom) count++;
      bottom = Math.max(bottom, rect.bottom);
    }
    return count;
  };
  const heading = element => squash(element.closest(".fold-estudio-block")?.querySelector("h2, h3")?.textContent ?? "");
  // A flow arrow with no label is a fact with no words: nothing to wrap.
  const facts = [...sheet.querySelectorAll(".fold-estudio-trigger")].filter(trigger => words(trigger).length).map(trigger => ({
    kind: trigger.closest("table") ? "table" : trigger.closest(".fold-estudio-lead") ? "lead" : trigger.closest(".fold-estudio-flow") ? "flow"
      : trigger.closest(".fold-estudio-card") ? "card" : "bullet",
    section: heading(trigger), text: squash(words(trigger).map(node => node.nodeValue).join(" ")), lines: lines(trigger), width: Math.round(trigger.getBoundingClientRect().width),
    // A star, check or bolt that sits below the last line of the words opens one more line of its own.
    strandedBadge: (() => {
      const text = trigger.querySelector(".fold-estudio-fact-text")?.getBoundingClientRect();
      return Boolean(text) && [...trigger.querySelectorAll(":scope > :is(.fold-estudio-stars, .fold-estudio-supported, .fold-estudio-weak)")]
        .some(badge => { const box = badge.getBoundingClientRect(); return box.height > 0 && (box.top + box.bottom) / 2 > text.bottom; });
    })(),
  }));
  const grids = [...sheet.querySelectorAll("[data-estudio-screen]")];
  const columns = grids.map(grid => {
    const grouped = [];
    for (const block of grid.children) {
      if (getComputedStyle(block).columnSpan === "all") continue;
      for (const box of block.getClientRects()) {
        const column = grouped.find(column => Math.abs(column.left - box.left) <= 1);
        if (column) column.bottom = Math.max(column.bottom, box.bottom);
        else grouped.push({ left: box.left, right: box.right, bottom: box.bottom });
      }
    }
    grouped.sort((a, b) => a.left - b.left);
    return grouped;
  }).filter(columns => columns.length === 2 && columns[1].left >= columns[0].right);
  const sideBySide = columns.length > 0;
  const claimed = new Set();
  const placed = items.map(({ kind, needle, refused }) => {
    const rows = Number.isInteger(refused) ? [...sheet.querySelectorAll(`[data-fact="left-${refused}"]`)].map(trigger => trigger.closest("li"))
      : kind === "oneLiner" ? [...sheet.querySelectorAll(".fold-estudio-lead")]
      : kind === "cards" ? [...sheet.querySelectorAll("li.fold-estudio-card")]
        : kind === "vs" || kind === "numeros" ? [...sheet.querySelectorAll("tbody tr")]
          : kind === "flujo" ? [...sheet.querySelectorAll(".fold-estudio-flow > li")]
            : [...sheet.querySelectorAll("li:not(.fold-estudio-card)")].filter(row => !row.closest(".fold-estudio-flow"));
    // A table row is found by its row header; any other item by the tightest row holding its words, so a short term
    // never takes the longer line that happens to contain it.
    const said = row => squash(words(kind === "vs" || kind === "numeros" ? row.querySelector("th") : row).map(node => node.nodeValue).join(" "));
    const row = Number.isInteger(refused) ? rows[0] : rows.filter(row => !claimed.has(row) && (kind === "vs" || kind === "numeros" ? said(row) === squash(needle) : said(row).includes(squash(needle))))
      .sort((a, b) => a.textContent.length - b.textContent.length)[0];
    if (!row) return null;
    claimed.add(row);
    return Number(row.closest("[data-estudio-screen]")?.dataset.estudioScreen ?? 1);
  });
  const cardsSpan = [...sheet.querySelectorAll(".fold-estudio-grid > .fold-estudio-cards")].every(cards => {
    const footer = cards.getBoundingClientRect(), grid = cards.parentElement.getBoundingClientRect();
    return Math.abs(footer.left - grid.left) <= 1 && Math.abs(footer.right - grid.right) <= 1 &&
      [...cards.parentElement.children].filter(block => block !== cards).every(block => block.getBoundingClientRect().bottom <= footer.top + 1);
  });
  const view = pane.getBoundingClientRect();
  // The sheet ends where its last block ends: the blank space the page keeps below it is not content.
  const last = Math.max(...[...sheet.children].map(child => child.getBoundingClientRect().bottom));
  // What floats over the pane hides sheet: the screen a reader has ends where the lowest such bar begins.
  const covers = [...document.querySelectorAll(".fold-view > *")].filter(element => element !== pane && !element.contains(pane) && getComputedStyle(element).visibility !== "hidden")
    .map(element => element.getBoundingClientRect()).filter(box => box.height > 0 && box.top > view.top + view.height / 2 && box.top < view.bottom && box.left < view.right && box.right > view.left);
  const screens = [...sheet.querySelectorAll("[data-estudio-screen]")].map((grid, index, grids) => {
    const top = index === 0 ? view.top - pane.scrollTop : grid.getBoundingClientRect().top;
    const end = grids[index + 1]?.getBoundingClientRect().top ?? last;
    return Math.round(end - top);
  });
  return {
    viewport: pane.clientHeight, viewportWidth: pane.clientWidth, scrolls: getComputedStyle(pane).overflowY,
    clear: Math.round(Math.min(view.bottom, ...covers.map(box => box.top)) - view.top),
    sheetHeight: Math.round(last - view.top + pane.scrollTop), sheetWidth: pane.scrollWidth, paneBottom: Math.round(view.bottom), windowHeight: innerHeight,
    pageWidth: Math.round(sheet.getBoundingClientRect().width), sideBySide, cardsSpan,
    columnRag: sideBySide ? Math.round(Math.max(...columns.map(([left, right]) => Math.abs(left.bottom - right.bottom)))) : null,
    splitNumbers: [...sheet.querySelectorAll('[data-fact^="number-"][data-fact$="-value"]')].filter(node => {
      const quantities = [...node.querySelectorAll(".fold-estudio-quantity")];
      return quantities.some(quantity => lines(quantity) !== 1) || (/\b\d/u.test(node.textContent) && !quantities.length);
    }).length,
    sections: [...sheet.querySelectorAll(".fold-estudio-block")].map(block => ({ heading: squash(block.querySelector("h2, h3")?.textContent ?? ""), height: Math.round(block.getBoundingClientRect().height) })),
    tables: [...sheet.querySelectorAll(".fold-estudio-table")].map(table => ({ name: table.querySelector("table").getAttribute("aria-label"), overflow: table.scrollWidth - table.clientWidth })),
    outside: [...sheet.querySelectorAll(".fold-estudio-block, .fold-estudio-head")].filter(block => {
      const box = block.getBoundingClientRect();
      return box.left < view.left - 0.5 || box.right > view.right + 0.5;
    }).length,
    facts, placed, screens,
  };
}, items.map(({ kind, needle, refused }) => ({ kind, needle, refused })));

const problems = [];
// A failed gate is collected, not thrown: every fixture and both layouts are measured before the suite fails.
const gate = (holds, message) => { if (!holds) { problems.push(message); console.log(`${SUITE}: FAIL ${message}`); } };

try {
  // The battery covers both languages of the recorded sheets.
  const groups = ["en", "es"].map(language => [language, fixtures.filter(fixture => fixture.lang === language).map(fixture => ({ ...fixture, file: `${fixture.id}.md`, ...recorded(fixture.id) }))]);
  for (const [language, group] of groups) assert.equal(group.length, 4, `${language}: four recorded fixtures`);
  // The reply whose taper line the checker refuses gets its own app: beside the newer sheet of the same note, the app would reuse that sheet.
  const refused = fixtures.find(fixture => fixture.id === "04-beta-blockers");
  const golden = recorded(refused.id, "estudio-reply-v1.json");
  // A refused fact counts as left out only when no other line tells it, and this recorded bullet tells the taper from the same quote.
  const items = golden.items.filter(item => !(item.kind === "bloques" && item.needle.startsWith("Abrupt withdrawal causes rebound tachycardia")));
  assert.equal(items.length, golden.items.length - 1, "one recorded bullet repeats the refused fact");
  groups.push(["en", [{ ...refused, id: `${refused.id}-refused`, file: `${refused.id}.md`, ...golden, items }]]);
  for (const [language, group] of groups) {
    const { app, page, t, errors } = await launch(language, Object.fromEntries(group.map(fixture => [fixture.file, fixture.markdown])));
    try {
      await learning(page, t);
      await page.keyboard.press("ControlOrMeta+,");
      const prefs = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
      await prefs.getByLabel(t("Payload model"), { exact: true }).fill("fixture");
      await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(origin);
      await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
      await prefs.getByRole("button", { name: t("完成"), exact: true }).click();
      // The gate is stated at 1440 px: a 1440 px window that lays out 1440 CSS px (100% zoom) for every measurement.
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [WIDTH, HEIGHT]);

      for (const [at, fixture] of group.entries()) {
        if (at) await quickOpen(page, t, fixture.file);
        current = { items: fixture.items.map(item => ({ ...item, chunks: [] })), chunks: [], retries: [] };
        await openFold(page, t);
        const level = slider(page, t);
        await expect(level).toHaveAttribute("aria-valuemax", "6");
        await level.press("6");
        await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "estudio");
        const study = fold(page, t).getByRole("region", { name: t("Estudio"), exact: true });
        await study.getByRole("button", { name: t("Write study sheet"), exact: true }).press("Enter");
        await expect(study.locator(".fold-estudio-badge")).toContainText(/[✓⚠] \d+/);
        await expect(study.locator(".fold-estudio-state").getByRole("status")).toHaveCount(0);
        await settle(page);
        assert.deepEqual(failures, [], `${fixture.id}: the stub answered every call`);
        const chunks = current.chunks.length;
        // Every recorded item reaches exactly one source chunk's first response; retries cannot inflate chunk budgets.
        for (const item of current.items) assert.equal(item.chunks.length, 1, `${fixture.id}: "${item.needle}" was served to ${item.chunks.length} chunk calls`);
        for (const [index, chunk] of current.chunks.entries()) assert.ok(chunk.units <= CHUNK_UNITS, `${fixture.id}: chunk ${index + 1} holds ${chunk.units} units`);
        assert.deepEqual(current.retries.flatMap(({ retry }) => retry), fixture.refusals.map(({ block, text, added }) => ({ block, text, added })),
          `${fixture.id}: only the established unsupported facts are retried`);
        // Every ordinary fixture remains warning-free. The negative golden must visibly reject exactly its unsupported claim.
        await expect(study.locator(".fold-estudio-badge")).toContainText(fixture.refusals.length ? "⚠" : "✓");
        await expect(study.locator('[data-fact^="left-"]')).toHaveCount(fixture.refusals.length);
        await expect(study.getByRole("heading", { name: t("Left out of this sheet"), exact: true })).toHaveCount(Math.min(1, fixture.refusals.length));
        for (const [index, refusal] of fixture.refusals.entries()) {
          const item = current.items.find(item => item.refused === index);
          await expect(study.getByText(item.needle, { exact: true })).toHaveCount(0);
          const gap = study.locator(`[data-fact="left-${index}"]`);
          await expect(gap).toContainText(/ \(1\)$/);
          await gap.press("Enter");
          await expect(gap.locator("..").locator(".fold-estudio-evidence q")).toHaveText(refusal.evidence.map(entry => entry.quote));
          await gap.press("Enter");
        }

        const wideButton = study.getByRole("button", { name: t("Wide"), exact: true });
        for (const layout of ["column", "wide"]) {
          // "column" is how Estudio opens; "wide" is the spec's sketch E (Wide on).
          await expect(wideButton).toHaveAttribute("aria-pressed", String(layout === "wide"));
          await expect(study.locator("[data-estudio-screen]").first()).toBeVisible();
          const m = await measure(page, current.items);
          const subject = `${fixture.id}/${layout}`;
          await study.screenshot({ path: path.join(evidence, `${fixture.id}-${layout}.png`), animations: "disabled" });
          // The screen is what the reader sees of the sheet: the pane must be the scroller and end inside the window.
          assert.ok(["auto", "scroll"].includes(m.scrolls) && m.paneBottom <= m.windowHeight && m.viewport > HEIGHT / 2,
            `${subject}: the Estudio pane is not the visible scroll viewport (${JSON.stringify([m.scrolls, m.paneBottom, m.viewport])})`);
          if (layout === "wide") assert.ok(m.sideBySide, `${subject}: Wide at 1440 px lays the sheet out in two columns`);
          if (layout === "wide") gate(m.cardsSpan, `layout ${subject}: Study cards must follow and span both physical columns`);
          if (layout === "wide" && ["01-adhf-ward-guide", "03-hipertermia-maligna"].includes(fixture.id)) {
            report("balance", subject, { "column-rag": `${m.columnRag}px` });
            gate(m.columnRag <= 180, `UiFoldStudy:T2 ${subject}: column ends differ by ${m.columnRag}px`);
            for (const label of ["Buzzwords", "Source gaps"]) {
              const block = study.getByRole("heading", { name: t(label), exact: true });
              if (await block.count()) gate(await block.evaluate(heading => getComputedStyle(heading.parentElement).columnSpan === "none"),
                `UiFoldStudy:T2 ${subject}: ${label} sits inside the columns`);
            }
          }
          gate(m.splitNumbers === 0, `UiFoldStudy:D6 ${subject}: ${m.splitNumbers} quantity and unit pairs split across lines`);
          const renderedChunks = m.screens.length;
          report("layout", subject, { "viewport-height": `${m.viewport}px`, "viewport-clear-of-bar": `${m.clear}px`, "viewport-width": `${m.viewportWidth}px`, "page-width": `${m.pageWidth}px`, "source-chunks": chunks, chunks: renderedChunks });

          // The renderer may split a source reply at row boundaries. Each resulting chunk, including the first
          // screen's heading and the final screen's footer, still has the same one-viewport budget.
          const screens = m.sheetHeight / m.clear;
          report("screens", subject, { "sheet-height": `${m.sheetHeight}px`, screens: screens.toFixed(2), "screens-per-chunk": (screens / renderedChunks).toFixed(2) });
          gate(m.sheetHeight <= SCREENS_PER_CHUNK * renderedChunks * m.clear, `screens ${subject}: sheet is ${m.sheetHeight}px = ${screens.toFixed(2)} screens for ${renderedChunks} chunk(s) (clear viewport ${m.clear}px)`);
          const unplaced = current.items.filter((_, index) => !m.placed[index]);
          for (const [index, height] of m.screens.entries()) {
            const rows = m.placed.filter(screen => screen === index + 1);
            report("chunk", `${subject}#${index + 1}`, { items: rows.length, height: `${height}px`, "of-clear-viewport": `${Math.round(100 * height / m.clear)}%` });
            gate(height <= SCREENS_PER_CHUNK * m.clear, `chunk ${subject}#${index + 1}: its ${rows.length} items take ${height}px of a ${m.clear}px clear viewport`);
          }
          // A recorded item the sheet does not show cannot be measured: the per-chunk numbers must cover the whole reply.
          gate(unplaced.length === 0, `chunk ${subject}: ${unplaced.length} recorded item(s) not found on the sheet: ${unplaced.map(item => `${item.kind} "${item.needle}"`).join("; ")}`);

          // Reported, not a spec gate: the height of each sheet section (the sheet is merged by kind, not by chunk).
          for (const [index, section] of m.sections.entries()) report("section", `${subject}#${index + 1}`, { height: `${section.height}px`, heading: JSON.stringify(section.heading) });

          // Gate 3 (spec: no prose paragraph > 2 lines), on rendered lines. The sheet sets its prose two ways and both are
          // gated under their own name: "paragraph" is running text (the one-liner), "line" is a sentence set as a list
          // line (case, never, section bullets, flow steps, buzzwords, mnemonics, gaps, cards). Table cells are reported only.
          const proseKind = { lead: "paragraph", bullet: "line", flow: "line", card: "line", table: "cell" };
          const prose = m.facts.filter(fact => fact.kind !== "table");
          assert.ok(prose.some(fact => fact.kind === "lead") && prose.every(fact => fact.lines >= 1), `${subject}: every prose line was measured`);
          for (const kind of ["paragraph", "line", "cell"]) {
            const list = m.facts.filter(fact => proseKind[fact.kind] === kind);
            if (!list.length) continue;
            const worst = Math.max(...list.map(fact => fact.lines)), long = list.filter(fact => fact.lines > PROSE_LINES);
            report(`prose-${kind}`, subject, { count: list.length, "worst-lines": worst, "over-2": long.length });
            if (kind !== "cell") gate(long.length === 0, `prose-${kind} ${subject}: ${long.length}/${list.length} wrap past ${PROSE_LINES} lines; worst ${worst}: ${long.slice(0, 3).map(fact => `[${fact.section || fact.kind} · ${fact.lines} lines in ${fact.width}px] ${fact.text.slice(0, 70)}`).join(" | ")}`);
          }
          const stranded = prose.filter(fact => fact.strandedBadge);
          report("prose-badge", subject, { stranded: stranded.length });
          gate(stranded.length === 0, `prose-badge ${subject}: ${stranded.length} line(s) push a star, check or bolt onto a line of its own: ${stranded.slice(0, 3).map(fact => `[${fact.section || fact.kind}] ${fact.text.slice(0, 70)}`).join(" | ")}`);

          // Gate 4: the sheet never overflows sideways: nothing to scroll horizontally, no table wider than its column, no block off the pane.
          const tableOverflow = m.tables.filter(table => table.overflow > 0);
          report("overflow", subject, { horizontal: `${m.sheetWidth - m.viewportWidth}px`, "tables-over": tableOverflow.length, "blocks-outside": m.outside });
          gate(m.sheetWidth <= m.viewportWidth, `overflow ${subject}: the sheet scrolls ${m.sheetWidth - m.viewportWidth}px sideways`);
          gate(tableOverflow.length === 0, `overflow ${subject}: table(s) wider than their column: ${tableOverflow.map(table => `${table.name} +${table.overflow}px`).join("; ")}`);
          gate(m.outside === 0, `overflow ${subject}: ${m.outside} block(s) reach outside the pane`);

          const clipped = await study.locator("button[data-fact] .fold-estudio-fact-text").evaluateAll(nodes => {
            const preview = nodes.find(node => node.scrollHeight > node.clientHeight && getComputedStyle(node).overflow === "hidden");
            return preview && { id: preview.closest("button").dataset.fact, text: preview.textContent };
          });
          if (clipped) {
            const trigger = study.locator(`[data-fact="${clipped.id}"]`);
            const preview = trigger.locator(".fold-estudio-fact-text");
            await trigger.press("Enter");
            await expect(trigger).toHaveAttribute("aria-expanded", "true");
            await expect(preview).toHaveText(clipped.text);
            // Open, the line may also get wider, so its text can fit without growing taller: what counts is that none stays cut.
            await expect.poll(() => preview.evaluate(node => getComputedStyle(node).overflow === "hidden" && node.scrollHeight > node.clientHeight)).toBe(false);
            await expect(trigger.locator("..").getByRole("group", { name: t("Evidence"), exact: true })).toBeVisible();
            await trigger.press("Escape");
            await expect(trigger).toBeFocused();
          }
          if (layout === "column") { await wideButton.press("Enter"); await settle(page); }
        }
        // Back to the column layout and out of the fold, so the next note starts as a reader finds it.
        await wideButton.press("Enter");
        await expect(wideButton).toHaveAttribute("aria-pressed", "false");
        await page.keyboard.press("Escape");
        await expect(fold(page, t)).toHaveCount(0);
        current = null;
      }
      assert.deepEqual(errors, [], `${language}: no page error`);
    } finally {
      await closeElectron(app);
    }
  }
  assert.deepEqual(failures, [], "the stub answered every call");
  assert.deepEqual(problems, [], `${problems.length} density gate(s) failed`);
  console.log(`${SUITE}: ok`);
} finally {
  server.close();
}
