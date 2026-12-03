// A bundle copies the page's pictures. A picture file named with a literal `%` is a valid link that
// is not a percent escape; it must travel with the bundle instead of failing the whole export.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { exportGlassNote } from "../electron/glass-export.mjs";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("a bundle carries a picture whose name holds a literal percent sign", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-percent-link-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  const other = Buffer.concat([png, Buffer.from("second")]);
  await writeFile(path.join(vault, "growth-100%.png"), png);
  await writeFile(path.join(vault, "my pic.png"), other);
  await writeFile(path.join(vault, "map.md"), "# Map\n\n![growth](growth-100%.png)\n\n![escaped](my%20pic.png)\n\nText.\n");
  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open();
  try { await service.request({ action: "add", note: "map.md", text: "steep slope" }); }
  finally { await service.close(); }

  const exported = await exportGlassNote({ root: vault, note: "map.md", mode: "bundle", out: path.join(root, "out"), appData: data });
  const carried = name => exported.files.find(file => path.basename(file) === name);
  assert.ok(carried("growth-100%.png"), `the literal-percent picture is in the bundle (${exported.files.map(file => path.basename(file)).join(", ")})`);
  assert.deepEqual(await readFile(carried("growth-100%.png")), png);
  assert.ok(carried("my pic.png"), "a percent-escaped link still resolves to its file");
  assert.deepEqual(await readFile(carried("my pic.png")), other);
});
