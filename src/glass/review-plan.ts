import type { SrsCard } from "./srs-model";

export function reviewPlan(due: readonly SrsCard[], budgetMs: number) {
  const cards: SrsCard[] = [];
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) return { cards, estimatedMs: 0 };
  const priority = (card: SrsCard) => (86_400_000 - card.dueIn) / Math.max(0.01, card.stability);
  const ranked = due.filter(card => card.dueIn <= 0).sort((a, b) => priority(b) - priority(a) || a.id.localeCompare(b.id));
  const topics = new Map<string, SrsCard[]>();
  for (const card of ranked) {
    const topic = topics.get(card.noteId);
    if (topic) topic.push(card);
    else topics.set(card.noteId, [card]);
  }
  let remaining = budgetMs;
  const groups = [...topics.values()].map(cards => ({ cards, index: 0 }));
  let active = groups;
  while (active.length) {
    const next = [];
    for (const group of active) {
      while (group.index < group.cards.length) {
        const card = group.cards[group.index++];
        if (card.answerMs > remaining) continue;
        cards.push(card);
        remaining -= card.answerMs;
        break;
      }
      if (group.index < group.cards.length) next.push(group);
    }
    active = next;
  }
  return { cards, estimatedMs: budgetMs - remaining };
}
