#!/usr/bin/env node
// `npm run verify`: every step of the `verify:steps` chain runs to the end, even after a failure;
// the run exits non-zero once, with every failing step and its first error, so one run shows everything.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts;

// `npm run x` / `npm test` steps expand into their own chains; anything else is one step.
function steps(name, trail = []) {
  if (trail.includes(name)) throw new Error(`script cycle: ${[...trail, name].join(" -> ")}`);
  const body = scripts[name];
  if (body === undefined) throw new Error(`no npm script "${name}"`);
  return body.split("&&").map(part => part.trim()).flatMap(part => {
    const nested = part.match(/^npm (?:run )?([\w:.-]+)$/);
    return nested ? steps(nested[1], [...trail, name]) : [part];
  });
}

function run(command) {
  return new Promise(resolve => {
    const child = spawn(command, {
      cwd: root, shell: true, stdio: ["inherit", "pipe", "pipe"],
      env: { ...process.env, PATH: `${path.join(root, "node_modules", ".bin")}${path.delimiter}${process.env.PATH}` },
    });
    const notes = [];
    let pending = "";
    const scan = (chunk, out) => {
      out.write(chunk);
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      for (const line of lines) {
        // node --test top-level failures, or a desktop suite's first error and where it was thrown.
        if (/^not ok \d+ - /.test(line) || (/^(\w*Error\b|FAIL:|DRIFT )/.test(line.trim()) && notes.length < 3)
          || (/\btests\/[\w.-]+\.mjs:\d+/.test(line) && !notes.some(note => /\btests\/[\w.-]+\.mjs:\d+/.test(note)))) notes.push(line.trim());
      }
    };
    child.stdout.on("data", chunk => scan(chunk.toString(), process.stdout));
    child.stderr.on("data", chunk => scan(chunk.toString(), process.stderr));
    child.on("close", (code, signal) => resolve({ code: code ?? 1, signal, notes }));
  });
}

const list = steps("verify:steps"), failed = [];
for (const [index, command] of list.entries()) {
  console.log(`\n=== verify ${index + 1}/${list.length}: ${command}`);
  const result = await run(command);
  if (result.code !== 0) failed.push({ command, ...result });
}
if (!failed.length) {
  console.log(`\nVERIFY PASS: ${list.length}/${list.length} steps`);
} else {
  console.error(`\nVERIFY FAIL: ${failed.length} of ${list.length} steps failed`);
  for (const { command, code, signal, notes } of failed) {
    console.error(`- ${command} (${signal ?? `exit ${code}`})`);
    for (const note of notes) console.error(`    ${note.slice(0, 300)}`);
  }
  process.exitCode = 1;
}
