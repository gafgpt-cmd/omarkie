import test from "node:test";
import assert from "node:assert/strict";

// A zone with daylight saving: clocks go forward on 2024-03-31 and back on 2024-10-27.
process.env.TZ = "Europe/Madrid";
process.env.OMARKIE_LANGUAGE = "en";
const { buildIndex, executeQuery } = await import("../src/plugins/ports/dataview-engine.ts");
const { parseQuery } = await import("../src/plugins/ports/dataview-query.ts");
const { valueText } = await import("../src/plugins/ports/dataview-values.ts");

const index = buildIndex({ truncated: false, assets: [], notes: [{ relative: "plan.md", content: "---\nstart: 2024-03-20\n---\n" }] });
const cell = expression => executeQuery(parseQuery(`TABLE ${expression} AS value`), index, "plan.md", "en").rows[0][1];
const text = expression => valueText(cell(expression), "en");

test("the zone under test really changes its clocks", () => {
  assert.notEqual(new Date(2024, 0, 15).getTimezoneOffset(), new Date(2024, 6, 15).getTimezoneOffset());
});

test("subtracting dates across the spring clock change counts whole calendar days", () => {
  // 20 March to 5 April: 11 days left in March plus 5 in April.
  assert.equal(text("date(2024-04-05) - start"), "16 days");
  assert.equal(cell("(date(2024-04-05) - start).days"), 16);
  assert.equal(text("date(2024-03-31T12:00) - date(2024-03-30T12:00)"), "1 day");
});

test("subtracting dates across the autumn clock change counts whole calendar days", () => {
  // 20 October to 5 November: 11 days left in October plus 5 in November.
  assert.equal(text("date(2024-11-05) - date(2024-10-20)"), "16 days");
  assert.equal(cell("(date(2024-11-05) - date(2024-10-20)).days"), 16);
});

test("adding a date difference back to the earlier date returns the later date", () => {
  for (const [early, late] of [
    ["2024-03-20", "2024-04-05"], ["2024-10-20", "2024-11-05"], ["2024-03-30T12:00", "2024-03-31T12:00"],
    ["2024-01-31", "2024-04-01"], ["2024-10-26T23:30", "2024-10-27T08:15"], ["2024-06-01", "2024-06-20"],
  ]) {
    assert.equal(cell(`date(${early}) + (date(${late}) - date(${early})) = date(${late})`), true, `${early} to ${late}`);
  }
});

test("a difference with no clock change in between is unchanged", () => {
  assert.equal(text("date(2024-06-20) - date(2024-06-01)"), "19 days");
  assert.equal(text("date(2024-06-01T18:00) - date(2024-06-01T06:30)"), "11 hours, 30 minutes");
  assert.equal(text("date(2024-05-15) - date(2024-02-10)"), "3 months, 5 days");
});

test("the ordinal day token counts calendar days in summer time too", () => {
  // 2024 is a leap year: January to June hold 182 days.
  assert.equal(cell('dateformat(date(2024-01-01), "ooo")'), "001");
  assert.equal(cell('dateformat(date(2024-03-30), "ooo")'), "090");
  assert.equal(cell('dateformat(date(2024-04-01), "ooo")'), "092");
  assert.equal(cell('dateformat(date(2024-07-01), "ooo")'), "183");
  assert.equal(cell('dateformat(date(2024-07-01T18:45), "ooo")'), "183");
  assert.equal(cell('dateformat(date(2024-12-31), "ooo")'), "366");
});
