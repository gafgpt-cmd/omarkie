#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { constants, devNull } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifestFile = new URL("./semgrep.yml", import.meta.url);
const suppressionsFile = new URL("./security-suppressions.json", import.meta.url);
const severities = new Set(["ERROR", "WARNING", "INFO", "CRITICAL", "HIGH", "MODERATE", "MEDIUM", "LOW"]);
const requiredRulesets = ["p/javascript", "p/typescript", "p/react", "p/nodejs", "p/secrets", "p/electron-desktop-app"];
const identifier = /^[a-zA-Z0-9_.:-]+$/;

function safeFile(value) {
  if (typeof value !== "string" || /[^a-zA-Z0-9_./@+-]/.test(value)) return "[redacted-file]";
  const relative = path.relative(root, path.resolve(root, value)).split(path.sep).join("/");
  return relative && relative !== ".." && !relative.startsWith("../") && !path.isAbsolute(relative) ? relative : "[redacted-file]";
}

function finding(file, line, rule, severity) {
  const normalized = typeof severity === "string" ? severity.toUpperCase() : "ERROR";
  return {
    file: safeFile(file),
    line: Number.isSafeInteger(line) && line > 0 ? line : 1,
    rule: typeof rule === "string" && identifier.test(rule) ? rule : "security.redacted-rule",
    severity: normalized === "WARN" ? "WARNING" : severities.has(normalized) ? normalized : "ERROR",
  };
}

function diagnostic(rule) { return finding("scripts/security.mjs", 1, rule, "ERROR"); }

function loadManifest() {
  const config = parse(readFileSync(manifestFile, "utf8"));
  assert.deepEqual(config.rulesets, requiredRulesets);
  assert.ok(Array.isArray(config.exclude) && config.exclude.every(value => typeof value === "string"));
  assert.ok(config.reviewedSources && Array.isArray(config.triage));
  for (const [file, hash] of Object.entries(config.reviewedSources)) {
    assert.equal(safeFile(file), file);
    assert.match(hash, /^[a-f0-9]{64}$/);
  }
  for (const entry of config.triage) {
    assert.equal(safeFile(entry.file), entry.file);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.ok(entry.lines.length && entry.lines.every(line => Number.isSafeInteger(line) && line > 0));
    assert.ok(entry.rules.length && entry.rules.every(rule => identifier.test(rule)));
    assert.ok(typeof entry.reason === "string" && entry.reason.trim().length > 20);
    assert.ok((entry.dependencies ?? []).every(file => Object.hasOwn(config.reviewedSources, file)));
  }
  return config;
}

function accepted(item, entry, hashes, reviewedSources) {
  return item.file === entry.file && entry.lines.includes(item.line) && entry.rules.includes(item.rule)
    && hashes.get(entry.file) === entry.sha256
    && (entry.dependencies ?? []).every(file => hashes.get(file) === reviewedSources[file]);
}

function sourceHashes(config) {
  const hashes = new Map();
  for (const file of new Set([...Object.keys(config.reviewedSources), ...config.triage.map(entry => entry.file)])) {
    hashes.set(file, createHash("sha256").update(readFileSync(path.join(root, file))).digest("hex"));
  }
  return hashes;
}

// Known findings from before the gate existed, as counts per file and rule; only new findings fail.
function loadSuppressions() {
  if (!existsSync(suppressionsFile)) return {};
  const counts = JSON.parse(readFileSync(suppressionsFile, "utf8"));
  for (const [file, rules] of Object.entries(counts)) {
    assert.equal(safeFile(file), file);
    for (const [rule, count] of Object.entries(rules)) assert.ok(identifier.test(rule) && Number.isSafeInteger(count) && count > 0);
  }
  return counts;
}

function suppressor(suppressions) {
  const left = new Map(Object.entries(suppressions).flatMap(([file, rules]) => Object.entries(rules).map(([rule, count]) => [`${file}\0${rule}`, count])));
  const known = item => {
    const key = `${item.file}\0${item.rule}`, count = left.get(key) ?? 0;
    if (count > 0) left.set(key, count - 1);
    return count > 0;
  };
  known.stale = audited => [...left].filter(([key, count]) => count > 0 && (key.startsWith("package-lock.json\0") === audited))
    .map(([key]) => finding(key.split("\0")[0], 1, "security.stale-suppression", "ERROR"));
  return known;
}

// Exit 1 means findings and 3 means unparsable targets; both are judged item by item.
const judged = status => status === 1 || status === 3;

function semgrepReport(data, status, config, hashes, suppressions = {}) {
  if (!data || !Array.isArray(data.results) || !Array.isArray(data.errors)) return { code: status || 2, findings: [diagnostic("semgrep.invalid-output")] };
  const findings = data.results.map(result => finding(result.path, result.start?.line, result.check_id, result.extra?.severity));
  const errors = data.errors.map(error => {
    const location = error?.spans?.[0] ?? error?.location;
    const kind = Array.isArray(error?.type) ? error.type[0] : error?.type;
    return finding(error?.path ?? location?.file ?? location?.path ?? "scripts/security.mjs", location?.start?.line,
      error?.rule_id ?? (kind === "PartialParsing" ? "semgrep.partial-parsing" : kind === "Timeout" ? "semgrep.timeout" : "semgrep.scan-error"), error?.level);
  });
  const known = suppressor(suppressions);
  const unreviewed = findings.filter(item => !config.triage.some(entry => accepted(item, entry, hashes, config.reviewedSources))).filter(item => !known(item)).length;
  const failed = errors.filter(item => !known(item)).length, stale = known.stale(false);
  if (judged(status) && !unreviewed && !failed && !stale.length) return { code: 0, findings: [...findings, ...errors] };
  return { code: status || (failed ? 2 : unreviewed || stale.length ? 1 : 0), findings: [...findings, ...errors, ...stale] };
}

function auditReport(data, status, suppressions = {}) {
  if (!data || data.error || !data.vulnerabilities || typeof data.vulnerabilities !== "object" || Array.isArray(data.vulnerabilities)
    || Object.values(data.vulnerabilities).some(value => !value || !Array.isArray(value.via) || !value.via.length)) {
    return { code: status || 2, findings: [diagnostic("npm.audit-error")] };
  }
  const findings = Object.values(data.vulnerabilities).flatMap(vulnerability => {
    return vulnerability.via.map(advisory => finding("package-lock.json", 1,
      typeof advisory === "object" && Number.isSafeInteger(advisory?.source) ? `npm.advisory.${advisory.source}` : "npm.audit.transitive",
      typeof advisory === "object" ? advisory?.severity : vulnerability.severity));
  });
  const known = suppressor(suppressions), fresh = findings.filter(item => !known(item)).length, stale = known.stale(true);
  if (status === 1 && !fresh && !stale.length) return { code: 0, findings };
  return { code: status || (fresh || stale.length ? 1 : 0), findings: [...findings, ...stale] };
}

function counts(findings) {
  const result = {};
  for (const item of findings) {
    result[item.file] ??= {};
    result[item.file][item.rule] = (result[item.file][item.rule] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

function environment() {
  // Prevent inherited upload, baseline, output-file and source-preview log settings.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("SEMGREP_")));
  return { ...env, SEMGREP_SEND_METRICS: "off", SEMGREP_ENABLE_VERSION_CHECK: "0", SEMGREP_LOG_FILE: devNull, SEMGREP_LOG_JSON_FILE: devNull };
}

// Whole-run bound, same as the CI bench-static job limit: a hung scan fails loud and releases the host lock.
const semgrepRunLimit = 30 * 60 * 1000;

// The child leads its own process group so the bound, an oversized output or our own SIGINT/SIGTERM
// kills every process it started (semgrep's wrapper spawns semgrep-core), not just the wrapper.
function spawnGroup(command, args, limit) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: root, env: environment(), shell: false, stdio: ["ignore", "pipe", "ignore"], detached: true });
    const chunks = [];
    let size = 0, error, timedOut = false;
    const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already gone */ } };
    const forward = signal => { killGroup(); process.exit(128 + constants.signals[signal]); };
    const timer = limit && setTimeout(() => { timedOut = true; killGroup(); }, limit);
    process.once("SIGINT", forward).once("SIGTERM", forward);
    let settled = false;
    const settle = (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.off("SIGINT", forward).off("SIGTERM", forward);
      resolve({ status, signal, error, timedOut, stdout: Buffer.concat(chunks).toString("utf8") });
    };
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > 32 * 1024 * 1024) { error = new Error("output too large"); killGroup(); } else chunks.push(chunk);
    });
    child.on("exit", killGroup);
    child.on("error", spawnError => { error = spawnError; settle(null, null); });
    child.on("close", settle);
  });
}

async function run(command, args, project, limit) {
  const result = await spawnGroup(command, args, limit);
  if (result.timedOut) return { code: 124, findings: [diagnostic(`${project}.run-timeout`)] };
  const status = result.status ?? (result.signal ? 128 + (constants.signals[result.signal] ?? 0)
    : result.error?.code === "ENOENT" ? 127 : result.error?.code === "EACCES" ? 126 : 2);
  if (result.error || result.signal) return { code: status || 2, findings: [diagnostic(`${project}.execution-error`)] };
  let data;
  try { data = JSON.parse(result.stdout); }
  catch { return { code: status || 2, findings: [diagnostic(`${project}.invalid-json`)] }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { code: status || 2, findings: [diagnostic(`${project}.invalid-json`)] };
  return { data, status };
}

function scanArguments(config, local) {
  const configs = config.rulesets.map(ruleset => local ? path.resolve(local, `${ruleset.slice(2)}.yml`) : ruleset);
  return ["scan", "--oss-only", "--json", "--quiet", "--strict", "--metrics=off", "--disable-version-check", "--disable-nosem", "--no-rewrite-rule-ids", "--jobs=1", "--max-memory=256", "--max-target-bytes=0",
    // Per-rule timeout is wall clock: host load cut rules short on large files and skipped the rest. semgrepRunLimit bounds a real hang.
    "--timeout=0", ...configs.flatMap(file => ["--config", file]), ...config.exclude.flatMap(pattern => ["--exclude", pattern]), "."];
}

const emptyIgnore = text => text.split(/\r?\n/).every(line => !line.trim() || line.trimStart().startsWith("#"));

async function scan(config) {
  // An absent .semgrepignore silently excludes tests through Semgrep's implicit defaults.
  assert.ok(emptyIgnore(readFileSync(new URL("../.semgrepignore", import.meta.url), "utf8")));
  const result = await run(process.env.SEMGREP_BIN || "semgrep", scanArguments(config, process.env.SEMGREP_RULES_DIR), "semgrep", semgrepRunLimit);
  return result.data ? semgrepReport(result.data, result.status, config, sourceHashes(config), loadSuppressions()) : result;
}

async function audit() {
  const args = ["audit", "--json", "--audit-level=low", "--ignore-scripts", "--fund=false", "--logs-max=0"];
  const result = await (process.env.npm_execpath ? run(process.execPath, [process.env.npm_execpath, ...args], "npm") : run("npm", args, "npm"));
  return result.data ? auditReport(result.data, result.status, loadSuppressions()) : result;
}

async function selfTest(manifest) {
  const entry = { file: "src/example.ts", lines: [7], rules: ["security.example"], sha256: "reviewed", dependencies: ["src/sanitizer.ts"] };
  const config = { triage: [entry], reviewedSources: { "src/sanitizer.ts": "safe" } };
  const hashes = new Map([[entry.file, "reviewed"], ["src/sanitizer.ts", "safe"]]);
  const data = { results: [{ path: entry.file, start: { line: 7 }, check_id: "security.example", extra: { severity: "ERROR", lines: "SOURCE_MUST_NOT_APPEAR", message: "SOURCE_MUST_NOT_APPEAR", metavars: { "$VALUE": "SOURCE_MUST_NOT_APPEAR" } } }], errors: [] };
  const expected = { file: entry.file, line: 7, rule: "security.example", severity: "ERROR" };
  assert.deepEqual(semgrepReport(data, 0, config, hashes), { code: 0, findings: [expected] });
  for (const changed of [new Map([...hashes, [entry.file, "changed"]]), new Map([...hashes, ["src/sanitizer.ts", "changed"]])]) {
    assert.equal(semgrepReport(data, 0, config, changed).code, 1);
  }
  assert.equal(accepted({ ...expected, line: 8 }, entry, hashes, config.reviewedSources), false);
  assert.equal(accepted({ ...expected, rule: "security.other" }, entry, hashes, config.reviewedSources), false);
  assert.equal(accepted({ ...expected, file: "src/other.ts" }, entry, hashes, config.reviewedSources), false);
  assert.equal(semgrepReport(data, 7, config, hashes).code, 7);
  const failed = semgrepReport({ results: [], errors: [{ message: "SOURCE_MUST_NOT_APPEAR", level: "WARNING" }] }, 0, config, hashes);
  assert.equal(failed.code, 2);
  assert.deepEqual(semgrepReport({ results: [], errors: [{
    path: "src/vendor.d.ts", type: ["PartialParsing", []], spans: [{ file: "src/vendor.d.ts", start: { line: 8 } }],
    level: "warn", message: "SOURCE_MUST_NOT_APPEAR",
  }] }, 3, config, hashes), { code: 3, findings: [
    { file: "src/vendor.d.ts", line: 8, rule: "semgrep.partial-parsing", severity: "WARNING" },
  ] });
  // Native parsing can retain surrounding detections while dropping the unsafe expression.
  const partial = semgrepReport({ ...data, errors: [{
    path: entry.file, type: ["PartialParsing", []], spans: [{ file: entry.file, start: { line: 8 } }],
    level: "warn", message: "SOURCE_MUST_NOT_APPEAR", metavars: { "$VALUE": "SOURCE_MUST_NOT_APPEAR" },
  }] }, 0, config, hashes);
  assert.deepEqual(partial, { code: 2, findings: [
    expected, { file: entry.file, line: 8, rule: "semgrep.partial-parsing", severity: "WARNING" },
  ] });
  assert.equal(JSON.stringify(partial).includes("SOURCE_MUST_NOT_APPEAR"), false);
  // A rule semgrep still reports as timed out (so skipped on that file) fails the gate.
  assert.deepEqual(semgrepReport({ results: [], errors: [{
    path: "src/example.ts", type: "Timeout", rule_id: "security.example", level: "warn",
  }] }, 0, config, hashes), { code: 2, findings: [
    { file: "src/example.ts", line: 1, rule: "security.example", severity: "WARNING" },
  ] });
  assert.deepEqual(Object.keys(failed.findings[0]), ["file", "line", "rule", "severity"]);
  assert.equal(JSON.stringify(failed).includes("SOURCE_MUST_NOT_APPEAR"), false);
  assert.equal(JSON.stringify(semgrepReport(data, 0, config, hashes)).includes("SOURCE_MUST_NOT_APPEAR"), false);
  assert.equal(semgrepReport({}, 0, config, hashes).code, 2);
  assert.equal(safeFile("../outside.ts"), "[redacted-file]");
  assert.equal(safeFile("src/file\nSOURCE_MUST_NOT_APPEAR"), "[redacted-file]");
  assert.equal(finding("src/example.ts", 1, "invalid\nrule", "unknown").rule, "security.redacted-rule");
  assert.deepEqual(auditReport({ vulnerabilities: {} }, 0), { code: 0, findings: [] });
  const audited = auditReport({ vulnerabilities: { dependency: { severity: "high", via: [{ source: 123, severity: "high", title: "SOURCE_MUST_NOT_APPEAR" }, "transitive"] } } }, 1);
  assert.deepEqual(audited, { code: 1, findings: [
    { file: "package-lock.json", line: 1, rule: "npm.advisory.123", severity: "HIGH" },
    { file: "package-lock.json", line: 1, rule: "npm.audit.transitive", severity: "HIGH" },
  ] });
  assert.equal(auditReport({ error: { message: "SOURCE_MUST_NOT_APPEAR" } }, 13).code, 13);
  assert.equal(auditReport({}, 0).code, 2);
  assert.equal(auditReport(null, 7).code, 7);
  assert.equal(auditReport({ vulnerabilities: { dependency: null } }, 0).code, 2);
  assert.equal(semgrepReport(null, 3, config, hashes).code, 3);
  assert.equal(finding("src/example.ts", 1, "security.example", 4).severity, "ERROR");
  assert.equal(environment().SEMGREP_LOG_JSON_FILE, devNull);
  for (const file of [".env", ".env.local", "nested/.env", "nested/.env.local", "nested/secret.key", "nested/secret.pem", "nested/credentials.json", ".ssh/id_ed25519", "keyrings/example", "private-key/example", "vault/example.md", "vaults/example.md"]) {
    assert.ok(manifest.exclude.some(pattern => path.matchesGlob(file, pattern)), `credential path not excluded: ${file}`);
  }
  for (const file of ["src/main.tsx", "src/vault.ts", "electron/main.mjs", "tests/security.test.mjs", "third-party/typora-plugins/auto_number.js"]) {
    assert.ok(!manifest.exclude.some(pattern => path.matchesGlob(file, pattern)), `source path excluded: ${file}`);
  }
  const args = scanArguments(manifest);
  assert.equal(args.filter(arg => arg === "--config").length, requiredRulesets.length);
  for (const flag of ["--strict", "--metrics=off", "--disable-version-check", "--disable-nosem", "--oss-only"]) assert.ok(args.includes(flag));
  // A scan that outlives the whole-run bound is killed and fails with its own diagnostic.
  assert.deepEqual(await run(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], "semgrep", 200), { code: 124, findings: [diagnostic("semgrep.run-timeout")] });
  // Like semgrep's wrapper and semgrep-core: when the parent exits, the child it started is killed too.
  const tree = await spawnGroup(process.execPath, ["-e", `const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" }); console.log(process.pid, child.pid); process.exit(0);`]);
  const pids = tree.stdout.trim().split(" ").map(Number);
  assert.ok(!tree.timedOut && tree.status === 0 && pids.length === 2 && pids.every(pid => pid > 0));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let tries = 0; tries < 40 && pids.some(alive); tries++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(pids.filter(alive), []);
  const localArgs = scanArguments(manifest, path.join(root, "local-security-rules"));
  for (const ruleset of requiredRulesets) assert.ok(localArgs.includes(path.join(root, "local-security-rules", `${ruleset.slice(2)}.yml`)));
  assert.ok(!localArgs.some(arg => arg.startsWith("p/")));
  assert.equal(emptyIgnore("# Full source scan\n\n"), true);
  assert.equal(emptyIgnore("tests/\n"), false);
  assert.equal(emptyIgnore("**/*.ts\n"), false);
  const loose = { results: [data.results[0], { ...data.results[0], path: "src/other.ts" }], errors: [{ path: "src/vendor.d.ts", type: ["PartialParsing", []], spans: [{ file: "src/vendor.d.ts", start: { line: 8 } }] }] };
  const none = { triage: [], reviewedSources: {} };
  assert.equal(semgrepReport(loose, 3, none, hashes).code, 3);
  assert.equal(semgrepReport(loose, 3, none, hashes, { "src/example.ts": { "security.example": 1 }, "src/vendor.d.ts": { "semgrep.partial-parsing": 1 } }).code, 3);
  const known = { "src/example.ts": { "security.example": 1 }, "src/other.ts": { "security.example": 1 }, "src/vendor.d.ts": { "semgrep.partial-parsing": 1 } };
  assert.equal(semgrepReport(loose, 3, none, hashes, known).code, 0);
  assert.equal(semgrepReport(loose, 7, none, hashes, known).code, 7);
  assert.equal(semgrepReport({ ...loose, results: [...loose.results, data.results[0]] }, 1, none, hashes, known).code, 1);
  assert.deepEqual(counts(semgrepReport(loose, 3, none, hashes).findings), known);
  assert.equal(auditReport({ vulnerabilities: { dependency: { severity: "high", via: [{ source: 123, severity: "high" }] } } }, 1, { "package-lock.json": { "npm.advisory.123": 1 } }).code, 0);
  assert.equal(auditReport({ vulnerabilities: { dependency: { severity: "high", via: [{ source: 124, severity: "high" }] } } }, 1, { "package-lock.json": { "npm.advisory.123": 1 } }).code, 1);
  const fixedAdvisory = auditReport({ vulnerabilities: {} }, 0, { "package-lock.json": { "npm.advisory.123": 1 }, "src/example.ts": { "security.example": 1 } });
  assert.deepEqual(fixedAdvisory, { code: 1, findings: [{ file: "package-lock.json", line: 1, rule: "security.stale-suppression", severity: "ERROR" }] });
  const fixedFinding = semgrepReport({ results: [], errors: [] }, 0, none, hashes, { ...known, "package-lock.json": { "npm.advisory.123": 1 } });
  assert.equal(fixedFinding.code, 1);
  assert.deepEqual(fixedFinding.findings.map(item => item.file), ["src/example.ts", "src/other.ts", "src/vendor.d.ts"]);
  console.log("security self-test passed");
}

try {
  const command = process.argv[2] ?? "all";
  assert.ok(process.argv.length <= 3 && ["all", "semgrep", "audit", "self-test", "suppress"].includes(command));
  if (command === "self-test") await selfTest(loadManifest());
  else if (command === "suppress") {
    // Records every current finding as known; review the diff before committing it.
    const config = loadManifest(), hashes = sourceHashes(config);
    const scanned = await run(process.env.SEMGREP_BIN || "semgrep", scanArguments(config, process.env.SEMGREP_RULES_DIR), "semgrep", semgrepRunLimit);
    const args = ["audit", "--json", "--audit-level=low", "--ignore-scripts", "--fund=false", "--logs-max=0"];
    const audited = await (process.env.npm_execpath ? run(process.execPath, [process.env.npm_execpath, ...args], "npm") : run("npm", args, "npm"));
    assert.ok(scanned.data && audited.data);
    const reports = [semgrepReport(scanned.data, judged(scanned.status) ? 0 : scanned.status, config, hashes), auditReport(audited.data, audited.status === 1 ? 0 : audited.status)];
    assert.ok(reports.every(report => !report.findings.some(item => item.file === "scripts/security.mjs")));
    const triaged = item => config.triage.some(entry => accepted(item, entry, hashes, config.reviewedSources));
    writeFileSync(suppressionsFile, `${JSON.stringify(counts(reports.flatMap(report => report.findings).filter(item => !triaged(item))), null, 2)}\n`);
  } else {
    const reports = [];
    if (command === "all" || command === "semgrep") reports.push(await scan(loadManifest()));
    if (command === "all" || command === "audit") reports.push(await audit());
    for (const report of reports) for (const item of report.findings) console.log(JSON.stringify(item));
    process.exitCode = reports.find(report => report.code)?.code ?? 0;
  }
} catch {
  console.error(JSON.stringify(diagnostic("security.configuration-error")));
  process.exitCode = 2;
}
