// Intent: `![[Note#^id]]` shows the one paragraph that carries the id, `[[Note#^id]]` opens the note at it, and a missing
// or repeated id gives a notice, never a guess. A canvas card with the subpath `#^id` follows the same rule.
import test from "node:test";
import assert from "node:assert/strict";
import { findBlock } from "../shared/block-ids.mjs";
import { bundlePlan, referenceIndex } from "../shared/references.mjs";
import { createEmbedSource } from "../shared/embeds.mjs";
import { canvasSubpath, locateSubpath } from "../shared/json-canvas.mjs";

const show = (source, id = "^dose") => { const { line, markdown } = findBlock(source, id); return [line, markdown]; };

test("an id names its paragraph, list item, quote or heading, and the shown text leaves the id out", () => {
  assert.deepEqual(show("# Sleep\n\nFirst.\n\nA cycle lasts\n**90 minutes**. ^dose\n\nLater.\n"), [5, "A cycle lasts\n**90 minutes**."]);
  assert.deepEqual(show("Before\r\n\r\nWindows line ^dose\r\n\r\nAfter"), [3, "Windows line"]);
  assert.deepEqual(show("# Sleep ^dose #\n\nText\n"), [1, "# Sleep"]);
  assert.deepEqual(show("- Night\n  - [ ] Dim lights ^dose\n    - No phone\n  - Read\n"), [2, "- [ ] Dim lights\n  - No phone"]);
  assert.deepEqual(show("- Night\n\n  Second paragraph ^dose\n- Day\n"), [3, "Second paragraph"]);
  assert.deepEqual(show("> [!note] Rule\n> Same hour every day. ^dose\n\nAfter\n"), [1, "> [!note] Rule\n> Same hour every day."]);
  assert.deepEqual(show("Señal nocturna ^señal\n", "^SEÑAL".normalize("NFD")), [1, "Señal nocturna"]);
});

test("an id alone on its line names the block above it", () => {
  assert.deepEqual(show("Intro\n\n- One\n- Two\n\n^dose\n\nAfter\n"), [3, "- One\n- Two"]);
  assert.deepEqual(show("| Stage | Min |\n| --- | --- |\n| REM | 20 |\n^dose\n"), [1, "| Stage | Min |\n| --- | --- |\n| REM | 20 |"]);
  assert.deepEqual(show("```\nplain ^dose\n```\n^dose\n"), [1, "```\nplain ^dose\n```"]);
  assert.deepEqual(show("> One\n>\n> Two\n\n^dose\n"), [1, "> One\n>\n> Two"]);
  assert.equal(findBlock("---\ntitle: Sleep\n---\n^dose\n", "^dose").matches, 0, "front matter is no paragraph");
});

// Each shape with the block it must give when it alone carries the id: [text, first line of the block, shown text], or no block.
const shapes = [
  ["Plain paragraph.", null], ["Marked paragraph. ^dose", [0, "Marked paragraph."]], ["Other id. ^doses", null],
  ["- Item ^dose\n- Next", [0, "- Item"]], ["- One\n- Two\n\n^dose", [0, "- One\n- Two"]], ["> Quote ^dose", [0, "> Quote"]],
  ["```\nfenced ^dose\n```", null], ["$$\nx ^dose\n$$", null], ["Not at ^dose the end.", null], ["Escaped \\^dose", null], ["Upper ^DOSE", [0, "Upper"]],
];
test("in every note of up to three of these blocks, only a single id is shown, embedded, opened or put on a canvas card", async () => {
  let cases = 0;
  const check = async picked => {
    // A rule between blocks keeps a list or quote from joining the next one.
    const texts = picked.map(([text]) => text), source = texts.join("\n\n---\n\n"), hits = [];
    let line = 1;
    for (const [text, block] of picked) { if (block) hits.push([line + block[0], block[1]]); line += text.split("\n").length + 3; }
    const state = hits.length === 1 ? "ok" : hits.length ? "ambiguous-block" : "missing-block";
    const embeds = createEmbedSource({ read: () => [{ relative: "Sleep.md", content: source }] });
    embeds.setFiles([{ relative: "Sleep.md", modified: "1" }]);
    const shown = await embeds.section({ relative: "Plan.md", content: "" }, "Sleep#^dose");
    const link = index(source).resolve({ relative: "Plan.md", content: "" }, "Sleep#^dose");
    const context = JSON.stringify(source);
    assert.equal(shown.state, state, context);
    assert.equal(link.state, state === "ok" ? "resolved" : state, context);
    assert.deepEqual([shown.line, shown.markdown, link.line], state === "ok" ? [...hits[0], hits[0][0]] : [undefined, undefined, undefined], context);
    assert.deepEqual([canvasSubpath(source, "#^dose"), locateSubpath(source, "#^dose")?.start], state === "ok" ? [hits[0][1], hits[0][0] - 1] : [null, undefined], context);
    if (state === "ambiguous-block") assert.equal(shown.matches, hits.length, context);
    cases += 1;
  };
  const index = content => referenceIndex({ notes: [{ relative: "Sleep.md", content }], assets: [] });
  const grow = async picked => { if (picked.length) await check(picked); if (picked.length < 3) for (const shape of shapes) await grow([...picked, shape]); };
  await grow([]);
  assert.equal(cases, 11 + 11 ** 2 + 11 ** 3);
});

test("links in the same note, Markdown links and bundles follow the id", () => {
  const note = (relative, content) => ({ token: relative, relative, content });
  const snapshot = { notes: [note("Plan.md", "Start early. ^start\n\n[[#^start]] [[Sleep#^cycles|cycles]] [md](Sleep.md#%5Ecycles)\n"), note("Sleep.md", "# Sleep\n\nNinety minutes. ^cycles\n")], assets: [{ relative: "chart.png" }], truncated: false };
  const index = referenceIndex(snapshot), plan = index.notes[0];
  assert.deepEqual(plan.references.map(ref => { const { state, line } = index.resolve(plan, ref.target, ref.wiki); return [state, line]; }), [["resolved", 1], ["resolved", 3], ["resolved", 3]]);
  assert.deepEqual(index.broken, []);
  assert.equal(index.resolve(plan, "Sleep#^nap").state, "missing-block");
  assert.equal(index.resolve(plan, "Sleep#^").state, "missing-block");
  assert.equal(index.resolve(plan, "chart.png#^nap").state, "missing-block", "a picture has no paragraphs");
  assert.match(bundlePlan(snapshot).notes[0].content, /\[cycles\]\(\.\.\/notes\/Sleep\.md#%5Ecycles\)/);
  assert.throws(() => bundlePlan({ ...snapshot, notes: [note("Plan.md", "[[Sleep#^nap]]"), snapshot.notes[1]] }), /Plan\.md:1: missing-block: Sleep#\^nap/);
});
