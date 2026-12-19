import type {
  ExecuteWithFallbackResult,
  GeminiKeyPool,
  GeminiPoolStatus,
} from './geminiKeyPool.js';

/**
 * Stage-level provider routing.
 *
 * Agents 7-9 (pre-AGI enrich, pre-AGI verdict, AGI Director) are English-only
 * reasoning/extraction work, so they can run on NVIDIA NIM instead of burning
 * Gemini RPD. Every language-critical stage (translation, coherence, polishing,
 * adjustment, consistency) keeps calling Gemini directly through its existing
 * pool logic and is never routed here.
 */

export type ProviderStage =
  | 'pre_agi_enrich'
  | 'pre_agi_verdict'
  | 'agi_director'
  | 'triage_batch';

export interface StructuredProviderResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
  statusCode?: number | null;
  paused?: boolean;
  rateLimited?: boolean;
  status: GeminiPoolStatus;
}

const DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';

const STAGE_DEFAULT_MODEL: Record<ProviderStage, string> = {
  pre_agi_enrich: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  pre_agi_verdict: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  agi_director: 'nvidia/nemotron-3-ultra-550b-a55b',
  triage_batch: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
};

const STAGE_MODEL_ENV: Record<ProviderStage, string> = {
  pre_agi_enrich: 'NVIDIA_MODEL_ENRICH',
  pre_agi_verdict: 'NVIDIA_MODEL_VERDICT',
  agi_director: 'NVIDIA_MODEL_DIRECTOR',
  triage_batch: 'NVIDIA_MODEL_TRIAGE',
};

/** Reads NVIDIA_API_KEY (comma/space separated) plus any NVIDIA_API_KEY_* env vars. */
export function readNvidiaKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  const push = (raw: string | undefined | null) => {
    if (typeof raw !== 'string') return;
    for (const piece of raw.split(/[\s,]+/)) {
      const key = piece.trim();
      if (!key || key === 'MY_NVIDIA_API_KEY' || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  };

  push(env.NVIDIA_API_KEY);
  const extraNames = Object.keys(env)
    .filter((name) => /^NVIDIA_API_KEY_[A-Za-z0-9_]+$/.test(name))
    .sort();
  for (const name of extraNames) {
    push(env[name]);
  }
  return keys;
}

function resolveModel(stage: ProviderStage): string {
  const override = process.env[STAGE_MODEL_ENV[stage]];
  return typeof override === 'string' && override.trim()
    ? override.trim()
    : STAGE_DEFAULT_MODEL[stage];
}

function resolveMaxTokens(): number {
  const raw = Number.parseInt(process.env.NVIDIA_MAX_TOKENS ?? '8192', 10);
  return Number.isFinite(raw) && raw > 0 ? Math.min(32_000, raw) : 8192;
}

function resolveTimeoutMs(): number {
  const raw = Number.parseInt(process.env.NVIDIA_TIMEOUT_MS ?? '90000', 10);
  return Number.isFinite(raw) && raw > 0 ? Math.max(10_000, raw) : 90_000;
}

/** Build a GeminiPoolStatus-shaped value so existing aiWarning types stay unchanged. */
function nvidiaStatus(
  base: GeminiPoolStatus,
  model: string,
  keyCount: number,
  ok: boolean,
  statusCode: number | null
): GeminiPoolStatus {
  return {
    ...base,
    model,
    configured: keyCount > 0,
    paused: false,
    pauseReason: null,
    pausedAt: null,
    allKeysFailed: !ok && (statusCode === 401 || statusCode === 429 || statusCode === null),
    totalKeys: keyCount,
    activeKeys: ok ? keyCount : 0,
    exhaustedKeys: ok ? 0 : keyCount,
    currentRpmUsed: 0,
    currentRpmCapacity: 0,
    currentTpmUsed: 0,
    currentTpmCapacity: 0,
    dailyRequestsUsed: 0,
    dailyRequestsCapacity: 0,
    lastErrorCode: ok ? null : (statusCode ?? 500),
    message: ok
      ? null
      : `NVIDIA NIM request failed${statusCode ? ` (HTTP ${statusCode})` : ''} on all configured keys.`,
    failedAt: ok ? null : Date.now(),
    lastSucceededAt: ok ? Date.now() : base.lastSucceededAt,
  };
}

interface NvidiaError extends Error {
  statusCode?: number;
}

async function callNvidiaJson<T>(params: {
  key: string;
  model: string;
  systemInstruction: string;
  contents: string;
  maxTokens: number;
}): Promise<T> {
  const baseUrl = (process.env.NVIDIA_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: params.model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.contents },
      ],
      max_tokens: params.maxTokens,
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(resolveTimeoutMs()),
  });

  if (!response.ok) {
    let detail = '';
    try {
      detail = JSON.stringify(await response.json()).slice(0, 400);
    } catch {
      detail = '';
    }
    const err = new Error(`NVIDIA HTTP ${response.status}: ${detail}`) as NvidiaError;
    err.statusCode = response.status;
    throw err;
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(
      'NVIDIA returned empty content — raise NVIDIA_MAX_TOKENS (reasoning models consume tokens before output).'
    );
  }

  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('NVIDIA returned non-JSON content.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('NVIDIA JSON response was not an object.');
  }
  return parsed as T;
}

function fromGeminiResult<T>(result: ExecuteWithFallbackResult<T>): StructuredProviderResult<T> {
  return {
    ok: result.ok,
    value: result.value,
    error: result.error,
    statusCode: result.statusCode,
    paused: result.paused,
    rateLimited: result.rateLimited,
    status: result.status,
  };
}

/**
 * Runs a structured JSON stage on NVIDIA when configured for that stage,
 * otherwise delegates to the existing Gemini key pool unchanged.
 *
 * `geminiOperation` is the agent's original executeWithFallback callback, so
 * Gemini behavior (schemas, thinking fallback, usage accounting) is untouched.
 */
export async function runStructuredStage<TOut, TRaw = TOut>(params: {
  stage: ProviderStage;
  pool: GeminiKeyPool;
  systemInstruction: string;
  contents: string;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  /** Converts a raw NVIDIA JSON object into the same validated shape the Gemini path returns. */
  normalize?: (raw: TRaw) => TOut;
  geminiOperation?: (
    apiKey: string,
    keyIndex: number,
    reportUsage: (usage: { tokens?: number; extraRequests?: number }) => void
  ) => Promise<TOut>;
}): Promise<StructuredProviderResult<TOut>> {
  // Stages 7-9 and triage go to NVIDIA unconditionally whenever keys are configured.
  // The only Gemini path here is when no NVIDIA key exists at all.
  if (readNvidiaKeys().length === 0) {
    if (!params.geminiOperation) {
      return {
        ok: false,
        error: 'NVIDIA_API_KEY is not configured; this stage has no Gemini fallback.',
        statusCode: 503,
        status: params.pool.getStatus(),
      };
    }
    return fromGeminiResult(await params.pool.executeWithFallback(params.geminiOperation));
  }

  const keys = readNvidiaKeys();
  const model = resolveModel(params.stage);
  const maxTokens = resolveMaxTokens();
  let lastStatusCode: number | null = null;
  let lastMessage = 'NVIDIA NIM request failed.';

  for (const key of keys) {
    try {
      const raw = await callNvidiaJson<TRaw>({
        key,
        model,
        systemInstruction: params.systemInstruction,
        contents: params.contents,
        maxTokens,
      });
      const value = params.normalize ? params.normalize(raw) : (raw as unknown as TOut);
      return {
        ok: true,
        value,
        status: nvidiaStatus(params.pool.getStatus(), model, keys.length, true, null),
      };
    } catch (err) {
      const nvidiaErr = err as NvidiaError;
      lastStatusCode = nvidiaErr.statusCode ?? null;
      lastMessage = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    error: lastMessage,
    statusCode: lastStatusCode,
    rateLimited: lastStatusCode === 429,
    status: nvidiaStatus(params.pool.getStatus(), model, keys.length, false, lastStatusCode),
  };
}
