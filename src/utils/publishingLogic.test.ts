import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFeedAverageViews,
  computeLogicalDraftSchedule,
  formatScheduledTimeLabel,
  getDueScheduledDrafts,
  guardAgentToolExecution,
  normalizeTargetChannelInput,
  parseScheduleInstruction,
} from './publishingLogic';
import type { DraftPost, NewsPost } from '../types';

function makeDraft(overrides: Partial<DraftPost> = {}): DraftPost {
  return {
    id: overrides.id ?? 'draft-1',
    sourceText: 'Source story',
    amharicText: 'የአማርኛ ዜና',
    sourceName: 'Source',
    sourceHandle: '@source',
    mediaItems: [],
    updatedAt: 1_000,
    timestampLabel: 'now',
    ...overrides,
  };
}

function makePost(id: string, viewsCount: number): NewsPost {
  return {
    id,
    channelId: 'ch-1',
    sourceName: 'Channel',
    sourceHandle: '@channel',
    verified: true,
    timestamp: 'now',
    amharicText: 'ዜና',
    originalText: 'News',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount,
    viewed: true,
    comments: [],
    adjusted: false,
  };
}

test('normalizeTargetChannelInput validates usernames, t.me links, and numeric channel IDs', () => {
  const handle = normalizeTargetChannelInput('@Ethio_News');
  assert.equal(handle.ok, true);
  if (handle.ok) {
    assert.equal(handle.chatId, '@Ethio_News');
    assert.equal(handle.isNumericId, false);
  }

  const link = normalizeTargetChannelInput('https://t.me/s/ethiosportnews/42');
  assert.equal(link.ok, true);
  if (link.ok) {
    assert.equal(link.chatId, '@ethiosportnews');
  }

  const numeric = normalizeTargetChannelInput('-1001987654321');
  assert.equal(numeric.ok, true);
  if (numeric.ok) {
    assert.equal(numeric.chatId, '-1001987654321');
    assert.equal(numeric.isNumericId, true);
  }

  const invalidInvite = normalizeTargetChannelInput('https://t.me/+AbCdEfGh');
  assert.equal(invalidInvite.ok, false);
});

test('parseScheduleInstruction extracts hour/minute gaps and average-view pacing', () => {
  const parsedHours = parseScheduleInstruction('Pace posts with 3 hour gaps and check average views');
  assert.equal(parsedHours.gapMinutes, 180);
  assert.equal(parsedHours.prioritizeByViews, true);

  const parsedMinutes = parseScheduleInstruction('send every 45 mins in chronological order');
  assert.equal(parsedMinutes.gapMinutes, 45);
  assert.equal(parsedMinutes.chronologicalFirst, true);

  const parsedThreshold = parseScheduleInstruction('2h gap, at least 150 views');
  assert.equal(parsedThreshold.gapMinutes, 120);
  assert.equal(parsedThreshold.minTargetViews, 150);
});

test('computeLogicalDraftSchedule orders logically by average views and spaces timestamps by hour gap', () => {
  const now = 1_700_000_000_000;
  const posts = [makePost('p1', 100), makePost('p2', 300)]; // avg = 200
  assert.equal(computeFeedAverageViews(posts), 200);

  const drafts = [
    makeDraft({ id: 'd-low', updatedAt: 1000, sourceViewsCount: 80 }),
    makeDraft({ id: 'd-high', updatedAt: 2000, sourceViewsCount: 320 }),
    makeDraft({ id: 'd-already-sent', status: 'published', publishedAt: now - 5000 }),
  ];

  const scheduled = computeLogicalDraftSchedule({
    drafts,
    posts,
    instruction: 'Space every 2 hours and prioritize average views',
    lastPublishedAt: null,
    now,
  });

  assert.equal(scheduled.gapMinutes, 120);
  assert.equal(scheduled.averageViews, 200);

  const first = scheduled.drafts[0];
  const second = scheduled.drafts[1];
  const third = scheduled.drafts[2];

  // High-view story comes before low-view story
  assert.equal(first.id, 'd-high');
  assert.equal(first.queueOrder, 1);
  assert.equal(first.status, 'scheduled');
  assert.equal(first.scheduledFor, now + 120 * 60_000);

  // Low-view story gets delayed pacing (1.5x gap = 3h after first)
  assert.equal(second.id, 'd-low');
  assert.equal(second.queueOrder, 2);
  assert.equal(second.scheduledFor, (first.scheduledFor ?? 0) + 180 * 60_000);
  assert.match(second.pacingReason ?? '', /delayed/);

  // Already published draft stays untouched at end
  assert.equal(third.id, 'd-already-sent');
  assert.equal(third.status, 'published');
});

test('getDueScheduledDrafts returns only due unpublished scheduled drafts in logical queue order', () => {
  const now = 1_700_000_000_000;
  const due2 = makeDraft({ id: 'd2', status: 'scheduled', queueOrder: 2, scheduledFor: now - 1000 });
  const due1 = makeDraft({ id: 'd1', status: 'scheduled', queueOrder: 1, scheduledFor: now - 500 });
  const future = makeDraft({ id: 'd3', status: 'scheduled', queueOrder: 3, scheduledFor: now + 60_000 });
  const plain = makeDraft({ id: 'd4', status: 'draft' });
  const sent = makeDraft({
    id: 'd5',
    status: 'scheduled',
    queueOrder: 0,
    scheduledFor: now - 2000,
    publishedAt: now - 1000,
  });

  const due = getDueScheduledDrafts([due2, future, plain, due1, sent], now);
  assert.deepEqual(
    due.map((d) => d.id),
    ['d1', 'd2']
  );
  assert.equal(formatScheduledTimeLabel(now - 500, now), 'Due now');
});

test('guardAgentToolExecution blocks autonomous publish_post unless autonomousPostEnabled and channel configured', () => {
  const blockedByToggle = guardAgentToolExecution({
    requestedTool: 'publish_post',
    autonomousPostEnabled: false,
    hasTargetChannel: true,
  });
  assert.equal(blockedByToggle.effectiveTool, 'draft_post');
  assert.equal(blockedByToggle.downgradedFromPublish, true);

  const blockedByChannel = guardAgentToolExecution({
    requestedTool: 'publish_post',
    autonomousPostEnabled: true,
    hasTargetChannel: false,
  });
  assert.equal(blockedByChannel.effectiveTool, 'draft_post');
  assert.equal(blockedByChannel.downgradedFromPublish, true);

  const allowed = guardAgentToolExecution({
    requestedTool: 'publish_post',
    autonomousPostEnabled: true,
    hasTargetChannel: true,
  });
  assert.equal(allowed.effectiveTool, 'publish_post');
  assert.equal(allowed.downgradedFromPublish, false);
});
