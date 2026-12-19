import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiKeyPool } from './geminiKeyPool.js';
import { runBatchEditorial } from './batchEditorialAgent.js';
import { runBatchConsistencyVerdict } from './consistencyAgent.js';
import type { BatchVerdictInput } from './consistencyAgent.js';

function stubPool(canned: { ok: boolean; value: unknown }): GeminiKeyPool {
  return {
    hasKeys: () => true,
    isPaused: () => false,
    getModel: () => 'test-model',
    executeWithFallback: async () => canned,
  } as unknown as GeminiKeyPool;
}

function asGeminiPool(pool: object): GeminiKeyPool {
  return pool as unknown as GeminiKeyPool;
}

function batchItem(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    itemId: id,
    rejected: false,
    englishText: `${id} in English`,
    amharicText: `${id} in Amharic`,
    polishedText: `${id} polished`,
    summary: `Summary for ${id}`,
    entities: [`${id} entity`],
    claims: [`${id} claim`],
    uniqueMarkers: [],
    reportedBy: ['Source'],
    sourceKind: 'transfer',
    storyKey: id,
    coherenceFixes: [],
    archetype: 'summary_headline',
    editSummary: '',
    ...overrides,
  };
}

function batchVerdictItem(id: string, overrides: Record<string, unknown> = {}): BatchVerdictInput {
  return {
    itemId: id,
    originalText: `story about ${id}`,
    priority: 0.5,
    redundancyScore: 0.1,
    clusterId: `cluster-${id}`,
    similarItemIds: [],
    triageReason: 'test',
    ...overrides,
  };
}

test('runBatchEditorial returns ok:false when no Gemini keys are available', async () => {
  const result = await runBatchEditorial({
    pool: new GeminiKeyPool([]),
    posts: [{ itemId: 'a', originalText: 'text', channelHandle: '@c', channelName: 'C', hasMedia: false }],
    watermarkHandle: '@editor',
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.outputs, []);
  assert.match(result.error ?? '', /Gemini unavailable/);
});

test('runBatchEditorial parses one output per supplied item and skips unknown ids', async () => {
  const posts = [
    { itemId: 'a', originalText: 'text a', channelHandle: '@c', channelName: 'C', hasMedia: false },
    { itemId: 'b', originalText: 'text b', channelHandle: '@c', channelName: 'C', hasMedia: false },
  ];
  const pool = stubPool({
    ok: true,
    value: {
      items: [
        batchItem('a'),
        batchItem('b', { rejected: true }),
        batchItem('zzz', { englishText: 'not supplied' }),
        { itemId: 5 },
      ],
    },
  });
  const result = await runBatchEditorial({ pool: asGeminiPool(pool), posts, watermarkHandle: '@editor' });
  assert.equal(result.ok, true);
  assert.equal(result.outputs.length, 2);
  assert.deepEqual(
    result.outputs.map((o) => o.itemId).sort(),
    ['a', 'b']
  );
  assert.equal(result.outputs.find((o) => o.itemId === 'b')?.rejected, true);
  // Defaults applied for missing optional fields.
  assert.equal(result.outputs.find((o) => o.itemId === 'a')?.summary, 'Summary for a');
  assert.equal(result.outputs.find((o) => o.itemId === 'a')?.archetype, 'summary_headline');
  assert.deepEqual(result.outputs.find((o) => o.itemId === 'a')?.uniqueMarkers, []);
  assert.equal(result.outputs.find((o) => o.itemId === 'a')?.editSummary, '');
});

test('runBatchEditorial keeps usable items when Gemini omits a supplied item id', async () => {
  const posts = [
    { itemId: 'a', originalText: 'text a', channelHandle: '@c', channelName: 'C', hasMedia: false },
    { itemId: 'b', originalText: 'text b', channelHandle: '@c', channelName: 'C', hasMedia: false },
  ];
  const pool = stubPool({ ok: true, value: { items: [batchItem('a')] } });
  const result = await runBatchEditorial({ pool: asGeminiPool(pool), posts, watermarkHandle: '@editor' });
  // Partial results are kept: the omitted item is retried, not the whole batch.
  assert.equal(result.ok, true);
  assert.match(result.error ?? '', /omitted/);
  assert.equal(result.outputs.length, 1);
  assert.equal(result.outputs[0].itemId, 'a');
});

test('runBatchConsistencyVerdict maps a mocked Gemini verdict and appends deterministic verdicts for missing ids', async () => {
  const items = [batchVerdictItem('a'), batchVerdictItem('b')];
  const pool = stubPool({
    ok: true,
    value: {
      verdicts: [
        { itemId: 'a', verdict: 'reject_duplicate', accepted: false, reason: 'Echo of another post.' },
        { itemId: 'unknown-id', verdict: 'approve_new', accepted: true, reason: 'not supplied' },
      ],
    },
  });
  const result = await runBatchConsistencyVerdict({ pool: asGeminiPool(pool), items, memories: [] });
  assert.equal(result.ok, true);
  assert.equal(result.usedFallback, false);
  assert.equal(result.verdicts.length, 2);
  const a = result.verdicts.find((v) => v.itemId === 'a');
  assert.ok(a);
  assert.equal(a.accepted, false);
  assert.equal(a.verdict, 'reject_duplicate');
  assert.equal(a.polisherMode, 'none');
  assert.equal(a.reason, 'Echo of another post.');
  const b = result.verdicts.find((v) => v.itemId === 'b');
  assert.ok(b);
  assert.equal(b.accepted, true);
  assert.equal(b.verdict, 'approve_new');
  assert.ok(b.reason.includes('deterministic'));
});
