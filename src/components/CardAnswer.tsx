import { renderPayload } from "./payload-controls";
import { RenderedHtml } from "./RenderedHtml";

const delimiter = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const holdsTable = (text: string) => text.split("\n").some((line, index, lines) => index > 0 && line.includes("|") && delimiter.test(line) && lines[index - 1].includes("|"));

// Only an answer that holds a table is rendered: every other answer is the learner's own text and shows as typed.
export function CardAnswer({ text, className }: { text: string; className: string }) {
  return holdsTable(text)
    ? <RenderedHtml className={`${className} card-answer-table`} dir="auto" html={renderPayload(text)} />
    : <p className={className} dir="auto">{text}</p>;
}
