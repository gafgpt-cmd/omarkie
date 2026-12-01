import MarkdownIt from "markdown-it";
import mark from "markdown-it-mark";
import { t } from "../i18n";
import type { TutorSource } from "../types";

type CiteEnv = { sources?: readonly TutorSource[]; cited: Set<number> };
const marker = /^\[S\d{1,2}(?:\s*,\s*S\d{1,2})*\]/;

// Same Markdown as a Payload answer; an [S1] marker naming a supplied source becomes a button to its block.
const answer = new MarkdownIt({ html: false, breaks: true }).use(mark).disable(["image", "link", "autolink", "reference"]);
answer.inline.ruler.before("emphasis", "tutor_cite", (state, silent) => {
  const count = (state.env as CiteEnv).sources?.length ?? 0;
  if (!count || state.src.charCodeAt(state.pos) !== 0x5b) return false;
  const found = marker.exec(state.src.slice(state.pos));
  const numbers = found?.[0].match(/\d+/g)?.map(Number) ?? [];
  if (!found || numbers.some(number => number < 1 || number > count)) return false;
  if (!silent) for (const number of numbers) state.push("tutor_cite", "", 0).content = String(number);
  state.pos += found[0].length;
  return true;
});
answer.renderer.rules.tutor_cite = (tokens, index, _options, env) => {
  const number = Number(tokens[index].content), cite = env as CiteEnv, source = cite.sources![number - 1];
  cite.cited.add(number);
  const label = answer.utils.escapeHtml(t("Source {{id}}: {{place}}", { id: source.id, place: `${source.doc}:${source.line}` }));
  return `<button type="button" class="tutor-cite" data-cite="${number}" aria-label="${label}">${answer.utils.escapeHtml(source.id)}</button>`;
};

/** Answer HTML plus the supplied sources it actually cites, in source order. */
export function renderTutorAnswer(body: string, sources?: readonly TutorSource[]) {
  const env: CiteEnv = { sources, cited: new Set() };
  const html = answer.render(body, env);
  return { html, cited: (sources ?? []).filter((_, index) => env.cited.has(index + 1)) };
}

/** Pinned text: each [S1] marker naming a supplied source becomes its plain place, so the scrap keeps no citation data. */
export function resolveTutorCitations(body: string, sources?: readonly TutorSource[]) {
  if (!sources?.length) return body;
  return body.replace(new RegExp(marker.source.slice(1), "g"), found => {
    const picked = found.match(/\d+/g)!.map(number => sources[Number(number) - 1]);
    if (picked.some(source => !source)) return found;
    return picked.map(source => `(${source.doc}:${source.line}${source.headings.length ? ` · ${source.headings.join(" › ")}` : ""})`).join(" ");
  });
}
