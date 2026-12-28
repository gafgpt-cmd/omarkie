import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import sharp from "sharp";
import { closeElectron, withoutPrograms } from "./desktop-window.mjs";
import { fold, launch, learning, openFold, resize, slider } from "./fold-desktop.mjs";
import { tesseractStandIn } from "./tesseract-stand-in.mjs";

// Intent, from the feature request: in Memory fold a person writes the answer with the pen, the strokes become text they can
// correct, and that text goes through the same check as a typed answer. A Tesseract on PATH is enough for that; with none, or
// one without the app's language, it says so.
const exact = name => ({ name, exact: true });
const evidence = process.env.OMARKIE_QA_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const shot = async (page, name) => { if (evidence) await page.screenshot({ path: path.join(evidence, `${name}.png`) }); };
const notes = {
  en: { source: `# Lock

## Gate

Open the upstream gate first. Wait 5 min before opening the downstream gate.

## Pump

Inspect the pump casing before starting the motor. Record the reading on the maintenance sheet. If the impeller rattles, shut down the pump. Check the bolts and the intake for debris before restarting the motor. The maintenance team keeps the replacement parts beside the service bench in the equipment room. Pass the log to the next operator and explain any changes you made during the shift.
`, answer: "Wait 5 min before opening the downstream gate." },
  es: { source: `# Esclusa

## Compuerta

Abre primero la compuerta de arriba. Espera 5 min antes de abrir la compuerta de abajo.

## Bomba

Inspecciona la carcasa de la bomba antes de arrancar el motor. Anota la lectura en la hoja de mantenimiento. Si el rodete vibra, para la bomba. Revisa los pernos y retira los residuos de la toma antes de volver a arrancar el motor. El equipo guarda los repuestos junto al banco del taller. Entrega el registro al siguiente operario y explícale los cambios que hayas hecho durante el turno.
` },
};

async function memoryFold(page, t) {
  const memory = fold(page, t).getByRole("button", exact(t("Memory fold")));
  await memory.press("Enter");
  const dialog = page.getByRole("dialog", exact(t("Memory fold")));
  await expect(dialog.getByRole("textbox", exact(t("Your answer")))).toBeFocused();
  return dialog;
}
async function opened(language, prepare) {
  const launched = await launch(language, { "Lock.md": notes[language].source }, { prepare });
  await launched.page.emulateMedia({ reducedMotion: "reduce" });
  await learning(launched.page, launched.t);
  await openFold(launched.page, launched.t);
  await slider(launched.page, launched.t).press("5");
  return launched;
}

const path0 = process.env.PATH;
delete process.env.OMARKIE_OCR;
// This Tesseract keeps the picture it was given and prints what reply.txt holds.
let reply, seen;
const { app, page, errors, t, folder } = await opened("en", async home => {
  reply = path.join(home, "reply.txt"); seen = path.join(home, "seen.png");
  await tesseractStandIn(path.join(home, "bin"), ["eng", "osd"], `cp "$1" "${seen}"\ncat "${reply}"`);
  await writeFile(reply, "");
  process.env.PATH = [path.join(home, "bin"), path0].join(path.delimiter);
});
try {
  const cdp = await page.context().newCDPSession(page);
  let dialog = await memoryFold(page, t);
  const box = () => dialog.getByRole("textbox", exact(t("Your answer")));
  const pad = () => dialog.getByRole("img", exact(t("Writing area")));
  const strokes = () => pad().locator("path");
  const toText = () => dialog.getByRole("button", exact(t("Turn into text")));
  // Places are fractions of the pad, so the picture can be read back at the same places.
  async function pen(points) {
    const area = await pad().boundingBox();
    const at = ([x, y]) => ({ x: area.x + x * area.width, y: area.y + y * area.height, pointerType: "pen", button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(points[0]), buttons: 1, force: 0.5 });
    for (const point of points.slice(1)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(point), buttons: 1, force: 0.5 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(points.at(-1)), buttons: 0 });
  }
  const line = Array.from({ length: 13 }, (_, step) => [0.2 + step * 0.025, 0.5]);
  const slash = Array.from({ length: 9 }, (_, step) => [0.6 + step * 0.01, 0.2 + step * 0.05]);

  await shot(page, "closed");
  const penButton = dialog.getByRole("button", { name: t("Write your answer by hand"), exact: true });
  await expect(penButton).not.toHaveAttribute("aria-disabled", "true");
  await penButton.click();
  await expect(toText()).toBeDisabled();
  await pen(line);
  await pen(slash);
  await expect(strokes()).toHaveCount(2);
  await dialog.getByRole("button", exact(t("Undo"))).click();
  await expect(strokes()).toHaveCount(1);
  await pen(slash);
  await expect(strokes()).toHaveCount(2);
  await shot(page, "ink");

  // A reading that finds nothing keeps the ink, and so does closing the dialog.
  await toText().click();
  await expect(dialog.getByRole("alert")).toHaveText(t("No words were found in your writing. Write larger, or type your answer."));
  await expect(strokes()).toHaveCount(2);
  const picture = sharp(seen), { width, height } = await picture.metadata();
  const { data, info } = await picture.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const shade = ([x, y]) => data[(Math.round(y * height) * width + Math.round(x * width)) * info.channels];
  assert.equal(shade(line[6]), 0, "the middle of the pen line is black");
  assert.equal(shade(slash[4]), 0, "both strokes are in the picture");
  assert.equal(shade([0.9, 0.9]), 255, "the page behind the ink is white");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  dialog = await memoryFold(page, t);
  await expect(strokes()).toHaveCount(2);

  // Writing that was never read is not left out of a check in silence.
  await box().fill("Wait");
  await box().press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(t("Turn your writing into text or clear it before checking."));
  await expect(dialog.locator(".fold-recall-grade")).toHaveCount(0);
  await box().fill("");

  // The reading lands in the answer box, is corrected there, and is graded like typed text.
  await writeFile(reply, "Wait 50 min before opening\nthe downstream gate.\n");
  await toText().click();
  await expect(box()).toHaveValue("Wait 50 min before opening the downstream gate.");
  await expect(box()).toBeFocused();
  await expect(strokes()).toHaveCount(0);
  await shot(page, "text");
  await box().fill(notes.en.answer);
  await box().press("Enter");
  await expect(dialog.locator(".fold-recall-grade")).toHaveAttribute("data-grade", "pass");
  await expect(pad()).toHaveCount(0);
  assert.equal(await readFile(path.join(folder, "Lock.md"), "utf8"), notes.en.source);
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

const without = [
  ["no-reader", async home => { process.env.PATH = (await withoutPrograms({ PATH: path0, OMARKIE_DATA_DIR: home }, ["tesseract"])).PATH; },
    "Para leer la tinta hace falta un programa de reconocimiento de texto y en este ordenador no hay ninguno configurado."],
  ["no-language", async home => {
    await tesseractStandIn(path.join(home, "bin"), ["eng", "osd"], "exit 1");
    process.env.PATH = [path.join(home, "bin"), path0].join(path.delimiter);
  }, "Tesseract está instalado en este ordenador, pero le faltan los datos de idioma de Español (spa). Instálalos para leer la tinta."],
];
for (const [name, prepare, sentence] of without) {
  const { app, page, errors, t } = await opened("es", prepare);
  try {
    const dialog = await memoryFold(page, t);
    const penButton = dialog.getByRole("button", exact(t("Write your answer by hand")));
    await expect(penButton).toHaveAttribute("aria-disabled", "true");
    await expect(penButton).toHaveAttribute("aria-description", sentence);
    await penButton.press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText(sentence);
    await expect(dialog.getByRole("img", exact(t("Writing area")))).toHaveCount(0);
    await shot(page, name);
    await resize(app, page, 720);
    await shot(page, `${name}-720`);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log("fold-ink-desktop: ok");
