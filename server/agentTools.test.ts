import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOOL_DECLARATIONS, runPublisherAgent } from './agentTools';
import { GeminiKeyPool } from './geminiKeyPool';

test('AGENT_TOOL_DECLARATIONS exposes draft_post, schedule_draft, and publish_post functions', () => {
  const names = AGENT_TOOL_DECLARATIONS.map((d) => d.name);
  assert.deepEqual(names, ['draft_post', 'schedule_draft', 'publish_post']);
});

test('runPublisherAgent keeps posts in Drafts/Schedule safely when autonomousPostEnabled is false', async () => {
  const emptyPool = new GeminiKeyPool([]);
  const decision = await runPublisherAgent({
    pool: emptyPool,
    amharicText: 'አርሰናል ድል አስመዘገበ።',
    sourceText: 'Arsenal won.',
    instruction: 'Space every 3 hours by average views',
    autonomousPostEnabled: false,
    hasTargetChannel: true,
    averageViews: 150,
    postViewsCount: 220,
    pendingDraftsCount: 2,
    defaultGapMinutes: 120,
  });

  assert.equal(decision.ok, true);
  assert.equal(decision.tool, 'schedule_draft');
  assert.equal(decision.gapMinutes, 180);
  assert.equal(decision.prioritizeByViews, true);
});
