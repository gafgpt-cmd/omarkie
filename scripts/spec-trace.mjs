import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import MarkdownIt from "markdown-it";
import { parse } from "@babel/parser";

const root = fileURLToPath(new URL("../", import.meta.url));
const markdown = new MarkdownIt({ html: true });
const digest = text => createHash("sha256").update(text).digest("hex");
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const canonical = ["fold-design.md", "glass-fold-magic.md", "ideas.md", "next-features-plan.md", "captain-decisions.md"].map(name => `docs/specs/${name}`);

// Inventory every Markdown leaf, including examples and otherwise unparsed text. No modal-word filter.
function inventorySource(source, text) {
  const lines = text.split("\n"), tokens = markdown.parse(text, {});
  const blocks = [], covered = new Set(), headings = [], occurrences = new Map();
  let header = false, columnHeaders = [];
  const add = (kind, start, end, criterion = null, normative = null) => {
    const body = lines.slice(start, end).join("\n");
    if (!body.trim()) return;
    // Criterion identity survives measurement updates; targets/budgets remain normative text.
    const identity = criterion ?? body, statement = normative ?? identity;
    const key = digest(`${source.id}\0${kind}\0${identity}`).slice(0, 16);
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    blocks.push({ id: `${source.id}-${key}${occurrence > 1 ? `-${occurrence}` : ""}`, source: source.id,
      section: headings.filter(Boolean).join(" / "), lines: [start + 1, end], kind, text: statement, sourceText: body });
    for (let line = start; line < end; line++) covered.add(line);
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type === "thead_open") header = true;
    if (token.type === "thead_close") header = false;
    if (token.type === "heading_open") {
      const depth = Number(token.tag.slice(1));
      headings.length = depth;
      headings[depth - 1] = tokens[index + 1].content;
      add("heading", ...token.map);
    } else if (token.type === "tr_open") {
      const cells = [];
      for (let cursor = index + 1; cursor < tokens.length && tokens[cursor].type !== "tr_close"; cursor++) {
        if (tokens[cursor].type === "inline") cells.push(tokens[cursor].content);
      }
      if (header) columnHeaders = cells;
      const evaluation = /-eval\.md$/.test(source.path) && !header;
      // Only explicitly observational columns are volatile. Unknown columns are retained, not silently discarded.
      const observed = /^(?:status|current|result|median|headless result|observed(?: evidence)?(?: \/ remaining proof)?|.* A\/B scores)$/i;
      const normative = evaluation ? cells.filter((_, column) => column === 0 || !observed.test(columnHeaders[column] ?? "")).join(" | ") : null;
      add(header ? "table-header" : "table-row", ...token.map, evaluation ? cells[0] : null, normative);
    } else if (token.type === "inline" && token.map && tokens[index - 1]?.type !== "heading_open") {
      add("prose", ...token.map);
    } else if (["fence", "code_block", "html_block", "hr"].includes(token.type)) {
      add(token.type, ...token.map);
    }
  }
  // Markdown parsers intentionally omit definitions and table separators. They still need an explicit disposition.
  for (let line = 0; line < lines.length; line++) {
    if (lines[line].trim() && !covered.has(line)) {
      const syntax = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[line]);
      add(syntax ? "table-separator" : "unparsed", line, line + 1);
    }
  }
  return blocks.sort((a, b) => a.lines[0] - b.lines[0]);
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return; }
  if (typeof node.type === "string") visit(node);
  for (const [key, child] of Object.entries(node)) if (key !== "loc" && key !== "tokens" && key !== "comments") walk(child, visit);
}

function callName(node) {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "MemberExpression" && !node.computed) return `${callName(node.object)}.${node.property.name}`;
  return "";
}

function caseName(node, text) {
  if (node?.type === "StringLiteral") return node.value;
  if (node?.type === "TemplateLiteral") return text.slice(node.start + 1, node.end - 1);
  return null;
}

function skipOption(node) {
  return node.arguments.some(argument => argument.type === "ObjectExpression" && argument.properties.some(property =>
    ["skip", "todo"].includes(property.key?.name ?? property.key?.value) && (property.value?.type === "StringLiteral" || property.value?.type === "BooleanLiteral" && property.value.value)));
}

function assertionCall(node) {
  if (node.type !== "CallExpression") return false;
  if (/^assert(?:\.|$)/.test(callName(node.callee))) return true;
  if (node.callee.type !== "MemberExpression" || !/^to[A-Z]/.test(node.callee.property.name ?? "")) return false;
  let expected = false;
  walk(node.callee.object, child => {
    if (child.type === "CallExpression" && /^expect(?:\.(?:soft|poll))?$/.test(callName(child.callee))) expected = true;
  });
  return expected;
}

async function portableFile(relative, prefix) {
  assert.ok(nonempty(relative) && !path.isAbsolute(relative) && !relative.includes("\\") && !relative.split("/").includes(".."), `nonportable path: ${relative}`);
  if (prefix) assert.ok(relative.startsWith(prefix), `target outside ${prefix}: ${relative}`);
  const resolved = await realpath(path.join(root, relative));
  assert.ok(resolved.startsWith(await realpath(root) + path.sep), `target escapes repository: ${relative}`);
  return resolved;
}

async function testIndex(file) {
  return indexSource(await readFile(await portableFile(file, "tests/"), "utf8"));
}

function indexSource(text) {
  const ast = parse(text, { sourceType: "module", plugins: ["typescript", "jsx"] });
  const names = new Set(), functions = new Map(), constants = new Map(), cases = [], imports = new Map();
  for (const outer of ast.program.body) {
    const statement = outer.type === "ExportNamedDeclaration" ? outer.declaration : outer;
    if (!statement) continue;
    if (statement.type === "ImportDeclaration") for (const specifier of statement.specifiers) {
      imports.set(specifier.local.name, { from: statement.source.value, imported: specifier.imported?.name ?? "default" });
    }
    if (statement.type === "ImportDeclaration" && ["node:test", "playwright/test", "@playwright/test"].includes(statement.source.value)) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportDefaultSpecifier" || ["test", "it"].includes(specifier.imported?.name)) names.add(specifier.local.name);
      }
    }
    if (statement.type === "FunctionDeclaration") functions.set(statement.id.name, statement);
    if (statement.type === "VariableDeclaration") for (const declaration of statement.declarations) {
      if (declaration.id.type === "Identifier" && declaration.init?.type === "StringLiteral") constants.set(declaration.id.name, declaration.init);
      if (declaration.id.type === "Identifier" && ["ArrowFunctionExpression", "FunctionExpression"].includes(declaration.init?.type)) functions.set(declaration.id.name, declaration.init);
    }
  }
  // Desktop proofs use the existing check runner directly or receive it from runProof.
  if (functions.has("check")) names.add("check");
  walk(ast, node => {
    if (["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(node.type)
      && node.params.some(parameter => parameter.type === "ObjectPattern" && parameter.properties.some(property => property.key?.name === "check"))) names.add("check");
  });
  const skipped = [];
  walk(ast, node => {
    if (node.type === "CallExpression" && (/\.(?:skip|todo)$/.test(callName(node.callee)) || skipOption(node))) skipped.push(node);
  });
  walk(ast, node => {
    if (node.type !== "CallExpression" || !names.has(callName(node.callee))) return;
    const argument = node.arguments[0], name = caseName(argument?.type === "Identifier" ? constants.get(argument.name) : argument, text);
    const callback = node.arguments.find(argument => ["ArrowFunctionExpression", "FunctionExpression"].includes(argument.type));
    if (name === null || !callback || skipped.some(skip => skip.start <= node.start && node.end <= skip.end)) return;
    const context = callback.params[0]?.type === "Identifier" ? callback.params[0].name : null;
    let skips = false;
    walk(callback.body, child => { if (child.type === "CallExpression" && context && [`${context}.skip`, `${context}.todo`].includes(callName(child.callee))) skips = true; });
    if (!skips) cases.push({ name, callback });
  });
  cases.push({ name: "<module entry>", callback: ast.program });
  return { text, functions, cases, imports };
}

function validateEvidence(target, index, helperIndex = index) {
  assert.ok(nonempty(target.case) && nonempty(target.scope), `missing named case or scope: ${target.file}`);
  const cases = index.cases.filter(item => item.name === target.case);
  assert.equal(cases.length, 1, `missing or ambiguous named case: ${target.file} :: ${target.case}`);
  let body = cases[0].callback, text = index.text;
  if (target.caseCalls) {
    assert.ok(Array.isArray(target.caseCalls) && target.caseCalls.length > 0, `missing case invocation anchors: ${target.case}`);
    const calls = [];
    walk(body, node => { if (node.type === "CallExpression") calls.push(index.text.slice(node.start, node.end)); });
    for (const anchor of target.caseCalls) assert.ok(calls.includes(anchor), `case invocation target missing: ${target.file} :: ${target.case} :: ${anchor}`);
  }
  if (target.helperFile) {
    const imported = index.imports.get(target.helper);
    assert.ok(imported?.imported === target.helper && path.posix.normalize(path.posix.join(path.posix.dirname(target.file), imported.from)) === target.helperFile,
      `helper import target does not match: ${target.file} -> ${target.helperFile}`);
  }
  if (target.helper) {
    let invoked = false;
    walk(body, node => { if (node.type === "CallExpression" && callName(node.callee) === target.helper) invoked = true; });
    assert.ok(invoked && helperIndex.functions.has(target.helper), `helper not called by case: ${target.helper}`);
    body = helperIndex.functions.get(target.helper);
    text = helperIndex.text;
  }
  const assertions = [], calls = [];
  walk(body, node => {
    if (node.type !== "CallExpression") return;
    const code = text.slice(node.start, node.end);
    calls.push(code);
    if (assertionCall(node)) assertions.push(code);
  });
  assert.ok(Array.isArray(target.assertions) && target.assertions.length > 0, `missing assertion anchors: ${target.case}`);
  for (const anchor of target.assertions) assert.ok(assertions.includes(anchor), `assertion target missing from case: ${target.file} :: ${target.case} :: ${anchor}`);
  for (const check of target.checks ?? []) assert.ok(calls.includes(check), `behavioral check target missing from case: ${target.file} :: ${target.case} :: ${check}`);
}

async function visualApprovalGaps(manifest, requirements, gaps) {
  const visual = manifest.visualApproval;
  assert.ok(visual && requirements.get(visual.requirement)?.classification === "requirement", "visual approval inventory needs a traced requirement");
  if (Object.hasOwn(visual, "gap")) assert.ok(nonempty(visual.gap) && gaps.get(visual.gap)?.kind === "visual-approval"
    && gaps.get(visual.gap).requirement === visual.requirement && requirements.get(visual.requirement).gaps.includes(visual.gap), "invalid visual approval gap target");
  const configFile = await portableFile(visual.variantsSource, "tests/");
  const config = await readFile(configFile, "utf8");
  const ast = parse(config, { sourceType: "module" });
  const declaration = ast.program.body.flatMap(node => node.declaration?.declarations ?? []).find(node => node.id.name === "variants");
  assert.ok(declaration && digest(config.slice(declaration.init.start, declaration.init.end)) === visual.variantsSha256, "visual variant contract changed; review its reference matrix");
  assert.ok(Array.isArray(visual.variants) && visual.variants.length > 0 && new Set(visual.variants).size === visual.variants.length, "invalid visual variant inventory");
  const { variants } = await import(pathToFileURL(configFile).href);
  assert.deepEqual(visual.variants, variants.map(variant => variant.name), "resolved visual variants changed; review and refresh the complete matrix");
  const approval = JSON.parse(await readFile(await portableFile(visual.inventory, "tests/"), "utf8"));
  assert.equal(approval.schemaVersion, 1, "unsupported visual approval inventory");
  assert.ok(approval.views && approval.approved && typeof approval.approved === "object", "missing visual approval tables");
  assert.equal(visual.viewsSha256, digest(JSON.stringify({ views: approval.views, functionalViews: approval.functionalViews ?? {} })), "visual view contract changed; review its complete golden/functional matrix");
  await portableFile(visual.journeysSource, "tests/");
  const references = [];
  for (const [flow, views] of Object.entries(approval.views)) {
    assert.ok(/^[a-z0-9-]+$/.test(flow) && Array.isArray(views) && views.length > 0 && new Set(views).size === views.length, `invalid visual views: ${flow}`);
    assert.ok(requirements.get(visual.requirement).tests.some(target => target.file === visual.journeysSource && target.case === flow), `untraced visual journey: ${flow}`);
    for (const variant of visual.variants) for (const view of views) {
      assert.ok(/^[a-z0-9-]+$/.test(variant) && /^[a-z0-9-]+$/.test(view), "invalid visual reference component");
      references.push(`${variant}/${flow}-${view}.png`);
    }
  }
  let capture = null;
  if (Object.keys(approval.approved).length) {
    capture = JSON.parse(await readFile(await portableFile(`${path.posix.dirname(visual.inventory)}/capture.json`, "tests/"), "utf8"));
    assert.ok(capture.schemaVersion === 1 && Number.isFinite(capture.epoch), "invalid visual capture epoch");
    assert.ok(/^[a-f0-9]{64}$/.test(capture.seed) && /^[a-f0-9]{64}$/.test(capture.runtimeHash), "invalid visual capture seed/runtime hash");
  }
  for (const [reference, approved] of Object.entries(approval.approved)) {
    assert.ok(references.includes(reference) && approved && /^[a-f0-9]{64}$/.test(approved.sha256) && approved.epoch === capture.epoch
      && approved.seed === capture.seed && approved.runtimeHash === capture.runtimeHash, `invalid visual approval: ${reference}`);
    const png = await readFile(await portableFile(`tests/visual-baselines/${reference}`, "tests/"));
    assert.equal(digest(png), approved.sha256, `approved visual reference changed: ${reference}`);
  }
  const pending = references.filter(reference => !Object.hasOwn(approval.approved, reference)).sort();
  assert.ok(!pending.length || nonempty(visual.gap), "pending visual approvals need an explicit release-blocking gap");
  return pending;
}

async function validateTrace(manifest, { strictGaps = false } = {}) {
  assert.equal(manifest.version, 1, "unsupported trace manifest version");
  assert.ok(Array.isArray(manifest.sources) && Array.isArray(manifest.requirements) && Array.isArray(manifest.gaps) && Array.isArray(manifest.decisions) && Array.isArray(manifest.evidence), "missing manifest tables");
  const docs = (await readdir(path.join(root, "docs"))).filter(name => /^glass-.*\.md$/.test(name) || /-eval\.md$/.test(name)).map(name => `docs/${name}`);
  const required = [...canonical, ...docs].sort();
  assert.deepEqual(manifest.sources.map(source => source.path).sort(), required, "required source set changed or incomplete");
  const unique = (rows, label) => {
    const ids = new Set();
    for (const row of rows) {
      assert.ok(nonempty(row.id) && !ids.has(row.id), `duplicate or absent ${label} ID: ${row.id}`);
      ids.add(row.id);
    }
    return new Map(rows.map(row => [row.id, row]));
  };
  unique(manifest.sources, "source");
  const requirements = unique(manifest.requirements, "requirement"), gaps = unique(manifest.gaps, "gap"), decisions = unique(manifest.decisions, "decision"), evidence = unique(manifest.evidence, "evidence");
  const validateApplicability = (value, row) => {
    assert.ok(value && ["unscheduled-roadmap", "conditional-adoption", "planning-order", "historical-process"].includes(value.kind) &&
      nonempty(value.reason) && requirements.has(value.authority), `unexplained source applicability: ${row.id}`);
    assert.equal(requirements.get(value.authority).source, row.source, `foreign applicability authority: ${row.id}`);
    assert.notEqual(row.source, "captain-decisions", `current captain requirements cannot be deferred: ${row.id}`);
  };
  const expected = [];
  for (const source of manifest.sources) {
    assert.ok(nonempty(source.origin) && !/^(?:\/|[A-Za-z]:|~\/)/.test(source.origin), `nonportable source origin: ${source.id}`);
    const text = await readFile(await portableFile(source.path, "docs/"), "utf8");
    assert.equal(source.sha256, digest(text), `source changed; review every affected trace row: ${source.path}`);
    expected.push(...inventorySource(source, text));
  }
  assert.equal(requirements.size, expected.length, "untraced or stale source block: requirement count differs");
  const usedGaps = new Set(), usedDecisions = new Set(), usedEvidence = new Set(), indexes = new Map();
  let targets = 0, fullyTraced = 0;
  for (const original of expected) {
    const row = requirements.get(original.id);
    assert.ok(row, `untraced requirement: ${original.id}`);
    for (const field of ["source", "section", "lines", "kind", "text", "sourceText"]) assert.deepEqual(row[field], original[field], `invalid source target: ${original.id}.${field}`);
    assert.ok(["requirement", "context", "example", "evidence"].includes(row.classification) && nonempty(row.classificationReason), `unclassified source block: ${row.id}`);
    assert.ok(Array.isArray(row.tests) && Array.isArray(row.gaps), `missing trace disposition: ${row.id}`);
    if (row.classification !== "requirement") {
      assert.ok(!row.tests.length && !row.gaps.length && !row.decision, `non-requirement carries behavioral claims: ${row.id}`);
      continue;
    }
    assert.ok(row.tests.length || row.gaps.length || row.decision, `untraced requirement: ${row.id}`);
    if (row.applicability) validateApplicability(row.applicability, row);
    if (row.decision) {
      const decision = decisions.get(row.decision);
      assert.ok(decision && nonempty(decision.reason) && requirements.has(decision.authority), `unexplained decision or invalid source authority: ${row.id}`);
      usedDecisions.add(row.decision);
    }
    for (const id of row.gaps) {
      const gap = gaps.get(id);
      assert.ok(gap && gap.requirement === row.id && nonempty(gap.reason) && nonempty(gap.resolution) && typeof gap.releaseBlocking === "boolean", `unexplained gap: ${row.id} -> ${id}`);
      if (!gap.releaseBlocking) validateApplicability(gap.applicability, row);
      assert.ok(["assertion-trace", "visual-approval", "human-review", "real-compositor", "live-model"].includes(gap.kind), `invalid gap kind: ${id}`);
      usedGaps.add(id);
    }
    for (const target of row.tests) {
      const anchors = evidence.get(target.evidence);
      assert.ok(anchors && anchors.file === target.file && anchors.case === target.case && nonempty(target.scope), `invalid test evidence target: ${row.id}`);
      if (!usedEvidence.has(target.evidence)) {
        if (!indexes.has(target.file)) indexes.set(target.file, await testIndex(target.file));
        if (anchors.helperFile && !indexes.has(anchors.helperFile)) indexes.set(anchors.helperFile, await testIndex(anchors.helperFile));
        validateEvidence({ ...anchors, scope: target.scope }, indexes.get(target.file), anchors.helperFile ? indexes.get(anchors.helperFile) : indexes.get(target.file));
        usedEvidence.add(target.evidence);
      }
      targets++;
    }
    if (row.tests.length && !row.gaps.length) fullyTraced++;
  }
  assert.equal(usedGaps.size, gaps.size, "orphan gap entry");
  assert.equal(usedDecisions.size, decisions.size, "orphan decision entry");
  assert.equal(usedEvidence.size, evidence.size, "orphan assertion evidence entry");
  const visualPending = await visualApprovalGaps(manifest, requirements, gaps);
  const blockingGaps = manifest.gaps.filter(gap => gap.releaseBlocking);
  if (strictGaps) {
    assert.equal(blockingGaps.length, 0, `release blocked by ${blockingGaps.length} explained current gaps`);
    assert.equal(visualPending.length, 0, "release blocked by pending visual approvals");
  }
  return { sources: manifest.sources.length, sourceBlocks: requirements.size, requirements: manifest.requirements.filter(row => row.classification === "requirement").length,
    fullyTraced, partiallyTraced: manifest.requirements.filter(row => row.tests.length && row.gaps.length).length,
    assertionTargets: targets, gaps: gaps.size, releaseBlockingGaps: blockingGaps.length, nonBlockingGaps: gaps.size - blockingGaps.length,
    roadmapRequirements: manifest.requirements.filter(row => row.applicability).length,
    visualApprovalGaps: manifest.gaps.filter(gap => gap.kind === "visual-approval").map(gap => gap.id),
    visualApprovalReferencesPending: visualPending };
}

async function refreshVisualMatrix(manifest) {
  const file = await portableFile(manifest.visualApproval.variantsSource, "tests/");
  const text = await readFile(file, "utf8"), ast = parse(text, { sourceType: "module" });
  const declaration = ast.program.body.flatMap(node => node.declaration?.declarations ?? []).find(node => node.id.name === "variants");
  assert.ok(declaration, "visual config has no variants export");
  // Importing this existing Playwright configuration does not run tests or approve images.
  const { variants } = await import(pathToFileURL(file).href);
  assert.ok(Array.isArray(variants) && variants.every(variant => nonempty(variant.name)), "invalid visual variants export");
  manifest.visualApproval.variants = variants.map(variant => variant.name);
  manifest.visualApproval.variantsSha256 = digest(text.slice(declaration.init.start, declaration.init.end));
  const approval = JSON.parse(await readFile(await portableFile(manifest.visualApproval.inventory, "tests/"), "utf8"));
  manifest.visualApproval.viewsSha256 = digest(JSON.stringify({ views: approval.views, functionalViews: approval.functionalViews ?? {} }));
}

async function refreshEvidence(manifest) {
  const rows = new Map(manifest.requirements.map(row => [row.id, row]));
  const changes = [];
  let count = 0;
  for (const source of manifest.sources) {
    const text = await readFile(await portableFile(source.path, "docs/"), "utf8");
    for (const block of inventorySource(source, text)) {
      const row = rows.get(block.id);
      assert.ok(row, `new or changed source block needs explicit classification/trace: ${block.id} (${source.path}:${block.lines[0]})`);
      assert.equal(row.section, block.section, `source block moved to a different contract section: ${row.id}`);
      if (row.classification === "requirement") assert.equal(row.text, block.text, `normative requirement text changed; explicit trace review required: ${row.id}`);
      if (row.sourceText !== block.sourceText) changes.push({ id: row.id, before: row.sourceText, after: block.sourceText });
      Object.assign(row, block);
      count++;
    }
    source.sha256 = digest(text);
  }
  assert.equal(count, rows.size, "deleted source blocks need explicit trace review");
  await validateTrace(manifest);
  return changes;
}

async function selfTest(manifest) {
  const missing = structuredClone(manifest);
  missing.requirements.find(row => row.classification === "requirement").tests = [];
  missing.requirements.find(row => row.classification === "requirement").gaps = [];
  delete missing.requirements.find(row => row.classification === "requirement").decision;
  await assert.rejects(validateTrace(missing), /untraced requirement/);
  const invalidCase = structuredClone(manifest);
  const target = invalidCase.requirements.find(row => row.tests.length).tests[0];
  invalidCase.evidence.find(entry => entry.id === target.evidence).case = "not a real test case";
  for (const row of invalidCase.requirements) for (const entry of row.tests) if (entry.evidence === target.evidence) entry.case = "not a real test case";
  await assert.rejects(validateTrace(invalidCase), /missing or ambiguous named case/);
  const invalidAssertion = structuredClone(manifest);
  invalidAssertion.evidence[0].assertions = ["assert.fail('not an assertion in the case')"];
  await assert.rejects(validateTrace(invalidAssertion), /assertion target missing from case/);
  const invalidSource = structuredClone(manifest);
  invalidSource.sources[0].path = "docs/specs/missing.md";
  await assert.rejects(validateTrace(invalidSource), /required source set changed or incomplete/);
  const unexplained = structuredClone(manifest);
  unexplained.gaps[0].reason = "";
  await assert.rejects(validateTrace(unexplained), /unexplained gap/);
  const deferredWithoutAuthority = structuredClone(manifest);
  const currentGap = deferredWithoutAuthority.gaps.find(gap => gap.releaseBlocking);
  currentGap.releaseBlocking = false;
  delete currentGap.applicability;
  await assert.rejects(validateTrace(deferredWithoutAuthority), /unexplained source applicability/);
  const source = { id: "parser-self-test", path: "docs/parser-self-test-eval.md" };
  const table = (budget, result) => `| Gate | Budget | Observed evidence |\n| --- | --- | --- |\n| Ink lag | ${budget} | ${result} |\n`;
  const row = text => inventorySource(source, text).find(block => block.kind === "table-row");
  const before = row(table("50ms", "pending")), measured = row(table("50ms", "measured")), changed = row(table("100ms", "measured"));
  assert.equal(before.id, measured.id);
  assert.equal(before.text, measured.text);
  assert.equal(before.id, changed.id);
  assert.notEqual(before.text, changed.text);
  const changedTarget = structuredClone(manifest);
  changedTarget.requirements.find(entry => entry.source === "fold-eval" && entry.kind === "table-row" && entry.classification === "requirement").text += " [changed normative budget]";
  await assert.rejects(refreshEvidence(changedTarget), /normative requirement text changed/);
  const changedViews = structuredClone(manifest);
  changedViews.visualApproval.viewsSha256 = "0".repeat(64);
  await assert.rejects(validateTrace(changedViews), /visual view contract changed/);
  const skippable = indexSource([
    'import test, { describe } from "node:test";',
    'test("runs", () => {});',
    'test("conditional", { skip: process.env.SLOW ? "slow" : false }, () => {});',
    'test("option skip", { skip: true }, () => {});',
    'test("option todo", { todo: "later" }, () => {});',
    'test.skip("method skip", () => {});',
    'test("context skip", t => { t.skip("off"); });',
    'describe.skip("group", () => { test("inside skipped group", () => {}); });',
  ].join("\n"));
  assert.deepEqual(skippable.cases.map(item => item.name), ["runs", "conditional", "<module entry>"]);
  console.log("spec-trace self-test: 8 invalid consumer trace manifests rejected; volatile results preserve IDs without hiding changed budgets");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    let manifestFile = path.join(root, "docs/spec-traceability.json"), strictGaps = false, refresh = false, refreshVisual = false, self = false, listVisual = false;
    while (args.length) {
      const argument = args.shift();
      if (argument === "--manifest" && args.length) manifestFile = path.resolve(args.shift());
      else if (argument === "--strict-gaps") strictGaps = true;
      else if (argument === "--refresh-evidence") refresh = true;
      else if (argument === "--refresh-visual-matrix") refreshVisual = true;
      else if (argument === "--self-test") self = true;
      else if (argument === "--list-visual-gaps") listVisual = true;
      else throw new Error(`unknown or incomplete option: ${argument}`);
    }
    const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    if (refreshVisual) await refreshVisualMatrix(manifest);
    if (refresh || refreshVisual) {
      const changes = refresh ? await refreshEvidence(manifest) : [];
      if (!refresh) await validateTrace(manifest);
      await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
      console.log(JSON.stringify({ refreshedEvidence: changes }, null, 2));
    }
    const result = await validateTrace(manifest, { strictGaps });
    if (self) await selfTest(manifest);
    const { visualApprovalReferencesPending, ...summary } = result;
    console.log(JSON.stringify({ status: "trace-valid", note: "Trace integrity only; linked app tests and visual approvals were not executed.", ...summary,
      visualApprovalReferencesPending: listVisual ? visualApprovalReferencesPending : visualApprovalReferencesPending.length }, null, 2));
  } catch (error) {
    console.error(`spec-trace: ${error.message}`);
    process.exitCode = 1;
  }
}
