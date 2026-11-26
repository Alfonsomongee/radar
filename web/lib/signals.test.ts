import { describe, expect, it } from "vitest";
import { distanceR, type SignalEvent, signalState } from "./signals";

const ev = (type: string, day: string, price: number | null, detail: Record<string, unknown> | null = null): SignalEvent => ({
  signal_id: "s",
  ts: `${day}T21:00:00Z`,
  type,
  price,
  detail,
});

describe("signalState", () => {
  it("pending without events", () => {
    const s = signalState(95, []);
    expect(s.status).toBe("pendiente");
    expect(s.stop).toBe(95);
  });

  it("open with raised stop", () => {
    const s = signalState(95, [ev("TRIGGERED", "2026-11-10", 101), ev("STOP_RAISED", "2026-11-11", 97.5), ev("STOP_RAISED", "2026-11-12", 99)]);
    expect(s.status).toBe("abierta");
    expect(s.fillPrice).toBe(101);
    expect(s.stop).toBe(99);
  });

  it("closed wins regardless of order", () => {
    const s = signalState(95, [ev("CLOSED", "2026-11-12", 94, { rule: "X1" }), ev("STOPPED", "2026-11-12", 94), ev("TRIGGERED", "2026-11-10", 101)]);
    expect(s.status).toBe("cerrada");
    expect(s.exitRule).toBe("X1");
    expect(s.exitDate).toBe("2026-11-12");
  });

  it("expired and invalidated", () => {
    expect(signalState(95, [ev("EXPIRED", "2026-11-13", null)]).status).toBe("caducada");
    expect(signalState(95, [ev("GAPPED_OVER", "2026-11-10", null)]).status).toBe("caducada");
    expect(signalState(95, [ev("INVALIDATED", "2026-11-10", null)]).status).toBe("invalidada");
  });

  it("k3 distance in R", () => {
    expect(distanceR(110, 95, 5)).toBe(3);
    expect(distanceR(110, 95, 0)).toBeNull();
  });
});
