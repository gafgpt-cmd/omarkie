import path from "node:path";
import { inventory, list, options, prepare, runCase, save } from "./regression-proof.mjs";

const usage = "node scripts/test-flakes.mjs [--list] [--scratch <outside-checkout>] [--manifest <file>] [--case <id>]...";
let config;
try { config = options(process.argv.slice(2), true); }
catch (error) { console.log(`error: ${JSON.stringify(error.message)}\nhelp: ${JSON.stringify(usage)}`); process.exitCode = 2; }
if (config) {
  try {
    if (config.version) console.log("1.0.0");
    else if (config.help) console.log(`usage: ${JSON.stringify(usage)}\ndescription: Run every selected regression and contract control five consecutive times; preserve all outcomes.\ndefault: Execute five passes; only explicit --list lists cases.\nscratch: --scratch, OMARKIE_REGRESSION_SCRATCH, or the OS temp directory; creates a unique private sandbox.\nevidence: results.json contains every real attempt; any mismatch fails. Visual measurement-only is not a PNG/visual-regression pass.\nexamples[2]:\n  node scripts/test-flakes.mjs --list\n  node scripts/test-flakes.mjs --scratch <evidence-directory> --case <id>`);
    else {
      const manifest = await inventory(config.manifest, config.case, true);
      if (config.list) list(manifest);
      else {
        const { directory, snapshots, snapshot } = await prepare(manifest, config.scratch, false);
        const report = { kind: "five-consecutive-passes", snapshot, repetitions: 5, cases: [] };
        const batches = Array.from({ length: 5 }, () => new Map());
        for (const entry of manifest.cases) {
          const attempts = [];
          const record = { id: entry.id, kind: entry.kind ?? "regression", test: entry.name, file: entry.file, attempts, ok: false };
          report.cases.push(record);
          for (let iteration = 1; iteration <= 5; iteration++) {
            attempts.push({ iteration, ...await runCase(entry, snapshots.get("fixed"), directory, `${entry.id}-${iteration}`, false, batches[iteration - 1]) });
            record.ok = attempts.length === 5 && attempts.every(attempt => attempt.ok);
            await save(directory, report);
          }
        }
        const ok = report.cases.every(entry => entry.ok);
        console.log(`result: ${ok ? "pass" : "fail"}\ncases: ${report.cases.length}\nrepetitions: 5\nevidence: ${JSON.stringify(path.join(directory, "results.json"))}`);
        if (!ok) process.exitCode = 1;
      }
    }
  } catch (error) { console.log(`error: ${JSON.stringify(error.message)}\nhelp: ${JSON.stringify(usage)}`); process.exitCode = 2; }
}
