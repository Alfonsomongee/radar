// OpenAI-compatible chat client with a free primary (Gemini) and a paid backup (DeepSeek), a hard
// monthly budget and no retry on 429. Port of pipeline/src/radar/llm/{client,pricing}.py so that the
// on-demand analysis on Vercel behaves like the pipeline one. No env access here: callers pass the
// configuration, and `fetch`/`sleep` are injectable for tests.

export class LlmError extends Error {}
/** HTTP 429: counts as the cap being reached; never retried and never falls back. */
export class LlmRateLimited extends LlmError {}
/** HTTP 5xx that persisted after the backoff. */
export class LlmOverloaded extends LlmError {}
export class BudgetExceeded extends LlmError {}

/** USD per 1M tokens; `inputPerM` is the cache-MISS rate (the dearest one). Mirrors pipeline/config/settings.yaml. */
export type Price = { inputPerM: number; outputPerM: number };
export const DEEPSEEK_FLASH: Price & { model: string; baseUrl: string; maxOutputTokens: number } = {
  model: "deepseek-flash",
  baseUrl: "https://api.deepseek.com",
  inputPerM: 0.3,
  outputPerM: 1.2,
  maxOutputTokens: 6000,
};
/**
 * Stronger paid model for the on-demand «a fondo» analyses, with thinking mode. Prices are the PEAK rates (off-peak is half;
 * api-docs.deepseek.com/quick_start/pricing, 2026-11-13), so the worst-case budget check stays conservative. Reasoning tokens
 * count against `max_tokens` and are billed as output: with 12 000 the first real run (DELL) spent them all thinking and returned no answer, so the cap is 24 000.
 */
export const DEEPSEEK_PRO: Price & { model: string; baseUrl: string; maxOutputTokens: number } = {
  model: "deepseek-v4-pro",
  baseUrl: "https://api.deepseek.com",
  inputPerM: 1.32,
  outputPerM: 3.96,
  maxOutputTokens: 24000,
};
export const CHARS_PER_TOKEN = 3; // conservative (English text is ~4)

export const requestCost = (p: Price, promptTokens: number, completionTokens: number) => (p.inputPerM * promptTokens + p.outputPerM * completionTokens) / 1_000_000;
export const worstCaseCost = (p: Price, promptChars: number, maxOutputTokens: number) => (p.inputPerM * Math.ceil(promptChars / CHARS_PER_TOKEN) + p.outputPerM * maxOutputTokens) / 1_000_000;

/** Sum of `cost_usd` of the rows created in the current UTC month. */
export function spentThisMonth(rows: { cost_usd: number | string | null; created_at: string }[], now: Date): number {
  const month = now.toISOString().slice(0, 7);
  return rows.reduce((s, r) => (r.created_at.slice(0, 7) === month ? s + Number(r.cost_usd ?? 0) : s), 0);
}

export type Endpoint = { baseUrl: string; apiKey: string; model: string; extraBody?: Record<string, unknown> };
export type PaidEndpoint = Endpoint & { price: Price; maxTokens: number };
/** `finishReason` "length" means the output cap was reached (a thinking model may have spent it all on reasoning and left `content` empty or cut). */
export type Completion = { content: string; promptTokens: number; completionTokens: number; model: string; costUsd: number; finishReason: string | null };

export type Deps = { fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void>; backoffMs?: number[]; timeoutMs?: number };

async function post(ep: Endpoint, body: Record<string, unknown>, d: Deps): Promise<Response> {
  const f = d.fetchFn ?? fetch;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const waits = [...(d.backoffMs ?? [3000, 8000])];
  for (;;) {
    let res: Response;
    try {
      res = await f(`${ep.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ep.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(d.timeoutMs ?? 100_000),
      });
    } catch (e) {
      throw new LlmError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "error de red");
    }
    const wait = waits.shift();
    if (res.status < 500 || wait === undefined) return res;
    await sleep(wait);
  }
}

async function one(ep: Endpoint, system: string, user: string, d: Deps, paid?: { price: Price; maxTokens: number; left: number }, json = true): Promise<Completion> {
  const body: Record<string, unknown> = {
    model: ep.model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    // Thinking mode: whether json_object is accepted together with it is not documented, so the deep call asks for JSON in the prompt only.
    ...(json ? { response_format: { type: "json_object" } } : {}),
    temperature: 0.2,
    ...ep.extraBody,
  };
  if (paid) {
    body.max_tokens = paid.maxTokens;
    const need = worstCaseCost(paid.price, system.length + user.length, paid.maxTokens);
    if (need > paid.left) throw new BudgetExceeded(`presupuesto mensual agotado (quedan ${paid.left.toFixed(4)} USD; la petición podría costar hasta ${need.toFixed(4)})`);
  }
  const res = await post(ep, body, d);
  if (res.status === 429) throw new LlmRateLimited("HTTP 429");
  if (res.status !== 200) {
    const text = (await res.text().catch(() => "")).replace(ep.apiKey, "***").slice(0, 200);
    throw new (res.status >= 500 ? LlmOverloaded : LlmError)(`HTTP ${res.status}: ${text}`);
  }
  let j: { choices?: { message?: { content?: string | null }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    j = await res.json();
  } catch {
    throw new LlmError("respuesta inesperada");
  }
  const content = j.choices?.[0]?.message?.content ?? "";
  if (typeof content !== "string") throw new LlmError("respuesta inesperada");
  const finishReason = j.choices?.[0]?.finish_reason ?? null;
  const pt = Number(j.usage?.prompt_tokens ?? 0);
  const ct = Number(j.usage?.completion_tokens ?? 0);
  return { content, promptTokens: pt, completionTokens: ct, model: ep.model, costUsd: paid ? requestCost(paid.price, pt, ct) : 0, finishReason };
}

/**
 * Primary first (free tier, no cost recorded). The paid backup is used ONLY when the primary stays
 * overloaded (persistent 5xx) and the remaining monthly budget `leftUsd` can cover the worst case.
 */
export async function complete(primary: Endpoint, backup: PaidEndpoint | null, leftUsd: number, system: string, user: string, d: Deps = {}): Promise<Completion> {
  try {
    return await one(primary, system, user, d);
  } catch (e) {
    if (!(e instanceof LlmOverloaded) || !backup) throw e;
  }
  return one(backup, system, user, d, { price: backup.price, maxTokens: backup.maxTokens, left: leftUsd });
}

/**
 * Deep call: ONLY the paid thinking model (no free primary), inside the remaining monthly budget. The reasoning
 * (`reasoning_content`) is never read or stored; only the final answer in `content` is. One call can take minutes
 * (up to 24 000 tokens), so the caller makes a single attempt: the timeout leaves room inside a 300 s function.
 */
export async function completeDeep(deep: PaidEndpoint, leftUsd: number, system: string, user: string, d: Deps = {}): Promise<Completion> {
  return one(deep, system, user, { timeoutMs: 270_000, ...d }, { price: deep.price, maxTokens: deep.maxTokens, left: leftUsd }, false);
}

/** Why a deep call produced no usable answer when it hit the output cap, or null if it did not. */
export const truncationMessage = (c: Completion, maxTokens: number): string | null =>
  c.finishReason === "length" ? `el modelo agotó sus ${maxTokens} tokens de salida razonando antes de escribir la respuesta (coste ${c.costUsd.toFixed(3)} USD); no se reintenta para no gastar otra vez` : null;
