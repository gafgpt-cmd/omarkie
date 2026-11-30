import assert from "node:assert/strict";
import { test } from "node:test";
import { commonsLicence, searchCommons } from "../electron/image-search.mjs";
import { attributionText } from "../shared/element-swap.mjs";

// The fields Wikimedia Commons sends for a CC0 file: the short name is "CC0" and the machine code is "cc0".
function commonsPage(extmetadata) {
  return { query: { pages: [{
    title: "File:Heart.png", descriptionurl: "https://commons.wikimedia.org/wiki/File:Heart.png",
    imageinfo: [{ url: "https://upload.wikimedia.org/heart.png", width: 1_200, height: 800, size: 4_000,
      extmetadata: { ObjectName: { value: "Heart" }, Artist: { value: "A. Vesalius" }, ...extmetadata } }],
  }] } };
}
const search = async extmetadata => (await searchCommons("heart", {
  fetchImpl: async address => String(address).includes("/w/api.php") ? Response.json(commonsPage(extmetadata)) : new Response("", { status: 404 }),
}))[0];

test("a CC0 picture from Commons is credited as CC0, with no invented version", async () => {
  const row = await search({ LicenseShortName: { value: "CC0" }, License: { value: "cc0" }, LicenseUrl: { value: "http://creativecommons.org/publicdomain/zero/1.0/deed.en" } });
  assert.deepEqual(row.licence, { code: "cc0", version: null, url: "http://creativecommons.org/publicdomain/zero/1.0/deed.en", attribution: "A. Vesalius", required: false });
  assert.equal(attributionText(row, { accessed: "2026-01-02" }),
    '"Heart" by A. Vesalius, CC0, via Wikimedia Commons — https://commons.wikimedia.org/wiki/File:Heart.png (accessed 2026-01-02)');
});

test("only a number written after CC0 is its version", () => {
  assert.equal(commonsLicence("CC0 1.0", "cc0", "").version, "1.0");
  assert.equal(commonsLicence("", "cc0-1.0", "").version, "1.0");
  assert.equal(commonsLicence("CC0", "cc0", "").version, null);
});

test("a public-domain tag's years are not a licence version", () => {
  assert.equal(commonsLicence("Public domain", "pd", "").version, null);
  assert.equal(commonsLicence("PD-old-100", "pd-old-100", "").version, null);
  assert.equal(commonsLicence("PD-1923", "pd-1923", "").version, null);
});

test("Creative Commons attribution licences keep the version in their name", () => {
  assert.deepEqual(commonsLicence("CC BY-SA 4.0", "cc-by-sa-4.0", ""), { code: "by-sa", version: "4.0", url: null, required: true });
  assert.deepEqual(commonsLicence("CC BY 2.5", "cc-by-2.5", ""), { code: "by", version: "2.5", url: null, required: true });
});
