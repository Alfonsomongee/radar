import { describe, expect, it } from "vitest";
import { ts } from "./fixture.test-util";
import { etParts, isMarketOpen, sessionAt, sessionBucketStart } from "./session";

describe("US session calendar", () => {
  it("reads New York time in winter (UTC-5) and summer (UTC-4)", () => {
    expect(etParts(ts("2026-11-24T14:30:00Z"))).toMatchObject({ date: "2026-11-24", minutes: 9 * 60 + 30, weekday: 2 });
    expect(etParts(ts("2026-07-15T13:30:00Z"))).toMatchObject({ date: "2026-07-15", minutes: 9 * 60 + 30 });
  });

  it("classifies pre, regular, post and closed", () => {
    expect(sessionAt(ts("2026-11-24T09:00:00Z"))).toBe("pre"); // 04:00 ET
    expect(sessionAt(ts("2026-11-24T14:29:00Z"))).toBe("pre");
    expect(sessionAt(ts("2026-11-24T14:30:00Z"))).toBe("regular");
    expect(sessionAt(ts("2026-11-24T20:59:00Z"))).toBe("regular");
    expect(sessionAt(ts("2026-11-24T21:00:00Z"))).toBe("post"); // 16:00 ET
    expect(sessionAt(ts("2026-11-25T00:55:00Z"))).toBe("post");
    expect(sessionAt(ts("2026-11-25T01:00:00Z"))).toBe("closed"); // 20:00 ET
  });

  it("isMarketOpen respects weekends, holidays and the Pre/Post switch", () => {
    expect(isMarketOpen(Date.parse("2026-11-25T15:00:00Z"), false)).toBe(true); // Wednesday 10:00 ET
    expect(isMarketOpen(Date.parse("2026-11-25T12:00:00Z"), false)).toBe(false); // 07:00 ET, pre-market
    expect(isMarketOpen(Date.parse("2026-11-25T12:00:00Z"), true)).toBe(true);
    expect(isMarketOpen(Date.parse("2026-11-28T15:00:00Z"), true)).toBe(false); // Saturday
    expect(isMarketOpen(Date.parse("2026-11-26T15:00:00Z"), true)).toBe(false); // Thanksgiving
  });

  it("anchors buckets to the session and never crosses a boundary", () => {
    // 1h regular buckets start at 09:30 ET = 14:30Z
    expect(sessionBucketStart(ts("2026-11-24T14:35:00Z"), 60)).toBe(ts("2026-11-24T14:30:00Z"));
    expect(sessionBucketStart(ts("2026-11-24T15:29:00Z"), 60)).toBe(ts("2026-11-24T14:30:00Z"));
    expect(sessionBucketStart(ts("2026-11-24T15:30:00Z"), 60)).toBe(ts("2026-11-24T15:30:00Z"));
    // 4h: 09:30-13:30 and 13:30-16:00
    expect(sessionBucketStart(ts("2026-11-24T18:25:00Z"), 240)).toBe(ts("2026-11-24T14:30:00Z"));
    expect(sessionBucketStart(ts("2026-11-24T18:30:00Z"), 240)).toBe(ts("2026-11-24T18:30:00Z"));
    // pre-market starts at 04:00 and is cut at 09:30
    expect(sessionBucketStart(ts("2026-11-24T13:00:00Z"), 240)).toBe(ts("2026-11-24T13:00:00Z")); // 08:00 ET
    expect(sessionBucketStart(ts("2026-11-24T14:00:00Z"), 240)).toBe(ts("2026-11-24T13:00:00Z")); // 09:00 ET still pre
    // post-market from 16:00
    expect(sessionBucketStart(ts("2026-11-24T22:10:00Z"), 60)).toBe(ts("2026-11-24T22:00:00Z"));
    expect(sessionBucketStart(ts("2026-11-25T01:30:00Z"), 60)).toBeNull();
  });

  it("buckets summer sessions the same way (DST)", () => {
    expect(sessionBucketStart(ts("2026-07-15T13:45:00Z"), 60)).toBe(ts("2026-07-15T13:30:00Z"));
  });

  it("follows the America/New_York offset across both DST changes (no fixed UTC offset)", () => {
    // Spring forward 2026-03-08: Friday 03-06 is EST (open 14:30Z), Monday 03-09 is EDT (open 13:30Z).
    expect(sessionBucketStart(ts("2026-03-06T14:40:00Z"), 240)).toBe(ts("2026-03-06T14:30:00Z"));
    expect(sessionBucketStart(ts("2026-03-09T13:40:00Z"), 240)).toBe(ts("2026-03-09T13:30:00Z"));
    expect(sessionBucketStart(ts("2026-03-09T17:40:00Z"), 240)).toBe(ts("2026-03-09T17:30:00Z")); // 13:40 EDT -> 13:30 bucket
    expect(sessionAt(ts("2026-03-09T13:29:00Z"))).toBe("pre");
    expect(sessionAt(ts("2026-03-09T13:30:00Z"))).toBe("regular");
    // Fall back 2026-11-01: Friday 10-30 is EDT (open 13:30Z), Monday 11-02 is EST (open 14:30Z).
    expect(sessionBucketStart(ts("2026-10-30T13:40:00Z"), 60)).toBe(ts("2026-10-30T13:30:00Z"));
    expect(sessionBucketStart(ts("2026-11-02T14:40:00Z"), 60)).toBe(ts("2026-11-02T14:30:00Z"));
    expect(sessionAt(ts("2026-11-02T13:30:00Z"))).toBe("pre"); // 08:30 EST
    // Pre-market anchors at 04:00 ET on both sides of the change: 08:00Z (EDT) vs 09:00Z (EST).
    expect(sessionBucketStart(ts("2026-10-30T08:10:00Z"), 240)).toBe(ts("2026-10-30T08:00:00Z"));
    expect(sessionBucketStart(ts("2026-11-02T09:10:00Z"), 240)).toBe(ts("2026-11-02T09:00:00Z"));
  });
});
