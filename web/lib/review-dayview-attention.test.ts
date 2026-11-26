import { describe, expect, it } from "vitest";
import { newsText, wikiText, wikiUrl, type Attention } from "./attention";
import { canRequest, type DayViewRequest, requestStatus } from "./day-view";
import { type ReviewRow, type SignalReview, reviewHeadline, sortedObjections, sourceTitle } from "./review";

const rev = (over: Partial<SignalReview> = {}): SignalReview => ({
  objections: [
    { objection: "b", severity: "low", kind: "other", source: "x#8-K" },
    { objection: "a", severity: "high", kind: "accounting", source: "q#Item2" },
    { objection: "c", severity: "high", kind: "event", source: "q#Item2" },
  ],
  strongest: "a",
  checks_before_executing: [],
  no_material_objection: false,
  confidence: "medium",
  ...over,
});

describe("devil's-advocate review (ADR-0016)", () => {
  it("summarises the objections by severity", () => {
    expect(reviewHeadline(rev())).toBe("Objeciones: 2 altas, 1 baja");
    expect(reviewHeadline(rev({ objections: [], no_material_objection: true }))).toBe("Sin objeciones materiales");
    expect(reviewHeadline(null)).toBe("Revisión no disponible");
    expect(sortedObjections(rev()).map((o) => o.objection)).toEqual(["a", "c", "b"]);
  });

  it("explains the cited source", () => {
    const row = { sources: [{ source: "q#Item2", title: "10-Q 2026-10-30, Part I Item 2 MD&A" }] } as ReviewRow;
    expect(sourceTitle(row, "q#Item2")).toBe("10-Q 2026-10-30, Part I Item 2 MD&A");
    expect(sourceTitle(row, "z#8-K")).toBe("z#8-K");
  });
});

const req = (status: DayViewRequest["status"], at: string, extra: Partial<DayViewRequest> = {}): DayViewRequest => ({
  id: at,
  requested_at: at,
  requested_by: null,
  status,
  started_at: null,
  finished_at: null,
  as_of: null,
  message: null,
  ...extra,
});

describe("day view requests (ADR-0016)", () => {
  const now = new Date("2026-11-16T15:00:00Z");

  it("allows one request per UTC day; a failed one does not count", () => {
    expect(canRequest([], now).ok).toBe(true);
    expect(canRequest([req("done", "2026-11-15T20:00:00Z")], now).ok).toBe(true);
    expect(canRequest([req("failed", "2026-11-16T09:00:00Z")], now).ok).toBe(true);
    const done = canRequest([req("done", "2026-11-16T09:00:00Z")], now);
    expect(done.ok).toBe(false);
    expect(!done.ok && done.reason).toMatch(/una al día/);
    expect(canRequest([req("pending", "2026-11-16T14:55:00Z")], now).ok).toBe(false);
  });

  it("says what is happening with the latest request", () => {
    expect(requestStatus(null, now)).toMatch(/ninguna/);
    expect(requestStatus(req("pending", "2026-11-16T14:55:00Z"), now)).toMatch(/hace 5 min/);
    expect(requestStatus(req("pending", "2026-11-16T14:00:00Z"), now)).toMatch(/PC está encendido/);
    expect(requestStatus(req("done", "2026-11-16T09:00:00Z", { as_of: "2026-11-13" }), now)).toBe("Calculada con el cierre del 2026-11-13.");
    expect(requestStatus(req("failed", "2026-11-16T09:00:00Z", { message: "boom" }), now)).toMatch(/Falló: boom/);
  });
});

describe("attention log (ADR-0016)", () => {
  const a: Attention = {
    as_of: "2026-11-13",
    symbol: "NVDA",
    wiki_article: "Nvidia",
    wiki_views_7d: 996497,
    wiki_base_7d: 44894.8,
    wiki_abnormal: Math.log(996498 / 44895.8),
    wiki_abnormal_pct: 99.9,
    news_7d: 1465,
    news_capped: true,
    news_pct: 99,
  };

  it("describes views against their own year and the news count", () => {
    expect(wikiText(a)).toMatch(/visitas \(×22,2 su media de un año, percentil 100\)/);
    expect(newsText(a)).toBe("más de 1.465 titulares (percentil 99)");
    expect(wikiText({ ...a, wiki_abnormal: null })).toMatch(/^\S+ visitas$/);
    expect(wikiText(null)).toBe("—");
    expect(newsText({ ...a, news_7d: null })).toBe("—");
    expect(wikiUrl(a)).toBe("https://en.wikipedia.org/wiki/Nvidia");
  });
});
