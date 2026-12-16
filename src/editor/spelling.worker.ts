// Word scan for spell check, off the main thread: a long note has hundreds of thousands of words.
import { spellingScan } from "../../shared/spelling.mjs";

self.onmessage = ({ data }: MessageEvent<{ id: number; text: string }>) => {
  const { words, spans } = spellingScan(data.text);
  postMessage({ id: data.id, words, spans }, { transfer: [spans.buffer] });
};
