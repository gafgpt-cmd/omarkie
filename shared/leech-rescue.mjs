import limits from "./srs-card-limits.json" with { type: "json" };

export const leechThreshold = 3;
export const needsRescue = card => card.lapses >= (card.rescueLapses ?? 0) + leechThreshold;

export function rescueProposals(card) {
  const proposals = [];
  const facts = card.back.split(/\n+|;\s*/u).map(part => part.trim()).filter(Boolean);
  if (facts.length >= 2 && facts.length <= 8) {
    const cards = facts.map((back, index) => ({ front: `${card.front} (${index + 1}/${facts.length})`, back }));
    if (cards.every(item => item.front.length <= limits.frontLimit)) proposals.push({ kind: "split", cards });
  }
  const words = [...card.back.matchAll(/[\p{L}\p{N}]+/gu)];
  const target = words.filter(word => word[0].length >= 4).sort((a, b) => b[0].length - a[0].length)[0] ?? words[0];
  if (target) {
    const cue = card.back.slice(0, target.index) + "____" + card.back.slice(target.index + target[0].length);
    const front = `${card.front}\n\n${cue}`;
    if (front.length <= limits.frontLimit) proposals.push({ kind: "rewrite", cards: [{ front, back: card.back }] });
  }
  const terms = facts.length > 1 ? facts.map(fact => fact.match(/[\p{L}\p{N}]+/u)?.[0]).filter(Boolean)
    : words.slice(0, 6).map(word => word[0]);
  if (terms.length >= 2) {
    const cue = terms.map(term => [...term][0].toLocaleUpperCase("en")).join(" · ");
    const back = `${card.back}\n\n${cue} → ${terms.join(" · ")}`;
    if (back.length <= limits.backLimit) proposals.push({ kind: "mnemonic", cards: [{ front: card.front, back }] });
  }
  return proposals;
}
