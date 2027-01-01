// A study sheet must never turn a dose limit round, and must not blank or send back one the note gives ("0 invented facts";
// "no pasar de N" in docs/fold-eval.md). Every pair of these wordings is checked, so the bound is this table.
import test from "node:test";
import assert from "node:assert/strict";
import { checkLine } from "../shared/fold-check.mjs";

const WORDINGS = {
  "≤": ["≤ N", "máximo N", "como máximo N", "hasta N", "hasta un N", "no más de N", "no pasar de N", "sin pasar de N", "no superar N", "no exceder de N", "no dar más de N", "no se debe dar más de N", "nunca más de N", "evitar superar N", "prohibido superar N", "no excedir N", "dosis máxima de N", "no debe superar los N",
    "max N", "at most N", "up to N", "no more than N", "must not exceed N", "don't exceed N", "never exceed N", "never give more than N", "do not give more than N", "avoid exceeding N", "do not go over N", "should not be more than N", "never above N",
    "N como máximo", "N at most", "N (máximo)", "N (max)", "N o menos", "N or less", "no més de N", "fins a N"],
  "≥": ["≥ N", "mínimo N", "como mínimo N", "al menos N", "al menos un N", "no menos de N", "no bajar de N", "minimum N", "at least N", "no less than N", "do not go below N", "never below N", "N o más", "N or more", "N (mínimo)", "almenys N"],
  "<": ["< N", "menos de N", "menor de N", "inferior a N", "por debajo de N", "less than N", "below N", "under N", "fewer than N", "menys de N"],
  ">": ["> N", "más de N", "mayor de N", "superior a N", "por encima de N", "pasa de N", "supera los N", "more than N", "above N", "over N", "exceeds N", "més de N"],
};
const VALUES = ["40 mg", "70 %", "1.500 €"];
// Notes often set the number in bold ("más de **48 horas**").
const MARKS = ["", "**"];

test("a line gives a limit only on the note's side of its number, and a limit the note gives is never refused (ES + EN + CA)", () => {
  for (const [side, lines] of Object.entries(WORDINGS)) for (const [noteSide, notes] of Object.entries(WORDINGS)) for (const value of VALUES) for (const mark of MARKS) {
    for (const wording of lines) for (const noteWording of notes) {
      const line = wording.replace("N", value), note = noteWording.replace("N", `${mark}${value}${mark}`), read = checkLine(line, [{ elementId: "a", quote: note }]);
      const kept = read.text === line && read.retryTokens.length === 0;
      // Stops at the first wrong pair: a mutation run breaks the check thousands of times, and one pair is enough to see it.
      if (kept !== (side === noteSide)) assert.fail(`${kept ? "kept" : "refused"}: ${line} | ${note}`);
    }
  }
});
