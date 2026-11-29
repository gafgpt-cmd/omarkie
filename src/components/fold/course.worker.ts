import { foldCourseNote } from "../../../shared/fold-course.mjs";

self.onmessage = ({ data }: MessageEvent<{ relative: string; content: string }[]>) => {
  postMessage(data.map(({ relative, content }) => {
    try { return { relative, fold: foldCourseNote(content) }; }
    catch { return { relative, fold: null }; }
  }));
};
