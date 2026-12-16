import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { fold, launch, openFold, rich } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// The Fold bar has a visible way out: a Close fold button that names Esc and shows a tooltip. Real pointer.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const { app, page, errors, t } = await launch("en", { "ward.md": ward });
try {
  await openFold(page, t);
  const close = page.locator("[data-fold-close]");
  await expect(close).toBeVisible();
  await expect(close).toHaveAccessibleName(t("Close fold"));
  await expect(close).toHaveAttribute("aria-keyshortcuts", "Escape");
  await expect(close.locator("kbd")).toHaveText("Esc");
  await close.hover();
  await expect(page.locator(".om-tip:not([hidden])")).toContainText(t("Close fold and go back to the page"));
  await close.click();
  await expect(fold(page, t)).toHaveCount(0);
  await expect(rich(page)).toBeVisible();

  // Esc, the shortcut the button names, closes it too.
  await openFold(page, t);
  await page.locator(".fold-document").focus();
  await page.keyboard.press("Escape");
  await expect(fold(page, t)).toHaveCount(0);
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("fold close: button + Esc ok");
} finally { await closeElectron(app); }
