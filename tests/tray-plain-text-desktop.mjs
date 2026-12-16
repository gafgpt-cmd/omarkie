import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { launch, learning, openFold, rich } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// UiFoldStudy D2: a fold line sent to the loose tray shows and announces plain text, not its Markdown markers.
const source = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const ward = source.replace("Acute decompensated heart failure is", "**Acute decompensated heart failure** is");
const lines = ward.split("\n"), DEFINITION = lines.findIndex(line => line.startsWith("**Acute decompensated heart failure** is")) + 1;
assert.ok(DEFINITION > 0);

const { app, page, errors, t } = await launch("en", { "ward.md": ward });
try {
  await expect(rich(page).getByRole("heading").first()).toBeVisible();
  await learning(page, t);
  await openFold(page, t);
  const unit = page.locator(`.fold-unit[data-line="${DEFINITION}"]`);
  await unit.evaluate(element => element.focus({ preventScroll: true }));
  await page.keyboard.press("d");
  const menu = page.getByRole("menu", { name: t("Send line to"), exact: true });
  await menu.getByRole("menuitem", { name: t("Loose scraps"), exact: true }).focus();
  await page.keyboard.press("Enter");
  const scrap = page.locator('.study-tray[data-fold-drop="tray"] .study-scrap', { has: page.locator(".study-fold-line") }).first();
  await expect(scrap).toBeVisible();
  const shown = await scrap.evaluate(element => ({ line: element.querySelector(".study-fold-line").textContent, quote: element.querySelector("q").textContent, label: element.getAttribute("aria-label") }));
  assert.deepEqual([shown.line, shown.quote, shown.label].filter(text => text.includes("**")), [], JSON.stringify(shown));
  assert.ok(shown.label.startsWith("Acute decompensated heart failure"), JSON.stringify(shown));
  const body = page.locator(".study-tray").getByRole("article", { name: shown.label, exact: true });

  const heading = page.locator(`.fold-unit[data-line="${lines.indexOf("## Definition and diagnosis") + 1}"]`);
  await heading.evaluate(element => element.focus({ preventScroll: true }));
  await page.keyboard.press("d");
  await menu.getByRole("menuitem", { name: t("Loose scraps"), exact: true }).press("Enter");
  const keptHeading = page.locator(".study-tray").getByRole("article", { name: "Definition and diagnosis", exact: true });
  await expect(keptHeading.locator(".study-fold-line")).toHaveText("Definition and diagnosis");
  await expect(keptHeading.locator("q"), "a heading identical to its evidence is not shown twice").toHaveCount(0);
  await body.getByRole("button", { name: t("Fold"), exact: true }).press("Enter");
  await expect(body.locator(".study-snippet")).toHaveText(shown.line);
  assert.deepEqual(errors, []);
  console.log("PASS: tray scrap shows its fold line, quote and accessible name without Markdown markers");
  console.log("tray-plain-text-desktop: ok");
} finally { await closeElectron(app); }
