// D4: Local mastery map (sections x FSRS stability, no LLM) + 7/30/90-day retention stats.

const DAY_MS = 86_400_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const norm = text => String(text ?? "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^\p{L}\p{N}\s]+/gu, " ").trim();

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
  const lapses = reviewed.reduce((sum, c) => sum + c.lapses, 0);
  const state = lapses > 0 || median < 3 ? "weak" : median < 14 ? "shaky" : "solid";
  return { state, stability: Number(median.toFixed(1)) };
}

export function noteMasteryMap(sections, cards, now = Date.now()) {
  const list = Array.isArray(sections) ? sections : [];
  const pool = Array.isArray(cards) ? cards : [];
  const buckets = new Map(list.map(section => [section.key, []]));

  // Match each card to the most specific heading section whose words appear in the card front/back.
  const tokensBySection = list.map(section => ({
    key: section.key,
    words: norm(section.text).split(/\s+/).filter(w => w.length >= 3),
  }));

  for (const card of pool) {
    const hay = norm(`${card.front} ${card.back ?? ""}`);
    let bestKey = null, bestScore = 0;
    for (const sec of tokensBySection) {
      if (!sec.words.length) continue;
      let score = 0;
      for (const w of sec.words) if (hay.includes(w)) score += 1;
      if (score > bestScore) { bestScore = score; bestKey = sec.key; }
    }
    const target = bestKey ?? list[0]?.key;
    if (target && buckets.has(target)) buckets.get(target).push(card);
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
