import { describe, expect, it } from "vitest";
import { addMonths, dispositionEffect, dueReviews, hitRate, type JournalEntry, type JournalReview, nextReview } from "./journal";

const entry = (id: string, decided_at: string): JournalEntry => ({
  id,
  decided_at,
  scope: "patrimonio",
  action: "compra",
  symbol: "NVDA",
  price: null,
  currency: null,
  thesis: "",
  sell_if: "",
  horizon_months: 12,
  confidence: 3,
});
const review = (journal_id: string, due_months: 3 | 6 | 12, outcome: JournalReview["outcome"]): JournalReview => ({
  journal_id,
  due_months,
  reviewed_at: "2026-01-01",
  outcome,
  price: null,
  note: "",
});

describe("decision journal", () => {
  it("adds months and clamps to the end of the month", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2025-11-14", 3)).toBe("2026-02-14");
    expect(addMonths("2024-08-31", 6)).toBe("2025-02-28");
  });

  it("lists due reviews that are not written, oldest first", () => {
    const es = [entry("a", "2025-05-10"), entry("b", "2026-01-10")];
    const due = dueReviews(es, [review("a", 3, "pronto")], "2026-04-15");
    expect(due.map((d) => `${d.entry.id}:${d.months}:${d.due}`)).toEqual(["a:6:2025-11-10", "b:3:2026-04-10"]);
    expect(nextReview(es[0] as JournalEntry, [review("a", 3, "pronto")])).toEqual({ months: 6, due: "2025-11-10" });
    expect(nextReview(es[0] as JournalEntry, [review("a", 3, "pronto"), review("a", 6, "pronto"), review("a", 12, "acertada")])).toBeNull();
  });

  it("hit rate uses the latest conclusive review of each decision", () => {
    const r = hitRate([review("a", 3, "fallida"), review("a", 12, "acertada"), review("b", 6, "fallida"), review("c", 3, "pronto")]);
    expect(r).toEqual({ rate: 0.5, judged: 2 });
    expect(hitRate([]).rate).toBeNull();
  });

  it("disposition effect: selling the winner and keeping the losers is positive", () => {
    const d = dispositionEffect([
      { date: "2026-03-01", realized: [{ id: "x", gain: 100 }], paper: [{ id: "y", gain: -50 }, { id: "z", gain: 20 }] },
      { date: "2026-06-01", realized: [{ id: "z", gain: 30 }], paper: [{ id: "y", gain: -80 }] },
    ]);
    expect(d.pgr).toBeCloseTo(2 / 3, 9);
    expect(d.plr).toBe(0);
    expect(d.effect).toBeCloseTo(2 / 3, 9);
    expect(dispositionEffect([]).effect).toBeNull();
  });
});
