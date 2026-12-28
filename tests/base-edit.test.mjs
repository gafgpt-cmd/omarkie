// Intent: a person changes a value in a Base with Undo, groups and totals its rows, and makes a new one from the app;
// an edit is written to the note's properties and touches nothing else.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { parse } from "yaml";
import { EditRefused, newBase, setBaseView, setCell } from "../shared/base-edit.mjs";
import { baseFields, evaluateBase, noteRecord, parseBase } from "../shared/bases.mjs";
import { inputKind, readField } from "../src/editor/base-cells.ts";
import { baseEdits } from "../src/editor/base-history.ts";
import { baseMarkdown } from "../src/editor/bases.ts";

const options = { seed: 0x5eed2026, numRuns: 200, endOnFailure: false };
const refused = why => error => error instanceof EditRefused && error.message === why;
const drugs = [["Propofol", "Hypnotic", 2, true], ["Ketamine", "Hypnotic", 3, false], ["Fentanyl", "Opioid", 4, true], ["Naloxone", null, null, null]]
  .map(([name, kind, hours, known]) => ({ relative: `Drugs/${name}.md`, content: kind ? `---\nclass: ${kind}\nhalf_life: ${hours}\nknown: ${known}\n---\n# ${name}\n` : `# ${name}\n` }));
const view = (source, name = "") => evaluateBase(parseBase(source), name, drugs.map(noteRecord));
// Files in memory, written the way the app writes them: only over the text that was read.
const disk = files => ({
  folder: `vault ${Math.random()}`,
  read: async relative => files.get(relative) ?? null,
  write: async (relative, before, after) => { assert.equal(files.get(relative), before); files.set(relative, after); },
});

test("groups follow their value with the empty one last, and each total counts its own notes", () => {
  const source = "views:\n  - type: table\n    name: All\n    order: [file.name, half_life, known]\n    groupBy: { property: class, direction: DESC }\n    summaries: { half_life: Average, known: Checked, file.name: Filled }\n";
  const result = view(source), totals = list => list.map(total => total?.value ?? null);
  assert.deepEqual(result.groups.map(group => [group.text, group.count, totals(group.totals)]), [["Opioid", 1, [1, 4, 1]], ["Hypnotic", 2, [2, 2.5, 1]], ["", 1, [1, null, 0]]]);
  assert.deepEqual(result.rows.map(row => row.name), ["Fentanyl", "Ketamine", "Propofol", "Naloxone"]);
  assert.deepEqual(totals(result.totals), [4, 3, 2]);
});

test("a view's Markdown carries its groups and totals", () => {
  const result = view("views:\n  - type: table\n    name: All\n    order: [file.name, half_life]\n    groupBy: class\n    summaries: { half_life: Sum }\n");
  const { markdown } = baseMarkdown({ relative: "a.base", views: [], result, diagnostics: [], unread: 0 });
  assert.deepEqual(markdown.split("\n").filter(line => line.startsWith("|")), [
    "| 名称 | half\\_life |", "| --- | --- |",
    "| **Hypnotic** \\(2\\) |  |", "| Ketamine | 3 |", "| Propofol | 2 |", "|  | *求和\\: 5* |",
    "| **Opioid** \\(1\\) |  |", "| Fentanyl | 4 |", "|  | *求和\\: 4* |",
    "| **无值** \\(1\\) |  |", "| Naloxone |  |",
    "| **合计** | *求和\\: 9* |",
  ]);
});

const label = fc.constantFrom("Opioid", "Hypnotic", "opioid", "2", "", "中", null), amount = fc.option(fc.integer({ min: -1000, max: 1000 }));
test("the totals of the groups add up to the totals of the view", () => {
  const source = "views:\n  - type: table\n    name: All\n    order: [amount, done, file.name]\n    groupBy: { property: class }\n    summaries: { amount: Sum, done: Checked, file.name: Filled }\n";
  fc.assert(fc.property(fc.array(fc.record({ class: label, amount, done: fc.option(fc.boolean()) }), { maxLength: 40 }), rows => {
    const result = evaluateBase(parseBase(source), "", rows.map((row, at) => noteRecord({ relative: `${at}.md`, content: `---\n${JSON.stringify(row)}\n---\n` })));
    const add = at => result.groups.reduce((sum, group) => sum + (group.totals[at]?.value ?? 0), 0);
    assert.equal(result.groups.reduce((sum, group) => sum + group.count, 0), rows.length);
    const wanted = [rows.reduce((sum, row) => sum + (row.amount ?? 0), 0), rows.filter(row => row.done).length, rows.length];
    wanted.forEach((value, at) => { assert.equal(result.totals?.[at]?.value ?? 0, value); assert.equal(add(at), value); });
  }), options);
});

const eol = fc.constantFrom("\n", "\r\n"), word = fc.string({ maxLength: 12 }), item = fc.oneof(word, fc.integer(), fc.boolean());
const value = fc.oneof(word, fc.constantFrom("2031-03-04", "007", "yes", "null", "- a", "a: b", "# c", "\"", "línea\nnueva", "🩺"), fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }).filter(number => !Object.is(number, -0)), fc.boolean(), fc.constant(null), fc.array(item, { maxLength: 4 }));
const written = fc.constantFrom(["", null], [" 2", 2], [" old text", "old text"], [" \"quoted\"", "quoted"], [" [a, 3]", ["a", 3]], [" 2031-03-04", "2031-03-04"], [" true", true], [" null", null]);
const note = fc.record({ eol, bom: fc.constantFrom("", "\uFEFF"), was: written, comment: fc.constantFrom("", " # kept", "   "), above: fc.boolean(), below: fc.boolean(), body: fc.constantFrom("", "# Title\n\nWords  \n", "\r\n---\nnot: yaml\n---\r\n") });
// The note around the value of `dose`, and the value it has there.
function parts({ eol, bom, was, comment, above, below, body }) {
  // Spaces after an empty value come before the new one.
  const blank = !was[0] && !comment.trim() ? comment : "";
  return {
    head: `${bom}---${eol}# mine${eol}${above ? `"other": [1,  2] # as typed${eol}` : ""}dose:${blank}`, middle: was[0], was: was[1],
    tail: `${blank ? "" : comment}${eol}${below ? `nested:${eol}  deep: 'x'${eol}` : ""}---${eol}${body}`,
  };
}
test("a cell edit reads back as typed and leaves every other byte of the note as it was", () => {
  fc.assert(fc.property(note, value, (shape, next) => {
    const { head, middle, was, tail } = parts(shape), after = setCell(head + middle + tail, "dose", was, next);
    assert.ok(after.startsWith(head) && after.endsWith(tail), JSON.stringify(after));
    assert.deepEqual(parse(`dose: ${after.slice(head.length, after.length - tail.length)}`).dose, next);
  }), options);
});

test("a cell of a note without the property adds it, and one that would lose something is refused", () => {
  assert.equal(setCell("# Naloxone\n", "half_life", undefined, 1), "---\n\"half_life\": 1\n---\n# Naloxone\n");
  assert.throws(() => setCell("---\nhalf_life: 5\n---\n", "half_life", 2, 3), refused("changed"));
  assert.throws(() => setCell("---\nclass: [\n---\n", "class", null, "Opioid"), refused("unsafe"));
  assert.throws(() => setCell("---\nclass: &shared Opioid\nkind: *shared\n---\n", "class", "Opioid", "Relaxant"), refused("unsafe"));
});

test("Undo gives back every earlier byte and Redo every later one, over any run of changes", async () => {
  const base = "# my views\nviews:\n  - type: table\n    name: All\n    order: [file.name]\n";
  const step = fc.oneof(
    fc.record({ kind: fc.constant("cell"), file: fc.constantFrom("a.md", "b.md"), property: fc.constantFrom("dose", "new one"), value }),
    fc.record({ kind: fc.constant("view"), columns: fc.uniqueArray(fc.constantFrom("dose", "class", "file.size"), { minLength: 1 }), group: fc.constantFrom(undefined, "class") }),
    fc.constantFrom({ kind: "undo" }, { kind: "redo" }),
  );
  await fc.assert(fc.asyncProperty(note, note, fc.array(step, { maxLength: 12 }), async (one, two, steps) => {
    const whole = shape => { const { head, middle, tail } = parts(shape); return head + middle + tail; };
    const files = new Map([["a.md", whole(one)], ["b.md", whole(two)], ["list.base", base]]), edits = baseEdits(disk(files));
    const seen = [[...files.values()]];
    let at = 0;
    for (const change of steps) {
      if (change.kind === "undo" || change.kind === "redo") { await edits[change.kind](); at = Math.max(0, Math.min(seen.length - 1, at + (change.kind === "undo" ? -1 : 1))); }
      else {
        const file = change.file ?? "list.base", before = files.get(file);
        await edits.edit(file, text => change.kind === "view" ? setBaseView(text, 0, { order: change.columns, groupBy: change.group && { property: change.group } })
          : setCell(text, change.property, parse(/---\r?\n([^]*?\r?\n)---/.exec(text)[1])[change.property], change.value));
        if (files.get(file) !== before) { seen.length = ++at; seen.push([...files.values()]); }
      }
      assert.deepEqual([...files.values()], seen[at]);
    }
    while (edits.canUndo) await edits.undo();
    assert.deepEqual([...files.values()], seen[0]);
    while (edits.canRedo) await edits.redo();
    assert.deepEqual([...files.values()], seen.at(-1));
  }), { ...options, numRuns: 100 });
});

test("Undo keeps words written in the note since, and steps over a value changed elsewhere", async () => {
  const files = new Map([["a.md", "---\ndose: 1\n---\nOne.\n"], ["b.md", "---\ndose: 1\n---\n"]]), edits = baseEdits(disk(files));
  await edits.edit("a.md", text => setCell(text, "dose", 1, 2));
  await edits.edit("b.md", text => setCell(text, "dose", 1, 2));
  files.set("a.md", files.get("a.md") + "Two.\n");
  files.set("b.md", "---\ndose: 9\n---\n");
  await assert.rejects(edits.undo(), refused("changed"));
  assert.equal(files.get("b.md"), "---\ndose: 9\n---\n");
  await edits.undo();
  assert.equal(files.get("a.md"), "---\ndose: 1\n---\nOne.\nTwo.\n");
  assert.equal(edits.canUndo, false);
});

test("two quick changes to one note are both kept", async () => {
  const files = new Map([["a.md", "---\ndose: 1\nclass: Opioid\n---\n"]]), edits = baseEdits(disk(files));
  await Promise.all([edits.edit("a.md", text => setCell(text, "dose", 1, 2)), edits.edit("a.md", text => setCell(text, "class", "Opioid", "Relaxant"))]);
  assert.equal(files.get("a.md"), "---\ndose: 2\nclass: \"Relaxant\"\n---\n");
});

test("a view's settings change in place: comments, other views, flow style and line ends stay", () => {
  const source = "# mine\r\nviews:\r\n  - type: table # first\r\n    name: One\r\n    order:\r\n      - file.name\r\n      - class # keep\r\n    limit: 3\r\n  - {type: cards, name: Two}\r\n";
  assert.equal(setBaseView(source, 0, { groupBy: { property: "class", direction: "DESC" } }), source.replace("    limit: 3\r\n", "    limit: 3\r\n    groupBy:\r\n      property: class\r\n      direction: DESC\r\n"));
  assert.equal(setBaseView(source, 1, { summaries: { half_life: "Sum" } }), source.replace("name: Two}", "name: Two, \"summaries\": {\"half_life\":\"Sum\"}}"));
  const grouped = setBaseView(source, 0, { groupBy: { property: "class" } });
  assert.equal(setBaseView(grouped, 0, { groupBy: undefined }), source);
  assert.deepEqual(parse(setBaseView("", 0, { order: ["file.name", "dose"] }, "Table")), { views: [{ type: "table", name: "Table", order: ["file.name", "dose"] }] });
});

test("a new Base lists its folder's notes, and offers their properties as columns", () => {
  const base = parseBase(newBase("Drugs", "Table")), records = [...drugs, { relative: "Elsewhere.md", content: "---\ncolour: red\n---\n" }].map(noteRecord);
  assert.deepEqual(evaluateBase(base, "", records).rows.map(row => row.name), ["Fentanyl", "Ketamine", "Naloxone", "Propofol"]);
  assert.deepEqual(baseFields(base, "", records).filter(field => !field.id.startsWith("file.")).map(field => [field.id, field.kind]), [["class", "text"], ["half_life", "number"], ["known", "boolean"]]);
  assert.equal(evaluateBase(parseBase(newBase("", "Table")), "", records).total, 5);
});

test("what is typed keeps the type of the value it replaces", () => {
  assert.deepEqual([inputKind(3, "text"), inputKind(null, "number"), inputKind("2031-03-04T09:00:00+02:00", "datetime"), inputKind({ a: 1 }, "text"), inputKind([{ a: 1 }], "list")], ["number", "number", "text", null, null]);
  assert.equal(readField("2.50", "number", 2), 2.5);
  assert.equal(readField("", "text", "old"), null);
  assert.deepEqual(["12", "007", "true", "Infinity"].map(typed => readField(typed, "any", null)), [12, "007", true, "Infinity"]);
  assert.deepEqual(readField("3\n5\n", "list", [3, 4]), [3, 5]);
  assert.deepEqual(readField("3\nfive", "list", ["3"]), ["3", "five"]);
  assert.equal(readField("2031-03-04T10:30", "datetime", "2031-03-04 09:00"), "2031-03-04 10:30");
});
