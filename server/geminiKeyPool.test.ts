import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeminiError,
  GeminiKeyPool,
  parseGeminiApiKeys,
} from './geminiKeyPool';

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

test('GeminiKeyPool falls back to next key on 429 without flagging allKeysFailed', async () => {
  let fakeNow = 1_000_000;
  const pool = new GeminiKeyPool(['key-1', 'key-2', 'key-3'], {
    nowFn: () => fakeNow,
    rateLimitCooldownMs: 60_000,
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
  assert.equal(res.status.totalKeys, 3);
  assert.equal(res.status.exhaustedKeys, 1);

  // Subsequent request skips rate-limited key-1 during cooldown and uses key-2 immediately
  const triedSecond: string[] = [];
  const res2 = await pool.executeWithFallback(async (apiKey) => {
    triedSecond.push(apiKey);
    return `ok2-from-${apiKey}`;
  });
  assert.equal(res2.ok, true);
  assert.deepEqual(triedSecond, ['key-2']);

  // After cooldown passes, key-1 is eligible again
  fakeNow += 61_000;
  assert.equal(pool.getStatus().exhaustedKeys, 0);
});

test('GeminiKeyPool sets allKeysFailed warning only when every key fails, and clears on recovery', async () => {
  let fakeNow = 2_000_000;
  const pool = new GeminiKeyPool(['key-a', 'key-b'], {
    nowFn: () => fakeNow,
    rateLimitCooldownMs: 30_000,
    allFailedShortCircuitMs: 10_000,
  });

  const triedAll: string[] = [];
  const failRes = await pool.executeWithFallback(async (apiKey) => {
    triedAll.push(apiKey);
    throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
  });

  assert.equal(failRes.ok, false);
  assert.deepEqual(triedAll, ['key-a', 'key-b']);
  assert.equal(failRes.statusCode, 429);
  assert.equal(failRes.status.allKeysFailed, true);
  assert.equal(failRes.status.exhaustedKeys, 2);
  assert.match(failRes.status.message ?? '', /All 2 Gemini API keys reached rate limit \(429\)/);

  // Immediate follow-up within short-circuit window does not hammer keys unnecessarily
  let calledDuringShortCircuit = false;
  const shortRes = await pool.executeWithFallback(async () => {
    calledDuringShortCircuit = true;
    return 'nope';
  });
  assert.equal(shortRes.ok, false);
  assert.equal(calledDuringShortCircuit, false);
  assert.equal(shortRes.status.allKeysFailed, true);

  // Once cooldown expires and a key succeeds, allKeysFailed clears automatically
  fakeNow += 31_000;
  const recoverRes = await pool.executeWithFallback(async (apiKey) => `recovered-${apiKey}`);
  assert.equal(recoverRes.ok, true);
  assert.equal(recoverRes.value, 'recovered-key-a');
  assert.equal(recoverRes.status.allKeysFailed, false);
  assert.equal(recoverRes.status.message, null);
});
