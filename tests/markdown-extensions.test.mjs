import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "DOMParser", "HTMLElement", "Node"]) globalThis[key] = dom.window[key];

const { renderMarkdown } = await import("../src/editor/markdown.ts");
const { t } = await import("../src/i18n.ts");

function render(source, documentId) {
  const holder = document.createElement("article");
  holder.append(JSDOM.fragment(renderMarkdown(source, documentId)));
  return holder;
}

test("details disclosure blocks render inline, block, open, summaryless, empty and sanitized HTML", () => {
  const inline = render("<details><summary>**Q:** Question?</summary>**A:** *Inline* `code`</details>\n", "fixture");
  const details = inline.querySelector("details");
  assert.ok(details);
  assert.equal(details.hasAttribute("open"), false);
  assert.equal(details.querySelector("summary strong")?.textContent, "Q:");
  assert.equal(details.querySelector("p strong")?.textContent, "A:");
  assert.equal(details.querySelector("p em")?.textContent, "Inline");
  assert.equal(details.querySelector("p code")?.textContent, "code");

  const block = render("<details open>\n<summary>Steps</summary>\n- First\n- Second\n</details>\n");
  const opened = block.querySelector("details");
  assert.ok(opened?.hasAttribute("open"));
  assert.equal(opened.querySelector("summary")?.textContent, "Steps");
  assert.deepEqual([...opened.querySelectorAll("li")].map(item => item.textContent), ["First", "Second"]);

  const noSummary = render("<details>**Only body**</details>\n", "fixture");
  assert.equal(noSummary.querySelector("details summary"), null);
  assert.equal(noSummary.querySelector("details p strong")?.textContent, "Only body");

  const emptyBody = render("<details><summary>Empty</summary></details>\n", "fixture");
  assert.equal(emptyBody.querySelector("details summary")?.textContent, "Empty");
  assert.equal(emptyBody.querySelector("details p"), null);

  const sanitized = render('<div class="note"><script>alert(1)</script>Safe</div>\n', "fixture");
  assert.equal(sanitized.querySelector("script"), null);
  assert.equal(sanitized.querySelector(".note")?.textContent, "Safe");
});

test("Pandoc fenced divs and bracketed spans render semantic classes, nested Markdown and escaped text", () => {
  const source = [
    "::: caso",
    "**Patient** case with [Author <note>]{.tag-mio .extra}.",
    ":::",
    "",
    ":::: {.callout-warning .extra}",
    "Watch out",
    "::::",
  ].join("\n");
  const holder = render(source, "fixture");
  const divs = holder.querySelectorAll(".pandoc-div");
  assert.equal(divs.length, 2);
  assert.equal(divs[0].dataset.pandocDiv, "caso");
  assert.ok(divs[0].classList.contains("pandoc-tone-example"));
  assert.ok(divs[0].classList.contains("pandoc-class-caso"));
  assert.equal(divs[0].querySelector("strong")?.textContent, "Patient");

  const span = divs[0].querySelector(".pandoc-span");
  assert.ok(span);
  assert.ok(span.classList.contains("pandoc-tone-tip"));
  assert.ok(span.classList.contains("pandoc-class-tag-mio"));
  assert.ok(span.classList.contains("pandoc-class-extra"));
  assert.equal(span.textContent, "Author <note>");

  assert.equal(divs[1].dataset.pandocDiv, "callout-warning");
  assert.ok(divs[1].classList.contains("pandoc-tone-warning"));
  assert.ok(divs[1].classList.contains("pandoc-class-callout-warning"));
  assert.ok(divs[1].classList.contains("pandoc-class-extra"));
});

test("frontmatter source citations render escaped links and leave unknown codes plain", () => {
  const source = [
    "---",
    "sources:",
    "  D: docs/deck.pdf",
    "  M: ./slides.pptx",
    "---",
    "",
    "See [D5], [M2-4] and unknown [Z9].",
  ].join("\n");
  const holder = render(source, "fixture");
  const chips = [...holder.querySelectorAll("a.source-citation-chip")];
  assert.deepEqual(
    chips.map(link => ({ text: link.textContent, href: link.getAttribute("href"), title: link.getAttribute("title") })),
    [
      { text: "D5", href: "docs/deck.pdf#page=5", title: "docs/deck.pdf#page=5" },
      { text: "M2-4", href: "./slides.pptx#page=2", title: "./slides.pptx#page=2" },
    ],
  );
  assert.match(holder.textContent, /unknown \[Z9\]/);
});

test("inline HTML embeds, callouts, footnotes and empty or populated TOC render cleanly", () => {
  const withId = render('Inline <img src="chart.png" alt="Chart"> image\n', "fixture");
  assert.equal(withId.querySelector("img")?.getAttribute("src"), "omarkie-asset://local/fixture/chart.png");
  const withoutId = render('Inline <img src="chart.png" alt="Chart"> image\n');
  assert.equal(withoutId.querySelector("img")?.getAttribute("src"), "chart.png");

  const emptyToc = render("[toc]\n", "fixture");
  assert.equal(emptyToc.querySelector("nav.markdown-toc .toc-empty")?.textContent, t("添加标题后自动生成目录"));

  const filled = render("[toc]\n\n# Alpha\n\n## Beta\n\n> [!warning] Custom title\n> Body[^1]\n\n> [!tip]\n> Default title\n\n[^1]: Note with **bold**\n", "fixture");
  assert.deepEqual([...filled.querySelectorAll(".md-toc-item a")].map(link => link.textContent), ["Alpha", "Beta"]);
  assert.equal(filled.querySelectorAll(".markdown-alert-title .alert-icon").length, 2);
  assert.equal(filled.querySelector("sup.footnote-reference a")?.getAttribute("href"), "#fn-1");
  assert.equal(filled.querySelector("aside.footnote-definition strong")?.textContent, "bold");
});
