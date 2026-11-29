// OM-125: the payload a folded line dropped, checked off the page. The OM-109 checker's first run compiles large regexes.
import { lostPayload } from "../../../shared/fold-ask.mjs";

self.onmessage = ({ data }: MessageEvent<{ id: number; shown: string; text: string }>) => {
  postMessage({ id: data.id, lost: lostPayload(data.shown, data.text) });
};
