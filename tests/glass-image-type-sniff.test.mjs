import assert from "node:assert/strict";
import { test } from "node:test";
import { imageTypeOf } from "../shared/glass-images.mjs";

// ISO-BMFF: a 4-byte box size, "ftyp", the 4-byte major brand, a 4-byte minor version, then compatible brands.
function ftyp(major, compatible = []) {
  const size = 16 + 4 * compatible.length;
  return Buffer.concat([Buffer.from([0, 0, 0, size]), Buffer.from(`ftyp${major}`, "latin1"), Buffer.alloc(4), Buffer.from(compatible.join(""), "latin1"),
    Buffer.alloc(32)]);
}
// RIFF: "RIFF", a 4-byte little-endian size, then the 4-byte form type.
const riff = form => Buffer.concat([Buffer.from("RIFF", "latin1"), Buffer.from([0x24, 0, 0, 0]), Buffer.from(form, "latin1"), Buffer.alloc(16)]);

test("an HEIC or AVIF file is recognised whatever the length of its ftyp box", () => {
  assert.equal(imageTypeOf(ftyp("heic", ["mif1", "heic"])), "heic", "0x18: the box older phones write");
  assert.equal(imageTypeOf(ftyp("heic", ["mif1", "heic", "miaf"])), "heic", "0x1c");
  assert.equal(imageTypeOf(ftyp("heic", ["mif1", "MiHE", "MiPr", "miaf", "MiHB", "heic"])), "heic", "0x28");
  assert.equal(imageTypeOf(ftyp("avif", ["avif", "mif1", "miaf"])), "avif", "0x1c");
  assert.equal(imageTypeOf(ftyp("avif", ["avif", "mif1", "miaf", "MA1B"])), "avif", "0x20");
  assert.equal(imageTypeOf(ftyp("avis", ["avis", "msf1", "miaf"])), "avif", "an animated AVIF sequence");
});

test("the major brand decides, not the box size", () => {
  assert.equal(imageTypeOf(ftyp("heix", ["mif1", "heix", "miaf"])), "heic");
  assert.equal(imageTypeOf(ftyp("mif1", ["mif1", "heic"])), "heic");
  assert.equal(imageTypeOf(ftyp("msf1", ["msf1", "hevc", "miaf"])), "heic");
  assert.equal(imageTypeOf(ftyp("isom", ["isom", "mp42"])), null, "an MP4 video is not a picture");
  assert.equal(imageTypeOf(ftyp("qt  ", ["qt  "])), null, "a QuickTime movie is not a picture");
});

test("the same answer comes from a Uint8Array, an ArrayBuffer and a hex string", () => {
  const bytes = ftyp("avif", ["avif", "mif1", "miaf"]);
  assert.equal(imageTypeOf(new Uint8Array(bytes)), "avif");
  assert.equal(imageTypeOf(new Uint8Array(bytes).buffer), "avif");
  assert.equal(imageTypeOf(bytes.toString("hex").toUpperCase()), "avif");
});

test("only a RIFF file whose form type is WEBP is a WebP picture", () => {
  assert.equal(imageTypeOf(riff("WEBP")), "webp");
  assert.equal(imageTypeOf(riff("WAVE")), null, "a WAV recording is not a picture");
  assert.equal(imageTypeOf(riff("AVI ")), null, "an AVI video is not a picture");
  assert.equal(imageTypeOf(Buffer.from("RIFF", "latin1")), null, "a truncated RIFF header names no form type");
});

test("sniffing reads the header, never the whole picture", () => {
  let visited = 0;
  class Counted extends Uint8Array {
    *[Symbol.iterator]() { for (let index = 0; index < this.length; index += 1) { visited += 1; yield this[index]; } }
  }
  const picture = new Counted(4 * 1024 * 1024);
  picture.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(imageTypeOf(picture), "png");
  assert.ok(visited <= 64, `a 4 MB picture had ${visited} bytes read to learn its type`);
});
