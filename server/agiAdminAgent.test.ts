import test from 'node:test';
import assert from 'node:assert/strict';
import type { DraftPost, NewsPost } from '../src/types';
import { GeminiKeyPool } from './geminiKeyPool';
import type { StoryMemoryRecord } from './storyMemory';
import {
  MAX_CANDIDATE_POOL_SIZE,
  buildCandidatePool,
  classifyStoryUrgencyAndDaypart,
  getSleepWakePhase,
  getTemporalContext,
  isFreshForTodayPublishing,
  planAgiDecisionsDeterministically,
  runAgiAutonomousDirector,
  zonedWallClockToUtcMs,
} from './agiAdminAgent';

function makePost(overrides: Partial<NewsPost> = {}): NewsPost {
  return {
    id: overrides.id ?? 'post-1',
    channelId: 'ch-1',
    sourceName: overrides.sourceName ?? 'Fabrizio Romano',
    sourceHandle: overrides.sourceHandle ?? '@FabrizioRomano',
    verified: true,
    timestamp: 'now',
    amharicText:
      overrides.amharicText ??
      'ፋብሪዝዮ ሮማኖ | ማንቸስተር ዩናይትድ አዲስ አማካይ ለማስፈረም ንግግር ጀምሯል።',
    originalText:
      overrides.originalText ??
      'Manchester United have opened talks to sign a new midfielder.',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: overrides.viewsCount ?? 1500,
    viewed: false,
    comments: [],
    adjusted: false,
    postedAtMs: overrides.postedAtMs,
    editorialVerdict: overrides.editorialVerdict,
    ...overrides,
  };
}

function makeDraft(overrides: Partial<DraftPost> = {}): DraftPost {
  return {
    id: overrides.id ?? 'draft-1',
    sourceText: overrides.sourceText ?? 'Manchester United training update.',
    amharicText:
      overrides.amharicText ??
      'ማንቸስተር ዩናይትድ በካሪንግተን ልምምድ አድርጓል።',
    sourceName: overrides.sourceName ?? 'MEN',
    sourceHandle: overrides.sourceHandle ?? '@men_mufc',
    mediaItems: overrides.mediaItems ?? [],
    updatedAt: overrides.updatedAt ?? Date.now(),
    timestampLabel: '2m',
    status: overrides.status ?? 'draft',
    ...overrides,
  };
}

test('getTemporalContext computes accurate Africa/Addis_Ababa working window, dual EAT+Ethiopian clocks, and off-hours nextOpeningAtMs', () => {
  // 2026-12-11 12:45 PM EAT == 09:45 UTC == 6:45 ቀን Ethiopian local clock
  const lunchUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 12, 45, 'Africa/Addis_Ababa');
  const lunchCtx = getTemporalContext(lunchUtcMs, { workingStartHour: 7, workingEndHour: 24 });
  assert.equal(lunchCtx.dateKey, '2026-12-11');
  assert.equal(lunchCtx.formattedTime, '12:45');
  assert.equal(lunchCtx.formatted12hTime, '12:45 PM');
  assert.equal(lunchCtx.ethiopianTime, '6:45 ቀን');
  assert.equal(lunchCtx.ethiopianPeriod, 'ቀን');
  assert.equal(lunchCtx.dualTimeLabel, '12:45 PM EAT (6:45 ቀን)');
  assert.match(lunchCtx.formattedDateTime, /12:45 PM EAT.*Friday, December 11, 2026.*6:45 ቀን/);
  assert.equal(lunchCtx.isWithinWorkingHours, true);
  assert.equal(lunchCtx.currentDaypart, 'lunch');

  // Same 12:45 PM EAT under 13:00-24:00 (1 PM / 7:00 ቀን - Midnight) preset -> outside working hours, opens 13:00 EAT
  const onePmCtx = getTemporalContext(lunchUtcMs, { workingStartHour: 13, workingEndHour: 24 });
  assert.equal(onePmCtx.isWithinWorkingHours, false);
  assert.equal(onePmCtx.currentDaypart, 'off_hours');
  const expectedOnePm = zonedWallClockToUtcMs(2026, 12, 11, 13, 0, 'Africa/Addis_Ababa');
  assert.equal(onePmCtx.nextOpeningAtMs, expectedOnePm);

  // 02:30 EAT (overnight quiet hours = 8:30 ሌሊት) -> holds until 07:00 EAT (1:00 ጠዋት) same calendar day
  const nightUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 2, 30, 'Africa/Addis_Ababa');
  const nightCtx = getTemporalContext(nightUtcMs, { workingStartHour: 7, workingEndHour: 24 });
  assert.equal(nightCtx.ethiopianTime, '8:30 ሌሊት');
  assert.equal(nightCtx.isWithinWorkingHours, false);
  assert.equal(nightCtx.currentDaypart, 'off_hours');
  assert.equal(
    nightCtx.nextOpeningAtMs,
    zonedWallClockToUtcMs(2026, 12, 11, 7, 0, 'Africa/Addis_Ababa')
  );
});

test('classifyStoryUrgencyAndDaypart prioritizes breaking news, lunch features, tonight quotes, and rejects expired prematch', () => {
  const morningUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 9, 30, 'Africa/Addis_Ababa');
  const morningCtx = getTemporalContext(morningUtcMs, { workingStartHour: 7, workingEndHour: 24 });

  const breaking = classifyStoryUrgencyAndDaypart({
    amharicText: '🚨 ሰበር: ማንቸስተር ዩናይትድ አሰልጣኙን በይፋ አሰናብቷል !!',
    sourceText: 'BREAKING: Manchester United have officially sacked the manager.',
    viewsCount: 2000,
    averageViews: 1000,
    ageMinutes: 12,
    temporal: morningCtx,
  });
  assert.equal(breaking.urgency, 'breaking');
  assert.equal(breaking.preferredDaypart, 'now');
  assert.equal(breaking.staleExpired, false);

  const lunchFeature = classifyStoryUrgencyAndDaypart({
    amharicText: '#ጥሩ_እይታ | የግሌዘር እና ራትክሊፍ የባለቤትነት ትንታኔ',
    sourceText: 'In-depth ownership and tactical analysis breakdown of INEOS and Glazer structure.',
    viewsCount: 900,
    averageViews: 1000,
    ageMinutes: 45,
    temporal: morningCtx,
  });
  assert.equal(lunchFeature.preferredDaypart, 'lunch');
  assert.equal(lunchFeature.staleExpired, false);

  const tonightQuote = classifyStoryUrgencyAndDaypart({
    amharicText: '🗣️ ሮይ ኪን፡ «ይህ አስገራሚ ካምባክ ነው!» 🔥',
    sourceText: 'Roy Keane: "What an incredible comeback win!"',
    viewsCount: 900,
    averageViews: 1000,
    ageMinutes: 40,
    temporal: morningCtx,
  });
  assert.equal(tonightQuote.preferredDaypart, 'tonight');

  const stalePrematch = classifyStoryUrgencyAndDaypart({
    amharicText: 'ዛሬ ምሽት የሚደረገው ጨዋታ የሚገመተው አሰላለፍ',
    sourceText: 'Predicted lineup for kickoff tonight against Everton',
    viewsCount: 800,
    averageViews: 1000,
    ageMinutes: 24 * 60,
    temporal: morningCtx,
  });
  assert.equal(stalePrematch.staleExpired, true);
});

test('planAgiDecisionsDeterministically enforces 7-day zero-duplication, sends breaking news now, and spaces lunch vs tonight', () => {
  const morningUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 9, 30, 'Africa/Addis_Ababa');
  const temporal = getTemporalContext(morningUtcMs, { workingStartHour: 7, workingEndHour: 24 });

  const posts: NewsPost[] = [
    makePost({
      id: 'breaking-1',
      amharicText: '🚨 ሰበር | ብሩኖ ፈርናንዴዝ እስከ 2029 አዲስ ኮንትራት በይፋ ፈርሟል !!',
      originalText: 'BREAKING: Bruno Fernandes has officially signed a new contract until 2029!',
      postedAtMs: morningUtcMs - 10 * 60_000,
      viewsCount: 4500,
    }),
    makePost({
      id: 'dup-week',
      amharicText: 'ማንቸስተር ዩናይትድ በዚህ ክረምት አዲስ ግብ ጠባቂ ሊያስፈርም ነው',
      originalText: 'Manchester United set to sign new goalkeeper this summer transfer window.',
      postedAtMs: morningUtcMs - 20 * 60_000,
      viewsCount: 1200,
    }),
    makePost({
      id: 'lunch-feature',
      amharicText: '#ጥሩ_እይታ | የማንቸስተር ዩናይትድ የቦርድና የፋይናንስ ትንታኔ',
      originalText: 'Tactical and board financial breakdown on INEOS ownership.',
      postedAtMs: morningUtcMs - 30 * 60_000,
      viewsCount: 1100,
    }),
    makePost({
      id: 'tonight-quote',
      amharicText: '🗣️ ጋሪ ኔቪል፡ «ብሩኖ ድንቅ ብቃት አሳይቷል!» 🔥',
      originalText: 'Gary Neville: "Bruno delivered a brilliant comeback performance!"',
      postedAtMs: morningUtcMs - 35 * 60_000,
      viewsCount: 1400,
    }),
  ];

  const weekMemories: StoryMemoryRecord[] = [
    {
      id: 'mem-1',
      createdAt: morningUtcMs - 2 * 24 * 3_600_000,
      channelHandle: '@FabrizioRomano',
      storyKey: 'gk-summer-2026',
      storyThreadId: 'gk-summer-2026',
      sourceKind: 'transfer',
      summary: 'Manchester United set to sign new goalkeeper this summer transfer window.',
      entities: ['Manchester United'],
      claims: ['sign new goalkeeper'],
      reportedBy: ['Fabrizio Romano'],
      confirmationCount: 1,
      confirmedSources: ['Fabrizio Romano'],
      originalText: 'Manchester United set to sign new goalkeeper this summer transfer window.',
      amharicText: 'ማንቸስተር ዩናይትድ በዚህ ክረምት አዲስ ግብ ጠባቂ ሊያስፈርም ነው',
      publishedToChannel: true,
    },
  ];

  const candidates = buildCandidatePool({ posts, drafts: [], nowMs: morningUtcMs });
  const plan = planAgiDecisionsDeterministically({
    candidates,
    publishedDrafts: [],
    weekMemories,
    temporal,
    lastPublishedAt: morningUtcMs - 180 * 60_000,
    defaultGapMinutes: 120,
    averageViews: 1500,
    autonomousPostEnabled: true,
  });

  const byId = new Map(plan.decisions.map((d) => [d.itemId, d]));
  assert.equal(byId.get('post:breaking-1')?.action, 'post_now');
  assert.equal(byId.get('post:dup-week')?.action, 'skip_reject');
  assert.match(byId.get('post:dup-week')?.reasoning ?? '', /7-day memory/i);

  const lunchDecision = byId.get('post:lunch-feature');
  const tonightDecision = byId.get('post:tonight-quote');
  assert.equal(lunchDecision?.action, 'schedule_slot');
  assert.equal(tonightDecision?.action, 'schedule_slot');
  assert.ok(
    (tonightDecision?.scheduledForMs ?? 0) > (lunchDecision?.scheduledForMs ?? 0),
    'Tonight quote must be paced after lunch feature'
  );
  assert.equal(lunchDecision?.queueOrder, 1);
  assert.equal(tonightDecision?.queueOrder, 2);
});

test('planAgiDecisionsDeterministically holds all posts cleanly during overnight off-hours until morning opening', () => {
  const nightUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 2, 15, 'Africa/Addis_Ababa');
  const temporal = getTemporalContext(nightUtcMs, { workingStartHour: 7, workingEndHour: 24 });

  const draft = makeDraft({
    id: 'night-breaking',
    amharicText: '🚨 ሰበር | ማንቸስተር ዩናይትድ አዲስ ተጫዋች አስፈረመ !!',
    sourceText: 'BREAKING: Manchester United completed signing!',
    updatedAt: nightUtcMs - 5 * 60_000,
  });

  const candidates = buildCandidatePool({ posts: [], drafts: [draft], nowMs: nightUtcMs });
  const plan = planAgiDecisionsDeterministically({
    candidates,
    publishedDrafts: [],
    weekMemories: [],
    temporal,
    lastPublishedAt: null,
    defaultGapMinutes: 120,
    averageViews: 1000,
    autonomousPostEnabled: true,
  });

  assert.equal(plan.decisions.length, 1);
  assert.equal(plan.decisions[0].action, 'hold_for_window');
  assert.equal(plan.decisions[0].preferredDaypart, 'next_opening');
  assert.ok((plan.decisions[0].scheduledForMs ?? 0) >= temporal.nextOpeningAtMs);
});

test('buildCandidatePool skips drafts already committed to a future slot but keeps overdue ones', () => {
  const nowMs = 1_700_003_000_000;
  const futureDraft = makeDraft({
    id: 'future-slot',
    status: 'scheduled',
    scheduledFor: nowMs + 20 * 60_000,
    sourcePostId: 'post-future',
  });
  const dueDraft = makeDraft({
    id: 'overdue-slot',
    status: 'scheduled',
    scheduledFor: nowMs - 60_000,
    sourcePostId: 'post-due',
  });

  const candidates = buildCandidatePool({
    posts: [
      makePost({
        id: 'post-future',
        originalText: 'Manchester United training update.',
        amharicText: 'ማንቸስተር ዩናይትድ በካሪንግተን ልምምድ አድርጓል።',
        postedAtMs: nowMs - 10 * 60_000,
        editorialVerdict: 'approve_new',
      }),
    ],
    drafts: [futureDraft, dueDraft],
    nowMs,
  });

  const ids = candidates.map((c) => c.itemId);
  assert.ok(!ids.includes('draft:future-slot'), 'future slot must not burn verification budget');
  assert.ok(!ids.includes('post:post-future'), 'source post of a future slot is already covered');
  assert.ok(ids.includes('draft:overdue-slot'), 'overdue drafts must stay actionable');
});

test('runAgiAutonomousDirector falls back deterministically when Gemini key pool is empty', async () => {
  const morningUtcMs = zonedWallClockToUtcMs(2026, 12, 11, 10, 0, 'Africa/Addis_Ababa');
  const emptyPool = new GeminiKeyPool([]);

  const result = await runAgiAutonomousDirector({
    pool: emptyPool,
    targetChannel: '@united_editor',
    posts: [
      makePost({
        id: 'p1',
        postedAtMs: morningUtcMs - 20 * 60_000,
      }),
    ],
    drafts: [],
    storyMemories: [],
    lastPublishedAt: null,
    defaultGapMinutes: 120,
    workingStartHour: 7,
    workingEndHour: 24,
    workingTimezone: 'Africa/Addis_Ababa',
    autonomousPostEnabled: true,
    botConfigured: true,
    botIsAdmin: true,
    mtprotoConnected: true,
    nowMs: morningUtcMs,
  });

  assert.equal(result.ok, true);
  assert.equal(result.adminTitle, '𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊');
  assert.equal(result.usedFallback, true);
  assert.equal(result.decisions.length, 1);
});

test('isFreshForTodayPublishing allows only same EAT calendar day within 24 hours', () => {
  const nowUtcMs = zonedWallClockToUtcMs(2026, 12, 19, 10, 0, 'Africa/Addis_Ababa');

  // Same EAT day, 2h ago -> fresh
  const todayFresh = isFreshForTodayPublishing(nowUtcMs - 2 * 3_600_000, nowUtcMs, 'Africa/Addis_Ababa');
  assert.equal(todayFresh.fresh, true);
  assert.equal(todayFresh.postDateKey, '2026-12-19');
  assert.equal(todayFresh.todayDateKey, '2026-12-19');

  // Previous EAT day, only 12h ago (22:00 yesterday) -> blocked as previous_day
  const yesterdayEat = zonedWallClockToUtcMs(2026, 12, 18, 22, 0, 'Africa/Addis_Ababa');
  const prevDay = isFreshForTodayPublishing(yesterdayEat, nowUtcMs, 'Africa/Addis_Ababa');
  assert.equal(prevDay.fresh, false);
  assert.equal(prevDay.reason, 'previous_day');

  // Exactly 24h old -> blocked as older_than_24h
  const older24h = isFreshForTodayPublishing(nowUtcMs - 24 * 3_600_000, nowUtcMs, 'Africa/Addis_Ababa');
  assert.equal(older24h.fresh, false);
  assert.equal(older24h.reason, 'older_than_24h');
});

test('classifyStoryUrgencyAndDaypart rejects 2-day-old / >12h Amharic Crystal Palace squad lineup', () => {
  const nowUtcMs = zonedWallClockToUtcMs(2026, 12, 19, 14, 0, 'Africa/Addis_Ababa');
  const temporal = getTemporalContext(nowUtcMs, { workingStartHour: 7, workingEndHour: 24 });

  const oldLineup = classifyStoryUrgencyAndDaypart({
    amharicText: 'የማንቸስተር ዩናይትድ ስብስብ ከክሪስታል ፓላስ ጋር ለሚደረገው ጨዋታ !!',
    sourceText: 'Manchester United squad for Crystal Palace clash',
    viewsCount: 4000,
    averageViews: 1000,
    ageMinutes: 14 * 60,
    postedAtMs: nowUtcMs - 14 * 60_000 * 60,
    temporal,
  });
  assert.equal(oldLineup.staleExpired, true);

  const twoDayOldLineup = classifyStoryUrgencyAndDaypart({
    amharicText: 'የማንቸስተር ዩናይትድ ስብስብ ከክሪስታል ፓላስ ጋር ለሚደረገው ጨዋታ !!',
    sourceText: 'Manchester United squad for Crystal Palace clash',
    viewsCount: 4000,
    averageViews: 1000,
    ageMinutes: 48 * 60,
    postedAtMs: nowUtcMs - 48 * 3_600_000,
    temporal,
  });
  assert.equal(twoDayOldLineup.staleExpired, true);
});

test('buildCandidatePool drops yesterday/2-day-old posts, sorts newest-first, and caps at latest 200', () => {
  const nowUtcMs = zonedWallClockToUtcMs(2026, 12, 19, 18, 0, 'Africa/Addis_Ababa');
  const posts: NewsPost[] = [];

  // Stale posts: yesterday & 2 days ago
  posts.push(
    makePost({
      id: 'yesterday-post',
      originalText: 'Yesterday news update',
      amharicText: 'የትላንት ዜና',
      postedAtMs: zonedWallClockToUtcMs(2026, 12, 18, 23, 30, 'Africa/Addis_Ababa'),
    }),
    makePost({
      id: 'two-days-old-lineup',
      originalText: 'Crystal Palace match squad',
      amharicText: 'የማንቸስተር ዩናይትድ ስብስብ ከክሪስታል ፓላስ ጋር ለሚደረገው ጨዋታ !!',
      postedAtMs: nowUtcMs - 48 * 3_600_000,
    })
  );

  // 210 fresh posts today (1 minute apart, deliberately inserted out of order)
  for (let i = 0; i < 210; i++) {
    posts.push(
      makePost({
        id: `fresh-${i}`,
        originalText: `Unique fresh story number ${i} from Manchester United today`,
        amharicText: `አዲስ የዛሬ ዜና ${i}`,
        postedAtMs: nowUtcMs - (210 - i) * 60_000,
      })
    );
  }

  const pool = buildCandidatePool({
    posts,
    drafts: [],
    nowMs: nowUtcMs,
    timezone: 'Africa/Addis_Ababa',
    maxCandidates: MAX_CANDIDATE_POOL_SIZE,
  });

  assert.equal(pool.length, 200);
  assert.equal(pool[0].rawId, 'fresh-209', 'newest fresh post must be at index 0');
  assert.equal(pool[199].rawId, 'fresh-10', 'oldest kept post must be the 200th newest');
  assert.ok(pool.every((c) => c.rawId !== 'yesterday-post' && c.rawId !== 'two-days-old-lineup'));
  for (let i = 1; i < pool.length; i++) {
    assert.ok(pool[i - 1].postedAtMs >= pool[i].postedAtMs, 'pool must be sorted newest-first');
  }
});

test('getSleepWakePhase enforces exact 18-hour Ethiopian sleep/wake cycle (5:00 notice, 5:50 warn, 6:00 no-post, 6:10-12:00 no-LLM, 12:00-1:00 prep, 1:00 opening)', () => {
  // 23:00 EAT (5:00 ምሽት) -> wind_down notice (1h left)
  const windDown = getSleepWakePhase(
    zonedWallClockToUtcMs(2026, 12, 19, 23, 0, 'Africa/Addis_Ababa'),
    { timezone: 'Africa/Addis_Ababa' }
  );
  assert.equal(windDown.phase, 'wind_down');
  assert.equal(windDown.isWindDownNotice, true);
  assert.equal(windDown.allowChannelPost, true);
  assert.equal(windDown.allowLlmCalls, true);
  assert.equal(windDown.workingHoursCount, 18);

  // 23:50 EAT (5:50 ምሽት) -> closing_grace warning (10m to midnight)
  const warn550 = getSleepWakePhase(
    zonedWallClockToUtcMs(2026, 12, 19, 23, 50, 'Africa/Addis_Ababa'),
    { timezone: 'Africa/Addis_Ababa' }
  );
  assert.equal(warn550.phase, 'closing_grace');
  assert.equal(warn550.isClosingWarning, true);
  assert.equal(warn550.allowChannelPost, true);
  assert.equal(warn550.allowLlmCalls, true);

  // 00:05 EAT (6:05 ሌሊት) -> closing_grace hard NO-POST at midnight, settle until 00:10
  const midnightSettle = getSleepWakePhase(
    zonedWallClockToUtcMs(2026, 12, 20, 0, 5, 'Africa/Addis_Ababa'),
    { timezone: 'Africa/Addis_Ababa' }
  );
  assert.equal(midnightSettle.phase, 'closing_grace');
  assert.equal(midnightSettle.isClosingWarning, true);
  assert.equal(midnightSettle.isMidnightClosed, true);
  assert.equal(midnightSettle.allowChannelPost, false);
  assert.equal(midnightSettle.allowLlmCalls, true);

  // 00:10 EAT (6:10 ሌሊት) & 02:30 EAT (8:30 ሌሊት) -> deep_sleep, ZERO posts & ZERO LLM calls
  for (const [h, m] of [
    [0, 10],
    [2, 30],
    [5, 59],
  ] as const) {
    const sleep = getSleepWakePhase(
      zonedWallClockToUtcMs(2026, 12, 20, h, m, 'Africa/Addis_Ababa'),
      { timezone: 'Africa/Addis_Ababa' }
    );
    assert.equal(sleep.phase, 'deep_sleep');
    assert.equal(sleep.allowChannelPost, false);
    assert.equal(sleep.allowLlmCalls, false);
  }

  // 06:00 & 06:45 EAT (12:00 & 12:45 ጠዋት) -> pre_dawn_prep, LLM allowed for dedup/order, NO channel posts yet
  for (const m of [0, 45]) {
    const prep = getSleepWakePhase(
      zonedWallClockToUtcMs(2026, 12, 20, 6, m, 'Africa/Addis_Ababa'),
      { timezone: 'Africa/Addis_Ababa' }
    );
    assert.equal(prep.phase, 'pre_dawn_prep');
    assert.equal(prep.allowChannelPost, false);
    assert.equal(prep.allowLlmCalls, true);
    assert.equal(prep.allowPrepOnly, true);
    assert.equal(prep.requiresMorningGreetingFirst, true);
    assert.equal(
      prep.nextFirstPostAtMs,
      zonedWallClockToUtcMs(2026, 12, 20, 7, 0, 'Africa/Addis_Ababa')
    );
  }

  // 07:00 EAT (1:00 ጠዋት) -> active, Good Morning prioritized first
  const opening = getSleepWakePhase(
    zonedWallClockToUtcMs(2026, 12, 20, 7, 0, 'Africa/Addis_Ababa'),
    { timezone: 'Africa/Addis_Ababa', morningGreetingSentDateKey: null }
  );
  assert.equal(opening.phase, 'active');
  assert.equal(opening.allowChannelPost, true);
  assert.equal(opening.allowLlmCalls, true);
  assert.equal(opening.requiresMorningGreetingFirst, true);
});

test('planAgiDecisionsDeterministically during pre_dawn_prep (06:30 EAT / 12:30 ጠዋት) orders posts without sending before 07:00 EAT', () => {
  const prepUtcMs = zonedWallClockToUtcMs(2026, 12, 20, 6, 30, 'Africa/Addis_Ababa');
  const temporal = getTemporalContext(prepUtcMs, { workingStartHour: 6, workingEndHour: 24 });
  assert.equal(temporal.sleep.phase, 'pre_dawn_prep');
  assert.equal(temporal.isWithinWorkingHours, false);

  const breakingDraft = makeDraft({
    id: 'prep-breaking',
    amharicText: '🚨 ሰበር | ማንቸስተር ዩናይትድ አዲስ ተጫዋች አስፈረመ !!',
    sourceText: 'BREAKING: Manchester United completed signing!',
    updatedAt: prepUtcMs - 10 * 60_000,
  });

  const candidates = buildCandidatePool({
    posts: [],
    drafts: [breakingDraft],
    nowMs: prepUtcMs,
    timezone: 'Africa/Addis_Ababa',
  });
  const plan = planAgiDecisionsDeterministically({
    candidates,
    publishedDrafts: [],
    weekMemories: [],
    temporal,
    lastPublishedAt: null,
    defaultGapMinutes: 15,
    averageViews: 1000,
    autonomousPostEnabled: true,
  });

  assert.equal(plan.decisions.length, 1);
  assert.equal(plan.decisions[0].action, 'hold_for_window');
  assert.match(plan.decisions[0].reasoning, /Good Morning/i);
  assert.ok(
    (plan.decisions[0].scheduledForMs ?? 0) >=
      zonedWallClockToUtcMs(2026, 12, 20, 7, 0, 'Africa/Addis_Ababa'),
    'Must hold strictly until >= 07:00 EAT (1:00 ጠዋት)'
  );
});
