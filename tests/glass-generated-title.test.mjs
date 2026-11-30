import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { GlassService } from "../electron/glass-service.mjs";
import { createTranslator } from "../shared/i18n.mjs";

test("real image hooks localize generated titles while authored image and card titles remain literal", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-generated-title-"));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data"), services = [];
  const variables = ["OMARKIE_ENHANCE", "OMARKIE_IMAGEGEN"];
  const previous = variables.map(name => process.env[name]);
  t.after(async () => {
    for (const service of services) await service.close();
    for (const [index, name] of variables.entries()) {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    }
    await rm(home, { recursive: true, force: true });
  });
  await mkdir(root); await mkdir(appData);
  const file = path.join(root, "note.md"), picture = path.join(root, "AI card.png");
  await writeFile(file, "# Note\n\n![AI card](<AI card.png>)\n");
  await sharp({ create: { width: 240, height: 240, channels: 3, background: "#8ab3d7" } }).png().toFile(picture);
  // A real local image hook copies a valid PNG through the normal subprocess/output-file protocol.
  const command = JSON.stringify([process.execPath, "-e", "require('node:fs').copyFileSync(process.argv[1], process.argv[3]);", picture]);
  for (const name of variables) process.env[name] = command;
  const service = await new GlassService({ root, appData, device: "title-device", language: "es" }).open();
  services.push(service);
  const element = { kind: "image", markdown: "![AI card](<AI card.png>)", text: "AI card" };
  const enhanced = await service.swapHookCandidate("enhance", element, file, "", { enhance: true });
  assert.equal(enhanced.warning, null);
  assert.equal(enhanced.candidate.title, "AI card con más nitidez", "the authored basename remains a literal interpolation parameter");
  const generated = await service.swapHookCandidate("generate", element, file, "diagram", { generate: true });
  assert.equal(generated.warning, null);
  assert.equal(generated.candidate.title, "Imagen generada");
  const current = await service.swapCurrent(element, file, "note.md");
  assert.equal(current.title, "AI card.png", "an authored current-image title is not translated by equality");
  const candidates = await service.swapVaultCandidates("AI card", file, "note.md");
  assert.equal(candidates.find(candidate => candidate.vaultPath === "AI card.png").title, "AI card.png");
  await service.request({ action: "add", note: "note.md", magnet: "authored", fields: {
    kind: "card", card: "ai", title: "AI card", question: "Original question", answer: "Original answer",
    anchor: { version: 2, landmarks: [{ kind: "block", block: element.markdown, headings: ["Note"] }] },
  } });
  assert.equal((await service.request({ action: "list", note: "note.md" })).magnets[0].fields.title, "AI card");
  const injected = await new GlassService({ root, appData, device: "title-device", language: "en", t: createTranslator("es") }).open();
  services.push(injected);
  assert.equal((await injected.swapHookCandidate("generate", element, file, "diagram", { generate: true })).candidate.title, "Imagen generada",
    "the main process's injected current translator takes precedence over the headless default");
});
