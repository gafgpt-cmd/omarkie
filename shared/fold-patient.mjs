import { createMarkdown } from "./markdown.mjs";

const headings = {
  overview: "about|diagnosis|what happened|what you need to know|diagnóstico|qué ha pasado|qué debe saber|diagnòstic|què cal saber|diagnostic|ce trebuie să știți|诊断|您需要了解的情况",
  expect: "recovery|what to expect|recuperación|qué esperar|recuperació|què podeu esperar|recuperare|la ce să vă așteptați|恢复|恢复期间会怎样",
  care: "plan|home care|care at home|cuidados en casa|cures a casa|îngrijire la domiciliu|居家护理",
  medicines: "medications|medicines|prescribed medication|medicación|medicamentos|medicació|medicaments|medicamente|medicație|用药|药物",
  warning: "red flags|warning signs|return precautions|when to get help|señales de alarma|cuándo pedir ayuda|senyals d’alarma|quan cal demanar ajuda|semne de alarmă|când să cereți ajutor|警示信号|何时求助",
  followup: "contact|follow-up|follow up|contact and follow-up|contacto|seguimiento|contacto y seguimiento|contacte|seguiment|contacte i seguiment|contact și control|control|联系方式|复诊|联系方式和复诊",
};
const sections = new Map(Object.entries(headings).flatMap(([key, labels]) => labels.split("|").map(label => [label, key])));
const sectionOf = name => sections.get(name?.normalize("NFC").toLowerCase().trim().replace(/[:：?？]+$/u, "").trimEnd().replaceAll("'", "’"));
const parser = createMarkdown({ html: false, linkify: false });
const MAX_DRAFT = 4000;
const MAX_BLOCKS = 48;
const wording = {
  "prior to": "before", "subsequent to": "after", utilize: "use",
  "con anterioridad a": "antes de", "con posterioridad a": "después de", utilizar: "usar",
};
const jargon = /(?<![\p{L}\p{N}_/])(?:prior to|subsequent to|utilize|con anterioridad a|con posterioridad a|utilizar)(?![\p{L}\p{N}_/])/giu;
const simplify = text => text.replace(jargon, term => {
  const replacement = wording[term.toLowerCase()];
  return term[0] === term[0].toLowerCase() ? replacement : replacement[0].toUpperCase() + replacement.slice(1);
});
const privateField = /^[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+)?(?:\*\*|__)?(?:patient(?: name| id)?|name|dob|date of birth|mrn|paciente|nombre|dni|nom|nume|data nașterii|患者|姓名|出生日期)(?:\*\*|__)?[ \t]*[:：]/imu;

function plain(markdown) {
  const tokens = parser.parseInline(markdown, {})[0].children;
  let text = "";
  for (const token of tokens) {
    switch (token.type) {
      case "text": case "text_special": text += simplify(token.content); break;
      case "code_inline": text += token.content; break;
      case "softbreak": case "hardbreak": text += "\n"; break;
      // Keep emphasis as words; only reviewed text, never media, links, or mathematical markup.
      case "em_open": case "em_close": case "strong_open": case "strong_close": case "mark_open": case "mark_close": break;
      default: return "";
    }
  }
  return text.trim().replace(/^([ \t]*)[-+*] +/gm, "$1• ");
}

export function patientDraft(units) {
  const groups = { overview: [], expect: [], care: [], medicines: [], warning: [], followup: [] };
  let left = MAX_DRAFT, blocks = MAX_BLOCKS;
  for (const unit of units) {
    if (!blocks || left <= 0) break;
    if (unit.kind !== "paragraph" && unit.kind !== "list") continue;
    let key = sectionOf(unit.headings.at(-1)), raw = unit.markdown;
    if (raw.length > left || /<\/?[a-z][\w:-]*(?:\s|[/>])|^\s*\[\^[^\]]+\]:/imu.test(raw) || privateField.test(raw)) continue;
    if (unit.kind === "list" && /\n(?: {2,}|\t)\S/u.test(raw)) continue;
    // Explicit one-line fields work in notes that use labels rather than Markdown headings.
    const inline = raw.match(/^\s*(?:\*\*|__)?([^*_\r\n:：]{1,48})(?:\*\*|__)?[:：](?:\*\*|__)?[ \t]*(\S[^\r\n]*)$/u);
    const field = inline && sectionOf(inline[1]);
    if (field) { key = field; raw = inline[2]; }
    if (!key) continue;
    blocks--;
    const text = plain(raw);
    if (text && text.length <= left) { groups[key].push(text); left -= text.length + 2; }
  }
  return Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.join("\n\n")]));
}

export function patientHandoutHtml(language, title, sections) {
  const escape = parser.utils.escapeHtml;
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"><title>${escape(title)}</title>
<style>
@page{size:A4;margin:17mm}body{margin:0;color:#191919;font:12pt/1.5 system-ui,sans-serif}main{max-width:68ch;margin:2rem auto;padding:0 1rem}h1{font-size:23pt;line-height:1.15;margin:0 0 1.15em}h2{font-size:14pt;margin:1.1em 0 .2em;break-after:avoid}p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;orphans:3;widows:3}.warning{border-inline-start:3px solid;padding-inline-start:.7em;font-weight:600}@media print{main{margin:0;padding:0;max-width:none}}
</style></head><body><main><h1>${escape(title)}</h1>${sections.map(({ key, label, text }) => `<section${key === "warning" ? ' class="warning"' : ""}><h2>${escape(label)}</h2><p>${escape(text)}</p></section>`).join("")}</main></body></html>`;
}
