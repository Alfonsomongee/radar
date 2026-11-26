import { describe, expect, it } from "vitest";
import { type LlmRow, latest, sourceRef } from "./analyst";

describe("analyst", () => {
  it("parses source labels", () => {
    expect(sourceRef("0000320193-26-000026#Item1A")).toEqual({ label: "Item 1A · 0000320193-26-000026", accession: "0000320193-26-000026" });
    expect(sourceRef("0000320193-26-000024#Ex99.1").label).toBe("8-K Ex. 99.1 · 0000320193-26-000024");
    expect(sourceRef("texto libre")).toEqual({ label: "texto libre", accession: null });
  });

  it("latest row wins, even when it failed", () => {
    const row = (created_at: string, ok: boolean): LlmRow => ({
      symbol: "A",
      accession_nos: [],
      model: "m",
      prompt_version: "v",
      report: null,
      error: ok ? null : "x",
      created_at,
    });
    expect(latest([row("2026-11-01T00:00:00Z", true), row("2026-11-08T00:00:00Z", false)])?.error).toBe("x");
    expect(latest([])).toBeNull();
  });
});
