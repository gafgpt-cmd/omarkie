import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatTime, parseTime, pinPercent, playableSrc, portableSrc, timelineFromMagnet, timestampFromMagnet, transcriptLine,
} from "../src/glass/timeline-model.ts";

test("clock text parses without locale and formats back", () => {
  assert.equal(parseTime("00:12"), 12);
  assert.equal(parseTime("1:02:03.5"), 3723.5);
  assert.equal(parseTime("90:00"), 5400);
  assert.equal(parseTime("12"), null);
  assert.equal(formatTime(12), "00:12");
  assert.equal(formatTime(3723.5), "1:02:03.5");
});

test("pin geometry stays in source seconds", () => {
  assert.equal(pinPercent(300, 600), 0.5);
  assert.equal(pinPercent(-5, 600), 0);
  assert.equal(pinPercent(900, 600), 1);
  assert.equal(pinPercent(30, 0), 0);
});

test("timestamp magnets survive the journal and reject bad times", () => {
  const mark = timestampFromMagnet({ id: "t1", fields: { kind: "timestamp", timeline: "l1", t: 92.5, label: "Turn" } });
  assert.deepEqual(mark, { id: "t1", kind: "timestamp", timeline: "l1", t: 92.5, label: "Turn" });
  assert.equal(timestampFromMagnet({ id: "t2", fields: { kind: "timestamp", timeline: "l1", t: -1 } }), undefined);
  const timeline = timelineFromMagnet({ id: "l1", fields: { kind: "timeline", src: "lecture.mp3", duration: 600 } });
  assert.equal(timeline?.media, "audio");
  assert.equal(timelineFromMagnet({ id: "l2", fields: { kind: "timeline", src: "clip.mp4" } })?.media, "video");
  const embedded = `data:audio/wav;base64,${"A".repeat(2_500)}`;
  assert.equal(timelineFromMagnet({ id: "l3", fields: { kind: "timeline", src: embedded } })?.src, embedded);
});

test("a note's own lecture file outlives the session id", () => {
  const live = "omarkie-asset://local/old-session/Lecture%20(1).webm";
  assert.equal(portableSrc(live), "Lecture (1).webm");
  assert.equal(portableSrc("omarkie-asset://media/abc"), "omarkie-asset://media/abc");
  const fresh = "omarkie-asset://local/new-session/Lecture%20(1).webm";
  assert.equal(timelineFromMagnet({ id: "l4", fields: { kind: "timeline", src: "Lecture (1).webm" } }, "new-session")?.src, fresh);
  assert.equal(timelineFromMagnet({ id: "l5", fields: { kind: "timeline", src: live } }, "new-session")?.src, fresh);
  assert.equal(timelineFromMagnet({ id: "l6", fields: { kind: "timeline", src: "https://example.com/a.mp3" } }, "new-session")?.src, "https://example.com/a.mp3");
  assert.equal(playableSrc(portableSrc(fresh), "new-session"), fresh);
});

test("transcript paragraphs parse without locale", () => {
  const cues = [
    transcriptLine("[00:10] First idea"),
    transcriptLine("1:00:05 - Later idea"),
    transcriptLine("not a transcript line"),
  ].filter(Boolean);
  assert.deepEqual(cues.map(cue => cue.start), [10, 3605]);
});
