import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTemporalContext,
  mergeDirectorAiResult,
  sanitizeAgiReflectionNote,
  upsertAgiReflectionNotes,
} from './agiAdminAgent.js';
import { buildAgiAdminSystemInstruction, loadAgiAdminPrompts } from './prompts.js';
import type { StoryMemoryRecord } from './storyMemory.js';

const NOW_EAT_NOON = Date.parse('2026-12-19T09:00:00.000Z'); // 12:00 PM EAT (6:00 ቀን)

function makeMemory(overrides: Partial<StoryMemoryRecord> = {}): StoryMemoryRecord {
  return {
    id: 'mem-rooney-1',
    storyKey: 'rooney-interview',
    storyThreadId: 'thread-rooney-1',
    createdAt: NOW_EAT_NOON - 20 * 60_000,
    channelHandle: '@tg_mufc',
    summary: 'Wayne Rooney criticizes slow buildup play.',
    entities: ['Wayne Rooney', 'Manchester United'],
    claims: ['slow buildup'],
    reportedBy: ['Wayne Rooney'],
    sourceKind: 'pundit_quote',
    confirmationCount: 1,
    confirmedSources: ['Wayne Rooney'],
    originalText: 'Wayne Rooney: We were too slow in buildup.',
    amharicText: 'ሩኒ ስለ ጨዋታው ዝግመት ተናግሯል።',
    publishedToChannel: true,
    originalPostRef: {
      postId: 'post-rooney-1',
      channelHandle: '@tg_mufc',
      postedAtMs: NOW_EAT_NOON - 25 * 60_000,
      postedAtIso: new Date(NOW_EAT_NOON - 25 * 60_000).toISOString(),
      publishedAtMs: NOW_EAT_NOON - 20 * 60_000,
      publishedTelegramMessageId: 5102,
    },
    ...overrides,
  };
}

test('loadAgiAdminPrompts includes self-awareness-memory-skill.md', () => {
  const loaded = loadAgiAdminPrompts(true);
  assert.ok(loaded.selfAwarenessSkill && loaded.selfAwarenessSkill.includes('edit_existing'));
  assert.ok(loaded.selfAwarenessSkill?.includes('reply_continue'));

  const systemInstruction = buildAgiAdminSystemInstruction('@united_editor');
  assert.ok(systemInstruction.includes('Self-Awareness, Thread Coherence & Continuous Learning Skill'));
  assert.ok(systemInstruction.includes('newReflection'));
});

test('mergeDirectorAiResult allows grounded edit_existing and appends double watermark', () => {
  const temporal = getTemporalContext(NOW_EAT_NOON);
  const mem = makeMemory({ id: 'mem-lb-1', originalPostRef: { postId: 'p1', channelHandle: '@news', postedAtMs: NOW_EAT_NOON - 1000, postedAtIso: new Date(NOW_EAT_NOON - 1000).toISOString(), publishedTelegramMessageId: 5098 } });

  const merged = mergeDirectorAiResult({
    raw: {
      situationAnalysis: 'Upgraded Benfica LB report.',
      temporalAssessment: '12:00 PM EAT / 6:00 ቀን',
      decisions: [
        {
          itemId: 'post:lb-better',
          action: 'edit_existing',
          urgency: 'high',
          preferredDaypart: 'now',
          scheduledOffsetMinutes: 0,
          queueOrder: 0,
          targetMemoryId: 'mem-lb-1',
          targetTelegramMessageId: 5098,
          editedPostText: 'ማንቸስተር ዩናይትድ የቤንፊካውን የግራ መስመር ተከላካይ በ€35 ሚሊዮን መልቀቂያ አንቀጽ እየተከታተለ ነው።',
          reasoning: 'Duplicate carries exact €35M release clause missing from msgId:5098.',
        },
      ],
      newReflection: {
        category: 'merge_edit',
        lesson: 'Prefer edit_existing over skip_reject whenever a duplicate supplies verified fee figures missing from the published post.',
        evidence: 'Upgraded msgId:5098 with €35M release clause.',
      },
    },
    deterministicPlan: {
      situationAnalysis: 'det',
      temporalAssessment: 'det',
      decisions: [
        {
          itemId: 'post:lb-better',
          itemKind: 'post',
          action: 'skip_reject',
          urgency: 'low',
          preferredDaypart: 'now',
          scheduledForMs: null,
          queueOrder: 0,
          reasoning: 'Duplicate topic detected in 7-day memory.',
        },
      ],
    },
    temporal,
    nowMs: NOW_EAT_NOON,
    weekMemories: [mem],
    targetChannel: '@united_editor',
  });

  assert.equal(merged.decisions[0].action, 'edit_existing');
  assert.equal(merged.decisions[0].targetTelegramMessageId, 5098);
  assert.ok(merged.decisions[0].editedPostText?.includes('@united_editor\n@united_editor'));
  assert.equal(merged.newReflection?.category, 'merge_edit');
});

test('mergeDirectorAiResult allows grounded reply_continue and blocks hallucinated message IDs', () => {
  const temporal = getTemporalContext(NOW_EAT_NOON);
  const mem = makeMemory();

  const merged = mergeDirectorAiResult({
    raw: {
      decisions: [
        {
          itemId: 'post:rooney-2',
          action: 'reply_continue',
          urgency: 'normal',
          preferredDaypart: 'now',
          scheduledOffsetMinutes: 0,
          queueOrder: 1,
          targetMemoryId: 'mem-rooney-1',
          replyToMessageId: 5102,
          reasoning: 'Second part of Wayne Rooney interview — connect via native reply.',
        },
        {
          itemId: 'post:hallucinated-edit',
          action: 'edit_existing',
          urgency: 'high',
          preferredDaypart: 'now',
          scheduledOffsetMinutes: 0,
          queueOrder: 0,
          targetTelegramMessageId: 999999,
          editedPostText: 'Fake message target should never be trusted.',
          reasoning: 'Testing hallucinated ID guard.',
        },
        {
          itemId: 'post:hallucinated-reply',
          action: 'reply_continue',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledOffsetMinutes: 15,
          queueOrder: 2,
          replyToMessageId: 888888,
          reasoning: 'Testing hallucinated reply ID guard.',
        },
      ],
    },
    deterministicPlan: {
      situationAnalysis: 'det',
      temporalAssessment: 'det',
      decisions: [
        {
          itemId: 'post:rooney-2',
          itemKind: 'post',
          action: 'schedule_slot',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledForMs: NOW_EAT_NOON + 15 * 60_000,
          queueOrder: 1,
          reasoning: 'det',
        },
        {
          itemId: 'post:hallucinated-edit',
          itemKind: 'post',
          action: 'schedule_slot',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledForMs: NOW_EAT_NOON + 30 * 60_000,
          queueOrder: 2,
          reasoning: 'det',
        },
        {
          itemId: 'post:hallucinated-reply',
          itemKind: 'post',
          action: 'schedule_slot',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledForMs: NOW_EAT_NOON + 45 * 60_000,
          queueOrder: 3,
          reasoning: 'det',
        },
      ],
    },
    temporal,
    nowMs: NOW_EAT_NOON,
    weekMemories: [mem],
    targetChannel: '@united_editor',
  });

  const rooney = merged.decisions.find((d) => d.itemId === 'post:rooney-2');
  const badEdit = merged.decisions.find((d) => d.itemId === 'post:hallucinated-edit');
  const badReply = merged.decisions.find((d) => d.itemId === 'post:hallucinated-reply');

  assert.equal(rooney?.action, 'reply_continue');
  assert.equal(rooney?.replyToMessageId, 5102);
  assert.equal(badEdit?.action, 'skip_reject');
  assert.equal(badEdit?.targetTelegramMessageId, undefined);
  assert.equal(badReply?.action, 'schedule_slot');
  assert.equal(badReply?.replyToMessageId, undefined);
});

test('mergeDirectorAiResult refuses edit_existing override on stale posts', () => {
  const temporal = getTemporalContext(NOW_EAT_NOON);
  const mem = makeMemory();

  const merged = mergeDirectorAiResult({
    raw: {
      decisions: [
        {
          itemId: 'post:stale-item',
          action: 'edit_existing',
          targetMemoryId: 'mem-rooney-1',
          targetTelegramMessageId: 5102,
          editedPostText: 'This stale 2-day-old post must never overwrite live channel.',
          reasoning: 'Attempted override on stale post.',
        },
      ],
    },
    deterministicPlan: {
      situationAnalysis: 'det',
      temporalAssessment: 'det',
      decisions: [
        {
          itemId: 'post:stale-item',
          itemKind: 'post',
          action: 'skip_reject',
          urgency: 'low',
          preferredDaypart: 'off_hours',
          scheduledForMs: null,
          queueOrder: 0,
          reasoning: 'Stale post outside today window (>24h).',
        },
      ],
    },
    temporal,
    nowMs: NOW_EAT_NOON,
    weekMemories: [mem],
  });

  assert.equal(merged.decisions[0].action, 'skip_reject');
});

test('upsertAgiReflectionNotes deduplicates lessons and caps rolling memory', () => {
  const n1 = sanitizeAgiReflectionNote(
    {
      category: 'thread_coherence',
      lesson: 'Group multi-part manager quotes consecutively via reply_continue before unrelated filler.',
      evidence: 'Rooney thread',
    },
    NOW_EAT_NOON
  );
  const n2 = sanitizeAgiReflectionNote(
    {
      category: 'thread_coherence',
      lesson: 'group multi-part manager quotes consecutively via reply_continue before unrelated filler!',
      evidence: 'Amorim presser',
    },
    NOW_EAT_NOON + 1000
  );
  assert.ok(n1 && n2);
  const list = upsertAgiReflectionNotes([n1], n2);
  assert.equal(list.length, 1);
  assert.equal(list[0].evidence, 'Amorim presser');

  assert.equal(sanitizeAgiReflectionNote({ lesson: 'too short' }), null);
});

test('mergeDirectorAiResult preserves replyToMessageId and scheduledForMs on deferred or off-hours reply_continue', () => {
  const mem = makeMemory();
  const workingTemporal = getTemporalContext(NOW_EAT_NOON);
  const offHoursNow = Date.parse('2026-12-19T00:15:00.000Z'); // 03:15 EAT (sleep hours)
  const offHoursTemporal = getTemporalContext(offHoursNow);

  const deferredMerged = mergeDirectorAiResult({
    raw: {
      decisions: [
        {
          itemId: 'post:rooney-part2',
          action: 'reply_continue',
          urgency: 'normal',
          preferredDaypart: 'now',
          scheduledOffsetMinutes: 0,
          queueOrder: 1,
          targetMemoryId: 'mem-rooney-1',
          replyToMessageId: 5102,
          reasoning: 'Immediate Part 2 reply.',
        },
        {
          itemId: 'post:rooney-part3',
          action: 'reply_continue',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledOffsetMinutes: 8,
          queueOrder: 2,
          targetMemoryId: 'mem-rooney-1',
          replyToMessageId: 5102,
          reasoning: 'Deferred Part 3 reply spaced 8m later.',
        },
      ],
    },
    deterministicPlan: {
      situationAnalysis: 'det',
      temporalAssessment: 'det',
      decisions: [
        {
          itemId: 'post:rooney-part2',
          itemKind: 'post',
          action: 'schedule_slot',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledForMs: NOW_EAT_NOON + 10 * 60_000,
          queueOrder: 1,
          reasoning: 'det',
        },
        {
          itemId: 'post:rooney-part3',
          itemKind: 'post',
          action: 'schedule_slot',
          urgency: 'normal',
          preferredDaypart: 'lunch',
          scheduledForMs: NOW_EAT_NOON + 25 * 60_000,
          queueOrder: 2,
          reasoning: 'det',
        },
      ],
    },
    temporal: workingTemporal,
    nowMs: NOW_EAT_NOON,
    weekMemories: [mem],
  });

  const part2 = deferredMerged.decisions.find((d) => d.itemId === 'post:rooney-part2');
  const part3 = deferredMerged.decisions.find((d) => d.itemId === 'post:rooney-part3');
  assert.equal(part2?.action, 'reply_continue');
  assert.equal(part2?.scheduledForMs, null);
  assert.equal(part2?.replyToMessageId, 5102);

  assert.equal(part3?.action, 'reply_continue');
  assert.equal(part3?.replyToMessageId, 5102);
  assert.ok(typeof part3?.scheduledForMs === 'number' && part3.scheduledForMs >= NOW_EAT_NOON + 8 * 60_000);

  const offHoursMerged = mergeDirectorAiResult({
    raw: {
      decisions: [
        {
          itemId: 'post:rooney-morning',
          action: 'reply_continue',
          urgency: 'normal',
          preferredDaypart: 'morning',
          scheduledOffsetMinutes: 0,
          queueOrder: 1,
          targetMemoryId: 'mem-rooney-1',
          replyToMessageId: 5102,
          reasoning: 'Continue Rooney thread at morning opening.',
        },
      ],
    },
    deterministicPlan: {
      situationAnalysis: 'det',
      temporalAssessment: 'det',
      decisions: [
        {
          itemId: 'post:rooney-morning',
          itemKind: 'post',
          action: 'hold_for_window',
          urgency: 'normal',
          preferredDaypart: 'next_opening',
          scheduledForMs: offHoursTemporal.nextOpeningAtMs,
          queueOrder: 1,
          reasoning: 'det',
        },
      ],
    },
    temporal: offHoursTemporal,
    nowMs: offHoursNow,
    weekMemories: [mem],
  });

  assert.equal(offHoursMerged.decisions[0].action, 'hold_for_window');
  assert.equal(offHoursMerged.decisions[0].replyToMessageId, 5102);
  assert.ok(typeof offHoursMerged.decisions[0].scheduledForMs === 'number');
});

