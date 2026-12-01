// D4: Local mastery map (sections x FSRS stability, no LLM) + 7/30/90-day retention stats.

const DAY_MS = 86_400_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const norm = text => String(text ?? "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^\p{L}\p{N}\s]+/gu, " ").trim();
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const STOPWORDS_2 = new Set([
  "of", "de", "en", "in", "to", "el", "la", "un", "si", "pe",
  "cu", "al", "at", "by", "on", "or", "an", "as", "is", "no",
  "es", "lo", "su", "se", "ya", "ni", "et", "om", "hi", "ho",
]);

function headingTokens(text) {
  const clean = norm(text);
  if (!clean) return { cjk: [], words: [] };
  const cjk = [...new Set(clean.match(CJK_RE) ?? [])];
  const words = [...new Set(clean.replace(CJK_RE, " ").split(/\s+/).filter(w => w.length >= 2 && !STOPWORDS_2.has(w)))];
  return { cjk, words };
}

export function selectMasteryNote(sectionsByNote, current) {
  if (!(sectionsByNote instanceof Map)) return null;
  if (current) {
    const mine = sectionsByNote.get(current);
    if (Array.isArray(mine) && mine.length > 0) return current;
  }
  for (const [note, sections] of sectionsByNote.entries()) {
    if (Array.isArray(sections) && sections.length > 0) return note;
  }
  return null;
}

export function retentionStats(reviews, now = Date.now()) {
  const real = (Array.isArray(reviews) ? reviews : []).filter(r => r && !r.preview && Number.isFinite(Date.parse(r.at)));
  const windows = [7, 30, 90].map(days => {
    const cutoff = now - days * DAY_MS;
    let total = 0, passed = 0;
    for (const r of real) {
      const at = Date.parse(r.at);
      if (at >= cutoff && at <= now + 60_000) {
        total += 1;
        if (r.rating !== "again") passed += 1;
      }
    }
    return { days, total, passed, rate: total > 0 ? Math.round((passed / total) * 100) : null };
  });

  // Consecutive days with at least one real review ending today or yesterday (UTC day boundary).
  const activeDays = new Set(real.map(r => dayKey(Date.parse(r.at))));
  let streakDays = 0;
  let cursor = now;
  if (!activeDays.has(dayKey(cursor))) cursor -= DAY_MS;
  while (activeDays.has(dayKey(cursor))) {
    streakDays += 1;
    cursor -= DAY_MS;
  }

  return { windows, streakDays };
}

function classify(cards) {
  const reviewed = cards.filter(c => c.reps > 0);
  if (!reviewed.length) return { state: "unseen", stability: 0 };
  const stabilities = reviewed.map(c => c.stability).sort((a, b) => a - b);
  const mid = Math.floor(stabilities.length / 2);
  const median = stabilities.length % 2 === 1
    ? stabilities[mid]
    : (stabilities[mid - 1] + stabilities[mid]) / 2;
  const recentLapse = reviewed.some(c => c.lastRating === "again");
  const state = recentLapse || median < 3 ? "weak" : median < 14 ? "shaky" : "solid";
  return { state, stability: Number(median.toFixed(1)) };
}

export function noteMasteryMap(sections, cards, now = Date.now()) {
  const list = Array.isArray(sections) ? sections : [];
  const pool = Array.isArray(cards) ? cards : [];
  const buckets = new Map(list.map(section => [section.key, []]));

  // Match each card to the most specific heading section via CJK substrings or whole-word tokens.
  const tokensBySection = list.map(section => ({
    key: section.key,
    ...headingTokens(section.text),
  }));

  for (const card of pool) {
    const hay = norm(`${card.front} ${card.back ?? ""}`);
    const hayWords = new Set(hay.replace(CJK_RE, " ").split(/\s+/).filter(Boolean));
    let bestKey = null, bestScore = 0;
    for (const sec of tokensBySection) {
      if (!sec.words.length && !sec.cjk.length) continue;
      let score = 0;
      for (const w of sec.words) if (hayWords.has(w)) score += 1;
      for (const c of sec.cjk) if (hay.includes(c)) score += 1;
      if (score > bestScore) { bestScore = score; bestKey = sec.key; }
    }
    if (bestKey && buckets.has(bestKey)) buckets.get(bestKey).push(card);
  }

  const summary = { solid: 0, shaky: 0, weak: 0, unseen: 0 };
  const rows = list.map(section => {
    const mine = buckets.get(section.key) ?? [];
    const { state, stability } = classify(mine);
    summary[state] += 1;
    return {
      key: section.key,
      text: section.text,
      level: section.level ?? 2,
      state,
      stability,
      cards: mine.length,
      due: mine.filter(c => c.due <= now).length,
      lapses: mine.reduce((sum, c) => sum + c.lapses, 0),
    };
  });

  return { sections: rows, summary };
}
