export const GEMINI_TEXT_MODEL = 'gemini-3.5-flash-lite' as const;
export const GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite' as const;

/** Primary model first, overflow model second. Free-tier RPD is per model, so two models double capacity. */
export function resolveGeminiModels(): string[] {
  const raw = process.env.GEMINI_MODELS;
  if (typeof raw === 'string' && raw.trim()) {
    const list = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length > 0) return list;
  }
  return [GEMINI_TEXT_MODEL, GEMINI_FALLBACK_MODEL];
}

export const GEMINI_MODEL_LIMITS = {
  model: GEMINI_TEXT_MODEL,
  rpm: 15,
  tpm: 250_000,
  rpd: 500,
} as const;

export type GeminiPauseReason = 'manual' | 'rate_limit';

export interface GeminiPoolStatus {
  model: string;
  modelIndex?: number;
  lastUsedKeyIndex?: number;
  configured: boolean;
  paused: boolean;
  pauseReason: GeminiPauseReason | null;
  pausedAt: number | null;
  allKeysFailed: boolean;
  totalKeys: number;
  activeKeys: number;
  exhaustedKeys: number;
  rpmLimit: number;
  rpdLimit: number;
  tpmLimit: number;
  currentRpmUsed: number;
  currentRpmCapacity: number;
  currentTpmUsed: number;
  currentTpmCapacity: number;
  dailyRequestsUsed: number;
  dailyRequestsCapacity: number;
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

/**
 * Reads GEMINI_API_KEY (comma-separated) plus any named GEMINI_API_KEY_* env vars
 * (e.g. GEMINI_API_KEY_TADD4212, GEMINI_API_KEY_1), preserving order and deduplicating.
 */
export function readEnvGeminiApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  const push = (raw: string | undefined) => {
    for (const k of parseGeminiApiKeys(raw)) {
      if (seen.has(k)) continue;
      seen.add(k);
      keys.push(k);
    }
  };

  push(env.GEMINI_API_KEY);
  const extraNames = Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY_[A-Za-z0-9_]+$/.test(name))
    .sort();
  for (const name of extraNames) {
    push(env[name]);
  }
  return keys;
}

/**
 * Upper bound for a single Gemini API operation (one generateContent call).
 * Override with GEMINI_OPERATION_TIMEOUT_MS (ms) for tests.
 */
function getGeminiOperationTimeoutMs(): number {
  const raw = process.env.GEMINI_OPERATION_TIMEOUT_MS;
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 60_000;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`${label} timed out after ${ms}ms`));
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      }
    );
  });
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

export function isThinkingUnsupportedError(err: unknown): boolean {
  const classified = classifyGeminiError(err);
  if (classified.isRateLimit || classified.isAuthOrKeyError) return false;
  const isBadRequest = classified.statusCode === 400 || classified.statusCode === null;
  return (
    isBadRequest &&
    /thinking(?:_?config|_?level|_?budget)?|thought\s*budget|not\s+supported.*thinking|unsupported.*thinking/i.test(
      classified.message
    )
  );
}

export interface ExecuteWithFallbackResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
  statusCode?: number | null;
  paused?: boolean;
  rateLimited?: boolean;
  usedKeyIndex?: number;
  status: GeminiPoolStatus;
}

export interface GeminiKeyPoolOptions {
  /** Models in fallback order. Defaults to GEMINI_MODELS env or primary + overflow. */
  models?: string[];
  rateLimitCooldownMs?: number;
  authErrorCooldownMs?: number;
  allFailedShortCircuitMs?: number;
  rpmLimit?: number;
  rpdLimit?: number;
  tpmLimit?: number;
  maxRpmWaitMs?: number;
  nowFn?: () => number;
}

export class GeminiKeyPool {
  private keys: string[] = [];
  private readonly models: string[];
  private modelIndex = 0;
  /** Rotation cursor: the next request must never reuse the previously successful key. */
  private lastUsedKeyIndex = -1;
  private cooldownUntilByKey = new Map<string, number>();
  private requestTimestampsByKey = new Map<string, number[]>();
  private tokenWindowByKey = new Map<string, Array<{ ts: number; tokens: number }>>();
  private dailyCountByKey = new Map<string, { dayKey: string; count: number }>();

  private paused = false;
  private pauseReason: GeminiPauseReason | null = null;
  private pausedAt: number | null = null;
  private pauseMessage: string | null = null;

  private allKeysFailed = false;
  private consecutiveAllFailures = 0;
  private lastErrorCode: number | null = null;
  private lastFailureMessage: string | null = null;
  private failedAt: number | null = null;
  private lastSucceededAt: number | null = null;
  private lastProbeAt: number | null = null;

  private readonly rateLimitCooldownMs: number;
  private readonly authErrorCooldownMs: number;
  private readonly allFailedShortCircuitMs: number;
  private readonly rpmLimit: number;
  private readonly rpdLimit: number;
  private readonly tpmLimit: number;
  private readonly maxRpmWaitMs: number;
  private readonly nowFn: () => number;

  constructor(initialKeys: string[] = [], options: GeminiKeyPoolOptions = {}) {
    this.models =
      Array.isArray(options.models) && options.models.length > 0
        ? options.models
        : resolveGeminiModels();
    this.rateLimitCooldownMs = options.rateLimitCooldownMs ?? 60_000;
    this.authErrorCooldownMs = options.authErrorCooldownMs ?? 5 * 60_000;
    this.allFailedShortCircuitMs = options.allFailedShortCircuitMs ?? 10_000;
    this.rpmLimit = Math.max(1, Math.floor(options.rpmLimit ?? GEMINI_MODEL_LIMITS.rpm));
    this.rpdLimit = Math.max(1, Math.floor(options.rpdLimit ?? GEMINI_MODEL_LIMITS.rpd));
    this.tpmLimit = Math.max(1_000, Math.floor(options.tpmLimit ?? GEMINI_MODEL_LIMITS.tpm));
    this.maxRpmWaitMs = Math.max(0, Math.floor(options.maxRpmWaitMs ?? 3_500));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.syncKeys(initialKeys);
  }

  private getUtcDayKey(now: number): string {
    return new Date(now).toISOString().slice(0, 10);
  }

  /** Model used by the next request. Agents must pass this to generateContent. */
  getModel(): string {
    return this.models[this.modelIndex] ?? GEMINI_TEXT_MODEL;
  }

  /** Daily counters are per (model, key) because free-tier RPD is per model. */
  private dailyMapKey(key: string): string {
    return `${this.getModel()}::${key}`;
  }

  /** Moves to the overflow model. Returns false when every model is exhausted. */
  private switchToNextModel(): boolean {
    if (this.modelIndex + 1 >= this.models.length) return false;
    this.modelIndex += 1;
    // Cooldowns and failure state belonged to the previous model's quota bucket.
    this.cooldownUntilByKey.clear();
    this.allKeysFailed = false;
    this.lastErrorCode = null;
    this.lastFailureMessage = null;
    this.failedAt = null;
    this.lastProbeAt = null;
    this.paused = false;
    this.pauseReason = null;
    this.pausedAt = null;
    this.pauseMessage = null;
    return true;
  }

  private pruneRpmWindow(key: string, now: number): number[] {
    const existing = this.requestTimestampsByKey.get(key);
    if (!existing || existing.length === 0) return [];
    const cutoff = now - 60_000;
    const pruned = existing.filter((ts) => ts > cutoff && ts <= now + 1000);
    if (pruned.length !== existing.length) {
      this.requestTimestampsByKey.set(key, pruned);
    }
    return pruned;
  }

  private pruneTpmWindow(key: string, now: number): Array<{ ts: number; tokens: number }> {
    const existing = this.tokenWindowByKey.get(key);
    if (!existing || existing.length === 0) return [];
    const cutoff = now - 60_000;
    const pruned = existing.filter((entry) => entry.ts > cutoff && entry.ts <= now + 1000);
    if (pruned.length !== existing.length) {
      this.tokenWindowByKey.set(key, pruned);
    }
    return pruned;
  }

  private getKeyRpmUsed(key: string, now: number): number {
    return this.pruneRpmWindow(key, now).length;
  }

  private getKeyTpmUsed(key: string, now: number): number {
    return this.pruneTpmWindow(key, now).reduce((sum, entry) => sum + entry.tokens, 0);
  }

  private getNextRpmSlotWaitMs(key: string, now: number): number {
    const windowTs = this.pruneRpmWindow(key, now);
    if (windowTs.length < this.rpmLimit) return 0;
    const oldest = windowTs[0];
    return Math.max(0, oldest + 60_000 - now);
  }

  private getNextTpmSlotWaitMs(key: string, now: number, neededTokens = 1): number {
    const entries = this.pruneTpmWindow(key, now);
    let total = entries.reduce((sum, e) => sum + e.tokens, 0);
    if (total + neededTokens <= this.tpmLimit) return 0;
    for (const entry of entries) {
      total -= entry.tokens;
      if (total + neededTokens <= this.tpmLimit) {
        return Math.max(0, entry.ts + 60_000 - now);
      }
    }
    const oldest = entries[0];
    return oldest ? Math.max(0, oldest.ts + 60_000 - now) : 0;
  }

  private getKeyDailyCount(key: string, now: number): number {
    const dayKey = this.getUtcDayKey(now);
    const entry = this.dailyCountByKey.get(this.dailyMapKey(key));
    if (!entry || entry.dayKey !== dayKey) {
      return 0;
    }
    return entry.count;
  }

  private recordKeyRequest(key: string, now: number, count = 1): void {
    const units = Math.max(0, Math.floor(count));
    if (units === 0) return;

    const pruned = this.pruneRpmWindow(key, now);
    for (let i = 0; i < units; i += 1) {
      pruned.push(now);
    }
    this.requestTimestampsByKey.set(key, pruned);

    const dayKey = this.getUtcDayKey(now);
    const prev = this.dailyCountByKey.get(this.dailyMapKey(key));
    if (!prev || prev.dayKey !== dayKey) {
      this.dailyCountByKey.set(this.dailyMapKey(key), { dayKey, count: units });
    } else {
      this.dailyCountByKey.set(this.dailyMapKey(key), {
        dayKey,
        count: prev.count + units,
      });
    }
  }

  private recordKeyTokens(key: string, now: number, tokens: number): void {
    const cleanTokens = Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 0;
    if (cleanTokens <= 0) return;
    const pruned = this.pruneTpmWindow(key, now);
    pruned.push({ ts: now, tokens: cleanTokens });
    this.tokenWindowByKey.set(key, pruned);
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

    if (this.pauseReason === 'rate_limit') {
      this.paused = false;
      this.pauseReason = null;
      this.pausedAt = null;
      this.pauseMessage = null;
    }
  }

  hasKeys(): boolean {
    return this.keys.length > 0;
  }

  isPaused(): boolean {
    // A rate-limit pause is a circuit breaker, not a manual stop: probe again
    // after a short cool-down instead of staying dead until someone resumes it.
    if (
      this.paused &&
      this.pauseReason === 'rate_limit' &&
      this.pausedAt !== null &&
      !/daily limit/i.test(this.pauseMessage ?? '') &&
      this.nowFn() - this.pausedAt >= 60_000
    ) {
      this.resumeOperations();
    }
    return this.paused;
  }

  pauseOperations(reason: GeminiPauseReason = 'manual', message?: string): GeminiPoolStatus {
    const now = this.nowFn();
    this.paused = true;
    this.pauseReason = reason;
    this.pausedAt = now;
    this.pauseMessage =
      message?.trim() ||
      (reason === 'manual'
        ? 'Translations and channel polling are manually paused.'
        : 'All Gemini API keys reached rate limit (429). Operations are paused until resumed.');
    return this.getStatus();
  }

  resumeOperations(options: { resetCooldowns?: boolean } = {}): GeminiPoolStatus {
    this.paused = false;
    this.pauseReason = null;
    this.pausedAt = null;
    this.pauseMessage = null;

    if (options.resetCooldowns !== false) {
      this.cooldownUntilByKey.clear();
      this.allKeysFailed = false;
      this.lastErrorCode = null;
      this.lastFailureMessage = null;
      this.failedAt = null;
      this.lastProbeAt = null;
    }

    return this.getStatus();
  }

  getStatus(): GeminiPoolStatus {
    const now = this.nowFn();
    let exhaustedKeys = 0;
    let currentRpmUsed = 0;
    let currentTpmUsed = 0;
    let dailyRequestsUsed = 0;

    for (const key of this.keys) {
      const until = this.cooldownUntilByKey.get(key) ?? 0;
      const dailyUsed = this.getKeyDailyCount(key, now);
      const rpmUsed = this.getKeyRpmUsed(key, now);
      const tpmUsed = this.getKeyTpmUsed(key, now);
      currentRpmUsed += rpmUsed;
      currentTpmUsed += tpmUsed;
      dailyRequestsUsed += dailyUsed;

      if (until > now || dailyUsed >= this.rpdLimit) {
        exhaustedKeys += 1;
      }
    }

    const totalKeys = this.keys.length;
    const activeKeys = Math.max(0, totalKeys - exhaustedKeys);
    const effectiveMessage = this.paused
      ? (this.pauseMessage ?? this.lastFailureMessage)
      : this.lastFailureMessage;

    return {
      model: this.getModel(),
      modelIndex: this.modelIndex,
      lastUsedKeyIndex: this.lastUsedKeyIndex,
      configured: totalKeys > 0,
      paused: this.paused,
      pauseReason: this.pauseReason,
      pausedAt: this.pausedAt,
      allKeysFailed: this.allKeysFailed,
      totalKeys,
      activeKeys,
      exhaustedKeys,
      rpmLimit: this.rpmLimit,
      rpdLimit: this.rpdLimit,
      tpmLimit: this.tpmLimit,
      currentRpmUsed,
      currentRpmCapacity: totalKeys * this.rpmLimit,
      currentTpmUsed,
      currentTpmCapacity: totalKeys * this.tpmLimit,
      dailyRequestsUsed,
      dailyRequestsCapacity: totalKeys * this.rpdLimit,
      lastErrorCode: this.lastErrorCode,
      message: effectiveMessage,
      failedAt: this.failedAt,
      lastSucceededAt: this.lastSucceededAt,
    };
  }

  async executeWithFallback<T>(
    operation: (
      apiKey: string,
      keyIndex: number,
      reportUsage: (usage: { tokens?: number; extraRequests?: number }) => void
    ) => Promise<T>,
    options: { allowProbe?: boolean; estimatedTokens?: number } = {}
  ): Promise<ExecuteWithFallbackResult<T>> {
    const now = this.nowFn();
    const estimatedTokens = Math.max(0, Math.floor(options.estimatedTokens ?? 0));

    if (this.keys.length === 0) {
      return {
        ok: false,
        error:
          'GEMINI_API_KEY is not configured in Secrets yet. Add your key(s) in Settings > Secrets.',
        statusCode: 503,
        status: this.getStatus(),
      };
    }

    if (this.paused && !options.allowProbe) {
      const status = this.getStatus();
      return {
        ok: false,
        paused: true,
        rateLimited: this.pauseReason === 'rate_limit',
        error:
          status.message ||
          (this.pauseReason === 'manual'
            ? 'Translations and channel polling are manually paused.'
            : 'Operations are paused because Gemini API keys reached rate limit (429).'),
        statusCode: this.pauseReason === 'rate_limit' ? 429 : 503,
        status,
      };
    }

    const classifyCandidates = (currentNow: number) => {
      const ready: Array<{ key: string; index: number; rpmUsed: number; tpmUsed: number }> = [];
      const rpmFull: Array<{ key: string; index: number; waitMs: number; reason: 'rpm' | 'tpm' }> =
        [];
      const cooling: Array<{ key: string; index: number; until: number }> = [];
      const dailyExhausted: Array<{ key: string; index: number }> = [];

      this.keys.forEach((key, index) => {
        if (this.getKeyDailyCount(key, currentNow) >= this.rpdLimit) {
          dailyExhausted.push({ key, index });
          return;
        }
        const until = this.cooldownUntilByKey.get(key) ?? 0;
        if (until > currentNow) {
          cooling.push({ key, index, until });
          return;
        }
        const rpmUsed = this.getKeyRpmUsed(key, currentNow);
        const tpmUsed = this.getKeyTpmUsed(key, currentNow);
        const tpmOver = tpmUsed >= this.tpmLimit || tpmUsed + estimatedTokens > this.tpmLimit;
        if (rpmUsed >= this.rpmLimit || tpmOver) {
          const rpmWait = rpmUsed >= this.rpmLimit ? this.getNextRpmSlotWaitMs(key, currentNow) : 0;
          const tpmWait = tpmOver
            ? this.getNextTpmSlotWaitMs(key, currentNow, Math.max(1, estimatedTokens))
            : 0;
          rpmFull.push({
            key,
            index,
            waitMs: Math.max(rpmWait, tpmWait),
            reason: tpmOver && tpmWait >= rpmWait ? 'tpm' : 'rpm',
          });
          return;
        }
        ready.push({ key, index, rpmUsed, tpmUsed });
      });

      // Strict round-robin: start immediately after the last successfully used key.
      // A 6-call post therefore spreads over 6 different keys when 8 are available.
      // RPM/TPM usage only breaks ties for the same rotation slot.
      const total = this.keys.length;
      const rotationRank = (index: number) =>
        total <= 1 ? 0 : (index - this.lastUsedKeyIndex - 1 + total) % total;
      ready.sort(
        (a, b) =>
          rotationRank(a.index) - rotationRank(b.index) ||
          a.rpmUsed - b.rpmUsed ||
          a.tpmUsed - b.tpmUsed ||
          a.index - b.index
      );
      rpmFull.sort((a, b) => a.waitMs - b.waitMs || a.index - b.index);
      cooling.sort((a, b) => a.until - b.until || a.index - b.index);

      return { ready, rpmFull, cooling, dailyExhausted };
    };

    let partition = classifyCandidates(now);

    if (partition.ready.length === 0 && partition.rpmFull.length > 0 && this.maxRpmWaitMs > 0) {
      const shortestWait = partition.rpmFull[0].waitMs;
      if (shortestWait > 0 && shortestWait <= this.maxRpmWaitMs) {
        await new Promise((resolve) => setTimeout(resolve, shortestWait + 25));
        partition = classifyCandidates(this.nowFn());
      }
    }

    const currentNow = this.nowFn();
    const { ready, rpmFull, cooling, dailyExhausted } = partition;

    if (dailyExhausted.length === this.keys.length) {
      // Primary model's daily bucket is spent — roll to the overflow model before pausing.
      if (this.switchToNextModel()) {
        return this.executeWithFallback(operation, options);
      }
      const rpdMsg = `All ${this.keys.length} Gemini ${
        this.keys.length === 1 ? 'key reached' : 'keys reached'
      } the daily limit (${this.rpdLimit} RPD) for ${this.getModel()}. Operations are paused until tomorrow UTC or new keys are added.`;
      this.allKeysFailed = true;
      this.lastErrorCode = 429;
      this.lastFailureMessage = rpdMsg;
      this.failedAt = currentNow;
      this.pauseOperations('rate_limit', rpdMsg);
      return {
        ok: false,
        paused: true,
        rateLimited: true,
        error: rpdMsg,
        statusCode: 429,
        status: this.getStatus(),
      };
    }

    if (ready.length === 0 && rpmFull.length > 0) {
      const waitSeconds = Math.max(1, Math.ceil(rpmFull[0].waitMs / 1000));
      const limitLabel =
        rpmFull[0].reason === 'tpm'
          ? `TPM limit (${this.tpmLimit.toLocaleString()} tokens/min per key)`
          : `RPM limit (${this.rpmLimit} req/min per key)`;
      return {
        ok: false,
        rateLimited: true,
        error: `${limitLabel} reached for ${this.getModel()}; pacing requests cleanly (${waitSeconds}s).`,
        statusCode: 429,
        status: this.getStatus(),
      };
    }

    let candidates: Array<{ key: string; index: number }>;
    if (ready.length > 0) {
      candidates = ready.map(({ key, index }) => ({ key, index }));
    } else if (
      this.allKeysFailed &&
      !options.allowProbe &&
      this.lastProbeAt !== null &&
      currentNow - this.lastProbeAt < this.allFailedShortCircuitMs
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
      // Every remaining non-daily-exhausted key is in cooldown; probe earliest recovery only when eligible
      this.lastProbeAt = currentNow;
      candidates = cooling.map(({ key, index }) => ({ key, index }));
    }

    if (candidates.length === 0) {
      return {
        ok: false,
        paused: this.paused,
        rateLimited: true,
        error:
          this.lastFailureMessage ||
          `No eligible Gemini API keys available within ${this.getModel()} RPM/RPD limits.`,
        statusCode: 429,
        status: this.getStatus(),
      };
    }

    let lastClassification: GeminiErrorClassification | null = null;
    let sawRateLimit = false;

    for (const candidate of candidates) {
      const maxAttemptsForKey = 2;

      for (let attempt = 0; attempt < maxAttemptsForKey; attempt += 1) {
        const attemptNow = this.nowFn();
        if (this.getKeyDailyCount(candidate.key, attemptNow) >= this.rpdLimit) {
          sawRateLimit = true;
          break;
        }
        if (
          this.getKeyRpmUsed(candidate.key, attemptNow) >= this.rpmLimit ||
          this.getKeyTpmUsed(candidate.key, attemptNow) >= this.tpmLimit
        ) {
          break;
        }

        this.recordKeyRequest(candidate.key, attemptNow, 1);
        const reportUsage = (usage: { tokens?: number; extraRequests?: number }) => {
          const usageNow = this.nowFn();
          if (typeof usage.extraRequests === 'number' && usage.extraRequests > 0) {
            this.recordKeyRequest(candidate.key, usageNow, usage.extraRequests);
          }
          if (typeof usage.tokens === 'number' && usage.tokens > 0) {
            this.recordKeyTokens(candidate.key, usageNow, usage.tokens);
          }
        };

        try {
          const value = await withTimeout(
            operation(candidate.key, candidate.index, reportUsage),
            getGeminiOperationTimeoutMs(),
            'Gemini operation'
          );
          this.lastUsedKeyIndex = candidate.index;
          this.cooldownUntilByKey.delete(candidate.key);
          this.allKeysFailed = false;
          this.consecutiveAllFailures = 0;
          this.lastErrorCode = null;
          this.lastFailureMessage = null;
          this.failedAt = null;
          this.paused = false;
          this.pauseReason = null;
          this.pausedAt = null;
          this.pauseMessage = null;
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
    const afterAttempt = classifyCandidates(this.nowFn());
    const anyHealthyReady = afterAttempt.ready.length > 0;

    // If any key simply hit local RPM while another wasn't tried yet, keep active without auto-pause
    if (!sawRateLimit && afterAttempt.rpmFull.length > 0 && afterAttempt.cooling.length < total) {
      return {
        ok: false,
        rateLimited: true,
        error: `RPM limit (${this.rpmLimit} req/min per key) reached for ${this.getModel()}.`,
        statusCode: 429,
        status: this.getStatus(),
      };
    }

    // Every key on this model is rate-limited — roll to the overflow model before pausing.
    if (sawRateLimit && !anyHealthyReady && this.switchToNextModel()) {
      return this.executeWithFallback(operation, options);
    }

    const finalStatusCode = sawRateLimit ? 429 : (lastClassification?.statusCode ?? 502);
    const summaryMessage = sawRateLimit
      ? total === 1
        ? `Gemini API key reached rate limit (429) on ${this.getModel()}. Operations are paused until resumed.`
        : `All ${total} Gemini API keys reached rate limit (429) or failed on ${this.getModel()}. Operations are paused until resumed.`
      : total === 1
        ? `Gemini API key failed${lastClassification?.message ? `: ${lastClassification.message}` : '.'}`
        : `All ${total} Gemini API keys failed${lastClassification?.message ? `: ${lastClassification.message}` : '.'}`;

    this.allKeysFailed = true;
    this.consecutiveAllFailures += 1;
    this.lastErrorCode = finalStatusCode;
    this.lastFailureMessage = summaryMessage;
    this.failedAt = this.nowFn();
    this.lastProbeAt = this.failedAt;

    // A single burst of 429s (e.g. "model experiencing high demand") must not
    // freeze the whole pipeline. Pause only after repeated all-key failures.
    if (sawRateLimit && !anyHealthyReady && this.consecutiveAllFailures >= 3) {
      this.paused = true;
      this.pauseReason = 'rate_limit';
      this.pausedAt = this.failedAt;
      this.pauseMessage = summaryMessage;
    }

    return {
      ok: false,
      paused: this.paused,
      rateLimited: sawRateLimit,
      error: summaryMessage,
      statusCode: finalStatusCode,
      status: this.getStatus(),
    };
  }
}
