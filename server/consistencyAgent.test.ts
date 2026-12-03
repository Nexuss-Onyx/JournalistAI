import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultPolisherDirective,
  enforceConsistencyPolicy,
  runConsistencyVerdictAgent,
} from './consistencyAgent.js';
import { GeminiKeyPool } from './geminiKeyPool.js';
import type { StoryMemoryRecord } from './storyMemory.js';

function makeMem(overrides: Partial<StoryMemoryRecord> = {}): StoryMemoryRecord {
  return {
    id: 'mem-romano',
    postId: 'post-romano',
    storyKey: 'man-utd-bryan-mbeumo-transfer',
    storyThreadId: 'thread-mbeumo',
    createdAt: Date.now() - 60_000,
    channelHandle: '@tg_mufc',
    summary: 'Fabrizio Romano reports Man Utd agreed to sign Bryan Mbeumo on contract until 2030.',
    entities: ['Bryan Mbeumo', 'Manchester United', 'Fabrizio Romano'],
    claims: ['Contract until 2030 agreed'],
    reportedBy: ['Fabrizio Romano'],
    sourceKind: 'transfer',
    confirmationCount: 1,
    confirmedSources: ['Fabrizio Romano'],
    originalText: 'Fabrizio Romano: Bryan Mbeumo set to sign Man Utd contract until 2030.',
    amharicText: 'ብርያን ኤምቤሞ እስከ 2030 የሚቆይ ውል ሊፈርም ነው።',
    ...overrides,
  };
}

test('enforceConsistencyPolicy allows 2nd source confirm_short with Ornstein directive', () => {
  const mem = makeMem();
  const enforced = enforceConsistencyPolicy({
    rawVerdict: 'confirm_short',
    matchedMemories: [mem],
    candidate: {
      channelHandle: '@news_unitedm',
      originalText: 'David Ornstein confirms Bryan Mbeumo agreement until 2030.',
      reportedBy: ['David Ornstein'],
    },
    fallbackStoryKey: 'mbeumo',
  });

  assert.equal(enforced.accepted, true);
  assert.equal(enforced.verdict, 'confirm_short');
  assert.equal(enforced.polisherMode, 'confirm_short');
  assert.equal(enforced.confirmationStage, 2);
  assert.ok(enforced.polisherDirective.includes('David Ornstein'));
  assert.ok(enforced.polisherDirective.includes('አረጋግጦታል'));
});

test('enforceConsistencyPolicy rejects 3rd/4th source repeating an already 2x-confirmed story', () => {
  const mem = makeMem({
    confirmationCount: 2,
    confirmedSources: ['Fabrizio Romano', 'David Ornstein'],
  });

  const enforced = enforceConsistencyPolicy({
    rawVerdict: 'confirm_short',
    matchedMemories: [mem],
    candidate: {
      channelHandle: '@manutd_one',
      originalText: 'Sky Sports report Mbeumo agrees Man Utd deal until 2030.',
      reportedBy: ['Sky Sports'],
    },
    fallbackStoryKey: 'mbeumo',
  });

  assert.equal(enforced.accepted, false);
  assert.equal(enforced.verdict, 'reject_redundant_source');
  assert.equal(enforced.polisherMode, 'none');
  assert.equal(enforced.confirmationStage, 0);
});

test('enforceConsistencyPolicy allows official club milestone even after 2 rumor sources', () => {
  const mem = makeMem({
    confirmationCount: 2,
    confirmedSources: ['Fabrizio Romano', 'David Ornstein'],
  });

  const enforced = enforceConsistencyPolicy({
    rawVerdict: 'link_continuation',
    isOfficialMilestone: true,
    rawDirective: 'Official club announcement of Mbeumo signing.',
    matchedMemories: [mem],
    candidate: {
      channelHandle: '@tg_mufc',
      originalText: 'OFFICIAL: Manchester United announce Bryan Mbeumo!',
      reportedBy: ['Manchester United'],
    },
    fallbackStoryKey: 'mbeumo',
  });

  assert.equal(enforced.accepted, true);
  assert.equal(enforced.verdict, 'link_continuation');
  assert.equal(enforced.polisherMode, 'linked_followup');
});

test('enforceConsistencyPolicy rejects unattributed repost of an existing story', () => {
  const mem = makeMem();
  const enforced = enforceConsistencyPolicy({
    rawVerdict: 'confirm_short',
    matchedMemories: [mem],
    candidate: {
      channelHandle: '@redbandsite',
      originalText: 'Mbeumo set for United contract until 2030.',
      reportedBy: [],
    },
    fallbackStoryKey: 'mbeumo',
  });

  assert.equal(enforced.accepted, false);
  assert.equal(enforced.verdict, 'reject_duplicate');
});

test('runConsistencyVerdictAgent catches cross-channel verbatim duplicate without calling Gemini', async () => {
  const pool = new GeminiKeyPool([]);
  const mem = makeMem();
  const result = await runConsistencyVerdictAgent({
    pool,
    memories: [mem],
    candidate: {
      channelHandle: '@devilsindetails',
      originalText: 'Fabrizio Romano: Bryan Mbeumo set to sign Man Utd contract until 2030. @devilsindetails',
    },
  });

  assert.equal(result.accepted, false);
  assert.equal(result.verdict, 'reject_duplicate');
  assert.equal(result.fallbackKind, 'fast_duplicate');
  assert.equal(result.matchedOriginals.length, 1);
  assert.equal(result.matchedOriginals[0].originalText, mem.originalText);

  const emptyResult = await runConsistencyVerdictAgent({
    pool,
    memories: [],
    candidate: {
      channelHandle: '@tg_mufc',
      originalText: 'Brand new transfer update.',
    },
  });
  assert.equal(emptyResult.accepted, true);
  assert.equal(emptyResult.fallbackKind, 'empty_memory');
});

test('buildDefaultPolisherDirective formats confirm_with_new_detail clearly', () => {
  const msg = buildDefaultPolisherDirective({
    verdict: 'confirm_with_new_detail',
    candidateSources: ['David Ornstein'],
    priorSources: ['Fabrizio Romano'],
  });
  assert.ok(msg.includes('David Ornstein'));
  assert.ok(msg.includes('Fabrizio Romano'));
});
