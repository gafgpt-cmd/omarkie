import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { MISS_STORE, READ_STORE, missKey } from "../shared/fold-personal.mjs";
import { studyMemory } from "../shared/study-sections.mjs";
import { launch, settle, theme } from "./fold-desktop.mjs";
import { assertWorkBudget, readWork, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

const first = "atlas.md", second = "compass.md", added = "field.md";
const filler = Array.from({ length: 60 }, (_, n) => `Route note ${n + 1} keeps the map readable.`).join("\n\n");
const atlas = `# Atlas\n\nInk marks the route.\n\n${filler}\n\n## Legend\n\nSymbols mark camps.\n`, compass = "# Compass\n\n## Bearings\n\nRead the dial.\n", readme = "Start here.\n\n# Readme\n\nHow the vault is laid out.\n";
const shots = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-cockpit-shots-"));
await mkdir(shots, { recursive: true });
const requests = [];
process.env.OMARKIE_TEST_GLASS_HOLD = "1";

async function glass(page, request) {
  const reply = await page.evaluate(request => window.desktop.glass(request), request);
  assert.ok(reply?.ok, reply?.error);
  return reply.value;
}

for (const language of ["en", "es"]) {
  const { app, page, t, errors, folder } = await launch(language, { [first]: atlas, [second]: compass, "README.md": readme });
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  try {
    const toggle = page.getByRole("button", { name: t("Study cockpit"), exact: true });
    const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
    const due = cockpit.getByRole("region", { name: t("Due cards"), exact: true });
    const weak = cockpit.getByRole("region", { name: t("Weak spots"), exact: true });
    const unread = cockpit.getByRole("region", { name: t("Unread sections"), exact: true });
    const key = READ_STORE + studyMemory(folder, first);
    await page.evaluate(key => localStorage.setItem(key, '["atlas#0"]'), key);
    const open = async () => { await toggle.focus(); await page.keyboard.press("Enter"); await expect(cockpit).toBeVisible(); };
    const capture = async name => {
      await settle(page);
      await cockpit.screenshot({ path: path.join(shots, `${name}.png`) });
    };
    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      await app.evaluate(() => {
        const held = new Promise(resolve => { globalThis.releaseStudySections = resolve; });
        globalThis.omarkieTestGlassHold = request => request?.action === "study-sections"
          ? held.then(() => { throw new Error("Test: index query unavailable"); }) : undefined;
      });
      await open();
      await expect(cockpit.getByRole("status")).toHaveText(t("Loading notes…"));
      await capture(`om131-loading-${language}-${scheme}`);
      await app.evaluate(() => { delete globalThis.omarkieTestGlassHold; globalThis.releaseStudySections(); });
      await expect(cockpit.getByRole("alert")).toContainText(t("Could not load the study cockpit."));
      await capture(`om131-error-${language}-${scheme}`);
      await cockpit.getByRole("button", { name: t("Retry study query"), exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(due.getByText(t("No cards due"), { exact: true })).toBeVisible();
      await expect(weak.getByText(t("No weak spots yet."), { exact: true })).toBeVisible();
      await expect(unread.getByRole("button", { name: /Bearings/ })).toBeVisible();
      await expect(unread.getByRole("button", { name: /Atlas/ })).toHaveCount(0);
      // Q17: the note on screen leads, ahead of README, and text before the first heading says so in plain words.
      await expect(unread.getByRole("button").first()).toContainText("Legend");
      await expect(unread.getByRole("button", { name: new RegExp(t("Before the first heading")) })).toContainText("README.md");
      await capture(`om131-empty-${language}-${scheme}`);
      await page.keyboard.press("Escape");
      await expect(toggle).toBeFocused();
    }

    await glass(page, { action: "srs-card", note: first, magnet: "plain", front: "What marks routes?", back: "Ink" });
    const target = { note: second, magnet: "direction", front: "What reads direction?", back: "The dial" };
    const { card } = await glass(page, { action: "srs-card", ...target });
    await glass(page, { action: "srs-answer", note: first, magnet: "forget", front: "Where is the trail?", back: "On the map", grade: "again" });
    await page.evaluate(({ key, miss }) => localStorage.setItem(key, JSON.stringify([miss])), {
      key: MISS_STORE + studyMemory(folder, second),
      miss: { id: missKey("Which way?", "North"), cue: "Which way?", answer: "North", count: 2, evidence: [] },
    });
    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      await watchWork(page);
      await open();
      const entry = due.getByRole("button", { name: /What reads direction/ });
      await expect(entry).toBeVisible();
      const work = await readWork(page);
      assertWorkBudget({ work: [], longTasks: work.longTasks, gesture: `Cockpit ${language}/${scheme}`, minimum: 0 });
      await expect(weak.getByRole("button", { name: /Which way/ })).toBeVisible();
      await expect(weak.getByRole("button", { name: /Where is the trail/ })).toBeVisible();
      await capture(`om131-board-${language}-${scheme}`);
      await entry.focus(); await page.keyboard.press("Enter");
      await expect(cockpit.locator("[data-srs-front]")).toHaveText(target.front);
      await expect(cockpit.locator("[data-srs-back]")).toHaveCount(0);
      await page.keyboard.press("Space");
      await expect(cockpit.locator("[data-srs-back]")).toHaveText(target.back);
      await capture(`om131-review-${language}-${scheme}`);
      if (scheme === "dark") {
        await page.keyboard.press("3");
        await expect(cockpit.locator("[data-srs-front]")).toHaveText("What marks routes?");
        const list = await glass(page, { action: "study-cards" });
        assert.ok(!list.due.some(row => row.id === card.id));
      }
      const back = cockpit.getByRole("button", { name: t("Close review"), exact: true });
      await back.focus(); await page.keyboard.press("Enter");
      if (scheme === "dark") await expect(entry).toHaveCount(0);
      else await expect(entry).toBeFocused();
      if (scheme === "light") await page.keyboard.press("Escape");
    }

    await writeFile(path.join(folder, added), "# Waypoint\n\nA new field note.\n");
    const waypoint = unread.getByRole("button", { name: /Waypoint/ });
    await expect(waypoint).toBeVisible();
    await waypoint.focus(); await page.keyboard.press("Enter");
    // The plan is docked: going to an item shows it in the note and keeps the plan open, marking where you are.
    await expect(page.locator(".document-editor:not([hidden])").getByText("A new field note.", { exact: true })).toBeVisible();
    await expect(cockpit).toBeVisible();
    await expect(waypoint).toHaveAttribute("aria-current", "location");
    await expect(cockpit.locator(".cockpit-status")).toHaveText(t("Showing {{place}} in {{note}}. The plan stays open.", { place: "Waypoint", note: added }));
    assert.equal(await readFile(path.join(folder, first), "utf8"), atlas);
    assert.equal(await readFile(path.join(folder, second), "utf8"), compass);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
assert.deepEqual(requests, []);
console.log(`PASS: Study cockpit: live vault notes and grades, keyboard review and source, no HTTP, untouched Markdown, EN/ES light/dark (${shots}).`);
