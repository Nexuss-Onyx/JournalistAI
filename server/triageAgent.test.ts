import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiKeyPool } from './geminiKeyPool';
import { runTriageBatch, type TriageInputItem } from './triageAgent';
import { runBatchConsistencyVerdict, type BatchVerdictInput } from './consistencyAgent';

function item(id: string, text: string): TriageInputItem {
  return {
    itemId: id,
    channelHandle: '@tg_mufc',
    channelName: 'Test',
    originalText: text,
    postedAtMs: Date.now(),
    viewsCount: 0,
    hasMedia: false,
  };
}

test('loadTriagePrompts returns the shipped system prompt and skill guide', async () => {
  const { loadTriagePrompts } = await import('./prompts');
  const prompts = loadTriagePrompts();
  assert.match(prompts.systemPrompt, /Pre-Queue Triage Agent/);
  assert.match(prompts.skillGuide, /atomic claim/);
});

test('runTriageBatch returns one scored assessment per item when NVIDIA is unavailable', async () => {
  const pool = new GeminiKeyPool([]);
  const items = [
    item('a', 'HERE WE GO: Mbeumo to United until 2030'),
    item('b', 'Mainoo says training intensity has risen under Pochettino'),
  ];
  const result = await runTriageBatch({ pool, items });
  assert.equal(result.assessments.length, 2);
  assert.deepEqual(
    result.assessments.map((a) => a.itemId).sort(),
    ['a', 'b']
  );
  for (const assessment of result.assessments) {
    assert.ok(assessment.priority >= 0 && assessment.priority <= 1);
    assert.ok(assessment.redundancyScore >= 0 && assessment.redundancyScore <= 1);
    assert.ok(assessment.clusterId.length > 0);
  }
  assert.equal(result.usedFallback, true);
});

test('runBatchConsistencyVerdict returns an approve_new verdict per item when Gemini is unavailable', async () => {
  const pool = new GeminiKeyPool([]);
  const items: BatchVerdictInput[] = [
    {
      itemId: 'a',
      originalText: 'United target a new goalkeeper in January',
      priority: 0.7,
      redundancyScore: 0.2,
      clusterId: 'united-gk-january',
      similarItemIds: [],
      triageReason: 'Distinct story',
    },
  ];
  const result = await runBatchConsistencyVerdict({ pool, items, memories: [] });
  assert.equal(result.verdicts.length, 1);
  assert.equal(result.verdicts[0].itemId, 'a');
  assert.equal(result.verdicts[0].verdict, 'approve_new');
  assert.equal(result.verdicts[0].accepted, true);
  assert.equal(result.usedFallback, true);
});
