// LLM configuration from the environment (Vercel env vars), shared by the on-demand analyses.
// Pure: the caller passes `process.env`. Primary = free tier (Gemini); the paid backup (DeepSeek) exists
// only with a key AND a monthly budget > 0.
import { DEEPSEEK_FLASH, DEEPSEEK_PRO, type Endpoint, type PaidEndpoint } from "./client";

export type LlmConfig = { primary: Endpoint; backup: PaidEndpoint | null; deep: PaidEndpoint | null; budget: number; dailyCap: number };

export function llmConfig(env: Record<string, string | undefined>): LlmConfig | { error: string } {
  if (!env.LLM_BASE_URL || !env.LLM_API_KEY || !env.LLM_MODEL) {
    return { error: "Falta configurar el modelo en Vercel: LLM_BASE_URL, LLM_API_KEY y LLM_MODEL (los mismos del pipeline)." };
  }
  const budget = Number(env.LLM_MONTHLY_BUDGET_USD ?? 0) || 0;
  const backup: PaidEndpoint | null =
    env.DEEPSEEK_API_KEY && budget > 0
      ? { baseUrl: DEEPSEEK_FLASH.baseUrl, apiKey: env.DEEPSEEK_API_KEY, model: DEEPSEEK_FLASH.model, price: DEEPSEEK_FLASH, maxTokens: DEEPSEEK_FLASH.maxOutputTokens, extraBody: { thinking: { type: "disabled" } } }
      : null;
  // «A fondo»: stronger DeepSeek model with thinking enabled; same key and the same monthly budget as the backup.
  const deep: PaidEndpoint | null =
    env.DEEPSEEK_API_KEY && budget > 0
      ? { baseUrl: DEEPSEEK_PRO.baseUrl, apiKey: env.DEEPSEEK_API_KEY, model: env.LLM_DEEP_MODEL || DEEPSEEK_PRO.model, price: DEEPSEEK_PRO, maxTokens: DEEPSEEK_PRO.maxOutputTokens, extraBody: { thinking: { type: "enabled" }, reasoning_effort: "high" } }
      : null;
  return {
    primary: { baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL },
    backup,
    deep,
    budget,
    dailyCap: Number(env.LLM_MAX_REQUESTS_PER_DAY ?? 0) || 40,
  };
}
