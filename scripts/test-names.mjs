// Sends its parent process the names a test file registers with node:test, those built at run time included. No test runs.
import { registerHooks } from "node:module";
import * as real from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

const names = [], suites = [];
const nothing = () => {};
const recorder = record => Object.assign((...args) => record(args), { skip: nothing, todo: nothing, only: (...args) => record(args) });
const bodyOf = args => args.find(value => typeof value === "function");
// The proof refuses a skipped or todo case, so neither counts as a test it can run.
const runs = args => !args.some(value => value && typeof value === "object" && (value.skip || value.todo));
const test = recorder(args => {
  if (runs(args)) names.push(typeof args[0] === "string" ? args[0] : bodyOf(args)?.name);
  return Promise.resolve();
});
const suite = recorder(args => { if (runs(args)) suites.push(bodyOf(args)?.({})); });
const hooks = { before: nothing, after: nothing, beforeEach: nothing, afterEach: nothing };
Object.assign(test, { test, it: test, suite, describe: suite, mock: real.mock, ...hooks });
globalThis.omarkieTestNames = { ...real, test, it: test, suite, describe: suite, ...hooks, default: test };

const source = `const api = globalThis.omarkieTestNames;\nexport default api.default;\nexport const { ${Object.keys(real).filter(name => name !== "default").join(", ")} } = api;\n`;
registerHooks({
  resolve: (specifier, context, next) => specifier === "node:test" ? { url: "omarkie:test-names", shortCircuit: true } : next(specifier, context),
  load: (url, context, next) => url === "omarkie:test-names" ? { format: "module", source, shortCircuit: true } : next(url, context),
});

await import(pathToFileURL(path.resolve(process.argv[2])));
for (const body of suites) await body;
// The file's own cleanup hooks never run, so a server or timer it opened would keep this process alive.
process.send(names, () => process.exit(0));
