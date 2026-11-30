import MarkdownIt from "markdown-it";

const parser = new MarkdownIt({ html: true });
const bodyRows = 10;
const rowsOf = text => text ? text.trimEnd().split("\n").reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / 72)), 0) : 0;
const plain = title => title.trim().replace(/\s+/gu, " ").replaceAll("&", "&amp;").replace(/[\\`*_[\]<>!#|~]/g, "\\$&");
// Marp reads style tags and directives even when the viewer disables raw HTML.
const noDirectives = text => text.replace(/<(?=!--|\/?(?:style|img|picture|source|video|audio|svg|iframe|object|embed|link|script)\b)/gi, "&lt;");

function* pages(prefix, rows) {
  const overhead = rowsOf(prefix);
  let used = overhead, page = [];
  for (const row of rows) {
    const size = rowsOf(row);
    if (page.length && used + size > bodyRows - 1) {
      yield prefix + page.join("\n").trimEnd();
      page = [];
      used = overhead;
    }
    page.push(row);
    used += size;
  }
  if (page.length) yield prefix + page.join("\n").trimEnd();
}

export function marpSlides(markdown, title, by, label = key => key) {
  const tokens = parser.parse(markdown, {});
  const lines = markdown.split(/\r\n?|\n/);
  const slides = [];
  let heading = plain(title), body = [], rows = 0, covered = false;
  const cover = (label = heading) => {
    slides.push(`# ${label}`);
    covered = true;
  };
  const flush = () => {
    if (!body.length) return;
    slides.push([`## ${heading}`, ...body].join("\n\n"));
    body = [];
    rows = 0;
  };
  const add = (text, size = rowsOf(text)) => {
    if (!covered) cover();
    if (rows + size + 1 > bodyRows) flush();
    body.push(text);
    rows += size + 1;
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.level !== 0 || !token.map || token.type === "hr") continue;
    const [from, to] = token.map;
    if (token.type === "heading_open") {
      const label = noDirectives(tokens[i + 1].content).trim();
      if (!label) continue;
      if (!covered && token.tag === "h1") cover(label);
      else {
        if (!covered) cover();
        flush();
      }
      heading = label;
    } else if (token.type === "table_open") {
      const prefix = noDirectives(lines.slice(from, from + 2).join("\n")) + "\n";
      if (to === from + 2) add(prefix.trimEnd());
      else for (const page of pages(prefix, lines.slice(from + 2, to).map(noDirectives))) add(page);
    } else if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
      const items = [];
      while (++i < tokens.length && tokens[i].level > 0) {
        const item = tokens[i];
        if (item.type === "list_item_open" && item.level === 1) items.push(noDirectives(lines.slice(...item.map).join("\n")));
      }
      for (const page of pages("", items)) add(page);
    } else if (token.type === "fence") {
      // Close even a note's unfinished fence so later slide syntax cannot become code.
      const newline = token.content && !token.content.endsWith("\n") ? "\n" : "";
      add(`${token.markup}${token.info}\n${token.content}${newline}${token.markup}`);
    } else if (token.type === "code_block") {
      add(lines.slice(from, to).join("\n").trimEnd());
    } else if (token.type === "html_block") {
      if (!token.content.trimStart().startsWith("<!--")) add(token.content.trimEnd().replaceAll("<", "&lt;"));
    } else {
      add(noDirectives(lines.slice(from, to).join("\n").trimEnd()));
    }
  }
  if (!covered) cover();
  flush();
  const footer = by === "model" ? `\nfooter: '${label("AI")} · ${label("Estudio")}'` : "";
  return `---\nmarp: true\nsize: 16:9\npaginate: true${footer}\n---\n\n${slides.join("\n\n---\n\n")}\n`;
}
