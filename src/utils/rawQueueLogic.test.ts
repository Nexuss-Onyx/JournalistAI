import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueueRawPosts,
  queuedRawPostToPulled,
  removePublishedPostFromFeed,
  removeQueuedRawPost,
  sanitizeRawQueue,
} from './rawQueueLogic';
import type { NewsPost, PulledTelegramPost, QueuedRawPost } from '../types';

const makePulled = (overrides: Partial<PulledTelegramPost> = {}): PulledTelegramPost => ({
  id: 'tg-utdplug-101',
  messageId: 101,
  channelId: 'ch-utdplug',
  channelName: 'UtdPlug',
  channelHandle: '@utdplug',
  verified: true,
  text: '🚨 Breaking news from Carrington.',
  mediaItems: [],
  postedAtMs: 1_700_000_000_000,
  timestamp: '1m',
  ...overrides,
});

const makeFeedPost = (overrides: Partial<NewsPost> = {}): NewsPost => ({
  id: 'tg-utdplug-101',
  channelId: 'ch-utdplug',
  sourceName: 'UtdPlug',
  sourceHandle: '@utdplug',
  verified: true,
  timestamp: '1m',
  amharicText: '🚨 ከካሪንግተን የወጣ ሰበር ዜና።',
  originalText: '🚨 Breaking news from Carrington.',
  upCount: 0,
  downCount: 0,
  vote: null,
  bookmarked: false,
  viewsCount: 0,
  viewed: false,
  comments: [],
  adjusted: false,
  ...overrides,
});

test('enqueueRawPosts accumulates raw original messages and excludes deleted or already-processed posts', () => {
  const first = enqueueRawPosts([], [
    makePulled({ id: 'tg-utdplug-102', messageId: 102, text: 'Second raw message' }),
    makePulled({ id: 'tg-utdplug-101', messageId: 101, text: 'First raw message' }),
    makePulled({ id: 'tg-utdplug-100', messageId: 100, text: 'Already processed' }),
    makePulled({ id: 'tg-utdplug-99', messageId: 99, text: 'Already deleted/posted' }),
  ], {
    existingPostIds: ['tg-utdplug-100'],
    deletedPostIds: ['tg-utdplug-99'],
    now: 5000,
  });

  assert.equal(first.addedCount, 2);
  assert.deepEqual(
    first.queue.map((item) => item.id),
    ['tg-utdplug-101', 'tg-utdplug-102']
  );
  assert.equal(first.queue[0].originalText, 'First raw message');

  // Re-polling same IDs must not duplicate them in Queue
  const duplicatePoll = enqueueRawPosts(first.queue, [
    makePulled({ id: 'tg-utdplug-101', messageId: 101 }),
    makePulled({ id: 'tg-utdplug-103', messageId: 103, text: 'Third raw message' }),
  ], { now: 6000 });

  assert.equal(duplicatePoll.addedCount, 1);
  assert.deepEqual(
    duplicatePoll.queue.map((item) => item.id),
    ['tg-utdplug-101', 'tg-utdplug-102', 'tg-utdplug-103']
  );

  // Once processed or rejected, removing gets rid of it from Queue
  const afterProcessed = removeQueuedRawPost(duplicatePoll.queue, 'tg-utdplug-101');
  assert.deepEqual(
    afterProcessed.map((item) => item.id),
    ['tg-utdplug-102', 'tg-utdplug-103']
  );
});

test('sanitizeRawQueue removes entries that entered Feed or were deleted and queuedRawPostToPulled preserves original raw text', () => {
  const items: QueuedRawPost[] = [
    {
      id: 'tg-a-1',
      messageId: 1,
      channelId: 'ch-a',
      channelName: 'A',
      channelHandle: '@a',
      verified: false,
      originalText: 'Raw one',
      mediaItems: [],
      postedAtMs: 1000,
      timestamp: '1m',
      queuedAt: 2000,
      status: 'queued',
    },
    {
      id: 'tg-a-2',
      messageId: 2,
      channelId: 'ch-a',
      channelName: 'A',
      channelHandle: '@a',
      verified: false,
      originalText: 'Raw two',
      mediaItems: [],
      postedAtMs: 1500,
      timestamp: 'now',
      queuedAt: 2500,
      status: 'queued',
    },
  ];

  const sanitized = sanitizeRawQueue(items, { existingPostIds: ['tg-a-1'] });
  assert.deepEqual(sanitized.map((i) => i.id), ['tg-a-2']);

  const pulled = queuedRawPostToPulled(sanitized[0]);
  assert.equal(pulled.text, 'Raw two');
  assert.equal(pulled.originalText, 'Raw two');
});

test('removePublishedPostFromFeed removes processed posts posted to Telegram channel from feed & pending and tombstones them', () => {
  const p1 = makeFeedPost({ id: 'post-1' });
  const p2 = makeFeedPost({ id: 'post-2' });
  const pending = makeFeedPost({ id: 'post-3' });

  const result = removePublishedPostFromFeed({
    posts: [p1, p2],
    pendingPosts: [pending],
    deletedPostIds: ['older-id'],
    postIds: ['post-1', 'post-3'],
  });

  assert.deepEqual(result.posts.map((p) => p.id), ['post-2']);
  assert.deepEqual(result.pendingPosts, []);
  assert.ok(result.deletedPostIds.includes('older-id'));
  assert.ok(result.deletedPostIds.includes('post-1'));
  assert.ok(result.deletedPostIds.includes('post-3'));
});
