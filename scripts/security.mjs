#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, devNull, tmpdir } from "node:os";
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
  return existsSync(suppressionsFile) ? checkedSuppressions(readFileSync(suppressionsFile, "utf8")) : {};
}

function checkedSuppressions(text) {
  const counts = JSON.parse(text);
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
  // A changed-files scan only proves suppressions stale for the files it scanned; the audit judges package-lock.json.
  known.stale = scanned => [...left].filter(([key, count]) => count > 0 && !key.startsWith("package-lock.json\0")
    && (!scanned || scanned.includes(key.split("\0")[0])))
    .map(([key]) => finding(key.split("\0")[0], 1, "security.stale-suppression", "ERROR"));
  return known;
}

// Exit 1 means findings and 3 means unparsable targets; both are judged item by item.
const judged = status => status === 1 || status === 3;

function semgrepReport(data, status, config, hashes, suppressions = {}, scanned) {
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
  const failed = errors.filter(item => !known(item)).length, stale = known.stale(scanned);
  if (judged(status) && !unreviewed && !failed && !stale.length) return { code: 0, findings: [...findings, ...errors] };
  return { code: status || (failed ? 2 : unreviewed || stale.length ? 1 : 0), findings: [...findings, ...errors, ...stale] };
}

function auditFindings(data) {
  if (!data || data.error || !data.vulnerabilities || typeof data.vulnerabilities !== "object" || Array.isArray(data.vulnerabilities)
    || Object.values(data.vulnerabilities).some(value => !value || !Array.isArray(value.via) || !value.via.length)) return undefined;
  return Object.values(data.vulnerabilities).flatMap(vulnerability => vulnerability.via.map(advisory => finding("package-lock.json", 1,
    typeof advisory === "object" && Number.isSafeInteger(advisory?.source) ? `npm.advisory.${advisory.source}` : "npm.audit.transitive",
    typeof advisory === "object" ? advisory?.severity : vulnerability.severity)));
}

// What fails the audit: one entry per finding beyond its rule's recorded count, and one per recorded rule found fewer times.
// Stale entries keep their rule, so trading one stale count for another still counts as new.
function auditFailures(findings, suppressions) {
  const found = counts(findings)["package-lock.json"] ?? {}, recorded = suppressions["package-lock.json"] ?? {};
  return [...Object.entries(found).flatMap(([rule, count]) => Array(Math.max(0, count - (recorded[rule] ?? 0))).fill(rule)),
    ...Object.entries(recorded).filter(([rule, count]) => count > (found[rule] ?? 0)).map(([rule]) => `stale\0${rule}`)];
}

// Each baseline entry cancels one equal entry.
function beyond(entries, baseline) {
  const left = [...baseline];
  return entries.filter(entry => {
    const index = left.indexOf(entry);
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

function auditReport(data, status, suppressions = {}, baseline = []) {
  const findings = auditFindings(data);
  if (!findings) return { code: status || 2, findings: [diagnostic("npm.audit-error")] };
  const failures = auditFailures(findings, suppressions), added = beyond(failures, baseline);
  const stale = failures.filter(entry => entry.startsWith("stale\0")).map(() => finding("package-lock.json", 1, "security.stale-suppression", "ERROR"));
  return { code: status === 1 && !added.length ? 0 : status || (added.length ? 1 : 0), findings: [...findings, ...stale] };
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

function run(command, args, project, cwd = root) {
  const result = spawnSync(command, args, { cwd, env: environment(), encoding: "utf8", maxBuffer: 32 * 1024 * 1024, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  const status = result.status ?? (result.signal ? 128 + (constants.signals[result.signal] ?? 0)
    : result.error?.code === "ENOENT" ? 127 : result.error?.code === "EACCES" ? 126 : 2);
  if (result.error || result.signal) return { code: status || 2, findings: [diagnostic(`${project}.execution-error`)] };
  let data;
  try { data = JSON.parse(result.stdout); }
  catch { return { code: status || 2, findings: [diagnostic(`${project}.invalid-json`)] }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { code: status || 2, findings: [diagnostic(`${project}.invalid-json`)] };
  return { data, status };
}

function scanArguments(config, local, scope = { untracked: [] }) {
  const configs = config.rulesets.map(ruleset => local ? path.resolve(local, `${ruleset.slice(2)}.yml`) : ruleset);
  return ["scan", "--oss-only", "--json", "--quiet", "--strict", "--metrics=off", "--disable-version-check", "--disable-nosem", "--no-rewrite-rule-ids", "--jobs=1", "--max-memory=256", "--timeout=60", "--max-target-bytes=0",
    ...configs.flatMap(file => ["--config", file]), ...config.exclude.flatMap(pattern => ["--exclude", pattern]),
    ...scope.untracked.flatMap(file => ["--exclude", exactPattern(file)]), ...(scope.changed ?? []).flatMap(file => ["--include", exactPattern(file)]), "."];
}

// Gitignore-syntax pattern matching exactly one repository path, as Semgrep's --include/--exclude read it.
const exactPattern = file => `/${file.replace(/[\\*?[\]]/g, "\\$&").replace(/ $/, "\\ ")}`;

function gitFiles(args) {
  const result = spawnSync("git", ["-c", "core.quotePath=false", args[0], "-z", ...args.slice(1)], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, shell: false, stdio: ["ignore", "pipe", "ignore"] });
  assert.equal(result.status, 0);
  return result.stdout.split("\0").filter(Boolean);
}

// Tracked files only: Semgrep also scans untracked, unignored files. With OMARKIE_SECURITY_CHANGED=<git ref>
// (PR CI) only files changed since that ref are scanned; the scheduled and main-branch runs scan everything.
function scanScope(config, base = process.env.OMARKIE_SECURITY_CHANGED, rules = process.env.SEMGREP_RULES_DIR) {
  const untracked = gitFiles(["ls-files", "--others", "--exclude-standard"]);
  if (!base) return { untracked };
  const changed = gitFiles(["diff", "--name-only", "--no-renames", "--diff-filter=d", base, "--"]);
  const deleted = gitFiles(["diff", "--name-only", "--no-renames", "--diff-filter=D", base, "--"]);
  return wholeScan(changed, deleted, config, rules) ? { untracked } : { untracked, changed };
}

function wholeScan(changed, deleted, config, rules) {
  const inputs = new Set(["scripts/security.mjs", "scripts/semgrep.yml", "scripts/security-suppressions.json", ".semgrepignore", ".github/workflows/ci.yml",
    ...Object.keys(config.reviewedSources), ...config.triage.flatMap(entry => [entry.file, ...(entry.dependencies ?? [])]),
    ...(rules ? config.rulesets.map(ruleset => path.relative(root, path.resolve(rules, `${ruleset.slice(2)}.yml`)).split(path.sep).join("/")) : [])]);
  return deleted.length > 0 || changed.some(file => inputs.has(file));
}

const emptyIgnore = text => text.split(/\r?\n/).every(line => !line.trim() || line.trimStart().startsWith("#"));

function scan(config) {
  // An absent .semgrepignore silently excludes tests through Semgrep's implicit defaults.
  assert.ok(emptyIgnore(readFileSync(new URL("../.semgrepignore", import.meta.url), "utf8")));
  const scope = scanScope(config);
  // No --include would mean every file: a change that touches no file Semgrep reads has nothing to scan.
  if (scope.changed && !scope.changed.length) return { code: 0, findings: [] };
  const result = run(process.env.SEMGREP_BIN || "semgrep", scanArguments(config, process.env.SEMGREP_RULES_DIR, scope), "semgrep");
  return result.data ? semgrepReport(result.data, result.status, config, sourceHashes(config), loadSuppressions(), scope.changed) : result;
}

function npmAudit(cwd = root) {
  const args = ["audit", "--json", "--audit-level=low", "--ignore-scripts", "--fund=false", "--logs-max=0"];
  return process.env.npm_execpath ? run(process.execPath, [process.env.npm_execpath, ...args], "npm", cwd) : run("npm", args, "npm", cwd);
}

// Audits the base commit's lockfile under its own suppressions, against the same advisory data as the change.
// npm audit reads package-lock.json without node_modules. Undefined when the base cannot be audited.
function baseAuditFailures(base) {
  const show = file => spawnSync("git", ["show", `${base}:${file}`], { cwd: root, maxBuffer: 64 * 1024 * 1024, shell: false, stdio: ["ignore", "pipe", "ignore"] });
  const dir = mkdtempSync(path.join(tmpdir(), "omarkie-base-audit-"));
  try {
    for (const file of ["package.json", "package-lock.json", ".npmrc"]) {
      const shown = show(file);
      if (shown.status === 0) writeFileSync(path.join(dir, file), shown.stdout);
      else if (file !== ".npmrc") return undefined;
    }
    const recorded = show("scripts/security-suppressions.json");
    const suppressions = recorded.status === 0 ? checkedSuppressions(recorded.stdout.toString("utf8")) : {};
    const result = npmAudit(dir), findings = auditFindings(result.data);
    return findings && (result.status === 0 || result.status === 1) ? auditFailures(findings, suppressions) : undefined;
  } catch {
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// With OMARKIE_SECURITY_CHANGED=<git ref> (PR CI) the audit fails only on what the change adds over that base: an advisory
// published against what the base already locks fails the base branch's own runs, not every open PR.
// If the base cannot be audited, the change is judged alone.
function audit(base = process.env.OMARKIE_SECURITY_CHANGED) {
  const result = npmAudit();
  if (!result.data) return result;
  const suppressions = loadSuppressions(), report = auditReport(result.data, result.status, suppressions);
  if (!base || report.code !== 1 || !auditFindings(result.data)) return report;
  const baseline = baseAuditFailures(base);
  return baseline ? auditReport(result.data, result.status, suppressions, baseline)
    : { ...report, findings: [...report.findings, diagnostic("npm.base-audit-error")] };
}

function selfTest(manifest) {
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
  assert.ok(!args.includes("--include"));
  assert.equal(exactPattern("src/c[1] *?.js "), "/src/c\\[1\\] \\*\\?.js\\ ");
  const scoped = scanArguments(manifest, undefined, { untracked: ["scratch.mjs"], changed: ["src/a.ts", "tests/b.mjs"] });
  assert.deepEqual(scoped.slice(args.length - 1), ["--exclude", "/scratch.mjs", "--include", "/src/a.ts", "--include", "/tests/b.mjs", "."]);
  assert.ok(!Object.hasOwn(scanScope(manifest, ""), "changed"));
  const reviewed = { rulesets: requiredRulesets, reviewedSources: { "src/sanitizer.ts": "safe" }, triage: [{ file: "src/example.ts", dependencies: ["src/sanitizer.ts"] }] };
  assert.equal(wholeScan(["src/a.ts", "tests/b.mjs"], [], reviewed), false);
  for (const input of ["scripts/security.mjs", "scripts/semgrep.yml", "scripts/security-suppressions.json", ".semgrepignore", ".github/workflows/ci.yml"]) assert.equal(wholeScan(["src/a.ts", input], [], reviewed), true, input);
  assert.equal(wholeScan(["local-security-rules/secrets.yml"], [], reviewed), false);
  assert.equal(wholeScan(["local-security-rules/secrets.yml"], [], reviewed, path.join(root, "local-security-rules")), true);
  assert.equal(wholeScan(["src/sanitizer.ts"], [], reviewed), true);
  assert.equal(wholeScan(["src/example.ts"], [], reviewed), true);
  assert.equal(wholeScan([], ["src/old.ts"], reviewed), true);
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
  // A changed-files scan judges suppressions only for the files it scanned.
  assert.deepEqual(semgrepReport({ results: [], errors: [] }, 0, none, hashes, known, ["src/other.ts", "src/new.ts"]).findings.map(item => item.file), ["src/other.ts"]);
  assert.equal(semgrepReport({ results: [], errors: [] }, 0, none, hashes, known, []).code, 0);
  // PR audits fail only on what the change adds over its base, so an advisory published overnight against main blocks no PR.
  const lockfile = (...sources) => ({ vulnerabilities: Object.fromEntries(sources.map(source => [`dependency-${source}`,
    { severity: "high", via: [{ source, severity: "high", title: "SOURCE_MUST_NOT_APPEAR" }] }])) });
  const failures = (data, suppressions = {}) => auditFailures(auditFindings(data), suppressions);
  const counted = { "package-lock.json": { "npm.advisory.123": 1 } };
  assert.equal(auditReport(lockfile(124), 1, {}, failures(lockfile(124))).code, 0);
  assert.equal(auditReport(lockfile(124, 125), 1, {}, failures(lockfile(124))).code, 1);
  assert.equal(auditReport(lockfile(123), 1, counted, failures(lockfile(123, 124), counted)).code, 0);
  // A change that fixes a counted advisory still removes its count, whatever else its base fails on.
  assert.equal(auditReport(lockfile(124), 1, counted, failures(lockfile(123, 124), counted)).code, 1);
  assert.equal(auditReport(lockfile(), 0, counted, failures(lockfile(), counted)).code, 0);
  assert.equal(auditReport(lockfile(), 0, { "package-lock.json": { "npm.advisory.124": 1 } }, failures(lockfile(), counted)).code, 1);
  const paths = count => ({ vulnerabilities: { ...lockfile(124).vulnerabilities,
    ...Object.fromEntries(Array.from({ length: count }, (_, index) => [`parent-${index}`, { severity: "high", via: ["dependency-124"] }])) } });
  assert.equal(auditReport(paths(2), 1, {}, failures(paths(1))).code, 1);
  assert.equal(baseAuditFailures("refs/heads/missing-base-for-security-self-test"), undefined);
  console.log("security self-test passed");
}

try {
  const command = process.argv[2] ?? "all";
  assert.ok(process.argv.length <= 3 && ["all", "semgrep", "audit", "self-test", "suppress"].includes(command));
  if (command === "self-test") selfTest(loadManifest());
  else if (command === "suppress") {
    // Records every current finding as known; review the diff before committing it.
    const config = loadManifest(), hashes = sourceHashes(config);
    const scanned = run(process.env.SEMGREP_BIN || "semgrep", scanArguments(config, process.env.SEMGREP_RULES_DIR, scanScope(config, "")), "semgrep");
    const audited = npmAudit();
    assert.ok(scanned.data && audited.data);
    const reports = [semgrepReport(scanned.data, judged(scanned.status) ? 0 : scanned.status, config, hashes), auditReport(audited.data, audited.status === 1 ? 0 : audited.status)];
    assert.ok(reports.every(report => !report.findings.some(item => item.file === "scripts/security.mjs")));
    const triaged = item => config.triage.some(entry => accepted(item, entry, hashes, config.reviewedSources));
    writeFileSync(suppressionsFile, `${JSON.stringify(counts(reports.flatMap(report => report.findings).filter(item => !triaged(item))), null, 2)}\n`);
  } else {
    const reports = [];
    if (command === "all" || command === "semgrep") reports.push(scan(loadManifest()));
    if (command === "all" || command === "audit") reports.push(audit());
    for (const report of reports) for (const item of report.findings) console.log(JSON.stringify(item));
    process.exitCode = reports.find(report => report.code)?.code ?? 0;
  }
} catch {
  console.error(JSON.stringify(diagnostic("security.configuration-error")));
  process.exitCode = 2;
}
