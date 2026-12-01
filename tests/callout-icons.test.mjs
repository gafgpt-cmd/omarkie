import assert from "node:assert/strict";
import { test } from "node:test";
import { alertIcon, alertTitle } from "../src/editor/markdownExtensions.ts";

test("a callout draws the icon of its type, not the info circle for all", () => {
  assert.equal(alertIcon("note"), "info");
  assert.equal(alertIcon("WARNING"), "warning");
  assert.equal(alertIcon("caution"), "warning");
  assert.equal(alertIcon("danger"), "danger");
  assert.equal(alertIcon("tip"), "tip");
  assert.equal(alertIcon("question"), "question");
  assert.equal(alertIcon("whatever"), "info");
  const svg = type => alertTitle(type).match(/<svg[^>]*>(.*)<\/svg>/)[1];
  assert.notEqual(svg("warning"), svg("note"));
  assert.notEqual(svg("danger"), svg("warning"));
  assert.match(alertTitle("warning"), /data-icon="warning"[^>]*>.*<\/svg>Warning<\/span>/);
  assert.match(alertTitle("warning", true), /<\/svg><\/span>$/);
});
