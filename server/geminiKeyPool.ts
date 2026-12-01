export interface GeminiPoolStatus {
  configured: boolean;
  allKeysFailed: boolean;
  totalKeys: number;
  activeKeys: number;
  exhaustedKeys: number;
  lastErrorCode: number | null;
  message: string | null;
  failedAt: number | null;
  lastSucceededAt: number | null;
}

export interface GeminiErrorClassification {
  statusCode: number | null;
  isRateLimit: boolean;
  isAuthOrKeyError: boolean;
  isTransient: boolean;
  message: string;
}

export function parseGeminiApiKeys(rawValue: string | undefined | null): string[] {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return [];
  }
  const seen = new Set<string>();
  const keys: string[] = [];

  for (const segment of rawValue.split(',')) {
    const cleaned = segment.trim();
    if (!cleaned || cleaned === 'MY_GEMINI_API_KEY') continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    keys.push(cleaned);
  }

  return keys;
}

export function classifyGeminiError(err: unknown): GeminiErrorClassification {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const nestedError =
    errObj && errObj.error && typeof errObj.error === 'object'
      ? (errObj.error as Record<string, unknown>)
      : null;

  const rawStatus =
    (typeof errObj?.status === 'number' ? errObj.status : null) ??
    (typeof errObj?.statusCode === 'number' ? errObj.statusCode : null) ??
    (typeof errObj?.code === 'number' ? errObj.code : null) ??
    (typeof nestedError?.code === 'number' ? nestedError.code : null) ??
    null;

  const rawMessage =
    (err instanceof Error ? err.message : null) ??
    (typeof nestedError?.message === 'string' ? nestedError.message : null) ??
    (typeof errObj?.message === 'string' ? errObj.message : null) ??
    (typeof err === 'string' ? err : 'Gemini API request failed.');

  const message = rawMessage.trim() || 'Gemini API request failed.';

  const isRateLimit =
    rawStatus === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|rate[_\s-]*limit|quota\s*exceeded|too many requests/i.test(
      message
    );

  const isAuthOrKeyError =
    rawStatus === 401 ||
    rawStatus === 403 ||
    (rawStatus === 400 && /API[_\s-]*KEY|invalid.*key/i.test(message)) ||
    /API_KEY_INVALID|API key not valid|API key expired|PERMISSION_DENIED|UNAUTHENTICATED/i.test(
      message
    );

  const isTransient =
    !isRateLimit &&
    !isAuthOrKeyError &&
    (rawStatus === 500 ||
      rawStatus === 502 ||
      rawStatus === 503 ||
      rawStatus === 504 ||
      /\b(500|502|503|504)\b|UNAVAILABLE|high demand|overloaded|ETIMEDOUT|ECONNRESET|fetch failed/i.test(
        message
      ));

  const inferredStatus =
    rawStatus ??
    (isRateLimit ? 429 : isAuthOrKeyError ? 403 : isTransient ? 503 : null);

  return {
    statusCode: inferredStatus,
    isRateLimit,
    isAuthOrKeyError,
    isTransient,
    message,
  };
}

export interface ExecuteWithFallbackResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
  statusCode?: number | null;
  usedKeyIndex?: number;
  status: GeminiPoolStatus;
}

export interface GeminiKeyPoolOptions {
  rateLimitCooldownMs?: number;
  authErrorCooldownMs?: number;
  allFailedShortCircuitMs?: number;
  nowFn?: () => number;
}

export class GeminiKeyPool {
  private keys: string[] = [];
  private cooldownUntilByKey = new Map<string, number>();
  private allKeysFailed = false;
  private lastErrorCode: number | null = null;
  private lastFailureMessage: string | null = null;
  private failedAt: number | null = null;
  private lastSucceededAt: number | null = null;
  private lastProbeAt: number | null = null;

  private readonly rateLimitCooldownMs: number;
  private readonly authErrorCooldownMs: number;
  private readonly allFailedShortCircuitMs: number;
  private readonly nowFn: () => number;

  constructor(initialKeys: string[] = [], options: GeminiKeyPoolOptions = {}) {
    this.rateLimitCooldownMs = options.rateLimitCooldownMs ?? 60_000;
    this.authErrorCooldownMs = options.authErrorCooldownMs ?? 5 * 60_000;
    this.allFailedShortCircuitMs = options.allFailedShortCircuitMs ?? 10_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.syncKeys(initialKeys);
  }

  syncKeys(nextKeys: string[]): void {
    const normalized = parseGeminiApiKeys(nextKeys.join(','));
    const same =
      normalized.length === this.keys.length &&
      normalized.every((k, idx) => k === this.keys[idx]);
    if (same) return;

    this.keys = normalized;
    this.cooldownUntilByKey.clear();
    this.allKeysFailed = false;
    this.lastErrorCode = null;
    this.lastFailureMessage = null;
    this.failedAt = null;
    this.lastProbeAt = null;
  }

  hasKeys(): boolean {
    return this.keys.length > 0;
  }

  getStatus(): GeminiPoolStatus {
    const now = this.nowFn();
    let exhaustedKeys = 0;
    for (const key of this.keys) {
      const until = this.cooldownUntilByKey.get(key) ?? 0;
      if (until > now) {
        exhaustedKeys += 1;
      }
    }
    const totalKeys = this.keys.length;
    const activeKeys = Math.max(0, totalKeys - exhaustedKeys);

    return {
      configured: totalKeys > 0,
      allKeysFailed: this.allKeysFailed,
      totalKeys,
      activeKeys,
      exhaustedKeys,
      lastErrorCode: this.lastErrorCode,
      message: this.lastFailureMessage,
      failedAt: this.failedAt,
      lastSucceededAt: this.lastSucceededAt,
    };
  }

  async executeWithFallback<T>(
    operation: (apiKey: string, keyIndex: number) => Promise<T>,
    options: { allowProbe?: boolean } = {}
  ): Promise<ExecuteWithFallbackResult<T>> {
    const now = this.nowFn();

    if (this.keys.length === 0) {
      return {
        ok: false,
        error:
          'GEMINI_API_KEY is not configured in Secrets yet. Add your key(s) in Settings > Secrets.',
        statusCode: 503,
        status: this.getStatus(),
      };
    }

    const ready: Array<{ key: string; index: number }> = [];
    const cooling: Array<{ key: string; index: number; until: number }> = [];

    this.keys.forEach((key, index) => {
      const until = this.cooldownUntilByKey.get(key) ?? 0;
      if (until <= now) {
        ready.push({ key, index });
      } else {
        cooling.push({ key, index, until });
      }
    });

    cooling.sort((a, b) => a.until - b.until);

    let candidates: Array<{ key: string; index: number }>;
    if (ready.length > 0) {
      // Try healthy keys first, then cooling keys if every healthy key fails in this call
      candidates = [...ready, ...cooling.map(({ key, index }) => ({ key, index }))];
    } else if (
      this.allKeysFailed &&
      !options.allowProbe &&
      this.lastProbeAt !== null &&
      now - this.lastProbeAt < this.allFailedShortCircuitMs
    ) {
      return {
        ok: false,
        error:
          this.lastFailureMessage ||
          'All configured Gemini API keys reached rate limit or failed.',
        statusCode: this.lastErrorCode,
        status: this.getStatus(),
      };
    } else {
      // Every key is in cooldown; probe keys in order of earliest recovery
      this.lastProbeAt = now;
      candidates = cooling.map(({ key, index }) => ({ key, index }));
    }

    let lastClassification: GeminiErrorClassification | null = null;
    let sawRateLimit = false;
    const attemptedIndices = new Set<number>();

    for (const candidate of candidates) {
      attemptedIndices.add(candidate.index);
      const maxAttemptsForKey = 2;

      for (let attempt = 0; attempt < maxAttemptsForKey; attempt += 1) {
        try {
          const value = await operation(candidate.key, candidate.index);
          this.cooldownUntilByKey.delete(candidate.key);
          this.allKeysFailed = false;
          this.lastErrorCode = null;
          this.lastFailureMessage = null;
          this.failedAt = null;
          this.lastSucceededAt = this.nowFn();
          return {
            ok: true,
            value,
            usedKeyIndex: candidate.index,
            status: this.getStatus(),
          };
        } catch (err) {
          const classified = classifyGeminiError(err);
          lastClassification = classified;
          if (classified.isRateLimit) {
            sawRateLimit = true;
            this.cooldownUntilByKey.set(
              candidate.key,
              this.nowFn() + this.rateLimitCooldownMs
            );
            // Fall back immediately to the next key on 429 / RESOURCE_EXHAUSTED
            break;
          }

          if (classified.isAuthOrKeyError) {
            this.cooldownUntilByKey.set(
              candidate.key,
              this.nowFn() + this.authErrorCooldownMs
            );
            // Fall back immediately to the next key on invalid/expired/denied key
            break;
          }

          if (classified.isTransient && attempt < maxAttemptsForKey - 1) {
            await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
            continue;
          }

          // After exhausting transient retries on this key, try next key
          this.cooldownUntilByKey.set(candidate.key, this.nowFn() + 15_000);
          break;
        }
      }
    }

    const total = this.keys.length;
    const finalStatusCode = sawRateLimit ? 429 : (lastClassification?.statusCode ?? 502);
    const summaryMessage = sawRateLimit
      ? total === 1
        ? 'Gemini API key reached rate limit (429). Translations are paused until quota resets.'
        : `All ${total} Gemini API keys reached rate limit (429) or failed. Translations are paused until quota resets.`
      : total === 1
        ? `Gemini API key failed${lastClassification?.message ? `: ${lastClassification.message}` : '.'}`
        : `All ${total} Gemini API keys failed${lastClassification?.message ? `: ${lastClassification.message}` : '.'}`;

    this.allKeysFailed = true;
    this.lastErrorCode = finalStatusCode;
    this.lastFailureMessage = summaryMessage;
    this.failedAt = this.nowFn();
    this.lastProbeAt = this.failedAt;

    return {
      ok: false,
      error: summaryMessage,
      statusCode: finalStatusCode,
      status: this.getStatus(),
    };
  }
}
