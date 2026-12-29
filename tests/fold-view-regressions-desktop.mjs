// Fold view regressions from the desktop audit (UiFoldView F01-F20, the gate battery G1/G3, the rules battery R3/R4/R9),
// measured in the real app: geometry, focus and colour, not markup. Every gate prints one line and the run fails once at
// the end with the list, so one run shows every regression.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import axe from "axe-core";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { zoom } from "./fold-hardening-desktop.mjs";
import { openView, studyBar, viewWord } from "./shell-views.mjs";
import { closeFold, launch, learning, openFold, resize, rich, settle, stop, theme } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const NAME = "fold-view-regressions-desktop", started = performance.now();
const fixture = name => readFile(fileURLToPath(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url)), "utf8");
const ward = `${await fixture("01-adhf-ward-guide")}\nNever leave the calibration switch unlocked.\n`;
const crisis = await fixture("03-hipertermia-maligna"), chapter = await fixture("12-physiology-chapter-10k");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion"), PITFALLS = lineOf("Do not give fluids");
// A long note: lines to walk with the keyboard well past one screen.
const long = ward + Array.from({ length: 40 }, (_, at) => `\n## Section ${at + 1}\n\nParagraph ${at + 1} opens with perfusion and congestion. A second sentence keeps the unit two lines tall at Full. A third one folds away at Key.\n\nAnother paragraph ${at + 1} has words of its own. It closes the section.\n`).join("");
const ANCHOR_SHIFT = 1.5;

const failures = [], cases = new Map();
function result(value) {
  console.log(`OMARKIE_REGRESSION_RESULT ${JSON.stringify({ suite: NAME, ...value })}`);
}
function gate(ok, message) {
  const label = message.split(": ", 1)[0], occurrence = (cases.get(label) ?? 0) + 1;
  cases.set(label, occurrence);
  const error = ok ? null : new assert.AssertionError({ message, actual: ok, expected: true, operator: "==" });
  result({
    case: `${label}#${occurrence}`, ok: Boolean(ok), assertion: true, message,
    ...(error ? { error: { name: error.name, message: error.message, stack: error.stack } } : {}),
  });
  console.log(`${NAME}: ${ok ? "ok" : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
}
function sectionFailure(section, error) {
  const message = `${section} section stopped: ${error.message.split("\n")[0]}`;
  result({ case: section, ok: false, assertion: false, message, error: { name: error.name, message: error.message, stack: error.stack } });
  console.error(`${NAME}: FAIL ${message}\n${error.stack ?? error}`);
  failures.push(message);
}

// Page-side helpers: composited colours and WCAG contrast.
const PAGE = () => {
  const parse = value => {
    let match = /^rgba?\(([^)]+)\)/.exec(value ?? "");
    if (match) { const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [parts[0], parts[1], parts[2], parts[3] ?? 1]; }
    match = /^color\(srgb ([^)]+)\)/.exec(value ?? "");
    if (match) { const parts = match[1].split(/[ /]+/).filter(Boolean).map(Number); return [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts[3] ?? 1]; }
    return null;
  };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const background = element => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) { const colour = parse(getComputedStyle(node).backgroundColor); if (colour && colour[3] > 0) { layers.push(colour); if (colour[3] >= 1) break; } }
    return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
  };
  const luminance = colour => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(colour[0]) + 0.7152 * f(colour[1]) + 0.0722 * f(colour[2]); };
  const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  window.regress = { parse, over, background, ratio, contrast: (value, element) => { const bg = background(element); return ratio(over(parse(value), bg), bg); } };
};
const helpers = page => page.evaluate(`(${PAGE})()`);

const headings = line => {
  const path = [];
  for (const text of lines.slice(0, line - 1)) { const match = /^(#+)\s+(.*)$/.exec(text); if (match) { path.length = match[1].length - 1; path.push(match[2]); } }
  return path.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
// Marks on the ward guide, as fold-glass-desktop stages them: two clips, a sticky and a pen stroke.
async function seed(page, t) {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const magnets = [
    { magnet: "clip-1", fields: { kind: "clip", title: "Diuretic titration card", text: "", anchor: anchor(PITFALLS) } },
    { magnet: "clip-2", fields: { kind: "clip", title: "Loop diuretic doses", text: "", anchor: anchor(PITFALLS) } },
    { magnet: "sticky-1", fields: { kind: "sticky", text: "Weigh before the ward round", color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(ASSESSMENT) } },
    { magnet: "ink-1", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4, parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] } },
  ];
  await page.evaluate(async magnets => {
    for (const { magnet, fields } of magnets) { const reply = await window.desktop.glass({ note: "ward.md", action: "add", magnet, fields }); if (!reply?.ok) throw new Error(reply?.error ?? "seed failed"); }
  }, magnets);
}

const STOPS = [["1", "full"], ["2", "brief"], ["3", "key"], ["4", "takeaway"], ["5", "topic"]];
// Sections count as read after the reader rests READ_DWELL (personal.ts, 1 s) on them, and Topic marks the unread ones:
// rest that long before Topic so its marks never depend on how fast the steps before it ran.
const READ_REST = 1_250;
const keyStop = async (page, key, name) => {
  const fromTopic = await page.locator(".fold-view").getAttribute("data-stop") === "topic";
  if (name === "topic" && !fromTopic) await page.waitForTimeout(READ_REST);
  await page.locator(fromTopic ? ".fold-track" : ".fold-document").focus();
  await stop(page, key, name);
  await settle(page);
};

async function railCheck(page, subject) {
  const opened = await viewWord(page, "study").getAttribute("aria-pressed") !== "true";
  if (opened) await viewWord(page, "study").press("Enter"); // by key: a mouse press would hide the focus rings checked next
  await studyBar(page).waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
  await settle(page);
  const boxes = await page.evaluate(() => {
    const bar = document.querySelector("[data-study-bar]"), toggle = bar?.querySelector(".fold-toggle");
    if (!bar || !toggle) return null;
    const box = bar.getBoundingClientRect(), area = bar.closest(".writing-area").getBoundingClientRect(), fold = document.querySelector(".fold-bar")?.getBoundingClientRect();
    const reach = [...bar.querySelectorAll("button")].map(node => node.getBoundingClientRect()).filter(item => item.width);
    return { left: box.left - area.left, right: area.right - box.right, bottom: innerHeight - box.bottom, over: Math.max(...reach.map(item => item.right)) - box.right,
      clipped: toggle.scrollWidth - toggle.clientWidth, foldGap: fold ? box.top - fold.bottom : null };
  });
  gate(Boolean(boxes && boxes.left >= 0 && boxes.right >= 0 && boxes.bottom >= 0 && boxes.over <= 1 && boxes.clipped <= 1 && (boxes.foldGap === null || boxes.foldGap >= 0)),
    `F01 ${subject}: Study bar inside the page, its buttons in bounds, clear of the Fold bar: ${JSON.stringify(boxes)}`);
  if (opened) await viewWord(page, "study").press("Enter");
}

async function peekCheck(page, t, language, line) {
  await keyStop(page, "3", "key");
  const block = page.locator(`.fold-unit[data-line="${line}"]`);
  await block.scrollIntoViewIfNeeded();
  await block.focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("group", { name: t("Why this line?"), exact: true })).toBeVisible();
  // The meaning check answers asynchronously; wait for it so the card always ends in the same state.
  await expect(page.locator(".fold-ask-wait")).toHaveCount(0);
  await page.evaluate(axe.source);
  const order = await page.evaluate(async () => (await window.axe.run(".fold-view", { runOnly: ["heading-order"] })).violations.length);
  gate(order === 0, `F20 ${language}/key: axe heading-order violations with the card open: ${order}`);
  await page.keyboard.press("Escape");
}
// Stops must not slide out from under the pointer as the level changes; the Compare and export group stays in view.
async function barChecks(page, subject, compact = false) {
  let starts;
  for (const [key, name] of STOPS) {
    await page.locator(".fold-track").focus();
    await stop(page, key, name);
    await settle(page);
    const bar = await page.evaluate(() => {
      const bar = document.querySelector(".fold-bar"), box = bar.getBoundingClientRect(), status = document.querySelector(".statusbar")?.getBoundingClientRect();
      const ox = status ? Math.min(box.right, status.right) - Math.max(box.left, status.left) : 0, oy = status ? Math.min(box.bottom, status.bottom) - Math.max(box.top, status.top) : 0;
      const stops = [...bar.querySelectorAll(".fold-track .fold-stop")], stopSize = stops[0] ? getComputedStyle(stops[0]).fontSize : "";
      const menu = bar.querySelector(".fold-extras"), menuBox = menu?.getBoundingClientRect() ?? null;
      const text = [...(menu ?? bar).querySelectorAll("button > span")].filter(label => label.getClientRects().length);
      const children = [...(bar.querySelector(".fold-bar-row") ?? bar).children];
      return { overlap: ox > 0 && oy > 0 ? `${ox.toFixed(1)}x${oy.toFixed(1)}` : null, width: box.width.toFixed(1), stopSize,
        menuInside: Boolean(menuBox && menuBox.width > 0 && menuBox.left >= 0 && menuBox.right <= innerWidth && menuBox.top >= 0 && menuBox.bottom <= innerHeight),
        sizes: text.map(label => `${label.textContent.trim()}=${getComputedStyle(label).fontSize}`),
        centres: stops.map(stop => { const rect = stop.getBoundingClientRect(); return rect.left + rect.width / 2; }),
        rows: new Set(children.map(child => Math.round(child.getBoundingClientRect().top))).size };
    });
    gate(bar.overlap === null, `F08 ${subject}/${name}: the status bar covers ${bar.overlap ?? "none"} px of the level bar (bar ${bar.width} px wide)`);
    gate(bar.stopSize === (compact ? "11px" : "12px") && bar.sizes.length > 0 && bar.sizes.every(size => size.endsWith(`=${bar.stopSize}`)),
      `F11 ${subject}/${name}: action labels ${bar.sizes.join(", ")} vs stops ${bar.stopSize}`);
    gate(bar.menuInside, `F29 ${subject}/${name}: the Compare and export group is in view and fits the viewport`);
    if (!compact) {
      starts ??= bar.centres;
      const move = Math.max(...bar.centres.map((x, at) => Math.abs(x - starts[at])));
      gate(bar.centres.length === 6 && move <= 1, `F06 ${subject}/${name}: largest level centre shift from Full ${move.toFixed(2)}px`);
      gate(bar.rows === 1, `F07 ${subject}/${name}: level bar occupies ${bar.rows} rows`);
    }
  }
}

async function compactReading(page, app, t, language) {
  const evidence = process.env.OMARKIE_QA_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  await zoom(app, page, 2);
  const adjust = page.locator(".fold-strip-adjust");
  await openView(page, "study");
  for (const value of ["omarchy-light", "omarchy-dark"]) {
    await theme(page, t, value);
    await keyStop(page, "1", "full");
    if (await adjust.getAttribute("aria-expanded") === "false") await adjust.press("Enter");
    await expect(adjust).toHaveAttribute("aria-expanded", "true");
    for (const [key, stopName] of [["3", "key"], ["5", "topic"]]) {
      await keyStop(page, key, stopName);
      const boxes = await page.evaluate(stopName => {
        const query = selector => document.querySelector(selector);
        const rect = selector => query(selector).getBoundingClientRect();
        const pane = rect(stopName === "topic" ? ".fold-topic" : ".fold-scroller");
        const bar = rect(".fold-bar"), status = rect(".statusbar");
        const bar200 = query("[data-study-bar]"), strip = query(".fold-strip-list");
        return { height: pane.height, viewport: innerHeight, study: bar200.clientHeight,
          strip: stopName === "key" ? strip?.getBoundingClientRect().height : null, pane: pane.bottom, bar: bar.top, status: status.top, end: bar.bottom };
      }, stopName);
      gate(boxes.height >= boxes.viewport / 2 && boxes.study <= boxes.viewport * 0.211 &&
        (stopName === "topic" || boxes.strip > 0 && boxes.strip <= boxes.viewport * 0.281) &&
        boxes.pane <= boxes.bar + 1 && boxes.end <= boxes.status + 1,
      `F22 ${language}/${value}/${stopName}: Study bar and Fold at real 200%; ${JSON.stringify(boxes)}`);
      const bounds = await page.locator(".fold-extras").evaluate(panel => {
        const rect = panel.getBoundingClientRect();
        return { visible: rect.width > 0 && rect.height > 0, left: rect.left, top: rect.top, right: innerWidth - rect.right, bottom: innerHeight - rect.bottom };
      });
      gate(bounds.visible && bounds.left >= 0 && bounds.top >= 0 && bounds.right >= 0 && bounds.bottom >= 0,
        `F29 ${language}/${value}/${stopName}: the Compare and export group remains reachable at real 200%; ${JSON.stringify(bounds)}`);
      if (evidence) {
        const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString("base64"));
        await writeFile(`${evidence}/fold-${language}-${value}-${stopName}-200.png`, Buffer.from(png, "base64"));
      }
    }
  }
}

async function themeDetails(page, t, language, deckLine) {
  for (const value of ["omarchy-light", "omarchy-dark"]) {
    await theme(page, t, value);
    for (const [key, stopName] of [["3", "key"], ["5", "topic"]]) {
      await keyStop(page, key, stopName);
      if (stopName !== "topic") await page.locator(".fold-document .fold-unit:not(.fold-off):has(.fold-w:not(.fold-added,.fold-atom))").first().hover();
      const style = await page.evaluate(stopName => {
        const query = selector => document.querySelector(selector);
        const column = query(stopName === "topic" ? ".fold-topic-page" : ".fold-document");
        const bar = query(".fold-bar"), strip = query(".fold-strip"), box = column.getBoundingClientRect();
        const css = getComputedStyle(column), b = bar.getBoundingClientRect();
        const theme = getComputedStyle(document.documentElement).getPropertyValue("--interface-font").trim();
        const source = column.querySelector(stopName === "topic" ? ".fold-source" : ".fold-unit:hover .fold-w:not(.fold-added,.fold-atom)");
        const ink = getComputedStyle(source), rgba = window.regress.parse(ink.textDecorationColor);
        return { theme, bar: getComputedStyle(bar).fontFamily, strip: strip?.getClientRects().length ? getComputedStyle(strip).fontFamily : null,
          underline: ink.textDecorationLine, alpha: rgba?.[3],
          drift: Math.abs((b.left + b.right) / 2 - (box.left + (box.width + parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)) / 2)) };
      }, stopName);
      if (stopName !== "topic") await page.mouse.move(0, 0);
      const font = value => value.toLowerCase().replace(/["'\s]/g, "");
      gate(style.theme && font(style.bar) === font(style.theme) && (stopName === "topic" || style.strip && font(style.strip) === font(style.theme)),
        `T01 ${language}/${value}/${stopName}: bar and strip use ${style.theme}`);
      gate(style.underline === "underline" && Math.abs(style.alpha - 0.33) <= 2 / 255,
        `T05 ${language}/${value}/${stopName}: source underline alpha ${style.alpha}`);
      gate(style.drift <= 1, `T07 ${language}/${value}/${stopName}: bar is ${style.drift.toFixed(2)} px off the text centre`);
    }
    if (deckLine) {
      await keyStop(page, "1", "full");
      const unit = page.locator(`.fold-unit[data-line="${deckLine}"]`);
      await unit.hover();
      const grip = page.locator(".fold-grip");
      await expect(grip).toBeVisible();
      const inset = await grip.evaluate(node => node.getBoundingClientRect().left - node.closest(".fold-view").getBoundingClientRect().left);
      gate(inset >= 4, `T08 ${language}/${value}: grip inset ${inset.toFixed(2)} px`);
      const deck = page.locator('.fold-deck[data-action="deck"]').filter({ visible: true }).first();
      const popup = page.locator(".fold-deck-pop");
      await expect(deck).toBeVisible();
      await deck.press("Enter");
      await expect(popup).toBeVisible();
      await expect(popup.getByRole("button").first()).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(popup.getByRole("button").nth(1)).toBeFocused();
      await page.getByRole("slider", { name: t("Fold level"), exact: true }).focus();
      await expect(popup).toHaveCount(0);
      gate(true, `T02 ${language}/${value}: keyboard can navigate inside Deck; leaving closes it`);
    }
  }
}
// The lines on screen and their tops: the reading line is the one that moved least (the rules battery's oracle, R9/F10).
const onScreen = page => page.evaluate(() => {
  const scroller = document.querySelector(".fold-scroller"), frame = scroller.getBoundingClientRect();
  return [...scroller.querySelectorAll(".fold-unit:not(.fold-off)")].flatMap(unit => { const box = unit.getBoundingClientRect(); return box.height > 0 && box.bottom > frame.top + 1 && box.top < frame.bottom ? [{ line: unit.dataset.line, top: box.top - frame.top }] : []; });
});
const steadiest = (before, after) => before.reduce((best, entry) => {
  const now = after.find(other => other.line === entry.line);
  return now && (!best || Math.abs(now.top - entry.top) < best.shift) ? { line: entry.line, shift: Math.abs(now.top - entry.top) } : best;
}, null);
// A reader stops scrolling and only reads: from then on, in how many of twelve frames did the page change its length or a
// line its place? They stop with a paragraph just past the edge of the area kept laid out, one screen up. Above a block
// with no margin of its own the paragraph's margin counts inside its box only while it is far, so it came back into that
// area each time it left.
const restlessFrames = page => page.evaluate(async () => {
  const scroller = document.querySelector(".fold-scroller"), units = [...scroller.querySelectorAll(".fold-unit")];
  const frames = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => requestAnimationFrame(resolve)); };
  const margin = (element, side) => element ? parseFloat(getComputedStyle(element)[`margin${side}`]) : 0;
  const view = scroller.getBoundingClientRect(), rests = [];
  const seen = () => [scroller.scrollHeight, ...units.map(unit => unit.getBoundingClientRect()).filter(box => box.bottom > view.top && box.top < view.bottom).map(box => Math.round(box.top))].join();
  for (const [at, unit] of units.entries()) {
    if (!units[at + 1] || margin(unit.lastElementChild, "Bottom") <= margin(units[at + 1].firstElementChild, "Top")) continue;
    // Laid out first, so the resting place is measured on its real height.
    scroller.scrollTop += unit.getBoundingClientRect().top - view.top;
    await frames(4);
    scroller.scrollTop += unit.getBoundingClientRect().bottom - (view.top - scroller.clientHeight - 3);
    await frames(8);
    let last = seen(), moved = 0;
    for (let i = 0; i < 12; i++) { await frames(1); const now = seen(); if (now !== last) moved++; last = now; }
    rests.push({ line: unit.dataset.line, moved });
  }
  return rests;
});
// At rest once two real frames have rendered: settle's timeout stands in for a frame, and a hidden window renders only
// now and then, so a timed wait read the page before the units a switch brought near had laid out.
const atRest = async page => {
  await settle(page);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await settle(page);
};
const ringColour = shadow => /(rgba?\([^)]+\)|color\([^)]+\))/.exec(shadow)?.[1] ?? null;

// ---------- Ward guide with marks (EN) ----------
{
  const { app, page, t, errors } = await launch("en", { "ward.md": ward });
  try {
    await seed(page, t);
    await railCheck(page, "en/before");
    await openFold(page, t);
    await helpers(page);
    await railCheck(page, "en/open");
    const article = page.locator(".fold-document");
    const ringAtArticle = () => article.evaluate(node => {
      const style = getComputedStyle(node);
      return node.matches(":focus-visible") && style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 2;
    });
    gate(await ringAtArticle(), "F13 en: opening Fold by shortcut visibly focuses the article");
    const adjust = page.locator(".fold-strip-adjust");
    if (await adjust.count()) {
      await expect(adjust).toBeVisible();
      await article.press("Tab");
      await expect(adjust).toBeFocused();
      // F23: the reading group's one Tab stop is the roving line, after the strip in reading order: the first Tab stop past the strip is that line, with a visible ring.
      const inStrip = () => page.evaluate(() => !!document.activeElement?.closest(".fold-strip"));
      for (let presses = 0; presses < 12 && await inStrip(); presses++) await page.keyboard.press("Tab");
      const ringAtLine = await page.evaluate(() => {
        const node = document.activeElement, style = node && getComputedStyle(node);
        const ok = !!node?.matches(".fold-document .fold-unit[tabindex='0']:focus-visible") && /(^|\s)2px/.test(style.boxShadow) && style.boxShadow !== "none";
        return { ok, at: `${node?.tagName}.${node?.className} "${node?.getAttribute("aria-label") ?? node?.textContent?.trim().slice(0, 40)}" shadow=${style?.boxShadow}` };
      });
      gate(ringAtLine.ok, `F13 en: Tab past the strip visibly focuses the reading line (${ringAtLine.at})`);
      await page.keyboard.press("Shift+Tab");
      assert.ok(await inStrip(), "F13 en: Shift+Tab from the reading line returns to the strip");
    } else {
      gate(false, "F13 en: Tab past the strip visibly focuses the reading line (fold-strip-adjust missing)");
    }
    await closeFold(page);
    await expect(page.locator(".fold-view")).toHaveCount(0);
    await railCheck(page, "en/closed");
    await openFold(page, t);
    await barChecks(page, "en");

    // T03: Home, End and the down/left arrows move the level from the keyboard; other keys leave it.
    {
      const slider = page.getByRole("slider", { name: t("Fold level"), exact: true }), level = async () => Number(await slider.getAttribute("aria-valuenow"));
      await slider.focus();
      await page.keyboard.press("Home"); await expect.poll(level).toBe(1); await settle(page);
      await page.keyboard.press("End"); await expect.poll(level).toBeGreaterThan(4); await settle(page);
      const end = await level();
      await page.keyboard.press("ArrowLeft"); await expect.poll(level).toBeLessThan(end); await settle(page);
      const left = await level();
      await page.keyboard.press("ArrowDown"); await expect.poll(level).toBeLessThan(left); await settle(page);
      const down = await level();
      await page.keyboard.press("Enter"); await settle(page);
      gate(await level() === down, `T03 en: Enter keeps the level at ${down}`);
    }

    // T04: the accessible value follows the nearest stop during real pointer capture, before the document commits.
    await keyStop(page, "1", "full");
    const track = page.getByRole("slider", { name: t("Fold level"), exact: true });
    const centre = async name => {
      const box = await track.locator(`[data-stop="${name}"]`).boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const full = await centre("full"), key = await centre("key"), brief = await centre("brief");
    const level = () => track.evaluate(node => ({ value: node.getAttribute("aria-valuenow"), spoken: node.getAttribute("aria-valuetext"),
      committed: node.closest(".fold-view").dataset.stop }));
    const spokenAt = async (name, label) => {
      const words = await track.locator(`[data-stop="${name}"] small`).allTextContents();
      const percent = Number(words[0].slice(0, -1));
      if (words.length < 2) return t("{{level}}, {{percent}}% of words", { level: t(label), percent });
      const [shown, total] = words[1].split("/").map(Number);
      return t("{{level}}, {{percent}}% of words, {{shown}}/{{total}} marks", { level: t(label), percent, shown, total });
    };
    const keyText = await spokenAt("key", "Key"), briefText = await spokenAt("brief", "Brief");
    // A held move prepares its segment one frame and shows it the next; let both land so every drag takes one path.
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.move(full.x, full.y);
    await page.mouse.down();
    try {
      await page.mouse.move(key.x, key.y);
      await frames();
      const toKey = await level();
      await page.mouse.move(brief.x, brief.y);
      await frames();
      const backToBrief = await level();
      gate(toKey.value === "3" && toKey.spoken === keyText && toKey.committed === "full" &&
        backToBrief.value === "2" && backToBrief.spoken === briefText && backToBrief.committed === "full",
      `T04 ward: held-pointer value and spoken text track Key then Brief without committing Full: ${JSON.stringify({ toKey, backToBrief })}`);
    } finally { await page.mouse.up(); }
    await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "brief");
    const committed = await level();
    gate(committed.value === "2" && committed.spoken === briefText, `T04 ward release: Brief commits with the same accessible value: ${JSON.stringify(committed)}`);

    // F09: the line focus ring reaches 3:1 on paper (light, then dark below).
    const ring = async subject => {
      await keyStop(page, "3", "key");
      await page.locator(".fold-document").focus();
      await page.keyboard.press("ArrowDown");
      const shadow = await page.evaluate(() => document.activeElement.matches(".fold-unit:focus-visible") ? getComputedStyle(document.activeElement).boxShadow : null);
      const ratio = shadow && await page.evaluate(colour => window.regress.contrast(colour, document.activeElement), ringColour(shadow));
      gate(ratio >= 3, `F09 ${subject}: line focus ring ${shadow} = ${ratio?.toFixed(2)}:1 on paper`);
      await keyStop(page, "4", "takeaway");
      const redFlag = page.getByRole("img", { name: t("Red flag: kept by suggestion"), exact: true }).first();
      if (await redFlag.count()) {
        await redFlag.scrollIntoViewIfNeeded({ timeout: 5_000 });
        const flag = await redFlag.evaluate(probe => window.regress.contrast(getComputedStyle(probe).color, probe));
        gate(flag >= 3 && await redFlag.isVisible(), `F18 ${subject}: real flag glyph ${flag.toFixed(2)}:1 on paper`);
      } else {
        gate(false, `F18 ${subject}: real flag glyph missing`);
      }
      await keyStop(page, "5", "topic");
      const map = page.getByRole("radio", { name: t("Map"), exact: true });
      if (await map.count()) {
        await map.press("Enter");
        await page.keyboard.press("Tab");
        const mapRatio = await page.evaluate(() => {
          const node = document.activeElement;
          if (!node.matches(".fold-map-node:focus-visible")) return 0;
          const colour = /(rgba?\([^)]+\)|color\([^)]+\))/.exec(getComputedStyle(node).boxShadow)?.[1];
          return colour ? window.regress.contrast(colour, node) : 0;
        });
        gate(mapRatio >= 3, `F09 ${subject}: Map node focus ring ${mapRatio.toFixed(2)}:1 on paper`);
        await page.getByRole("radio", { name: t("Cards"), exact: true }).press("Enter");
      } else {
        gate(false, `F09 ${subject}: Map node focus ring (Map radio missing)`);
      }
    };
    // The audit's light paper (#fffcf0), where the old ring and flag fell short.
    await theme(page, t, "omarchy-light");
    await ring("en-light");

    // R3: raw table rows are the author's words and carry the source ink on hover/focus at every stop that shows them.
    try {
      await keyStop(page, "1", "full");
      const tableUnits = page.locator(".fold-document .fold-unit:not(.fold-off):has(th, td)");
      const cells = [];
      for (let i = 0, n = await tableUnits.count(); i < n; i++) {
        await tableUnits.nth(i).hover({ timeout: 5_000 });
        cells.push(...await tableUnits.nth(i).evaluate(unit => [...unit.querySelectorAll(":is(th, td)")].filter(cell => cell.getClientRects().length)
          .map(cell => { for (let node = cell; node && !node.classList.contains("fold-unit"); node = node.parentElement) if (getComputedStyle(node).textDecorationLine.includes("underline")) return true; return false; })));
      }
      await page.mouse.move(0, 0);
      gate(cells.length > 0 && cells.every(Boolean), `R3 ward/full: ${cells.filter(inked => !inked).length} of ${cells.length} table cells without source ink`);
    } catch (error) {
      gate(false, `R3 ward/full: ${error.message.split("\n")[0]}`);
    }

    // F02 + F20: the "Why this line?" card explains the stop the reader is on, and its labels are no headings out of order.
    try {
      await keyStop(page, "3", "key");
      const line = page.locator(`.fold-unit[data-line="${ASSESSMENT}"]`);
      await line.focus();
      await page.keyboard.press("Enter");
      await page.locator(".fold-peek-open").first().click({ timeout: 5_000 });
      const card = page.getByRole("group", { name: t("Why this line?"), exact: true });
      await expect(card).toBeVisible({ timeout: 5_000 });
      await expect(card.locator(".fold-ask-wait")).toHaveCount(0);
      await page.evaluate(axe.source);
      const order = await page.evaluate(async () => (await window.axe.run(".fold-view", { runOnly: ["heading-order"] })).violations.length);
      gate(order === 0, `F20 ward/key: axe heading-order violations with the card open: ${order}`);
      for (const [key, name] of [["2", "brief"], ["4", "takeaway"], ["3", "key"]]) {
        await line.focus();
        await stop(page, key, name);
        await page.waitForTimeout(400);
        await expect(card.locator(".fold-ask-wait")).toHaveCount(0);
        const label = (await page.locator(".fold-track .fold-stop[data-current] > span").textContent()).trim();
        const text = await card.textContent({ timeout: 2_000 }).catch(() => "");
        gate(text.includes(label), `F02 ward/${name}: the card names the current stop "${label}": ${JSON.stringify(text.slice(0, 120))}`);
      }
      await line.focus();
      for (let press = 0; press < 3 && await page.locator(".fold-peek-card").count(); press++) await page.keyboard.press("Escape");
    } catch (error) {
      const summary = error.message.split("\n")[0];
      gate(false, `F20 ward/key: ${summary}`);
      gate(false, `F02 ward/brief: ${summary}`);
    }

    // F14: Rayos X lays the source where the line is: first characters on the same y.
    try {
      await keyStop(page, "4", "takeaway");
      const lensLine = page.locator(".fold-unit:not(.fold-off)", { hasText: "Intravenous" }).first();
      await lensLine.focus({ timeout: 5_000 });
      const box = await lensLine.boundingBox();
      await page.mouse.move(box.x + 300, box.y + 20);
      await page.mouse.move(box.x + 320, box.y + 22);
      await page.keyboard.down("Alt");
      await page.waitForSelector(".fold-lens-page", { timeout: 5_000 });
      const lens = await page.evaluate(() => {
        const first = element => { const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT); for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.trim()) { const range = document.createRange(); const at = node.data.search(/\S/); range.setStart(node, at); range.setEnd(node, at + 1); return range.getBoundingClientRect().y; } return null; };
        return { lens: first(document.querySelector(".fold-lens-page")), line: first(document.activeElement) };
      });
      await page.keyboard.up("Alt");
      gate(lens.lens !== null && Math.abs(lens.lens - lens.line) <= 1, `F14 ward/takeaway: lens text y ${lens.lens?.toFixed(1)} vs line text y ${lens.line?.toFixed(1)}`);
    } catch (error) {
      await page.keyboard.up("Alt").catch(() => {});
      gate(false, `F14 ward/takeaway: ${error.message.split("\n")[0]}`);
    }

    // F15b: the Corte divider ends above the bar.
    try {
      await keyStop(page, "3", "key");
      await page.keyboard.press("c");
      await page.waitForSelector(".fold-view .glass-compare-line", { timeout: 5_000 });
      const cut = await page.evaluate(() => ({ line: document.querySelector(".fold-view .glass-compare-line").getBoundingClientRect().bottom, bar: document.querySelector(".fold-bar").getBoundingClientRect().top }));
      gate(cut.line <= cut.bar + 0.5, `F15b ward/key: Corte divider bottom ${cut.line.toFixed(1)} vs bar top ${cut.bar.toFixed(1)}`);
    } catch (error) {
      gate(false, `F15b ward/key: ${error.message.split("\n")[0]}`);
    }
    const view = page.locator(".fold-view"), toggle = view.locator(".fold-cut-toggle").first();
    for (const [key, name] of [["1", "full"], ["5", "topic"]]) {
      try {
        // C before leaving, then try the same shortcut at each excluded stop.
        if (name === "topic") await page.waitForTimeout(READ_REST);
        await stop(page, key, name);
        await expect(toggle).toBeDisabled({ timeout: 3_000 });
        await expect(toggle).toHaveAttribute("aria-pressed", "false", { timeout: 3_000 });
        await page.keyboard.press("c");
        gate(await view.getAttribute("data-cut") === null && await view.locator(".glass-compare").count() === 0 &&
          await view.locator(".fold-cutting").count() === 0, `F15a ward/${name}: Corte closes and cannot reopen or leave comparison styling`);
      } catch (error) {
        gate(false, `F15a ward/${name}: ${error.message.split("\n")[0]}`);
      }
      await keyStop(page, "3", "key");
      if (name === "full") await page.keyboard.press("c");
    }

    // G3: keyboard Undo on the sent notice gives focus back to the line that was sent.
    try {
      await keyStop(page, "3", "key");
      const sent = page.locator(`.fold-unit[data-line="${ASSESSMENT}"]`);
      await sent.focus();
      await page.keyboard.press("d");
      const menu = page.getByRole("menu", { name: t("Send line to"), exact: true });
      await expect(menu).toBeVisible({ timeout: 5_000 });
      await menu.locator('[data-fold-target="tray"], [data-fold-target="sheet"], [data-fold-target="page"]').first().click();
      const undo = page.locator(".fold-sent").getByRole("button", { name: t("撤销"), exact: true });
      await undo.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".fold-sent")).toHaveCount(0);
      const back = await page.evaluate(() => document.activeElement?.closest(".fold-unit")?.dataset.line ?? document.activeElement?.tagName);
      gate(back === String(ASSESSMENT), `G3 ward/key: focus after keyboard Undo on the sent notice: ${back} (line ${ASSESSMENT} was sent)`);
    } catch (error) {
      gate(false, `G3 ward/key: ${error.message.split("\n")[0]}`);
    }

    // Topic: F03 riders of the inert page hidden; G1 a working out-of-fold chip; R4 the fold's "…" reads as added; F05 focus kept.
    await keyStop(page, "5", "topic");
    const riders = await page.evaluate(() => [...document.querySelectorAll(".fold-scroller .fold-rail")].map(rail => getComputedStyle(rail).visibility));
    gate(riders.length > 0 && riders.every(value => value === "hidden"), `F03 ward/topic: margin riders under Topic: ${riders.join(",")}`);
    const added = await page.evaluate(() => [...document.querySelectorAll(".fold-topic .fold-added")].map(span => [getComputedStyle(span).color, getComputedStyle(span.parentElement).color]));
    gate(added.length > 0 && added.every(([own, author]) => own !== author), `R4 ward/topic: the fold's "…" ${added.length ? `is ${added[0][0]} beside author text ${added[0][1]}` : "is not marked as added"}`);
    const sourceInk = await page.locator(".fold-topic-line .fold-source").evaluateAll(spans => spans.map(span => getComputedStyle(span).textDecorationLine));
    gate(sourceInk.length > 0 && sourceInk.every(line => line.includes("underline")), "R3 ward/topic: author words keep source ink");
    const chip = page.locator(".fold-topic .fold-out");
    const chipText = await chip.textContent({ timeout: 2_000 }).catch(() => null), n = Number(/\d+/.exec(chipText ?? "")?.[0] ?? 0);
    gate(n > 0 && chipText === t("Out of fold · {{n}}", { n }), `G1 ward/topic: Topic shows ${JSON.stringify(chipText)}`);
    // F05: a click on the Topic background keeps the keys working.
    const topic = await page.locator(".fold-topic").boundingBox();
    await page.mouse.click(topic.x + topic.width - 12, topic.y + topic.height - 140);
    await page.waitForTimeout(50);
    const focus = await page.evaluate(() => document.activeElement.tagName);
    gate(focus !== "BODY", `F05 ward/topic: focus after a click on the Topic background: ${focus}`);
    // The chip sits in the Topic head, before the cards: the keyboard reaches it going back from them.
    let reached = false;
    for (let press = 0; press < 12 && !reached; press++) { await page.keyboard.press("Shift+Tab"); reached = await page.evaluate(() => document.activeElement.matches(".fold-topic .fold-out")); }
    gate(reached, "G1 ward/topic: the keyboard reaches the out-of-fold chip");
    if (reached) {
      await page.keyboard.press("Enter");
      await expect(page.locator(".fold-view")).not.toHaveAttribute("data-stop", "topic");
      await atRest(page);
      const landed = await page.evaluate(() => { const unit = document.activeElement.closest(".fold-unit"), box = unit?.getBoundingClientRect(), bar = document.querySelector(".fold-bar").getBoundingClientRect(); return unit ? { line: unit.dataset.line, top: box.top, bottom: box.bottom, bar: bar.top } : null; });
      gate(landed && landed.top >= 0 && landed.bottom <= landed.bar + 0.5, `G1 ward/topic: Enter on the chip lands focus on a line in view above the bar: ${JSON.stringify(landed)}`);
    }
    // F05 at Full: a click in the page margin keeps the keys working.
    await keyStop(page, "1", "full");
    const scroller = await page.locator(".fold-scroller").boundingBox();
    await page.mouse.click(scroller.x + 40, scroller.y + scroller.height / 2);
    await page.waitForTimeout(50);
    await page.keyboard.press("2");
    await settle(page);
    gate(await page.locator(".fold-view").getAttribute("data-stop") === "brief", `F05 ward/full: "2" after a click in the page margin moves to Brief (stop now ${await page.locator(".fold-view").getAttribute("data-stop")})`);
    const bar = await page.locator(".fold-bar").boundingBox();
    await page.mouse.click(bar.x + bar.width / 2, bar.y + 2);
    await expect.poll(() => page.evaluate(() => !!document.activeElement.closest(".fold-view"))).toBe(true);
    await stop(page, "]", "key");
    const selected = page.locator(`.fold-unit[data-line="${ASSESSMENT}"]`);
    await selected.scrollIntoViewIfNeeded();
    // The flash class lives 1.2 s, less than a loaded runner can take to look once: record the block it lands on.
    await page.evaluate(() => {
      window.revealFlash = null;
      const observer = new MutationObserver(() => {
        const block = document.querySelector(".document-editor:not([hidden]) .rich-document .fold-reveal-flash[data-cid]");
        if (block) { window.revealFlash = block.dataset.cid; observer.disconnect(); }
      });
      observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
    });
    await selected.press("Shift+Enter");
    await expect.poll(() => page.evaluate(() => window.revealFlash)).not.toBeNull();
    const flashed = rich(page).locator(`[data-cid="${await page.evaluate(() => window.revealFlash)}"]`);
    await expect(flashed).toBeFocused();
    gate(await flashed.isVisible() && (await flashed.textContent()).includes("Assess perfusion"),
      "F12 ward/key: Shift+Enter reveals, flashes and focuses the selected source block in the editor");
    await openFold(page, t);
    await keyStop(page, "5", "topic");
    const background = await page.locator(".fold-topic").boundingBox();
    await page.mouse.click(background.x + background.width - 12, background.y + background.height - 140);
    await expect.poll(() => page.evaluate(() => !!document.activeElement.closest(".fold-view"))).toBe(true);
    await stop(page, "[", "takeaway");
    await page.keyboard.press("Escape");
    await expect(page.locator(".fold-view")).toHaveCount(0);
    gate(await rich(page).isVisible(), "F05 ward/topic and bar: brackets and Escape still work after clicking blank space");
    await openFold(page, t);

    await theme(page, t, "omarchy-dark");
    await helpers(page);
    await ring("en-dark");
    await themeDetails(page, t, "en", PITFALLS);
    await compactReading(page, app, t, "en");
    assert.deepEqual(errors, []);
  } catch (error) {
    sectionFailure("ward", error);
  } finally {
    await closeElectron(app);
  }
}

// ---------- A long note (EN): keyboard walk and Topic round trip ----------
{
  const { app, page, t, errors } = await launch("en", { "long.md": long });
  try {
    await learning(page, t);
    await openFold(page, t);
    try {
      const track = page.getByRole("slider", { name: t("Fold level"), exact: true });
      await expect(track).toHaveAttribute("aria-description", t("Estudio needs a model"), { timeout: 3_000 });
      const current = await page.locator(".fold-view").getAttribute("data-stop");
      await track.press("6");
      await expect(page.locator(".fold-sent")).toHaveRole("status", { timeout: 3_000 });
      await expect(page.locator(".fold-sent")).toHaveText(t("Estudio needs a model"), { timeout: 3_000 });
      await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", current);
      gate(true, "T03 long: key 6 announces the model requirement and preserves the current stop");
    } catch (error) {
      gate(false, `T03 long: ${error.message.split("\n")[0]}`);
    }
    try {
      const memory = page.getByRole("button", { name: t("Memory fold"), exact: true });
      await expect(memory).toBeVisible({ timeout: 3_000 });
      await expect(memory).toHaveAttribute("title", t("Memory fold · Q"), { timeout: 3_000 });
      await memory.press("Enter");
      await expect(page.getByRole("dialog").getByRole("textbox", { name: t("Your answer"), exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(memory).toBeFocused();
      await page.locator(".fold-document").focus();
      await page.keyboard.press("q");
      await expect(page.getByRole("dialog").getByRole("textbox", { name: t("Your answer"), exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      gate(true, "T11 long: Memory fold names its letter key Q, opens through Enter and Q and returns focus after Escape");
    } catch (error) {
      gate(false, `T11 long: ${error.message.split("\n")[0]}`);
    }
    try {
      const memory = page.getByRole("button", { name: t("Memory fold"), exact: true });
      await memory.press("Enter");
      const dialog = page.locator("dialog.fold-recall");
      const box = dialog.getByRole("textbox", { name: t("Your answer"), exact: true });
      await expect(box).toBeFocused();
      await dialog.getByRole("button", { name: t("Teach-back"), exact: true }).click();
      await expect(dialog).toHaveAttribute("aria-label", t("Teach-back"));
      await dialog.getByRole("button", { name: t("Memory fold"), exact: true }).click();
      await expect(dialog).toHaveAttribute("aria-label", t("Memory fold"));
      const pen = dialog.getByRole("button", { name: t("Write your answer by hand"), exact: true });
      // Playwright treats aria-disabled as unclickable; Enter activates both enabled and setup-explaining buttons.
      await pen.press("Enter");
      if (await pen.getAttribute("aria-disabled") === "true") {
        await expect(dialog.getByRole("alert")).toBeVisible();
      } else {
        await expect(dialog.getByRole("img", { name: t("Writing area"), exact: true })).toBeVisible();
        await pen.press("Enter");
        await expect(dialog.getByRole("img", { name: t("Writing area"), exact: true })).toHaveCount(0);
      }
      const mic = dialog.getByRole("button", { name: t("Speak your answer"), exact: true });
      if (await mic.getAttribute("aria-disabled") === "true") {
        await mic.press("Enter");
        await expect(dialog.getByRole("alert")).toBeVisible();
      }
      await box.fill("First attempt");
      await dialog.getByRole("button", { name: t("Check my answer"), exact: true }).click();
      await expect(dialog.locator(".fold-recall-grade")).toBeVisible();
      const stepButton = dialog.getByRole("button", { name: new RegExp(`^(${t("Next")}|${t("Next round")})$`) });
      await stepButton.click();
      await expect(box).toHaveValue("");
      await box.fill("Second attempt");
      await box.press("Enter");
      await expect(dialog.locator(".fold-recall-grade")).toBeVisible();
      await stepButton.click();
      await dialog.getByRole("button", { name: t("I don’t know"), exact: true }).click();
      await expect(dialog.locator(".fold-recall-grade")).toHaveAttribute("data-grade", "miss");
      await dialog.getByRole("button", { name: t("Close"), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      gate(true, "T12 long: Memory fold toggles Teach-back, handles pen/voice actions, grades typed and skipped answers and advances");
    } catch (error) {
      if (await page.locator("dialog.fold-recall").count()) await page.keyboard.press("Escape");
      gate(false, `T12 long: ${error.message.split("\n")[0]}`);
    }
    // F04: line focus never sits under the floating bar; the peek opens in view.
    await keyStop(page, "1", "full");
    await page.locator(".fold-document").focus();
    let worst = -Infinity, at = null;
    for (let press = 0; press < 30; press++) {
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(30);
      const hidden = await page.evaluate(() => document.activeElement.getBoundingClientRect().bottom - document.querySelector(".fold-bar").getBoundingClientRect().top);
      if (hidden > worst) { worst = hidden; at = await page.evaluate(() => document.activeElement.dataset.line); }
    }
    gate(worst <= 0.5, `F04 long/full: after ArrowDown x30 the focused line reaches ${worst.toFixed(1)} px under the bar top (worst at line ${at})`);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".fold-peek-card");
    await atRest(page);
    const peek = await page.evaluate(() => ({ bottom: document.querySelector(".fold-peek-card").getBoundingClientRect().bottom, bar: document.querySelector(".fold-bar").getBoundingClientRect().top }));
    gate(peek.bottom <= peek.bar + 0.5, `F04 long/full: the peek ends at ${peek.bottom.toFixed(1)} vs bar top ${peek.bar.toFixed(1)}`);
    await page.keyboard.press("Escape");

    // F10: Key (and Takeaway) to Topic and back keeps the reading line.
    for (const [key, name] of [["3", "key"], ["4", "takeaway"]]) {
      await keyStop(page, key, name);
      await page.locator(".fold-scroller").evaluate(scroller => { scroller.scrollTop = scroller.scrollHeight / 2; });
      await atRest(page);
      const before = await onScreen(page);
      await keyStop(page, "5", "topic");
      await keyStop(page, key, name);
      await atRest(page);
      const held = steadiest(before, await onScreen(page));
      gate(held && held.shift <= ANCHOR_SHIFT, `F10 long/${name}-topic-${name}: reading line ${held ? `${held.line} moved ${held.shift.toFixed(2)} px` : "lost"}`);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    sectionFailure("long", error);
  } finally {
    await closeElectron(app);
  }
}

// ---------- The 10k-word chapter (EN): R9 stop switches keep the reading line ----------
{
  const { app, page, t, errors } = await launch("en", { "chapter.md": chapter });
  try {
    await learning(page, t);
    await openFold(page, t);
    const total = chapter.split("\n").length;
    for (const share of [0.2, 0.4]) {
      await keyStop(page, "1", "full");
      await page.locator(".fold-scroller").evaluate((scroller, from) => {
        const start = [...scroller.querySelectorAll(".fold-unit")].find(unit => Number(unit.dataset.line) >= from);
        scroller.scrollTop += start.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 120;
      }, Math.ceil(total * share));
      await atRest(page);
      for (const [key, name] of [["2", "brief"], ["3", "key"], ["4", "takeaway"], ["3", "key"], ["2", "brief"], ["1", "full"]]) {
        const before = await onScreen(page);
        await page.locator(".fold-document").focus();
        await stop(page, key, name);
        await atRest(page);
        const held = steadiest(before, await onScreen(page));
        gate(held && held.shift <= ANCHOR_SHIFT, `R9 chapter@${share}/to-${name}: reading line ${held ? `${held.line} moved ${held.shift.toFixed(2)} px` : "lost"}`);
      }
    }
    const rests = await restlessFrames(page);
    gate(rests.length > 2 && rests.every(({ moved }) => moved === 0), `R9 chapter/reading: with nobody touching it the page moved in ${rests.map(({ line, moved }) => `${moved} of 12 frames (line ${line})`).join(", ")}`);
    assert.deepEqual(errors, []);
  } catch (error) {
    sectionFailure("chapter", error);
  } finally {
    await closeElectron(app);
  }
}

// ---------- Spanish: the longer labels keep the bar clear of the status bar ----------
{
  const { app, page, t, errors } = await launch("es", { "hipertermia.md": crisis });
  try {
    await learning(page, t);
    await railCheck(page, "es/before");
    await openFold(page, t);
    await railCheck(page, "es/open");
    await barChecks(page, "es");
    await peekCheck(page, t, "es", 9);
    await helpers(page);
    await themeDetails(page, t, "es");
    await keyStop(page, "1", "full");
    await closeFold(page);
    await expect(page.locator(".fold-view")).toHaveCount(0);
    await railCheck(page, "es/closed");
    await rich(page).press("g");
    await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
    await resize(app, page, 720);
    await openFold(page, t);
    await barChecks(page, "es/720", true);
    await resize(app, page, 1440);
    await compactReading(page, app, t, "es");
    assert.deepEqual(errors, []);
  } catch (error) {
    sectionFailure("es", error);
  } finally {
    await closeElectron(app);
  }
}

// A short note reports its actual state on the rail and when the user presses 6.
{
  const { app, page, t, errors } = await launch("en", { "short.md": "# Short\n\nOne thought fits here.\n" });
  try {
    await learning(page, t);
    await openFold(page, t);
    const reason = t("Too short to fold");
    const rail = page.getByRole("button", { name: `${t("Fold view")}: ${reason}`, exact: true });
    await expect(rail).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", "full");
    await page.locator(".fold-document").press("6");
    await expect(page.locator(".fold-sent")).toHaveRole("status");
    await expect(page.locator(".fold-sent")).toHaveText(reason);
    await rail.click();
    await expect(page.locator(".fold-view")).toHaveCount(0);
    await expect(rail).toHaveCount(0);
    gate(true, "T03/T10 short: key 6 and the open rail report the disabled reason, not a remembered stop");

    await helpers(page);
    for (const value of ["omarchy-light", "omarchy-dark"]) {
      await theme(page, t, value);
      await page.keyboard.press("ControlOrMeta+,");
      const settings = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
      const notes = settings.locator("[data-fold-settings] :is(.dialog-note,.fold-egress)");
      const ratios = await notes.evaluateAll(elements => elements.filter(element => element.getClientRects().length)
        .map(element => window.regress.contrast(getComputedStyle(element).color, element)));
      gate(ratios.length >= 4 && ratios.every(ratio => ratio >= 4.5), `F19 ${value}: local labels and notes ${ratios.map(ratio => ratio.toFixed(2)).join(", ")}:1`);
      await settings.getByRole("button", { name: t("完成"), exact: true }).click();
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    sectionFailure("short/settings", error);
  } finally {
    await closeElectron(app);
  }
}

console.log(`${NAME}: wall ${((performance.now() - started) / 1000).toFixed(1)} s`);
assert.deepEqual(failures, [], `${failures.length} regression gate(s) failed`);
console.log(`${NAME}: ok`);
