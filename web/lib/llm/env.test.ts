import { describe, expect, it } from "vitest";
import { llmConfig } from "./env";

const base = { LLM_BASE_URL: "https://x/v1", LLM_API_KEY: "k", LLM_MODEL: "m" };

describe("llmConfig", () => {
  it("reports what is missing instead of failing later", () => {
    expect(llmConfig({})).toEqual({ error: expect.stringContaining("LLM_BASE_URL") });
    expect(llmConfig({ ...base, LLM_MODEL: "" })).toHaveProperty("error");
  });
  it("the paid backup needs both a key and a monthly budget above zero", () => {
    const only = (e: Record<string, string>) => (llmConfig({ ...base, ...e }) as { backup: unknown }).backup;
    expect(only({})).toBeNull();
    expect(only({ DEEPSEEK_API_KEY: "d" })).toBeNull();
    expect(only({ LLM_MONTHLY_BUDGET_USD: "2" })).toBeNull();
    expect(only({ DEEPSEEK_API_KEY: "d", LLM_MONTHLY_BUDGET_USD: "2" })).not.toBeNull();
  });
  it("the deep model is DeepSeek Pro with thinking enabled, and needs the same key and budget", () => {
    const deep = (e: Record<string, string>) => (llmConfig({ ...base, ...e }) as { deep: { model: string; extraBody: Record<string, unknown> } | null }).deep;
    expect(deep({})).toBeNull();
    expect(deep({ DEEPSEEK_API_KEY: "d" })).toBeNull();
    const d = deep({ DEEPSEEK_API_KEY: "d", LLM_MONTHLY_BUDGET_USD: "2" });
    expect(d?.model).toBe("deepseek-v4-pro");
    expect(d?.extraBody).toEqual({ thinking: { type: "enabled" }, reasoning_effort: "high" });
    expect(deep({ DEEPSEEK_API_KEY: "d", LLM_MONTHLY_BUDGET_USD: "2", LLM_DEEP_MODEL: "otro" })?.model).toBe("otro");
  });
  it("daily cap defaults to 40", () => {
    expect((llmConfig(base) as { dailyCap: number }).dailyCap).toBe(40);
    expect((llmConfig({ ...base, LLM_MAX_REQUESTS_PER_DAY: "200" }) as { dailyCap: number }).dailyCap).toBe(200);
  });
});
