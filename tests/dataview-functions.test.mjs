import test from "node:test";
import assert from "node:assert/strict";

// UTC keeps the expected clock and calendar text fixed on any machine.
process.env.TZ = "UTC";
process.env.OMARKIE_LANGUAGE = "en";
const { buildIndex, executeQuery } = await import("../src/plugins/ports/dataview-engine.ts");
const { parseField, parseQuery } = await import("../src/plugins/ports/dataview-query.ts");
const { Duration, DvDate, equalValue, isObject, Link, compareValue } = await import("../src/plugins/ports/dataview-values.ts");

const index = buildIndex({ truncated: false, assets: [], notes: [
  { relative: "plan.md", content: "---\nstart: 2024-03-20\n---\n" },
  { relative: "notes/dose.md", content: "---\namount: 5\n---\n" },
] });
const run = query => executeQuery(parseQuery(query), index, "plan.md", "en");
const cell = expression => run(`TABLE ${expression} AS value`).rows[0][1];
const moment = "date(2024-03-05T14:07:09.042)";
const DAY = 86_400_000;

test("dateformat writes every Luxon token for a Tuesday afternoon", () => {
  assert.equal(cell(`dateformat(${moment}, "y/yy/yyyy/M/MM/L/LL/LLL/LLLL/MMM/MMMM")`), "2024/24/2024/3/03/3/03/Mar/March/Mar/March");
  assert.equal(cell(`dateformat(${moment}, "d/dd/E/EEE/EEEE/c/ccc/cccc")`), "5/05/2/Tue/Tuesday/2/Tue/Tuesday");
  assert.equal(cell(`dateformat(${moment}, "H/HH/h/hh/m/mm/s/ss/SSS/a/W/WW/ooo")`), "14/14/2/02/7/07/9/09/042/PM/10/10/065");
  assert.equal(cell(`dateformat(${moment}, "D|DD|DDD|DDDD|T|'week' W")`), "3/5/24|Mar 5, 2024|March 5, 2024|Tuesday, March 5, 2024|14:07|week 10");
  assert.match(cell(`dateformat(${moment}, "t")`), /^2:07\sPM$/u);
  assert.equal(cell('dateformat(date(2024-03-05T00:05), "h a")'), "12 AM");
});

test("date parts read each unit and unknown units are empty", () => {
  const parts = ["year", "month", "weekyear", "week", "weekday", "day", "hour", "minute", "second", "millisecond", "century"];
  assert.deepEqual(cell(`[${parts.map(part => `${moment}.${part}`).join(", ")}]`), [2024, 3, 10, 1, 2, 5, 14, 7, 9, 42, null]);
});

test("date text accepts shorthands, plain text and named time zones", () => {
  const now = new Date(), year = now.getUTCFullYear(), month = now.getUTCMonth();
  const today = Date.UTC(year, month, now.getUTCDate());
  assert.equal(cell('date("today")').ms, today);
  const monday = cell('date("sow")');
  assert.equal(monday.weekday, 1);
  assert.ok(monday.ms <= today && today - monday.ms < 7 * DAY);
  assert.equal(cell('date("eow")').ms, monday.ms + 7 * DAY - 1);
  assert.equal(cell('date("som")').ms, Date.UTC(year, month, 1));
  assert.equal(cell('date("eom")').ms, Date.UTC(year, month + 1, 1) - 1);
  assert.equal(cell('date("soy")').ms, Date.UTC(year, 0, 1));
  assert.equal(cell('date("eoy")').ms, Date.UTC(year + 1, 0, 1) - 1);
  assert.equal(cell('date("2024-03-05")').ms, Date.UTC(2024, 2, 5));
  // Madrid is UTC+1 in March; New York is UTC-4 in July.
  assert.equal(cell("date(2024-03-05T10:00[Europe/Madrid])").ms, Date.UTC(2024, 2, 5, 9));
  assert.equal(cell("date(2024-07-05T10:00[America/New_York])").ms, Date.UTC(2024, 6, 5, 14));
  assert.throws(() => cell("date(2024-03-05T10:00[Nowhere/Zone])"), /Expected time zone/);
});

test("text operators repeat, join values and keep links clickable", () => {
  assert.equal(cell('"ab" * 3'), "ababab");
  assert.equal(cell('2 * "xy"'), "xyxy");
  assert.equal(cell('"ab" * -1'), "");
  assert.equal(cell('"n" + 1'), "n1");
  assert.equal(cell('"see " + link("notes/dose")'), "see [[notes/dose.md|dose]]");
  assert.equal(cell('[link("notes/dose", "Dose")] + " here"'), "[[notes/dose.md|Dose]] here");
  assert.throws(() => cell('"ab" * 99999999'), /Every row failed during columns: Text result is too long\./);
});

test("links read the target page and compare by resolved path", () => {
  assert.equal(cell('link("notes/dose").amount'), 5);
  assert.equal(cell('link("dose") = link("notes/dose")'), true);
});

test("object, list, array, split and extract build values", () => {
  assert.deepEqual(cell('object("a", 1, "b", "two")'), { a: 1, b: "two" });
  assert.deepEqual(cell('list(1, "x")'), [1, "x"]);
  assert.deepEqual(cell("array()"), []);
  assert.deepEqual(cell('split("a,b,,c", ",")'), ["a", "b", "", "c"]);
  assert.deepEqual(cell('extract(object("a", 1, "b", 2, "c", 3), "a", "c")'), { a: 1, c: 3 });
  assert.deepEqual(cell('extract(list(object("a", 1), null), "a")'), [{ a: 1 }, { a: null }]);
});

test("a WHERE that fails on every row names the operation and the reason", () => {
  for (const [clause, reason] of [
    ["date(2024-01-01) * 2", "No operator for date * number."],
    ['split("a.b", ".")', "split() accepts a plain text separator here, without regular expression symbols."],
    ['object("a")', "object() needs pairs of key and value."],
    ["object(1, 2)", "object() keys must be text."],
    ["extract()", "extract(object, key, …) needs an object."],
    ['extract(object("a", 1), 1)', "extract() keys must be text."],
  ]) assert.throws(() => run(`LIST WHERE ${clause}`), { message: `Every row failed during WHERE: ${reason}` }, clause);
});

test("functions left out of the port say why", () => {
  for (const [call, reason] of [
    ['regexmatch("a", "b")', "queries cannot run regular expressions."],
    ['regexreplace("a", "b", "c")', "queries cannot run regular expressions."],
    ['elink("x")', "queries cannot create web links."],
    ['durationformat(dur(1 day), "d")', "use string() or the duration's units, like d.days."],
    ["hash(1)", "use sort() or file.name for a stable order."],
  ]) assert.throws(() => run(`LIST WHERE ${call}`), { message: `${call.slice(0, call.indexOf("("))}() is not available in Omarkie: ${reason}` }, call);
});

test("Link helpers keep their parts and write wiki links", () => {
  const block = Link.infer("notes/dose.md#^b1", true);
  assert.equal(block.type, "block");
  assert.equal(block.label(), "dose > b1");
  assert.equal(block.markdown(), "![[notes/dose.md#^b1|dose > b1]]");
  const moved = block.withPath("archive/dose.md");
  assert.deepEqual([moved.path, moved.subpath, moved.embed], ["archive/dose.md", "b1", true]);
  const file = block.toFile();
  assert.deepEqual([file.path, file.subpath, file.type], ["notes/dose.md", undefined, "file"]);
  assert.equal(Link.infer("notes/dose.md#Plan").withDisplay("Plan | now").markdown(), "[[notes/dose.md#Plan|Plan   now]]");
  assert.equal(block.equals(Link.infer("notes/dose.md#^b1")), true);
  assert.equal(block.equals(file), false);
});

test("Duration math, unit getters and value helpers", () => {
  const span = new Duration(18, 14, 5_400_500).plus(new Duration(6, 7, 1000), -1).scale(2);
  assert.deepEqual([span.months, span.days, span.ms], [24, 14, 10_799_000]);
  assert.deepEqual([span.years, span.weeks, span.hours, span.minutes, span.seconds, span.milliseconds], [2, 2, 10_799 / 3600, 10_799 / 60, 10_799, 10_799_000]);
  const date = new DvDate(Date.UTC(2021, 0, 3));
  assert.deepEqual([date.weekday, date.weekyear], [7, 53]);
  assert.equal(isObject({ a: 1 }), true);
  assert.equal(isObject([1]), false);
  assert.equal(equalValue([1, { a: "x" }], [1, { a: "x" }]), true);
  assert.equal(equalValue(new Link("a.md"), new Link("b.md")), false);
  assert.ok(compareValue(new Link("a.md"), new Link("b.md")) < 0);
});

test("parseField reads one expression and rejects a trailing operator", () => {
  assert.equal(parseField(" amount + 1 ").type, "binaryop");
  assert.throws(() => parseField("amount +"), /Expected/);
});
