import test from "node:test";
import assert from "node:assert/strict";
import { extractUnits } from "../shared/fold-units.mjs";
import { patientDraft, patientHandoutHtml } from "../shared/fold-patient.mjs";

const draft = markdown => patientDraft(extractUnits(markdown));

test("patient fold simplifies wording without dropping negation, dose, route or condition", () => {
  const en = draft(`# Private chart title

## Recovery

Mild discomfort is possible for 2 days.

## Home care

- Utilize the written plan prior to your visit.
- Do not remove the bandage unless it gets wet.

## Prescribed medication

Do not take **5 mg** by mouth unless your clinician tells you to.

## Return precautions

Ask for urgent help if the pain rapidly gets worse.
`);
  assert.equal(en.expect, "Mild discomfort is possible for 2 days.");
  assert.equal(en.care, "• Use the written plan before your visit.\n• Do not remove the bandage unless it gets wet.");
  assert.equal(en.medicines, "Do not take 5 mg by mouth unless your clinician tells you to.");
  assert.equal(en.warning, "Ask for urgent help if the pain rapidly gets worse.");
  assert.equal(en.overview, "");
  const es = draft(`# Nota interna

**Cuidados en casa**: No mojar la zona con anterioridad a la revisión.

## Medicación

No tomar **2,5 mg** por vía oral salvo si se lo indican.

## Señales de alarma

Pedir ayuda si pierde el conocimiento.
`);
  assert.equal(es.care, "No mojar la zona antes de la revisión.");
  assert.equal(es.medicines, "No tomar 2,5 mg por vía oral salvo si se lo indican.");
  assert.equal(es.warning, "Pedir ayuda si pierde el conocimiento.");
});

test("only unambiguous text seeds the draft; excluded source stays out of patient copy", () => {
  const result = draft(`---
name: Synthetic identifier
---
# Visit

## Internal history

Notes for the next clinician.

## Care at home

**Patient name**: Private example.
Keep out of direct sun.

- First do the test.
  - Only if your team told you to do it.

See [the chart](https://example.test/private).

![chart](scan.png)

Keep the printed instructions nearby.

### A new clinician-only topic

Do not copy this to the sheet.

## Medicines

| Medicine | Amount |
| --- | --- |
| Sample | 10 mg |
`);
  assert.equal(result.care, "Keep the printed instructions nearby.");
  assert.equal(result.medicines, "");
  assert.deepEqual(Object.values(draft("An unstructured note is not patient copy.")), Array(6).fill(""));
});

test("localized headings route contact and warnings without translating note content", () => {
  for (const [title, text] of [["Senyals d'alarma", "Nota original."], ["Semne de alarmă", "Text original."], ["何时求助", "原文。"]]) {
    assert.equal(draft(`## ${title}\n\n${text}`).warning, text);
  }
  assert.equal(draft("联系方式：请查看预约卡。\n").followup, "请查看预约卡。");
});

test("large sections are not cut mid-instruction and later short warnings still make the draft", () => {
  const long = "Review before doing anything. ".repeat(300);
  const result = draft(`## Plan\n\n${long}\n\n## Warning signs\n\nCall if it gets worse.`);
  assert.equal(result.care, "");
  assert.equal(result.warning, "Call if it gets worse.");
});

test("print file contains escaped, approved text with a separate warning and no active resources", () => {
  const html = patientHandoutHtml("es", "Hoja <prueba>", [{ key: "warning", label: "Pedir ayuda", text: `Si es <5 & <img src="https://example.test/a">.` }]);
  assert.match(html, /<html lang="es">/);
  assert.match(html, /@page\{size:A4/);
  assert.match(html, /<h1>Hoja &lt;prueba&gt;<\/h1>/);
  assert.match(html, /<section class="warning"><h2>Pedir ayuda<\/h2><p>Si es &lt;5 &amp; &lt;img src=&quot;https:\/\/example\.test\/a&quot;&gt;\.<\/p>/);
  assert.doesNotMatch(html, /<(?:img|script|iframe|link|a)\b/i);
});
