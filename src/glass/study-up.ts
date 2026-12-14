// Study it up has one runner: the Glass layer of the open note. The Tutor box and the tray button both go through it.
export interface StudyUpRequest { sentence?: string; run?: string; tier?: "local" | "agent"; pieces?: unknown[]; by?: string }
export interface StudyUpResult { run: string; added: number; counts?: Record<string, number> }
type Runner = (request: StudyUpRequest) => Promise<StudyUpResult | undefined>;

let runner: Runner | undefined;
export function registerStudyUp(next: Runner) {
  runner = next;
  return () => { if (runner === next) runner = undefined; };
}
export const studyUpReady = () => !!runner;
export const runStudyUp = (request: StudyUpRequest) => runner ? runner(request) : Promise.resolve(undefined);
export const newStudyRun = () => `run-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
