import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import { frontmatter, makeReady, properties, setProperties, validateOKF } from "../shared/frontmatter.mjs";
import {
  anchorQuote, evidenceFits, foldProblems, isEstudioSheet, isEvidence, isFold,
  isFoldLine, jsonSchemaProblems,
} from "../shared/fold-format.mjs";
import { ladderReplyProblems, parseFoldReply } from "../shared/fold-prompt.mjs";
import { blocks, firstSentence, fold, sentences, words, worthFolding } from "../shared/fold-text.mjs";
import { enforceMonotonic, extractUnits, foldDocument, sha256, toFoldUnit, unitHash } from "../shared/fold-units.mjs";

const options = { seed: 0x5eed2026, numRuns: 100, endOnFailure: false };
const eol = fc.constantFrom("\n", "\r\n", "\r");
const bom = fc.constantFrom("", "\uFEFF");
const risky = fc.constantFrom("á", "e\u0301", "ñ", "µg", "中", "🩺", "👩‍⚕️", "\u2028", "\u2029", "\u0000", "*", "_", "`", "[", "]", "\\", "#", ":", "{", "}", "\"", "'", "\r", "\n");
const text = fc.array(fc.oneof(fc.string({ maxLength: 12 }), risky), { maxLength: 12 }).map(parts => parts.join(""));
const value = fc.oneof(text, fc.integer(), fc.boolean(), fc.constant(null), fc.array(text, { maxLength: 4 }), text.map(nested => ({ nested })));
const key = fc.oneof(fc.constantFrom("title", "tags", "a:b", "a b", "toString", "hasOwnProperty", "á", "中", "🩺"), text.map(s => `field-${s}`));
const clinical = fc.record({
  amount: fc.integer({ min: 0, max: 999 }), fraction: fc.integer({ min: 0, max: 99 }),
  decimal: fc.constantFrom(".", ","), unit: fc.constantFrom("mg/kg", "µg/kg/min", "mmol/L", "mL/h"),
  qualifier: fc.constantFrom("only if stable", "unless pregnant", "if renal function permits", "rarely in children"),
  negative: fc.constantFrom("Do not exceed", "Never exceed", "No superar"),
  name: fc.constantFrom("García", "Garci\u0301a", "中", "🩺"),
}).map(({ amount, fraction, decimal, unit, qualifier, negative, name }) =>
  `${negative} ${amount}${decimal}${fraction} ${unit} ${qualifier}; Dr. ${name} must reassess.`);
const sheet = () => ({
  format: "omarkie/fold-estudio", version: 1, oneLiner: null,
  caso: [], vs: [], numeros: [], flujo: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], cards: [], gaps: [],
  checks: { lines: 0, gapped: 0, long: 0, dropped: [] },
});
const modelLine = (source, elementId) => ({ by: "model", text: source, evidence: [{ elementId, quote: source, sentence: 0, start: 0, end: source.length }] });
const record = source => {
  const [unit] = extractUnits(source);
  const line = modelLine(source, unit.elementId);
  return {
    format: "omarkie/fold", version: 1,
    meta: { slot: "ladder", route: "payload", model: "property-fixture", promptVersion: 1, schemaVersion: 1, outLang: "en", created: "2026-11-26T10:00:00Z" },
    units: [toFoldUnit(unit)],
    written: [{ elementId: unit.elementId, role: "dose", key: line, takeaway: line, topic: line, checks: { number: "pass", negation: "pass" } }],
    sections: [], estudio: null,
  };
};

test("properties round-trip JSON values without touching BOM, EOL, comments, unknown fields or body", () => {
  fc.assert(fc.property(bom, eol, text, key, value, (mark, ending, suffix, name, next) => {
    const body = `# Body${ending}${suffix}`;
    const source = `${mark}---${ending}# retain${ending}untouched: [1, 2] # exact${ending}...${ending}${body}`;
    const updates = Object.fromEntries([[name, next]]);
    const changed = setProperties(source, updates);
    const fm = frontmatter(changed);
    assert.equal(fm.body, body);
    assert.equal(fm.bom, mark);
    assert.equal(fm.eol, ending);
    assert.equal(fm.close, "...");
    assert.ok(changed.startsWith(`${mark}---${ending}# retain${ending}untouched: [1, 2] # exact${ending}`));
    assert.deepEqual(properties(changed), { untouched: [1, 2], ...updates });
    assert.equal(setProperties(changed, updates), changed);
  }), options);
});

test("empty, block and flow frontmatter maps retain their body when a property is added or replaced", () => {
  fc.assert(fc.property(bom, eol, text, value, fc.constantFrom("", "{}", "{kept: 1}", "{kept: 1,}", "target:", "target: # retain", "{target:, kept: 1}"), (mark, ending, suffix, next, yaml) => {
    const body = `# Body${ending}${suffix}`;
    const source = `${mark}---${ending}${yaml}${ending}---${ending}${body}`;
    const changed = setProperties(source, { target: next });
    assert.deepEqual(properties(changed), { ...(yaml.includes("kept") ? { kept: 1 } : {}), target: next });
    assert.equal(frontmatter(changed).body, body);
    assert.equal(frontmatter(changed).bom, mark);
    assert.equal(setProperties(changed, { target: next }), changed);
    if (yaml.includes("# retain")) assert.ok(changed.includes("# retain"));
  }), options);
});

test("make-ready preserves a plain Markdown body and is idempotent", () => {
  fc.assert(fc.property(bom, eol, text, (mark, ending, suffix) => {
    const body = `# Body${ending}${suffix}`;
    const ready = makeReady(mark + body, "Clinical.note.md");
    assert.equal(frontmatter(ready).body, body);
    assert.equal(frontmatter(ready).bom, mark);
    assert.deepEqual(properties(ready), { type: "Reference", title: "Clinical.note", tags: [] });
    assert.deepEqual(validateOKF(ready), []);
    assert.equal(makeReady(ready, "Clinical.note.md"), ready);
  }), options);
});

test("property writes reject prototype-mutating keys without changing ordinary prototype-named fields", () => {
  fc.assert(fc.property(value, fc.constantFrom("__proto__", "constructor", "prototype"), (next, name) => {
    const source = "---\n{toString: retained, hasOwnProperty: kept}\n---\nBody";
    assert.throws(() => setProperties(source, Object.fromEntries([[name, next]])), /属性名无效/);
    assert.deepEqual(properties(source), { toString: "retained", hasOwnProperty: "kept" });
  }), options);
});

test("frontmatter offsets identify exactly its YAML and malformed metadata is rejected", () => {
  fc.assert(fc.property(bom, eol, text, (mark, ending, title) => {
    const yaml = `title: ${JSON.stringify(title)}${ending}`;
    const source = `${mark}---${ending}${yaml}---${ending}# Body`;
    const fm = frontmatter(source);
    assert.equal(fm.start, mark.length + 3 + ending.length);
    assert.equal(fm.end, fm.start + yaml.length);
    assert.equal(source.slice(fm.start, fm.end), yaml);
    assert.equal(fm.yaml, yaml);
    for (const broken of [`${mark}---${ending}${yaml}`, `${mark}---${ending}title: [${ending}---${ending}Body`, `${mark}---${ending}- item${ending}---${ending}Body`]) {
      assert.throws(() => frontmatter(broken));
    }
  }), options);
});

test("Full preserves arbitrary author Markdown code units, including BOM and mixed line endings", () => {
  fc.assert(fc.property(text, bom, (body, mark) => {
    const source = mark + body;
    assert.equal(fold(source, "full").text, source);
    assert.equal(foldDocument(source, "full").text, source);
  }), options);
});

test("sentence cuts preserve numbers, negations, qualifiers, abbreviations and inline Markdown", () => {
  fc.assert(fc.property(clinical, fc.constantFrom("", "**", "_"), fc.constantFrom(" ", "\n", "\r\n", "\t"), (source, wrap, gap) => {
    const first = wrap + source + wrap;
    const rest = "Recheck `dose.value?` before proceeding. Record the result.";
    assert.deepEqual(firstSentence(first + gap + rest), { head: first, more: true, rest });
    assert.deepEqual(sentences(first + gap + rest, 2), { text: first + " Recheck `dose.value?` before proceeding.", more: true });
    assert.equal(fold(first + gap + rest, "key").text, first + " …");
    assert.equal(foldDocument(first + gap + rest, "key").text, first + " …");
  }), options);
});

test("UTF-16 evidence anchors select the requested occurrence, not UTF-8 byte offsets", () => {
  fc.assert(fc.property(text, clinical, text, fc.integer({ min: 0, max: 4 }), (prefix, quote, suffix, repeats) => {
    const before = `${prefix} 🩺 ${`${quote} `.repeat(repeats)}`;
    const source = before + quote + suffix;
    const entry = { elementId: "paragraph-fixture", quote, sentence: 0, start: before.length, end: Number.MAX_SAFE_INTEGER };
    const anchored = anchorQuote(entry, source);
    assert.equal(anchored.start, before.length);
    assert.equal(anchored.end, before.length + quote.length);
    assert.equal(anchored.quote, quote);
    assert.equal(isEvidence(anchored), true);
    assert.equal(evidenceFits(source, anchored), true);
    assert.equal(entry.end, Number.MAX_SAFE_INTEGER);
    assert.equal(evidenceFits(source, { ...anchored, quote: "NOT IN SOURCE " + quote }), false);
    assert.equal(isEvidence({ ...anchored, end: anchored.end + 1 }), false);
    assert.equal(isEvidence({ ...anchored, start: -1 }), false);
    assert.equal(isEvidence({ ...anchored, sentence: 0.5 }), false);
    assert.equal(isFoldLine({ by: "author", text: quote, evidence: [anchored] }), false);
    assert.equal(isFoldLine({ by: "model", text: quote, evidence: [] }), false);
  }), options);
});

test("quote anchoring finds canonically equivalent Unicode without changing source text", () => {
  fc.assert(fc.property(fc.constantFrom("á", "é", "ñ", "Å", "가"), fc.integer({ min: 0, max: 8 }), (letter, count) => {
    const source = "🩺".repeat(count) + letter.normalize("NFD") + " fin";
    const anchored = anchorQuote({ elementId: "p", quote: letter.normalize("NFC"), start: 999 }, source);
    assert.equal(anchored.start, count * 2);
    assert.equal(anchored.quote.normalize("NFC"), letter.normalize("NFC"));
    assert.ok([source, source.normalize("NFC"), source.normalize("NFD")].some(form => evidenceFits(form, anchored)));
  }), options);
});

test("parsed units retain exact source slices and ordered UTF-16 offsets across Markdown block types", () => {
  fc.assert(fc.property(clinical, eol, fc.constantFrom("á", "e\u0301", "中", "🩺"), (sentence, ending, label) => {
    const fragments = [`## ${label}`, sentence, `- ${sentence}`, `> ${sentence}`, `| ${label} | Dose |${ending}| --- | --- |${ending}| Kept | 2,5 mg/kg |`, `\`\`\`txt${ending}${label} [*]${ending}\`\`\``, `![${label}](image.png)`];
    const source = fragments.join(ending + ending);
    const units = extractUnits(source);
    assert.deepEqual(units.map(unit => unit.kind), ["heading", "paragraph", "list", "quote", "table", "code", "image"]);
    assert.equal(new Set(units.map(unit => unit.elementId)).size, units.length);
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      assert.equal(source.slice(unit.from, unit.to), unit.markdown);
      assert.equal(unit.markdown, fragments[i]);
      assert.ok(unit.from >= (i ? units[i - 1].to : 0));
      assert.equal(foldDocument(unit.markdown, "full").text, fragments[i]);
    }
  }), options);
});

test("pinned author sentences survive Takeaway with their exact clinical payload", () => {
  fc.assert(fc.property(clinical, clinical, (first, pinned) => {
    const source = `## Treatment\n\n${first} Monitor the response. ${pinned}`;
    const result = foldDocument(source, "takeaway", { pins: [{ line: 3, quote: pinned }] });
    assert.ok(result.text.includes(pinned));
    assert.ok(result.text.includes(first));
    assert.equal(result.units[1].markdown, `${first} Monitor the response. ${pinned}`);
  }), options);
});

test("Fold records survive JSON transport and reject broken stored provenance by path", () => {
  fc.assert(fc.property(clinical, fc.constantFrom("start", "end", "sentence", "elementId", "quote"), (source, field) => {
    const original = record(source);
    const transported = JSON.parse(JSON.stringify(original));
    assert.deepEqual(foldProblems(transported), []);
    assert.deepEqual(transported.written[0].key.evidence[0], { elementId: original.units[0].elementId, quote: source, sentence: 0, start: 0, end: source.length });
    const evidence = transported.written[0].key.evidence[0];
    evidence[field] = { start: -1, end: evidence.end + 1, sentence: 0.5, elementId: "", quote: "" }[field];
    assert.equal(isFold(transported), false);
    assert.ok(foldProblems(transported).some(problem => problem.startsWith("fold.written[0].key.evidence[0].")));
  }), options);
});

test("reply JSON and fenced JSON round-trip, while fabricated or cross-unit provenance is refused", () => {
  fc.assert(fc.property(clinical, fc.boolean(), (source, fenced) => {
    const [unit] = extractUnits(source);
    const line = { by: "model", text: source, evidence: [{ elementId: unit.elementId, quote: source }] };
    const reply = { written: [{ elementId: unit.elementId, role: "dose", key: line, takeaway: line, topic: line }], sections: [] };
    const json = JSON.stringify(reply);
    const parsed = parseFoldReply(fenced ? `\`\`\`json\n${json}\n\`\`\`` : json);
    assert.deepEqual(parsed, reply);
    assert.deepEqual(ladderReplyProblems(parsed, [unit]), []);
    for (const evidence of [{ elementId: "missing-unit", quote: source }, { elementId: unit.elementId, quote: "Invented source words." }]) {
      const broken = structuredClone(parsed);
      broken.written[0].key.evidence = [evidence];
      assert.ok(ladderReplyProblems(broken, [unit]).some(problem => problem.startsWith("reply.written[0].key.evidence[0].")));
    }
  }), options);
});

test("prototype-like schema keys require own fields and reject unknown JSON fields", () => {
  fc.assert(fc.property(fc.constantFrom("__proto__", "constructor", "toString", "hasOwnProperty"), text, (name, content) => {
    const schema = { type: "object", required: [name], additionalProperties: false, properties: Object.fromEntries([[name, { type: "string" }]]) };
    assert.deepEqual(jsonSchemaProblems(schema, {}, "reply"), [`reply.${name}: required`]);
    assert.deepEqual(jsonSchemaProblems(schema, Object.fromEntries([[name, content]]), "reply"), []);
    const unknown = { ...sheet(), [name]: content };
    assert.equal(isEstudioSheet(unknown), false);
    assert.equal(isEstudioSheet(Object.create(sheet())), false);
  }), options);
});

test("SHA-256 matches the platform oracle across byte and padding boundaries", () => {
  fc.assert(fc.property(fc.constantFrom(0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129), text, (length, suffix) => {
    const source = "a".repeat(length) + suffix;
    assert.equal(sha256(source), createHash("sha256").update(source, "utf8").digest("hex"));
    const markdown = `á${source}\r\nend`;
    const expected = createHash("sha256").update("paragraph\u0001" + markdown.replace(/\r\n?/g, "\n").normalize("NFC")).digest("hex");
    assert.equal(unitHash("paragraph", markdown), expected);
    assert.notEqual(unitHash("paragraph", source), unitHash("heading", source));
  }), options);
});

test("monotonic repair follows an independent prefix-minimum oracle and leaves input untouched", () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 5, maxLength: 5 }), counts => {
    const ids = ["full", "brief", "key", "takeaway", "topic"];
    const stops = Object.fromEntries(ids.map((id, i) => [id, "word ".repeat(counts[i]).trim()]));
    const original = { ...stops };
    const repaired = enforceMonotonic(stops);
    let minimum = Infinity, previous = null;
    const violations = [];
    for (let i = 0; i < ids.length; i++) {
      if (counts[i] > minimum) {
        violations.push({ stop: ids[i], previous, words: counts[i], limit: minimum });
        assert.equal(repaired.stops[ids[i]], repaired.stops[previous]);
      } else {
        minimum = counts[i];
        previous = ids[i];
        assert.equal(repaired.stops[ids[i]], stops[ids[i]]);
      }
      assert.equal(words(repaired.stops[ids[i]]), Math.min(...counts.slice(0, i + 1)));
    }
    assert.deepEqual(stops, original);
    assert.deepEqual(repaired.violations, violations);
    assert.equal(repaired.ok, violations.length === 0);
  }), options);
});

test("fold-worthiness respects both exact word-count boundaries", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 160 }), fc.integer({ min: 0, max: 180 }), (total, shown) => {
    const source = "word ".repeat(total), folded = "word ".repeat(shown);
    assert.equal(worthFolding(source, folded), total >= 80 && shown * 4 <= total * 3);
  }), options);
});

test("fenced code remains a raw block and never contributes words", () => {
  fc.assert(fc.property(fc.constantFrom("`", "~"), fc.integer({ min: 3, max: 6 }), fc.array(clinical, { maxLength: 8 }), (mark, width, lines) => {
    const fence = mark.repeat(width);
    const code = [fence + "txt", ...lines, fence].join("\n");
    assert.deepEqual(blocks(code), [{ kind: "code", lines: [fence + "txt", ...lines, fence] }]);
    assert.equal(words(code), 0);
    const [unit] = extractUnits(code);
    assert.equal(unit.raw, "code");
    assert.equal(unit.rawMeta.lines, lines.length);
    assert.equal(unit.markdown, code);
    assert.equal(foldDocument(code, "full").text, code);
  }), options);
});

test("local Fold excludes valid flow-map frontmatter without leaking metadata into Topic", () => {
  fc.assert(fc.property(bom, eol, clinical, fc.constantFrom("{}", "{title: Metadata, count: 123}", "{title: Metadata,}", "{\n title: Metadata,\n tags: [hidden, private],\n}"), (mark, ending, sentence, map) => {
    const yaml = map.replace(/\n/g, ending);
    const source = `${mark}---${ending}${yaml}${ending}---${ending}${sentence}`;
    assert.equal(blocks(source)[0].kind, "frontmatter");
    assert.equal(words(source), words(sentence));
    assert.equal(fold(source, "topic").text, sentence);
    assert.equal(fold(source, "full").text, source);
  }), options);
});
