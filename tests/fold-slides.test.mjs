import assert from "node:assert/strict";
import { test } from "node:test";
import MarkdownIt from "markdown-it";
import { marpSlides } from "../shared/fold-slides.mjs";

const parser = new MarkdownIt({ html: true });

function pages(deck) {
  const body = deck.slice(deck.indexOf("\n---\n", 4) + 5);
  const lines = body.split("\n"), slides = [];
  let from = 0;
  for (const token of parser.parse(body, {})) {
    if (token.type === "hr" && token.level === 0) {
      slides.push(lines.slice(from, token.map[0]).join("\n"));
      from = token.map[1];
    }
  }
  slides.push(lines.slice(from).join("\n"));
  return slides.map(slide => parser.render(slide));
}

test("Marp slides keep a cover, whole list items and repeated table headers across pages", () => {
  const list = Array.from({ length: 14 }, (_, i) => `${i + 1}. Step ${i + 1}\n    - Detail ${i + 1}`);
  const table = Array.from({ length: 12 }, (_, i) => `| ${i + 1} | Closed |`);
  const source = ["# Canal lock", "## Checklist", list.join("\n"), "## Gate register",
    ["| Gate | State |", "| --- | --- |", ...table].join("\n")].join("\n\n");
  const deck = marpSlides(source, "Wrong filename", "author");
  assert.match(deck, /^---\nmarp: true\nsize: 16:9\npaginate: true\n---\n/);
  const [cover, ...slides] = pages(deck);
  assert.equal(cover, "<h1>Canal lock</h1>\n");
  const checklists = slides.filter(slide => slide.includes("<ol"));
  const tables = slides.filter(slide => slide.includes("<table>"));
  assert.ok(checklists.length > 1 && tables.length > 1);
  for (const slide of checklists) assert.match(slide, /^<h2>Checklist<\/h2>/);
  for (const slide of tables) assert.match(slide, /<h2>Gate register<\/h2>\n<table>\n<thead>\n<tr>\n<th>Gate<\/th>\n<th>State<\/th>/);
  assert.deepEqual(checklists.flatMap(slide => [...slide.matchAll(/Step (\d+)\n<ul>\n<li>Detail \1<\/li>/g)].map(match => +match[1])),
    list.map((_, i) => i + 1));
  assert.deepEqual(tables.flatMap(slide => [...slide.matchAll(/<td>(\d+)<\/td>\n<td>Closed<\/td>/g)].map(match => +match[1])),
    table.map((_, i) => i + 1));
});

test("note rules and comments cannot add Marp slides or directives; fenced examples stay literal", () => {
  const deck = marpSlides("Opening note. <img src=\"https://example.invalid/test.png\">\n\n***\n\n<!-- theme: gaia -->\n\n## Example\n\n```md\n---\n## Not a slide\n<!-- theme: gaia -->",
    "Lock [west]", "author");
  const [cover, intro, code] = pages(deck);
  assert.equal(pages(deck).length, 3);
  assert.equal(cover, "<h1>Lock [west]</h1>\n");
  assert.doesNotMatch(intro, /<img\b/);
  assert.match(intro, /<p>Opening note\. &lt;img/);
  assert.match(code, /<code class="language-md">---\n## Not a slide\n&lt;!-- theme: gaia --&gt;\n<\/code>/);
  assert.equal((deck.match(/<!-- theme: gaia -->/g) ?? []).length, 1);
});
