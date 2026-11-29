import { gradeTeachBack } from "./recall";

self.onmessage = ({ data }: MessageEvent<{ reference: string[]; answer: string }>) => {
  postMessage(gradeTeachBack(data.reference, data.answer));
};
