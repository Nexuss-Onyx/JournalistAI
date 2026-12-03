import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeminiError,
  GEMINI_MODEL_LIMITS,
  GEMINI_TEXT_MODEL,
  GeminiKeyPool,
  isThinkingUnsupportedError,
  parseGeminiApiKeys,
} from './geminiKeyPool';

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

test('GeminiKeyPool auto-pauses when all keys fail with 429 and stays paused until explicitly resumed', async () => {
  let fakeNow = 2_000_000;
  const pool = new GeminiKeyPool(['key-a', 'key-b'], {
    nowFn: () => fakeNow,
    rateLimitCooldownMs: 30_000,
    allFailedShortCircuitMs: 10_000,
    maxRpmWaitMs: 0,
  });

  const triedAll: string[] = [];
  const failRes = await pool.executeWithFallback(async (apiKey) => {
    triedAll.push(apiKey);
    throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
  });

  assert.equal(failRes.ok, false);
  assert.deepEqual(triedAll, ['key-a', 'key-b']);
  assert.equal(failRes.statusCode, 429);
  assert.equal(failRes.paused, true);
  assert.equal(failRes.status.paused, true);
  assert.equal(failRes.status.pauseReason, 'rate_limit');
  assert.equal(failRes.status.allKeysFailed, true);
  assert.equal(failRes.status.exhaustedKeys, 2);
  assert.match(failRes.status.message ?? '', /All 2 Gemini API keys reached rate limit \(429\)/);

  // Even after cooldown elapses, automatic calls remain blocked while auto-paused
  fakeNow += 120_000;
  let calledWhilePaused = false;
  const blockedRes = await pool.executeWithFallback(async () => {
    calledWhilePaused = true;
    return 'nope';
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.paused, true);
  assert.equal(calledWhilePaused, false);

  // Resuming operations clears pause state and re-enables execution while retaining daily request counts
  const resumedStatus = pool.resumeOperations();
  assert.equal(resumedStatus.paused, false);
  assert.equal(resumedStatus.pauseReason, null);
  assert.equal(resumedStatus.dailyRequestsUsed, 2);

  const recoverRes = await pool.executeWithFallback(async (apiKey) => `recovered-${apiKey}`);
  assert.equal(recoverRes.ok, true);
  assert.equal(recoverRes.value, 'recovered-key-a');
  assert.equal(recoverRes.status.allKeysFailed, false);
  assert.equal(recoverRes.status.paused, false);
  assert.equal(recoverRes.status.message, null);
});

test('GeminiKeyPool enforces per-key RPM cap, balances across keys, and enforces RPD daily exhaustion', async () => {
  let fakeNow = Date.parse('2026-12-03T10:00:00.000Z');
  const pool = new GeminiKeyPool(['key-1', 'key-2'], {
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


