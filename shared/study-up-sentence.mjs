// Study it up: what one sentence asks for. Plain word rules (English, Spanish, Catalan), no model:
// "only cards" keeps one family, "no videos" drops one, "for a kid" sets the level, "like last time" reuses the saved recipe.
const studyFamilies = ["cards", "highlights", "covers", "notes", "outline", "gaps", "stickers", "links", "videos", "pictures", "board"];
const words = {
  cards: /\b(?:cards?|flashcards?|questions?|quiz(?:zes)?|tarjetas?|fichas?|preguntas?|targetes?|preguntes?|fold|takeaways?)\b/iu,
  highlights: /\b(?:highlights?|resaltad[oa]s?|subrayad[oa]s?|ressaltats?)\b/iu,
  covers: /\b(?:covers?|cloze|tapad[oa]s?|ocult[oa]s?)\b/iu,
  notes: /\b(?:notes|stick(?:y|ies)|side notes?|notas?)\b/iu,
  outline: /\b(?:outline|esquema|index)\b/iu,
  gaps: /\b(?:gaps?|missing|lagunas?|huecos?|falta|llacunes?)\b/iu,
  stickers: /\b(?:stickers?|pegatinas?|adhesius?)\b/iu,
  links: /\b(?:links?|enlaces?|enllaços?)\b/iu,
  videos: /\b(?:videos?|vídeos?|youtube)\b/iu,
  pictures: /\b(?:pictures?|images?|photos?|imágenes?|imatges?|fotos?)\b/iu,
  board: /\b(?:board|canvas|pizarra|tablero|pissarra)\b/iu,
};
const levels = [["kid", /\b(?:kids?|child(?:ren)?|\d{1,2}[ -]year[ -]old|niñ[oa]s?|nen[sa]?)\b/iu],
  ["exam", /\b(?:exams?|boards|examen(?:es)?|oposici[oó]n|mir|eir|usmle)\b/iu], ["paper", /\b(?:paper|article|artículo)\b/iu]];
const familiesIn = text => studyFamilies.filter(family => words[family].test(text));

export function readStudySentence(sentence = "") {
  const text = String(sentence).slice(0, 500).toLowerCase();
  const again = /\b(?:like last time|same as (?:last|before)|como la (?:última|ultima) vez|com l'última vegada)\b/iu.test(text);
  const only = text.match(/\b(?:only|just|solo|sólo|solament|només)\b([^.;!?]*)/iu);
  const include = only ? familiesIn(only[1].split(/\b(?:no|without|sin|sense)\b/iu)[0]) : [];
  const exclude = [...text.matchAll(/\b(?:no|without|sin|sense|skip)\s+([^,.;!?]*)/giu)].flatMap(match => familiesIn(match[1]));
  return { include: include.length ? include : null, exclude: [...new Set(exclude)], level: levels.find(([, rule]) => rule.test(text))?.[0] ?? null, again };
}

export function keepsFamily(recipe, family) {
  if (recipe?.include && !recipe.include.includes(family)) return false;
  return !recipe?.exclude?.includes(family);
}

// Every piece type, local or from an agent, belongs to one family the sentence can keep or drop.
export function studyFamily(type) {
  if (type.startsWith("question-") || type === "takeaway" || type === "card") return "cards";
  return { highlight: "highlights", cover: "covers", sticky: "notes", traps: "notes", outline: "outline", gap: "gaps", sticker: "stickers", link: "links", video: "videos" }[type] ?? type;
}
