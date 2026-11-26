import { expect, it } from "vitest";
import { phi } from "./block-radar";

it("phi matches the normal CDF", () => {
  expect(phi(0)).toBeCloseTo(0.5, 6);
  expect(phi(1.96)).toBeCloseTo(0.975, 3);
  expect(phi(-1)).toBeCloseTo(0.1587, 3);
});
