import { describe, expect, it } from "vitest";
import { dedupeWatchlist } from "./watchlist-dedupe";

describe("dedupeWatchlist", () => {
  it("filters to preferredRunId when present in the list", () => {
    const items = [
      { symbol: "HPQ", run_id: "run-old", conv_rank: 95 },
      { symbol: "VLO", run_id: "run-new", conv_rank: 92 },
      { symbol: "HPQ", run_id: "run-new", conv_rank: 90 },
    ];
    expect(dedupeWatchlist(items, "run-new")).toEqual([
      { symbol: "VLO", run_id: "run-new", conv_rank: 92 },
      { symbol: "HPQ", run_id: "run-new", conv_rank: 90 },
    ]);
  });

  it("falls back to symbol deduplication keeping first occurrence when preferredRunId is absent", () => {
    const items = [
      { symbol: "HPQ", run_id: "run-1", conv_rank: 91 },
      { symbol: "VLO", run_id: "run-1", conv_rank: 88 },
      { symbol: "HPQ", run_id: "run-2", conv_rank: 85 },
      { symbol: "MPC", run_id: "run-2", conv_rank: 82 },
    ];
    expect(dedupeWatchlist(items, "run-missing")).toEqual([
      { symbol: "HPQ", run_id: "run-1", conv_rank: 91 },
      { symbol: "VLO", run_id: "run-1", conv_rank: 88 },
      { symbol: "MPC", run_id: "run-2", conv_rank: 82 },
    ]);
  });
});
