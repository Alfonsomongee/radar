import { describe, expect, it } from "vitest";
import { dispositionEffect } from "@/lib/journal";
import { saleDays } from "./disposition";
import { buy, INSTRUMENTS, sell } from "./fixtures";
import type { PricePoint } from "./types";

const px = (instrument_id: string, date: string, price: string): PricePoint => ({ instrument_id, date, price, currency: "EUR", source: "test", is_stale: false });

describe("disposition inputs from the ledger", () => {
  it("realised gain of the fund sold and paper loss of the other one held", () => {
    const txs = [buy("2026-01-01", "fa", "10", "100"), buy("2026-01-01", "fb", "10", "100"), sell("2026-03-01", "fa", "10", "150")];
    const days = saleDays(txs, INSTRUMENTS, [], [px("fb", "2026-02-27", "8")]);
    expect(days).toHaveLength(1);
    expect(days[0]?.realized).toEqual([{ id: "fa", gain: 50 }]);
    expect(days[0]?.paper).toEqual([{ id: "fb", gain: -20 }]);
    expect(dispositionEffect(days).effect).toBe(1); // sold the winner, kept the loser
  });
});
