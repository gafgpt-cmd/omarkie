// Intent: Word and the other Pandoc formats carry the text of embedded sections instead of the raw `![[...]]` line, and
// an embed that cannot be resolved is reported before a file is written.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { JSDOM } from "jsdom";

const exec = promisify(execFile), dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "DOMParser", "HTMLElement", "Node"]) globalThis[key] = dom.window[key];
const { configureEmbeds, embeddedMarkdown, updateEmbedDrafts, updateEmbedFiles } = await import("../src/editor/embeds.ts");
const { renderMarkdown } = await import("../src/editor/markdown.ts");
const { conversionMarkdown } = await import("../src/editor/print.ts");
const { convertExport, pandocPath } = await import("../electron/interchange.mjs");
const { embedLimits } = await import("../shared/embeds.mjs");
const skip = !(await pandocPath());

function vault(notes) {
  configureEmbeds({ read: async relatives => relatives.filter(relative => relative in notes).map(relative => ({ relative, content: notes[relative] })), note: () => undefined, open() {} });
  updateEmbedDrafts([]);
  updateEmbedFiles(Object.keys(notes).map(relative => ({ relative, modified: "1" })));
}
const expanded = (content, relative = "rounds/home.md") => embeddedMarkdown({ relative, content });
async function read(t, markdown, format = "docx", to = "html") {
  const root = await mkdtemp(path.join(os.tmpdir(), "embed-export-")); t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, `note.${format}`);
  await convertExport(root, format, markdown, "", file);
  // Pandoc's HTML reader drops the footnotes of a slide deck, and the deck is HTML already.
  if (format === "revealjs") return readFile(file, "utf8");
  return (await exec(await pandocPath(), [file, `--from=${format}`, `--to=${to}`, "--wrap=none"], { cwd: root })).stdout;
}

const nerves = "---\ntags: [nerves]\n---\n# Nerves\r\n\r\nIntro.\r\n\r\n## Median\r\n\r\nRuns in the carpal tunnel.[^1] See [the atlas][ref].\r\n\r\n- thumb\r\n- index\r\n\r\n![[Deep#Branch]]\r\n\r\n## Ulnar\r\n\r\nBehind the elbow.\r\n\r\n[^1]: Under the flexor retinaculum.\r\n[ref]: https://atlas.example/median\r\n";
const notes = { "anatomy/Nerves.md": nerves, "anatomy/Deep.md": "# Branch\n\nPalmar branch.\n\n![Drawing](img/palm.png)\n", "Plain.md": "One plain line.\n" };

test("every Pandoc format carries the section, its nested section, its footnote and its link, and nothing of the rest of the note", { skip }, async t => {
  vault({ ...notes, "anatomy/Deep.md": "# Branch\n\nPalmar branch.\n" });
  const { markdown, unresolved } = await expanded("# Home\n\nMine.[^1]\n\n![[Nerves#Median]]\n\nAfter.\n\n[^1]: My own note.\n\n[ref]: https://home.example\n");
  assert.deepEqual(unresolved, []);
  for (const format of ["docx", "odt", "epub", "latex", "rst", "mediawiki", "textile", "revealjs"]) {
    const page = JSDOM.fragment(await read(t, markdown, format)), words = page.textContent.replace(/\s+/g, " ");
    for (const text of ["Median", "Runs in the carpal tunnel.", "thumb", "Palmar branch.", "Under the flexor retinaculum.", "My own note.", "After."]) assert.ok(words.includes(text), `${format}: ${text}`);
    assert.doesNotMatch(words, /!\[\[|Intro\.|elbow/, format);
    assert.ok([...page.querySelectorAll("a")].some(link => link.href === "https://atlas.example/median"), `${format} keeps the link of the embedded note`);
  }
});

test("a section stays inside the quote, list item or table cell that embeds it", { skip }, async t => {
  vault(notes);
  const { markdown } = await expanded("> Quoted\n> ![[#Own]]\n> after\n\n1. First ![[#Own]] tail\n2. ![[Plain]]\n\n| Site | Text |\n| --- | --- |\n| wrist | ![[#Own]] |\n\n# See ![[Plain]]\n\n## Own\n\nOwn words.\n\n- point\n\n## End\n");
  const page = JSDOM.fragment(await read(t, markdown, "epub")), shape = node => [...node.children].map(child => `${child.tagName} ${child.textContent.replace(/\s+/g, " ").trim()}`);
  assert.deepEqual(shape(page.querySelector("blockquote")), ["P Quoted", "H2 Own", "P Own words.", "UL point", "P after"]);
  assert.deepEqual(shape(page.querySelector("ol > li")), ["P First", "H2 Own", "P Own words.", "UL point", "P tail"]);
  assert.equal(page.querySelector("ol > li + li").textContent.trim(), "One plain line.");
  // Raw HTML survives in EPUB, so only Word shows whether the breaks between the blocks arrive.
  assert.match(JSDOM.fragment(await read(t, markdown)).querySelector("td + td").innerHTML, /^Own<br>\s*Own words\.<br>\s*point$/);
  assert.ok([...page.querySelectorAll("h1")].some(heading => heading.textContent === "See One plain line."));
});

test("pictures of an embedded note are read from its own folder, and embeds shown as code stay as written", async () => {
  vault(notes);
  const source = "`![[Plain]]`\n\n```\n![[Plain]]\n```\n\n![[Deep]]\n", { markdown } = await expanded(source);
  assert.ok(markdown.startsWith("`![[Plain]]`\n\n```\n![[Plain]]\n```\n\n# Branch\n"));
  const root = document.createElement("article"), asked = []; root.append(JSDOM.fragment(renderMarkdown(markdown, "home")));
  window.desktop = { readResource: async url => { asked.push(decodeURIComponent(url)); return { ok: true, value: { mime: "image/png", base64: "iVBORw0KGgo=" } }; } };
  try { assert.match(await conversionMarkdown(markdown, root), /!\[Drawing\]\(data:image\/png;base64,iVBORw0KGgo=\)/); } finally { delete window.desktop; }
  assert.deepEqual(asked.map(url => url.split("/home/")[1]), ["../anatomy/img/palm.png"]);
  const untouched = "# No embeds\r\n\r\nText\r\n";
  assert.equal((await expanded(untouched)).markdown, untouched);
});

test("code left open, indented code and HTML in an embedded note neither swallow the text after them nor lose their own", { skip }, async t => {
  vault({ "Open.md": "```js\nlet a = 1;\n", "Indented.md": "    first\n    second\n", "Html.md": "<div>\nInside <b>HTML</b>\n</div>\n" });
  const { markdown } = await expanded("![[Open]]\n\nAfter.\n\n```js\nlet b = 2;\n```\n\nThen.\n\n![[Indented]]\n\n| a | b |\n| - | - |\n| ![[Html]] | ![[Open]] |\n");
  const page = JSDOM.fragment(await read(t, markdown));
  assert.deepEqual([...page.querySelectorAll("pre")].map(block => block.textContent.trim()), ["let a = 1;", "let b = 2;", "first\nsecond"]);
  assert.ok([...page.querySelectorAll("p")].some(line => line.textContent === "After."));
  assert.deepEqual([...page.querySelectorAll("td")].map(cell => cell.textContent.trim()), ["Inside HTML", "let a = 1;"]);
});

test("an embedded base is carried as a table of its rows, and a view it does not have is reported", { skip }, async t => {
  vault({ ...notes, "drugs.base": "views:\n  - type: table\n    name: Local\n    filters: 'dose != null'\n    order: [file.name, dose]\n", "Lido|caine.md": "---\ndose: 4*5*\n---\n" });
  const { markdown } = await expanded("![[drugs.base#Local]]\n"), page = JSDOM.fragment(await read(t, markdown));
  assert.deepEqual([...page.querySelectorAll("tr")].map(row => [...row.children].map(cell => cell.textContent)), [["名称", "dose"], ["Lido|caine", "4*5*"]]);
  assert.match((await expanded("![[drugs.base#Nope]]\n")).unresolved[0], /^rounds\/home\.md:1 !\[\[drugs\.base#Nope\]\] .*Nope/);
});

// Intent: an audio, video, PDF or canvas embed reaches Word and the other Pandoc formats as a readable name, not the raw line.
test("an audio, video, PDF or canvas embed is carried as its name in every Pandoc format", { skip }, async t => {
  vault({ "talks/Monday.md": "# Monday\n\n![[audio/week_1 *final*.mp3]]\n" });
  const { markdown, unresolved } = await expanded("![[lecture.mp3]]\n\n![[1. Intro.m4a]]\n\n![[talks/clip.mp4|640x360]]\n\n![[Atlas.pdf#page=3]]\n\n![[Atlas.pdf|The *nerve* atlas]]\n\n![[plan.canvas]]\n\n![[Monday]]\n\n| Site | File |\n| --- | --- |\n| wrist | ![[talks/tap.wav\\|Tap test]] |\n\n[![[demo.webm]]](https://atlas.example/demo)\n");
  assert.deepEqual(unresolved, []);
  for (const format of ["docx", "odt", "epub", "latex", "rst", "mediawiki", "textile", "revealjs"]) {
    const page = JSDOM.fragment(await read(t, markdown, format)), words = page.textContent.replace(/\s+/g, " ");
    // Pandoc writes the number into RST unescaped, and its reader then takes it for a list mark.
    const numbered = format === "rst" ? "Intro.m4a" : "1. Intro.m4a";
    for (const name of ["lecture.mp3", numbered, "clip.mp4", "Atlas.pdf#page=3", "The *nerve* atlas", "plan.canvas", "week_1 *final*.mp3", "Tap test"]) assert.ok(words.includes(name), `${format}: ${name} in ${words}`);
    assert.doesNotMatch(words, /\[\[|\]\]|talks\/|640x360/, format);
    assert.equal([...page.querySelectorAll("a")].find(link => link.href === "https://atlas.example/demo")?.textContent, "demo.webm", format);
  }
});

// Rule: wherever an embed stands, the export carries its text or names it, and never keeps the raw line. A file
// without text of its own stands there by its name.
test("every place an embed can stand either carries its text or names it with its note and line", async () => {
  const deep = Object.fromEntries([1, 2, 3, 4, 5, 6].map(level => [`L${level}.md`, `Level ${level}\n\n![[L${level + 1}]]\n`]));
  vault({ ...notes, ...deep, "a/Twin.md": "a", "b/Twin.md": "b", "Same.md": "# S\n\n# S\n", "Ids.md": "Skipped.\n\nIn the cubital tunnel. ^cubital\n\nTwo ^twice\n\nTwo ^twice\n\n- Item ^nested\n  - ![[Absent]]\n", "Loop.md": "---\nx: 1\n---\n\nLoop\n\n![[Loop]]\n", "Long.md": "x".repeat(512 * 1024 + 1) });
  const places = { alone: "@", inline: "before @ after", bold: "**@**", quote: "> @", list: "- one\n- @", nested: "> 1. a\n>    - @", task: "- [ ] @", heading: "## @", setext: "@\n---", cell: "| a |\n| - |\n| @ |", footnote: "x[^n]\n\n[^n]: @", lazy: "> text\n@", callout: "> [!note] @\n> more" };
  const targets = { "Plain": null, "Nerves#Ulnar": null, "talks/lecture.mp3": null, "clip.webm": null, "Atlas.pdf#page=3": null, "plan.canvas": null, "Ids#^cubital": null, "Absent": "home", "Twin": "home", "Nerves#Absent": "home", "Same#S": "home", "Nerves#^id": "home", "Ids#^twice": "home", "Ids#^nested": "Ids.md:10", "Long": "home", "absent.base": "home", "Loop": "Loop.md:7", "L1": `L${embedLimits.depth}.md:3` };
  for (const [place, shape] of Object.entries(places)) for (const [target, where] of Object.entries(targets)) {
    const content = `Top\n\n${shape.replace("@", `![[${target}]]`)}\n`, line = content.split("\n").findIndex(text => text.includes("![[")) + 1;
    const { markdown, unresolved } = await expanded(content), name = `${place}, ${target}`;
    if (where === null) {
      assert.deepEqual(unresolved, [], name); assert.ok(!markdown.includes("![["), name);
      assert.doesNotMatch(markdown, /\^cubital|Skipped/, name);
      const shown = JSDOM.fragment(renderMarkdown(markdown, "home")); shown.querySelectorAll("pre, code").forEach(code => code.remove());
      assert.ok(shown.textContent.includes({ Plain: "One plain line.", "Ids#^cubital": "In the cubital tunnel.", "talks/lecture.mp3": "lecture.mp3", "clip.webm": "clip.webm", "Atlas.pdf#page=3": "Atlas.pdf#page=3", "plan.canvas": "plan.canvas" }[target] ?? "Behind the elbow."), name);
      for (const word of ["before", "after", "one", "more"]) if (new RegExp(`\\b${word}\\b`).test(shape)) assert.ok(shown.textContent.includes(word), `${name} keeps ${word}`);
    } else {
      assert.equal(unresolved.length, 1, name);
      assert.ok(unresolved[0].startsWith(where === "home" ? `rounds/home.md:${line} ![[${target}]] ` : `${where} ![[`), `${name}: ${unresolved[0]}`);
      assert.ok(unresolved[0].split("]] ")[1], `${name} says why`);
    }
  }
});
