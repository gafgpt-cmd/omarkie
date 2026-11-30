// A long screenshot (1080 x 14000) is an ordinary picture. At the default width its box would be
// taller than the tallest image box (4000), which must not make the import fail.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import zlib from "node:zlib";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

// A real one-bit greyscale PNG of the given size.
function png(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 1;
  const rows = Buffer.alloc(height * (1 + Math.ceil(width / 8)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

test("a long screenshot is added as an image magnet", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-long-screenshot-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(vault, "map.md"), "# Map\n\nText.\n");
  const picture = png(1080, 14000);
  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open();
  try {
    const added = await service.request({ action: "add", note: "map.md", magnet: "m-long", kind: "image",
      fields: { anchor: { landmarks: [{ kind: "block", block: "Text.", headings: [] }] } },
      image: { base64: picture.toString("base64"), name: "long screenshot.png" } });
    const fields = added.magnet.fields;
    assert.equal(fields.kind, "image");
    assert.equal(fields.w, 320, "the default width");
    assert.ok(fields.h >= 40 && fields.h <= 4000, `the box height stays inside the image limits (${fields.h})`);
    const listed = (await service.request({ action: "list", note: "map.md" })).magnets.map(magnet => magnet.id);
    assert.deepEqual(listed, ["m-long"]);
    const stored = await service.request({ action: "asset", note: "map.md", magnet: "m-long" });
    assert.deepEqual(Buffer.from(stored.base64, "base64"), picture, "the original is stored whole");
  } finally { await service.close(); }
});
