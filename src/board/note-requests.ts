// A timestamp card plays in its note: the request waits here until that note's Timeline is on the page.
export interface PlayRequest { note: string; timeline: string; time: number }
export const timelinePlayEvent = "omarkie:timeline-play";
const requestLife = 10_000;
let pendingPlay: PlayRequest | undefined, playAt = 0;
export function playInNote(request: PlayRequest) {
  pendingPlay = request;
  playAt = Date.now();
  window.dispatchEvent(new CustomEvent(timelinePlayEvent));
}
export function playWaiting(note: string | undefined) {
  if (Date.now() - playAt > requestLife) pendingPlay = undefined;
  return note && pendingPlay?.note === note ? pendingPlay : undefined;
}
export function takePlay(note: string | undefined, timeline: string): PlayRequest | undefined {
  const request = playWaiting(note);
  if (request?.timeline !== timeline) return;
  pendingPlay = undefined;
  return request;
}

// "Pin to note": a board card comes back to its line as a Glass sticky that links to the card. The request waits here until the note's Glass is on the page.
export interface PinRequest { note: string; line: number; text: string; board: string; card: string }
export const glassPinEvent = "omarkie:glass-pin";
export const openBoardCardEvent = "omarkie:open-board-card";
let pendingPin: PinRequest | undefined, pinAt = 0;
export function pinInNote(request: PinRequest) {
  pendingPin = request;
  pinAt = Date.now();
  window.dispatchEvent(new CustomEvent(glassPinEvent));
}
export function pinWaiting(note: string | undefined) {
  if (Date.now() - pinAt > requestLife) pendingPin = undefined;
  return !!note && pendingPin?.note === note;
}
export function takePin(note: string | undefined): PinRequest | undefined {
  if (!pinWaiting(note)) return;
  const request = pendingPin;
  pendingPin = undefined;
  return request;
}
