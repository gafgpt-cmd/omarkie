// Menu audit, part 2 of 3: table commands and block commands.
import { expect } from "playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import groups from "../shared/commands.json" with { type: "json" };
import { blockCommands, command, fixture, page, pass, rich, runMenuAudit, sourceText } from "./menu-audit.mjs";
await runMenuAudit(async () => {
  const tableText = "|Audit|Other|Third|\n|---|---|---|\n|one|two|three|\n|four|five|six|\n|seven|eight|nine|\n";
  for (const definition of groups.find(group => group.title === "表格").items) {
    for (const route of ["menu", "toolbar", "native", ...(definition.key ? ["shortcut"] : [])]) {
      const file = await fixture(tableText);
      await rich().locator("td").nth(4).click({ force: true });
      await command(definition.action, route);
      if (definition.action === "table-size") {
        await expect(page.locator(":focus")).toHaveClass("table-size-grid");
        await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      }
      await expect.poll(() => readFile(file, "utf8")).not.toBe(tableText);
      const text = await sourceText();
      assert.notEqual(text, tableText, `${definition.action}: ${route} changes table`);
      if (definition.action === "table-deleteTable") assert.ok(!text.includes("|"));
      else if (definition.action === "table-row" || definition.action === "table-size") assert.equal(text.split("\n").filter(line => line.startsWith("|")).length, 6);
      else if (definition.action === "table-removeRow") assert.equal(text.split("\n").filter(line => line.startsWith("|")).length, 4);
      pass(`${definition.action}: ${route}`, "Table structure or alignment changes in Markdown");
    }
  }
  for (const [action, initial, expected] of blockCommands) {
    const definition = groups.flatMap(group => group.items).find(item => item.action === action);
    for (const route of ["menu", "toolbar", "native", ...(definition.key ? ["shortcut"] : [])]) {
      const file = await fixture(initial); await rich().getByText("Audit text", { exact: true }).click({ force: true }); await command(action, route);
      await expect.poll(() => readFile(file, "utf8")).toMatch(expected);
      assert.match(await sourceText(), expected, action);
      pass(`${action}: ${route}`, "Document transaction changes the intended block");
    }
  }
});
