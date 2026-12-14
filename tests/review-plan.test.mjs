import assert from "node:assert/strict";
import test from "node:test";
import { reviewPlan } from "../src/glass/review-plan.ts";

const day = 86_400_000;
const card = (id, noteId, overrides = {}) => ({ id, noteId, dueIn: -day, stability: 1, answerMs: 30_000, ...overrides });

test("review alternates notes instead of finishing one topic first", () => {
  const due = [card("a1", "a"), card("a2", "a"), card("a3", "a"), card("b1", "b"), card("b2", "b")];
  const plan = reviewPlan(due, 150_000);
  assert.deepEqual(plan.cards.map(card => card.id), ["a1", "b1", "a2", "b2", "a3"]);
  assert.equal(plan.estimatedMs, 150_000);
  assert.deepEqual(due.map(card => card.id), ["a1", "a2", "a3", "b1", "b2"]);
});

test("FSRS overdue time and stability prioritize fragile overdue cards, never future cards", () => {
  const due = [card("stable", "a", { stability: 50 }), card("fragile", "b", { stability: 2 }),
    card("overdue", "c", { dueIn: -10 * day, stability: 2 }), card("future", "d", { dueIn: 1 })];
  assert.deepEqual(reviewPlan(due, 90_000).cards.map(card => card.id), ["overdue", "fragile", "stable"]);
});

test("answer-time estimates fit the budget exactly and skip oversized cards without blocking shorter ones", () => {
  const due = [card("slow", "a", { dueIn: -2 * day, answerMs: 70_000 }), card("medium", "a", { answerMs: 40_000 }),
    card("short", "b", { answerMs: 20_000 }), card("extra", "c")];
  const result = reviewPlan(due, 60_000);
  assert.deepEqual(result.cards.map(card => card.id), ["medium", "short"]);
  assert.equal(result.estimatedMs, 60_000);
  assert.deepEqual(reviewPlan(due, 10_000).cards, []);
  for (const budget of [0, -1, Infinity, NaN]) assert.deepEqual(reviewPlan(due, budget).cards, []);
});

test("a single note still reviews all fitting cards; ties are deterministic", () => {
  const due = [card("b", "a"), card("a", "a")];
  assert.deepEqual(reviewPlan(due, 60_000).cards.map(card => card.id), ["a", "b"]);
  assert.deepEqual(reviewPlan([...due].reverse(), 60_000), reviewPlan(due, 60_000));
});

test("stability below one day still ranks more fragile cards first", () => {
  const due = [card("a-steady", "a", { stability: 1 }), card("b-fragile", "b", { stability: 0.2 })];
  assert.deepEqual(reviewPlan(due, 60_000).cards.map(card => card.id), ["b-fragile", "a-steady"]);
});
