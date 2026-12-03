import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeReportedSource,
  findFastDeterministicDuplicate,
  getCurrentWeekMemories,
  recordStoryMemory,
  removeMemoryByPostId,
  searchStoryMemories,
  STORY_MEMORY_WINDOW_MS,
  type StoryMemoryRecord,
} from './storyMemory.js';

function makeMemory(overrides: Partial<StoryMemoryRecord> = {}): StoryMemoryRecord {
  return {
    id: 'mem-1',
    postId: 'post-1',
    storyKey: 'man-utd-bryan-mbeumo-transfer',
    storyThreadId: 'thread-mbeumo',
    createdAt: 1_700_000_000_000,
    channelHandle: '@tg_mufc',
    summary:
      'Fabrizio Romano reports Man Utd reached agreement to sign Bryan Mbeumo on a contract until 2030 plus one year option.',
    entities: ['Bryan Mbeumo', 'Manchester United', 'Fabrizio Romano'],
    claims: ['Bryan Mbeumo medical prepared', 'Contract runs until 2030 + 1 year'],
    reportedBy: ['Fabrizio Romano'],
    sourceKind: 'transfer',
    confirmationCount: 1,
    confirmedSources: ['Fabrizio Romano'],
    originalText: 'Fabrizio Romano: Bryan Mbeumo set for Manchester United medical and contract until 2030.',
    amharicText: 'ብርያን ኤምቤሞ የሕክምና ምርመራውን ለማከናወን ዝግጅቱን ጨርሷል።',
    ...overrides,
  };
}

test('getCurrentWeekMemories loads rolling 7-day memories and prunes expired older ones', () => {
  const now = 1_700_600_000_000;
  const recent = makeMemory({ id: 'recent', createdAt: now - 2 * 24 * 60 * 60 * 1000 });
  const boundary = makeMemory({ id: 'boundary', createdAt: now - STORY_MEMORY_WINDOW_MS + 1000 });
  const expired = makeMemory({ id: 'expired', createdAt: now - STORY_MEMORY_WINDOW_MS - 1000 });

  const week = getCurrentWeekMemories([expired, boundary, recent], now);
  assert.deepEqual(
    week.map((m) => m.id),
    ['recent', 'boundary']
  );
});

test('searchStoryMemories searches weekly memories across summaries, entities, and attached originals', () => {
  const now = 1_700_005_000_000;
  const m1 = makeMemory({ id: 'm1', createdAt: now - 10_000 });
  const m2 = makeMemory({
    id: 'm2',
    postId: 'post-2',
    storyKey: 'pochettino-wilcox-director',
    storyThreadId: 'thread-director',
    createdAt: now - 5_000,
    channelHandle: '@redbandsite',
    summary:
      'Samuel Luckhurst & Kathryn Walsh (The Sun) say Man Utd unlikely to appoint director before January after Jason Wilcox exit.',
    entities: ['Jason Wilcox', 'Samuel Luckhurst', 'Kathryn Walsh', 'The Sun'],
    claims: ['No director before January'],
    reportedBy: ['Samuel Luckhurst', 'Kathryn Walsh', 'The Sun'],
    originalText: 'Luckhurst and Walsh: Jason Wilcox left Tuesday; January targets include striker.',
  });

  const hits = searchStoryMemories([m1, m2], {
    text: 'Jason Wilcox director January',
    entities: ['Jason Wilcox'],
    now,
  });
  assert.equal(hits.length > 0, true);
  assert.equal(hits[0].memory.id, 'm2');
  assert.ok(hits[0].memory.originalText.includes('Jason Wilcox'));
});

test('canonicalizeReportedSource normalizes Amharic and short aliases consistently', () => {
  assert.equal(canonicalizeReportedSource('ኦርኔስቴን'), 'David Ornstein');
  assert.equal(canonicalizeReportedSource('Romano'), 'Fabrizio Romano');
  assert.equal(canonicalizeReportedSource('Sam Luckhurst'), 'Samuel Luckhurst');
});

test('findFastDeterministicDuplicate spots identical text across another channel while ignoring self ID', () => {
  const mem = makeMemory();
  const hit = findFastDeterministicDuplicate({
    originalText:
      'Fabrizio Romano: Bryan Mbeumo set for Manchester United medical and contract until 2030. @other_channel',
    channelHandle: '@manutd_one',
    weekMemories: [mem],
  });
  assert.ok(hit);
  assert.equal(hit.matchedMemory.id, 'mem-1');

  const selfHit = findFastDeterministicDuplicate({
    originalText: mem.originalText,
    channelHandle: '@tg_mufc',
    postId: 'post-1',
    weekMemories: [mem],
  });
  assert.equal(selfHit, null);
});

test('recordStoryMemory increments thread confirmationCount cleanly when Ornstein joins Romano', () => {
  const now = 1_700_005_000_000;
  const m1 = makeMemory({ id: 'm1', createdAt: now - 10_000 });
  const m2 = makeMemory({
    id: 'm2',
    postId: 'post-2',
    channelHandle: '@news_unitedm',
    createdAt: now,
    reportedBy: ['David Ornstein'],
    confirmedSources: ['David Ornstein'],
    confirmationCount: 1,
  });

  const stored = recordStoryMemory([m1], m2, { now });
  assert.equal(stored.length, 2);
  assert.equal(stored[0].confirmationCount, 2);
  assert.equal(stored[1].confirmationCount, 2);
  assert.deepEqual(stored[0].confirmedSources, ['Fabrizio Romano', 'David Ornstein']);

  const afterRemove = removeMemoryByPostId(stored, 'post-2');
  assert.equal(afterRemove.length, 1);
});
