import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { BudgetExceeded, complete, completeDeep, DEEPSEEK_FLASH, DEEPSEEK_PRO, truncationMessage, type Endpoint, LlmError, LlmRateLimited, type PaidEndpoint, requestCost, spentThisMonth, worstCaseCost } from "./client";

const primary: Endpoint = { baseUrl: "https://p.example/v1/", apiKey: "SECRET-P", model: "gem" };
const backup: PaidEndpoint = { baseUrl: "https://b.example", apiKey: "SECRET-B", model: "deepseek-flash", price: DEEPSEEK_FLASH, maxTokens: 6000, extraBody: { thinking: { type: "disabled" } } };
const ok = (content: string, usage = { prompt_tokens: 1000, completion_tokens: 500 }) => new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200 });
const fast = { sleep: async () => {}, backoffMs: [0, 0] };

function mock(...responses: (Response | Error)[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const r = responses.shift();
    if (!r) throw new Error("no more mocked responses");
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

describe("pricing mirrors pipeline/config/settings.yaml", () => {
  it("DeepSeek flash prices and output cap match the YAML", () => {
    const cfg = parse(readFileSync(resolve(__dirname, "../../../pipeline/config/settings.yaml"), "utf8")) as {
      llm: { prices: Record<string, { input_per_m: number; output_per_m: number }>; fallback: { model: string; base_url: string; max_output_tokens: number } };
    };
    const p = cfg.llm.prices[DEEPSEEK_FLASH.model];
    expect(p?.input_per_m).toBe(DEEPSEEK_FLASH.inputPerM);
    expect(p?.output_per_m).toBe(DEEPSEEK_FLASH.outputPerM);
    expect(cfg.llm.fallback.model).toBe(DEEPSEEK_FLASH.model);
    expect(cfg.llm.fallback.base_url).toBe(DEEPSEEK_FLASH.baseUrl);
    expect(cfg.llm.fallback.max_output_tokens).toBe(DEEPSEEK_FLASH.maxOutputTokens);
  });

  it("computes real and worst-case cost", () => {
    expect(requestCost(DEEPSEEK_FLASH, 1_000_000, 1_000_000)).toBeCloseTo(1.5);
    expect(worstCaseCost(DEEPSEEK_FLASH, 30_000, 6000)).toBeCloseTo((0.3 * 10_000 + 1.2 * 6000) / 1e6);
  });

  it("sums only the current UTC month", () => {
    const rows = [{ cost_usd: "0.5", created_at: "2026-11-02T10:00:00Z" }, { cost_usd: 0.25, created_at: "2026-11-13T10:00:00Z" }, { cost_usd: 9, created_at: "2026-10-30T10:00:00Z" }, { cost_usd: null, created_at: "2026-11-05T00:00:00Z" }];
    expect(spentThisMonth(rows, new Date("2026-11-13T12:00:00Z"))).toBeCloseTo(0.75);
  });
});

describe("complete", () => {
  it("uses the free primary and records no cost", async () => {
    const m = mock(ok("{}"));
    const c = await complete(primary, backup, 1, "s", "u", { ...fast, fetchFn: m.fetchFn });
    expect(c.costUsd).toBe(0);
    expect(m.calls[0]?.url).toBe("https://p.example/v1/chat/completions");
    expect(m.calls).toHaveLength(1);
  });

  it("never retries or falls back on 429", async () => {
    const m = mock(new Response("", { status: 429 }), ok("{}"));
    await expect(complete(primary, backup, 1, "s", "u", { ...fast, fetchFn: m.fetchFn })).rejects.toBeInstanceOf(LlmRateLimited);
    expect(m.calls).toHaveLength(1);
  });

  it("falls back to the paid backup only after persistent 5xx, and charges its cost", async () => {
    const m = mock(new Response("", { status: 503 }), new Response("", { status: 503 }), new Response("", { status: 503 }), ok("{}", { prompt_tokens: 10_000, completion_tokens: 2000 }));
    const c = await complete(primary, backup, 1, "s", "u", { ...fast, fetchFn: m.fetchFn });
    expect(c.model).toBe("deepseek-flash");
    expect(c.costUsd).toBeCloseTo((0.3 * 10_000 + 1.2 * 2000) / 1e6);
    expect(m.calls).toHaveLength(4); // 3 attempts on the primary (initial + 2 backoffs) + 1 on the backup
    expect(m.calls[3]?.body.thinking).toEqual({ type: "disabled" });
    expect(m.calls[3]?.body.max_tokens).toBe(6000);
  });

  it("refuses the backup when the worst case does not fit in the remaining budget", async () => {
    const m = mock(new Response("", { status: 500 }), new Response("", { status: 500 }), new Response("", { status: 500 }), ok("{}"));
    await expect(complete(primary, backup, 0.001, "s", "u", { ...fast, fetchFn: m.fetchFn })).rejects.toBeInstanceOf(BudgetExceeded);
    expect(m.calls).toHaveLength(3); // nothing was sent to the paid provider
  });

  it("does not use the backup for a plain 4xx and never leaks the key", async () => {
    const m = mock(new Response("bad key SECRET-P", { status: 401 }));
    const e = await complete(primary, backup, 1, "s", "u", { ...fast, fetchFn: m.fetchFn }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LlmError);
    expect(String((e as Error).message)).not.toContain("SECRET-P");
  });
});

describe("completeDeep", () => {
  const deep: PaidEndpoint = { baseUrl: "https://b.example", apiKey: "SECRET-B", model: "deepseek-v4-pro", price: DEEPSEEK_PRO, maxTokens: 12000, extraBody: { thinking: { type: "enabled" }, reasoning_effort: "high" } };
  it("asks for thinking, does not send response_format, caps the output and records the cost", async () => {
    const m = mock(ok("{}", { prompt_tokens: 10_000, completion_tokens: 6000 }));
    const c = await completeDeep(deep, 1, "s", "u", { ...fast, fetchFn: m.fetchFn });
    const body = m.calls[0]?.body ?? {};
    expect(body.thinking).toEqual({ type: "enabled" });
    expect(body.reasoning_effort).toBe("high");
    expect(body.max_tokens).toBe(12000);
    expect("response_format" in body).toBe(false);
    expect(c.costUsd).toBeCloseTo((1.32 * 10_000 + 3.96 * 6000) / 1e6);
    expect(c.model).toBe("deepseek-v4-pro");
  });
  it("refuses before calling when the worst case does not fit in the remaining budget", async () => {
    const m = mock(ok("{}"));
    await expect(completeDeep(deep, 0.01, "s", "u", { ...fast, fetchFn: m.fetchFn })).rejects.toBeInstanceOf(BudgetExceeded);
    expect(m.calls).toHaveLength(0);
  });
  it("never retries a 429", async () => {
    const m = mock(new Response("", { status: 429 }), ok("{}"));
    await expect(completeDeep(deep, 1, "s", "u", { ...fast, fetchFn: m.fetchFn })).rejects.toBeInstanceOf(LlmRateLimited);
    expect(m.calls).toHaveLength(1);
  });
});

describe("deep call that hits the output cap", () => {
  const deep: PaidEndpoint = { baseUrl: "https://b.example", apiKey: "K", model: "deepseek-v4-pro", price: DEEPSEEK_PRO, maxTokens: DEEPSEEK_PRO.maxOutputTokens, extraBody: { thinking: { type: "enabled" } } };
  it("reports finish_reason length and the cost, so the caller records it and does not retry", async () => {
    const res = new Response(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 5568, completion_tokens: 12000 } }), { status: 200 });
    const c = await completeDeep(deep, 1, "s", "u", { ...fast, fetchFn: mock(res).fetchFn });
    expect(c.finishReason).toBe("length");
    expect(c.content).toBe("");
    expect(c.costUsd).toBeCloseTo((1.32 * 5568 + 3.96 * 12000) / 1e6);
    expect(truncationMessage(c, 12000)).toContain("agotó sus 12000 tokens");
  });
  it("a normal stop is not a truncation; the cap leaves room for long reasoning", async () => {
    const res = new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
    const c = await completeDeep(deep, 1, "s", "u", { ...fast, fetchFn: mock(res).fetchFn });
    expect(truncationMessage(c, 24000)).toBeNull();
    expect(DEEPSEEK_PRO.maxOutputTokens).toBe(24000);
  });
});
