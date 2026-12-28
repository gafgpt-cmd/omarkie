// Off the main thread: a hostile block can hold a parser for minutes.
import { judgeMarkdown } from "./markdownVerdict.ts";

let said = 0;
// A note of many small blocks takes a step for each; the window needs to hear only that the reading goes on.
const step = () => {
  if (performance.now() - said < 100) return;
  said = performance.now();
  postMessage("reading");
};
self.onmessage = ({ data }: MessageEvent<string[]>) => {
  step();
  postMessage(judgeMarkdown(data, step));
};
