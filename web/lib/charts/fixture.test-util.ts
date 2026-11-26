import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Loads a recorded provider response from ./fixtures (no network in tests; ADR-0018). */
export function fx<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")) as T;
}

/** Unix seconds of an ISO instant. */
export const ts = (iso: string) => Date.parse(iso) / 1000;
