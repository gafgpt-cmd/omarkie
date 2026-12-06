// Record captain eye approvals: binds each approved reference PNG to the capture epoch, seed and runtime hash.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encode } from "@toon-format/toon";

const baselines = fileURLToPath(new URL("../tests/visual-baselines/", import.meta.url));
const usage = "node scripts/visual-approve.mjs <variant>/<flow>-<view>.png ... | --revoke <reference> ...";
const args = process.argv.slice(2);
try {
  if (!args.length || args.includes("--help")) {
    console.log(encode({ usage, purpose: "Write captain-approved references into tests/visual-baselines/approval.json" }));
  } else {
    const revoke = args[0] === "--revoke", references = revoke ? args.slice(1) : args;
    const approvalFile = `${baselines}approval.json`;
    const approval = JSON.parse(readFileSync(approvalFile, "utf8"));
    const capture = JSON.parse(readFileSync(`${baselines}capture.json`, "utf8"));
    assert.ok(Number.isSafeInteger(capture.epoch) && /^[a-f0-9]{64}$/.test(capture.seed) && /^[a-f0-9]{64}$/.test(capture.runtimeHash), "capture.json lacks epoch, seed or runtime hash");
    for (const reference of references) {
      const match = /^([a-z0-9-]+)\/([a-z0-9-]+\.png)$/.exec(reference);
      assert.ok(match, `Invalid reference ${reference}`);
      assert.ok(Object.entries(approval.views).some(([flow, views]) => views.some(view => match[2] === `${flow}-${view}.png`)), `Unlisted view ${reference}`);
      if (revoke) delete approval.approved[reference];
      else approval.approved[reference] = { sha256: createHash("sha256").update(readFileSync(`${baselines}${reference}`)).digest("hex"),
        epoch: capture.epoch, seed: capture.seed, runtimeHash: capture.runtimeHash };
    }
    approval.approved = Object.fromEntries(Object.entries(approval.approved).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(approvalFile, JSON.stringify(approval, null, 2) + "\n", "utf8");
    console.log(encode({ approved: Object.keys(approval.approved).length, changed: references.length, mode: revoke ? "revoke" : "approve" }));
  }
} catch (error) {
  console.error(encode({ error: error.message, help: usage }));
  process.exitCode = 1;
}
