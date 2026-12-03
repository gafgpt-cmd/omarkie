import assert from "node:assert/strict";
import { test } from "node:test";
import { searchCommons } from "../electron/image-search.mjs";

// A stand-in for the MediaWiki imageinfo API, which returns `thumburl` only for a request that carries
// `iiurlwidth` (or `iiurlheight`); a request without one gets the original's `url` alone.
function commons(calls) {
  return async address => {
    const url = new URL(String(address));
    calls.push(url);
    if (url.pathname === "/w/api.php") {
      const info = {
        url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Heart.jpg", width: 4_000, height: 3_000, size: 6_000_000,
        extmetadata: { ObjectName: { value: "Heart" }, Artist: { value: "A. Vesalius" }, LicenseShortName: { value: "CC BY 4.0" } },
      };
      const width = Number(url.searchParams.get("iiurlwidth"));
      if (Number.isInteger(width) && width > 0) info.thumburl = `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Heart.jpg/${width}px-Heart.jpg`;
      return Response.json({ query: { pages: [{ title: "File:Heart.jpg", imageinfo: [info] }] } });
    }
    if (url.pathname.includes("/thumb/")) return new Response(Buffer.alloc(40_000, 7), { headers: { "content-type": "image/jpeg" } });
    return new Response(Buffer.alloc(16, 7), { headers: { "content-type": "image/jpeg", "content-length": "6000000" } });
  };
}

test("a Commons search asks for a thumbnail and previews it, never the multi-megabyte original", async () => {
  const calls = [];
  const [row] = await searchCommons("heart", { fetchImpl: commons(calls) });
  assert.equal(calls.length, 2, "one search call and one preview call");
  assert.match(calls[1].pathname, /\/thumb\//, "the preview is the scaled file");
  assert.deepEqual(row.preview, { base64: Buffer.alloc(40_000, 7).toString("base64"), mime: "image/jpeg" });
  assert.equal(row.downloadUrl, "https://upload.wikimedia.org/wikipedia/commons/a/ab/Heart.jpg", "the original stays the file to apply");
  assert.deepEqual([row.width, row.height], [4_000, 3_000], "the reported size is the original's");
});
