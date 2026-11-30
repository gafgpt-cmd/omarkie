import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSheetVerification, sheetNumberClaims } from "../shared/fold-verify.mjs";

const sheet = { oneLiner: { text: "Has 12 mg." }, caso: [], vs: [], numeros: [], flujo: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], cards: [], gaps: [] };
const reply = retrieved => ({ cells: [{ id: "lead", sources: [{ pmid: "987654321", title: "Synthetic study A", quote: "The sample has 12 mg.", retrieved }] }] });

test("a source retrieved today counts in every time zone, a date that has begun nowhere does not", t => {
  const claims = sheetNumberClaims(sheet);
  // 22:30 UTC on 1 June: already 2 June in Madrid (00:30) and Shanghai (06:30), where the agent stamps its local date.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-01T22:30:00Z") });
  for (const zone of ["Europe/Madrid", "Asia/Shanghai", "Pacific/Kiritimati", "America/Los_Angeles", "UTC"]) {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    assert.deepEqual(checkSheetVerification(reply(today), claims).map(cell => [cell.id, cell.supported]), [["lead", true]], `${zone} ${today}`);
  }
  assert.throws(() => checkSheetVerification(reply("2026-06-03"), claims), { code: "FOLD_REPLY_INVALID" });
  assert.throws(() => checkSheetVerification(reply("2027-06-01"), claims), { code: "FOLD_REPLY_INVALID" });
});
