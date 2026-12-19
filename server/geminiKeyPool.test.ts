import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeminiError,
  GEMINI_MODEL_LIMITS,
  GEMINI_FALLBACK_MODEL,
  GEMINI_TEXT_MODEL,
  GeminiKeyPool,
  isThinkingUnsupportedError,
  parseGeminiApiKeys,
  readEnvGeminiApiKeys,
} from './geminiKeyPool';
import { readNvidiaKeys } from './providerRouter';

test('model constants lock strictly to gemini-3.5-flash-lite with 15 RPM, 250K TPM, 500 RPD limits', () => {
  assert.equal(GEMINI_TEXT_MODEL, 'gemini-3.5-flash-lite');
  assert.deepEqual(GEMINI_MODEL_LIMITS, {
    model: 'gemini-3.5-flash-lite',
    rpm: 15,
    tpm: 250_000,
    rpd: 500,
  });
});

test('parseGeminiApiKeys splits comma-separated keys, trims whitespace, ignores blanks and placeholders, and deduplicates', () => {
  assert.deepEqual(
    parseGeminiApiKeys('  key-one, , key-two ,, MY_GEMINI_API_KEY , key-one , key-three,,, '),
    ['key-one', 'key-two', 'key-three']
  );
  assert.deepEqual(parseGeminiApiKeys(',,,'), []);
  assert.deepEqual(parseGeminiApiKeys('MY_GEMINI_API_KEY'), []);
  assert.deepEqual(parseGeminiApiKeys(undefined), []);
});

test('readEnvGeminiApiKeys and readNvidiaKeys collect named *_KEY_* variables and deduplicate', () => {
  const gemKeys = readEnvGeminiApiKeys({
    GEMINI_API_KEY: 'main-k, MY_GEMINI_API_KEY',
    GEMINI_API_KEY_TADD4212: 'k-alpha',
    GEMINI_API_KEY_UNIQUE0781: 'k-beta, main-k',
    OTHER_VAR: 'ignored',
  });
  assert.deepEqual(gemKeys, ['main-k', 'k-alpha', 'k-beta']);

  const nvKeys = readNvidiaKeys({
    NVIDIA_API_KEY_N1: 'nv-1',
    NVIDIA_API_KEY_N2: 'nv-2',
    NVIDIA_API_KEY_1: 'nv-3',
    NVIDIA_API_KEY: 'MY_NVIDIA_API_KEY, nv-1',
  });
  assert.deepEqual(nvKeys, ['nv-1', 'nv-3', 'nv-2']);
});

test('classifyGeminiError recognizes 429 RESOURCE_EXHAUSTED, auth errors, and transient 503s', () => {
  const err429 = Object.assign(new Error('Quota exceeded: RESOURCE_EXHAUSTED'), { status: 429 });
  assert.equal(classifyGeminiError(err429).isRateLimit, true);
  assert.equal(classifyGeminiError(err429).statusCode, 429);

  const msg429 = new Error('{"error":{"code":429,"message":"Too Many Requests"}}');
  assert.equal(classifyGeminiError(msg429).isRateLimit, true);

  const authErr = Object.assign(new Error('API_KEY_INVALID'), { status: 400 });
  assert.equal(classifyGeminiError(authErr).isAuthOrKeyError, true);

  const err503 = Object.assign(new Error('Model experiencing high demand'), { status: 503 });
  assert.equal(classifyGeminiError(err503).isTransient, true);
});

test('isThinkingUnsupportedError distinguishes 400 thinkingConfig errors from auth and rate-limit errors', () => {
  const unsupported = Object.assign(new Error('Invalid argument: thinkingLevel is not supported'), {
    status: 400,
  });
  assert.equal(isThinkingUnsupportedError(unsupported), true);

  const rateLimit = Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
  assert.equal(isThinkingUnsupportedError(rateLimit), false);

  const authErr = Object.assign(new Error('API_KEY_INVALID'), { status: 400 });
  assert.equal(isThinkingUnsupportedError(authErr), false);
});

test('GeminiKeyPool falls back to next key on 429 without pausing operations', async () => {
  let fakeNow = 1_000_000;
  const pool = new GeminiKeyPool(['key-1', 'key-2', 'key-3'], {
    nowFn: () => fakeNow,
    rateLimitCooldownMs: 60_000,
    maxRpmWaitMs: 0,
  });

  const triedKeys: string[] = [];
  const res = await pool.executeWithFallback(async (apiKey) => {
    triedKeys.push(apiKey);
    if (apiKey === 'key-1') {
      throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
    }
    return `ok-from-${apiKey}`;
  });

  assert.equal(res.ok, true);
  assert.equal(res.value, 'ok-from-key-2');
  assert.deepEqual(triedKeys, ['key-1', 'key-2']);
  assert.equal(res.status.allKeysFailed, false);
  assert.equal(res.status.paused, false);
  assert.equal(res.status.totalKeys, 3);
  assert.equal(res.status.exhaustedKeys, 1);

  // Subsequent request skips rate-limited key-1 during cooldown and uses key-3 (lowest RPM used = 0 vs key-2's 1)
  const triedSecond: string[] = [];
  const res2 = await pool.executeWithFallback(async (apiKey) => {
    triedSecond.push(apiKey);
    return `ok2-from-${apiKey}`;
  });
  assert.equal(res2.ok, true);
  assert.deepEqual(triedSecond, ['key-3']);

  // After cooldown passes, key-1 is eligible again
  fakeNow += 61_000;
  assert.equal(pool.getStatus().exhaustedKeys, 0);
});

test('GeminiKeyPool pauses only after repeated all-key 429s and auto-resumes after a cool-down', async () => {
  let fakeNow = 2_000_000;
  const pool = new GeminiKeyPool(['key-a', 'key-b'], {
    models: [GEMINI_TEXT_MODEL],
    nowFn: () => fakeNow,
    rateLimitCooldownMs: 30_000,
    allFailedShortCircuitMs: 10_000,
    maxRpmWaitMs: 0,
  });

  const triedAll: string[] = [];
  const failOp = async (apiKey: string) => {
    triedAll.push(apiKey);
    throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
  };

  // A single burst of 429s must NOT freeze the pipeline.
  const firstFail = await pool.executeWithFallback(failOp);
  assert.equal(firstFail.ok, false);
  assert.equal(firstFail.paused, false);
  assert.equal(pool.isPaused(), false);
  assert.deepEqual(triedAll, ['key-a', 'key-b']);

  fakeNow += 31_000;
  const secondFail = await pool.executeWithFallback(failOp);
  assert.equal(secondFail.paused, false);

  fakeNow += 31_000;
  const thirdFail = await pool.executeWithFallback(failOp);
  assert.equal(thirdFail.ok, false);
  assert.equal(thirdFail.statusCode, 429);
  assert.equal(thirdFail.paused, true);
  assert.equal(thirdFail.status.pauseReason, 'rate_limit');
  assert.equal(thirdFail.status.allKeysFailed, true);
  assert.match(thirdFail.status.message ?? '', /All 2 Gemini API keys reached rate limit \(429\)/);

  // Rate-limit pauses are circuit breakers: they auto-resume after a cool-down.
  fakeNow += 61_000;
  assert.equal(pool.isPaused(), false);

  const recoverRes = await pool.executeWithFallback(async (apiKey) => `recovered-${apiKey}`);
  assert.equal(recoverRes.ok, true);
  assert.equal(recoverRes.value, 'recovered-key-a');
  assert.equal(recoverRes.status.allKeysFailed, false);
  assert.equal(recoverRes.status.paused, false);

  // A manual pause still requires an explicit resume.
  pool.pauseOperations('manual');
  assert.equal(pool.isPaused(), true);
  fakeNow += 120_000;
  assert.equal(pool.isPaused(), true);
  const resumedStatus = pool.resumeOperations();
  assert.equal(resumedStatus.paused, false);
  assert.equal(resumedStatus.pauseReason, null);
});

test('GeminiKeyPool enforces per-key RPM cap, balances across keys, and enforces RPD daily exhaustion', async () => {
  let fakeNow = Date.parse('2026-12-03T10:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1', 'key-2'], {
    models: [GEMINI_TEXT_MODEL],
    nowFn: () => fakeNow,
    rpmLimit: 2,
    rpdLimit: 3,
    maxRpmWaitMs: 0,
  });

  // Across 2 keys with 2 RPM each -> capacity is 4 RPM before hitting local RPM ceiling
  const usedOrder: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const res = await pool.executeWithFallback(async (apiKey) => {
      usedOrder.push(apiKey);
      return i;
    });
    assert.equal(res.ok, true);
  }
  // Balanced evenly: key-1 (0), key-2 (0), key-1 (1), key-2 (1)
  assert.deepEqual(usedOrder, ['key-1', 'key-2', 'key-1', 'key-2']);
  assert.equal(pool.getStatus().currentRpmUsed, 4);
  assert.equal(pool.getStatus().currentRpmCapacity, 4);

  // 5th call inside same 60s window hits RPM throttle WITHOUT auto-pausing (quota window just resets in <60s)
  let hitUpstream = false;
  const rpmBlocked = await pool.executeWithFallback(async () => {
    hitUpstream = true;
    return 'never';
  });
  assert.equal(rpmBlocked.ok, false);
  assert.equal(rpmBlocked.rateLimited, true);
  assert.equal(hitUpstream, false);
  assert.equal(pool.isPaused(), false);

  // Advance 61s -> RPM window resets cleanly, 1 slot left per key before hitting 3 RPD limit
  fakeNow += 61_000;
  assert.equal(pool.getStatus().currentRpmUsed, 0);

  const r5 = await pool.executeWithFallback(async () => 'r5');
  const r6 = await pool.executeWithFallback(async () => 'r6');
  assert.equal(r5.ok, true);
  assert.equal(r6.ok, true);
  assert.equal(pool.getStatus().dailyRequestsUsed, 6);
  assert.equal(pool.getStatus().dailyRequestsCapacity, 6);

  // Next call sees all keys exhausted at 3 RPD -> auto-pauses operations
  const rpdBlocked = await pool.executeWithFallback(async () => 'nope');
  assert.equal(rpdBlocked.ok, false);
  assert.equal(rpdBlocked.paused, true);
  assert.equal(rpdBlocked.rateLimited, true);
  assert.equal(pool.getStatus().pauseReason, 'rate_limit');
});

test('GeminiKeyPool manual pauseOperations and resumeOperations toggle state cleanly', async () => {
  const pool = new GeminiKeyPool(['key-1'], { maxRpmWaitMs: 0 });
  const paused = pool.pauseOperations('manual');
  assert.equal(paused.paused, true);
  assert.equal(paused.pauseReason, 'manual');

  let executed = false;
  const blocked = await pool.executeWithFallback(async () => {
    executed = true;
    return 'x';
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.paused, true);
  assert.equal(executed, false);

  const resumed = pool.resumeOperations();
  assert.equal(resumed.paused, false);
  const okRes = await pool.executeWithFallback(async () => 'running');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value, 'running');
});

test('GeminiKeyPool enforces per-key TPM ceiling and counts multi-turn extraRequests & tokens accurately', async () => {
  let fakeNow = Date.parse('2026-12-03T12:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1'], {
    nowFn: () => fakeNow,
    rpmLimit: 15,
    tpmLimit: 1000,
    rpdLimit: 500,
    maxRpmWaitMs: 0,
  });

  // Single operation reporting 1 extraRequest (2 turns total) and 1000 tokens consumes 2 RPM/RPD and saturates TPM
  const first = await pool.executeWithFallback(async (_apiKey, _idx, reportUsage) => {
    reportUsage({ tokens: 600, extraRequests: 0 });
    reportUsage({ tokens: 400, extraRequests: 1 });
    return 'done';
  });

  assert.equal(first.ok, true);
  assert.equal(first.status.currentRpmUsed, 2);
  assert.equal(first.status.dailyRequestsUsed, 2);
  assert.equal(first.status.currentTpmUsed, 1000);
  assert.equal(first.status.currentTpmCapacity, 1000);

  let hitUpstream = false;
  const tpmBlocked = await pool.executeWithFallback(async () => {
    hitUpstream = true;
    return 'should-block';
  });
  assert.equal(tpmBlocked.ok, false);
  assert.equal(tpmBlocked.rateLimited, true);
  assert.equal(hitUpstream, false);
  assert.match(tpmBlocked.error ?? '', /TPM limit/);

  // Advance 61s -> TPM window clears cleanly
  fakeNow += 61_000;
  const recovered = await pool.executeWithFallback(async () => 'ok-after-window');
  assert.equal(recovered.ok, true);
  assert.equal(recovered.value, 'ok-after-window');
});



test('GeminiKeyPool rolls from primary to fallback model on daily exhaustion, doubling capacity', async () => {
  let fakeNow = Date.parse('2026-12-13T10:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1'], {
    models: [GEMINI_TEXT_MODEL, GEMINI_FALLBACK_MODEL],
    nowFn: () => fakeNow,
    rpdLimit: 2,
    rpmLimit: 15,
    maxRpmWaitMs: 0,
  });

  const usedModels: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const res = await pool.executeWithFallback(async () => {
      usedModels.push(pool.getModel());
      return i;
    });
    assert.equal(res.ok, true);
  }

  assert.deepEqual(usedModels, [
    GEMINI_TEXT_MODEL,
    GEMINI_TEXT_MODEL,
    GEMINI_FALLBACK_MODEL,
  ]);
  assert.equal(pool.getModel(), GEMINI_FALLBACK_MODEL);
  assert.equal(pool.getStatus().model, GEMINI_FALLBACK_MODEL);
  assert.equal(pool.getStatus().dailyRequestsUsed, 1);
  assert.equal(pool.isPaused(), false);
});

test('GeminiKeyPool rolls to fallback model when every key is rate-limited on the primary', async () => {
  let fakeNow = Date.parse('2026-12-13T12:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1'], {
    models: [GEMINI_TEXT_MODEL, GEMINI_FALLBACK_MODEL],
    nowFn: () => fakeNow,
    rpdLimit: 500,
    rpmLimit: 15,
    maxRpmWaitMs: 0,
  });

  const usedModels: string[] = [];
  let calls = 0;
  const res = await pool.executeWithFallback(async () => {
    calls += 1;
    usedModels.push(pool.getModel());
    if (calls === 1) {
      throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
    }
    return 'ok-on-fallback';
  });

  assert.equal(res.ok, true);
  assert.equal(res.value, 'ok-on-fallback');
  assert.deepEqual(usedModels, [GEMINI_TEXT_MODEL, GEMINI_FALLBACK_MODEL]);
  assert.equal(pool.isPaused(), false);
});

test('GeminiKeyPool rotates strictly across 8 keys so a 6-call post uses 6 different keys', async () => {
  const fakeNow = Date.parse('2026-12-13T15:00:00.000Z');
  const keys = Array.from({ length: 8 }, (_, i) => `key-${i + 1}`);
  const pool = new GeminiKeyPool(keys, {
    models: [GEMINI_TEXT_MODEL],
    nowFn: () => fakeNow,
    rpmLimit: 15,
    rpdLimit: 500,
    maxRpmWaitMs: 0,
  });

  const used: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await pool.executeWithFallback(async (apiKey) => {
      used.push(apiKey);
      return i;
    });
    assert.equal(res.ok, true);
  }

  assert.deepEqual(used, ['key-1', 'key-2', 'key-3', 'key-4', 'key-5', 'key-6']);
  assert.equal(new Set(used).size, 6);
  assert.equal(pool.getStatus().lastUsedKeyIndex, 5);

  // After exhausting the full 8-key ring, the next call wraps back to key-1.
  for (let i = 0; i < 2; i += 1) {
    await pool.executeWithFallback(async (apiKey) => {
      used.push(apiKey);
      return 'wrap';
    });
  }
  assert.deepEqual(used.slice(6), ['key-7', 'key-8']);
  const wrapped = await pool.executeWithFallback(async (apiKey) => apiKey);
  assert.equal(wrapped.value, 'key-1');
});

test('GeminiKeyPool rotates to a different key after a 429 and never immediately reuses it', async () => {
  const fakeNow = Date.parse('2026-12-13T16:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1', 'key-2', 'key-3'], {
    models: [GEMINI_TEXT_MODEL],
    nowFn: () => fakeNow,
    rpmLimit: 15,
    rpdLimit: 500,
    maxRpmWaitMs: 0,
  });

  const used: string[] = [];
  let first = true;
  const res = await pool.executeWithFallback(async (apiKey) => {
    used.push(apiKey);
    if (first) {
      first = false;
      throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
    }
    return 'ok';
  });
  assert.equal(res.ok, true);
  assert.deepEqual(used, ['key-1', 'key-2']);

  const next = await pool.executeWithFallback(async (apiKey) => apiKey);
  assert.equal(next.value, 'key-3');
  assert.notEqual(next.value, 'key-2');
});

test('executeWithFallback rejects a hanging operation after the configured timeout', async () => {
  process.env.GEMINI_OPERATION_TIMEOUT_MS = '50';
  try {
    const pool = new GeminiKeyPool(['key-1']);
    const res = await pool.executeWithFallback(
      () => new Promise<never>(() => {}),
      {}
    );
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /timed out/);
  } finally {
    delete process.env.GEMINI_OPERATION_TIMEOUT_MS;
  }
});
