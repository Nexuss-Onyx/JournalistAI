import test from 'node:test';
import assert from 'node:assert/strict';
import type { DraftPost, NewsPost } from '../src/types.js';
import type { AgiCandidateItem } from './agiAdminAgent.js';
import { GeminiKeyPool } from './geminiKeyPool.js';
import {
  buildCandidateMemoryRecord,
  enforcePreAgiVerdictPolicy,
  formatOriginalPointerLabel,
  runPreAgiCandidateVerification,
  runPreAgiVerificationLoop,
} from './preAgiVerdictAgent.js';
import { buildOriginalPostPointer, type StoryMemoryRecord } from './storyMemory.js';

function makeCandidate(overrides: Partial<AgiCandidateItem> = {}): AgiCandidateItem {
  return {
    itemId: 'post:tg_mufc-101',
    itemKind: 'post',
    rawId: 'tg_mufc-101',
    sourcePostId: 'tg_mufc-101',
    sourceHandle: '@tg_mufc',
    sourceName: 'TG MUFC',
    postedAtMs: 1_700_000_000_000,
    ageMinutes: 5,
    viewsCount: 2500,
    amharicText:
      'ፋብሪዝዮ ሮማኖ እንዳስታወቀው ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ተስማምቷል።',
    sourceText:
      'Fabrizio Romano: Bryan Mbeumo agrees terms to join Manchester United on a contract until 2030 plus one-year option.',
    hasMedia: false,
    ...overrides,
  };
}

function makeSourcePost(overrides: Partial<NewsPost> = {}): NewsPost {
  return {
    id: 'tg_mufc-101',
    channelId: 'ch-1',
    sourceName: 'TG MUFC',
    sourceHandle: '@tg_mufc',
    verified: true,
    timestamp: 'Just now',
    postedAtMs: 1_700_000_000_000,
    telegramMessageId: 101,
    amharicText:
      'ፋብሪዝዮ ሮማኖ እንዳስታወቀው ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ተስማምቷል።',
    englishText:
      'Fabrizio Romano reports Bryan Mbeumo agreed personal terms with Manchester United until 2030 plus a one-year option.',
    originalText:
      'Fabrizio Romano: Bryan Mbeumo agrees terms to join Manchester United on a contract until 2030 plus one-year option.',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 2500,
    viewed: false,
    comments: [],
    adjusted: false,
    ...overrides,
  };
}

function makeRichMemory(overrides: Partial<StoryMemoryRecord> = {}): StoryMemoryRecord {
  const postedAtMs = overrides.postedAtMs ?? 1_700_000_000_000;
  const channelHandle = overrides.channelHandle ?? '@tg_mufc';
  const postId = overrides.postId ?? 'tg_mufc-101';
  const messageId = overrides.messageId ?? 101;
  return {
    id: `mem-${postId}`,
    postId,
    storyKey: 'bryan-mbeumo-man-utd-2030-agreement',
    storyThreadId: 'thread-bryan-mbeumo-man-utd-2030-agreement',
    createdAt: postedAtMs,
    postedAtMs,
    postedAtIso: new Date(postedAtMs).toISOString(),
    channelHandle,
    channelName: 'TG MUFC',
    messageId,
    summary:
      'Fabrizio Romano reports Bryan Mbeumo reached full personal agreement with Manchester United on a contract running until 2030 with a +1 year club option.',
    entities: ['Bryan Mbeumo', 'Manchester United', 'Fabrizio Romano'],
    claims: [
      'Bryan Mbeumo agreed personal terms with Manchester United',
      'Contract runs until 2030 plus a one-year club option',
    ],
    uniqueMarkers: ['2030', '+1 year option', 'personal terms agreed'],
    reportedBy: ['Fabrizio Romano'],
    sourceKind: 'transfer',
    confirmationCount: 1,
    confirmedSources: ['Fabrizio Romano'],
    originalText:
      'Fabrizio Romano: Bryan Mbeumo agrees terms to join Manchester United on a contract until 2030 plus one-year option.',
    amharicText:
      'ፋብሪዝዮ ሮማኖ እንዳስታወቀው ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ተስማምቷል።',
    originalPostRef: buildOriginalPostPointer({
      postId,
      channelHandle,
      channelName: 'TG MUFC',
      messageId,
      postedAtMs,
    }),
    correctnessVerified: true,
    ...overrides,
  };
}

test('buildCandidateMemoryRecord builds uniquely expressible metadata, timestamp, and original Telegram post pointer', () => {
  const nowMs = 1_700_000_120_000;
  const candidate = makeCandidate();
  const sourcePost = makeSourcePost();

  const record = buildCandidateMemoryRecord({
    candidate,
    sourcePost,
    nowMs,
    extracted: {
      summary:
        'Fabrizio Romano confirms Bryan Mbeumo agreed personal terms with Manchester United on a contract valid until June 2030 with a 1-year extension option.',
      entities: ['Bryan Mbeumo', 'Manchester United', 'Fabrizio Romano'],
      claims: ['Bryan Mbeumo agreed terms until June 2030 + 1-year option'],
      uniqueMarkers: ['June 2030', '1-year extension option'],
      reportedBy: ['Fabrizio Romano'],
      sourceKind: 'transfer',
      storyKey: 'mbeumo-man-utd-2030-terms',
    },
  });

  assert.equal(record.postId, 'tg_mufc-101');
  assert.equal(record.postedAtMs, 1_700_000_000_000);
  assert.equal(record.postedAtIso, new Date(1_700_000_000_000).toISOString());
  assert.equal(record.originalPostRef?.postId, 'tg_mufc-101');
  assert.equal(record.originalPostRef?.channelHandle, '@tg_mufc');
  assert.equal(record.originalPostRef?.messageId, 101);
  assert.equal(record.originalPostRef?.telegramUrl, 'https://t.me/tg_mufc/101');
  assert.deepEqual(record.uniqueMarkers, ['June 2030', '1-year extension option']);
  assert.ok(formatOriginalPointerLabel(record.originalPostRef).includes('https://t.me/tg_mufc/101'));
});

test('enforcePreAgiVerdictPolicy enforces factual correctness, 3rd+ source suppression, and original pointer citations', () => {
  const originalMem = makeRichMemory({
    confirmationCount: 2,
    confirmedSources: ['Fabrizio Romano', 'David Ornstein'],
    reportedBy: ['Fabrizio Romano', 'David Ornstein'],
  });

  // 1) Factual error always blocks before AGI
  const errCheck = enforcePreAgiVerdictPolicy({
    rawVerdict: 'approve_new',
    correctnessPassed: false,
    correctnessIssue: 'Amharic draft says Arsenal instead of Manchester United.',
    matchedMemories: [],
    candidateMemory: makeRichMemory({ postId: 'post-err', id: 'mem-post-err' }),
  });
  assert.equal(errCheck.accepted, false);
  assert.equal(errCheck.verdict, 'reject_factual_error');
  assert.equal(errCheck.polisherMode, 'none');
  assert.ok(errCheck.correctnessIssue.includes('Arsenal'));

  // 2) 3rd+ journalist echo (non-official milestone) gets blocked as reject_redundant_source
  const thirdEcho = enforcePreAgiVerdictPolicy({
    rawVerdict: 'confirm_short',
    correctnessPassed: true,
    matchedMemories: [originalMem],
    candidateMemory: makeRichMemory({
      id: 'mem-3rd',
      postId: 'post-3rd',
      channelHandle: '@united_news_18',
      reportedBy: ['Ben Jacobs'],
      confirmedSources: ['Ben Jacobs'],
    }),
  });
  assert.equal(thirdEcho.accepted, false);
  assert.equal(thirdEcho.verdict, 'reject_redundant_source');
  assert.ok(thirdEcho.reason.includes('@tg_mufc'));
  assert.ok(thirdEcho.reason.includes('tg_mufc-101'));

  // 3) Same journalist reposting across another channel is rejected as duplicate
  const sameJournalistRepost = enforcePreAgiVerdictPolicy({
    rawVerdict: 'confirm_with_new_detail',
    correctnessPassed: true,
    matchedMemories: [
      makeRichMemory({
        confirmationCount: 1,
        confirmedSources: ['Fabrizio Romano'],
        reportedBy: ['Fabrizio Romano'],
      }),
    ],
    candidateMemory: makeRichMemory({
      id: 'mem-repost',
      postId: 'post-repost',
      channelHandle: '@red_channel_7',
      reportedBy: ['Romano'],
      confirmedSources: ['Fabrizio Romano'],
    }),
  });
  assert.equal(sameJournalistRepost.accepted, false);
  assert.equal(sameJournalistRepost.verdict, 'reject_duplicate');
  assert.ok(sameJournalistRepost.reason.includes('tg_mufc-101'));

  // 4) Unattributed cross-channel confirm_short is rejected as reject_duplicate
  const unattributed = enforcePreAgiVerdictPolicy({
    rawVerdict: 'confirm_short',
    correctnessPassed: true,
    matchedMemories: [
      makeRichMemory({
        confirmationCount: 1,
        confirmedSources: ['Fabrizio Romano'],
        reportedBy: ['Fabrizio Romano'],
      }),
    ],
    candidateMemory: makeRichMemory({
      id: 'mem-unattr',
      postId: 'post-unattr',
      channelHandle: '@red_channel_9',
      reportedBy: [],
      confirmedSources: [],
    }),
  });
  assert.equal(unattributed.accepted, false);
  assert.equal(unattributed.verdict, 'reject_duplicate');
});

test('runPreAgiVerificationLoop orders 18-channel candidates oldest-first, passes earliest original, and blocks duplicates before AGI', async () => {
  const pool = new GeminiKeyPool([]);
  const nowMs = 1_700_001_000_000;

  // Newer repost arrives in candidate array BEFORE older original channel post
  const laterChannelClone = makeCandidate({
    itemId: 'post:ch_late-555',
    rawId: 'ch_late-555',
    sourcePostId: 'ch_late-555',
    sourceHandle: '@manutd_clone_14',
    sourceName: 'ManUtd Clone 14',
    postedAtMs: nowMs - 60_000,
    sourceText:
      'Fabrizio Romano: Bryan Mbeumo agrees terms to join Manchester United on a contract until 2030 plus one-year option. @manutd_clone_14',
    amharicText:
      'ፋብሪዝዮ ሮማኖ እንዳስታወቀው ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ተስማምቷል። @manutd_clone_14',
  });

  const earliestOriginal = makeCandidate({
    itemId: 'post:tg_mufc-101',
    rawId: 'tg_mufc-101',
    sourcePostId: 'tg_mufc-101',
    sourceHandle: '@tg_mufc',
    sourceName: 'TG MUFC',
    postedAtMs: nowMs - 300_000,
    sourceText:
      'Fabrizio Romano: Bryan Mbeumo agrees terms to join Manchester United on a contract until 2030 plus one-year option.',
    amharicText:
      'ፋብሪዝዮ ሮማኖ እንዳስታወቀው ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ተስማምቷል።',
  });

  const distinctStory = makeCandidate({
    itemId: 'post:utd_plug-222',
    rawId: 'utd_plug-222',
    sourcePostId: 'utd_plug-222',
    sourceHandle: '@utd_plug',
    sourceName: 'UtdPlug',
    postedAtMs: nowMs - 120_000,
    sourceText:
      'Ruben Amorim confirms Kobbie Mainoo will start against Arsenal on Sunday after recovering from calf tightness.',
    amharicText:
      'ሩበን አሞሪም ኮቢ ማይኖ እሁድ ከአርሰናል ጋር በሚደረገው ጨዋታ ቋሚ ሆኖ እንደሚጀምር አረጋግጧል።',
  });

  const posts: NewsPost[] = [
    makeSourcePost({
      id: 'tg_mufc-101',
      postedAtMs: earliestOriginal.postedAtMs,
      telegramMessageId: 101,
    }),
    makeSourcePost({
      id: 'ch_late-555',
      sourceHandle: '@manutd_clone_14',
      sourceName: 'ManUtd Clone 14',
      postedAtMs: laterChannelClone.postedAtMs,
      telegramMessageId: 555,
      originalText: laterChannelClone.sourceText,
      amharicText: laterChannelClone.amharicText,
    }),
    makeSourcePost({
      id: 'utd_plug-222',
      sourceHandle: '@utd_plug',
      sourceName: 'UtdPlug',
      postedAtMs: distinctStory.postedAtMs,
      telegramMessageId: 222,
      originalText: distinctStory.sourceText,
      amharicText: distinctStory.amharicText,
    }),
  ];

  const loopResult = await runPreAgiVerificationLoop({
    pool,
    candidates: [laterChannelClone, distinctStory, earliestOriginal],
    storyMemories: [],
    posts,
    drafts: [],
    nowMs,
  });

  assert.equal(loopResult.stats.totalChecked, 3);
  assert.equal(loopResult.stats.approvedCount, 2);
  assert.equal(loopResult.stats.rejectedDuplicateCount, 1);
  assert.deepEqual(
    loopResult.approvedCandidates.map((c) => c.rawId),
    ['utd_plug-222', 'tg_mufc-101']
  );
  assert.equal(loopResult.rejectedItems.length, 1);
  assert.equal(loopResult.rejectedItems[0].candidate.rawId, 'ch_late-555');
  assert.equal(loopResult.rejectedItems[0].verdict, 'reject_duplicate');
  assert.equal(loopResult.rejectedItems[0].matchedOriginalRefs[0]?.postId, 'tg_mufc-101');
  assert.equal(
    loopResult.rejectedItems[0].matchedOriginalRefs[0]?.telegramUrl,
    'https://t.me/tg_mufc/101'
  );
  assert.ok(
    loopResult.updatedMemories.some(
      (m) => m.postId === 'tg_mufc-101' && m.originalPostRef?.telegramUrl === 'https://t.me/tg_mufc/101'
    )
  );
});

test('runPreAgiCandidateVerification catches already-published drafts and cites original post pointer', async () => {
  const pool = new GeminiKeyPool([]);
  const nowMs = 1_700_002_000_000;
  const candidate = makeCandidate({
    itemId: 'draft:draft-new',
    itemKind: 'draft',
    rawId: 'draft-new',
    sourcePostId: 'ch_mirror-77',
    sourceHandle: '@red_army_et',
    sourceName: 'Red Army ET',
    amharicText:
      'ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ከክለቡ ጋር ሙሉ ስምምነት ላይ ደርሷል።',
    sourceText:
      'Bryan Mbeumo has reached full agreement on a contract until 2030 to join Manchester United.',
  });

  const publishedDraft: DraftPost = {
    id: 'draft-published-1',
    sourcePostId: 'tg_mufc-101',
    sourceText: 'Earlier draft',
    amharicText:
      'ብርያን ኤምቤሞ እስከ 2030 በሚቆይ ኮንትራት ማንችስተር ዩናይትድን ለመቀላቀል ከክለቡ ጋር ሙሉ ስምምነት ላይ ደርሷል።',
    sourceName: 'TG MUFC',
    sourceHandle: '@tg_mufc',
    mediaItems: [],
    updatedAt: nowMs - 40_000,
    publishedAt: nowMs - 30_000,
    telegramMessageId: 888,
    timestampLabel: 'Just now',
    status: 'published',
  };

  const verification = await runPreAgiCandidateVerification({
    pool,
    candidate,
    memories: [],
    publishedDrafts: [publishedDraft],
    nowMs,
  });

  assert.equal(verification.accepted, false);
  assert.equal(verification.verdict, 'reject_duplicate');
  assert.equal(verification.matchedOriginalRefs[0]?.postId, 'tg_mufc-101');
  assert.equal(verification.matchedOriginalRefs[0]?.publishedTelegramMessageId, 888);
});

test('runPreAgiVerificationLoop rejects previous-day and 2-day-old lineup posts while returning fresh ones newest-first', async () => {
  const pool = new GeminiKeyPool([]);
  // 2026-12-19 15:00 EAT
  const nowMs = Date.UTC(2026, 11, 19, 12, 0, 0);

  const staleLineup = makeCandidate({
    itemId: 'post:old-palace-lineup',
    rawId: 'old-palace-lineup',
    sourcePostId: 'old-palace-lineup',
    postedAtMs: nowMs - 48 * 3_600_000,
    sourceText: 'Manchester United squad for Crystal Palace match',
    amharicText: 'የማንቸስተር ዩናይትድ ስብስብ ከክሪስታል ፓላስ ጋር ለሚደረገው ጨዋታ !!',
  });

  const yesterdayPost = makeCandidate({
    itemId: 'post:yesterday-23eat',
    rawId: 'yesterday-23eat',
    sourcePostId: 'yesterday-23eat',
    // 2026-12-18 23:00 EAT (16h ago, but previous calendar day in EAT!)
    postedAtMs: Date.UTC(2026, 11, 18, 20, 0, 0),
    sourceText: 'Bruno Fernandes spoke after training yesterday night',
    amharicText: 'ብሩኖ ፈርናንዴዝ ትላንት ምሽት ተናግሯል',
  });

  const freshOlder = makeCandidate({
    itemId: 'post:today-1',
    rawId: 'today-1',
    sourcePostId: 'today-1',
    postedAtMs: nowMs - 2 * 3_600_000,
    sourceText: 'Kobbie Mainoo completes full Carrington training session today.',
    amharicText: 'ኮቢ ማይኖ ዛሬ በካሪንግተን ሙሉ ልምምድ አድርጓል።',
  });

  const freshNewer = makeCandidate({
    itemId: 'post:today-2',
    rawId: 'today-2',
    sourcePostId: 'today-2',
    postedAtMs: nowMs - 15 * 60_000,
    sourceText: 'David Ornstein reports Manchester United monitoring Sporting wing-back.',
    amharicText: 'ዴቪድ ኦርንስታይን ማንቸስተር ዩናይትድ የስፖርቲንግ ተጫዋችን እየተከታተለ መሆኑን ዘግቧል።',
  });

  const result = await runPreAgiVerificationLoop({
    pool,
    candidates: [staleLineup, freshOlder, yesterdayPost, freshNewer],
    storyMemories: [],
    posts: [
      makeSourcePost({ id: 'old-palace-lineup', postedAtMs: staleLineup.postedAtMs, originalText: staleLineup.sourceText, amharicText: staleLineup.amharicText }),
      makeSourcePost({ id: 'yesterday-23eat', postedAtMs: yesterdayPost.postedAtMs, originalText: yesterdayPost.sourceText, amharicText: yesterdayPost.amharicText }),
      makeSourcePost({ id: 'today-1', postedAtMs: freshOlder.postedAtMs, originalText: freshOlder.sourceText, amharicText: freshOlder.amharicText }),
      makeSourcePost({ id: 'today-2', postedAtMs: freshNewer.postedAtMs, originalText: freshNewer.sourceText, amharicText: freshNewer.amharicText }),
    ],
    drafts: [],
    nowMs,
    timezone: 'Africa/Addis_Ababa',
  });

  assert.equal(result.stats.approvedCount, 2);
  assert.equal(result.stats.rejectedCorrectnessCount, 2);
  assert.equal(result.stats.totalChecked, 4);
  assert.deepEqual(
    result.approvedCandidates.map((c) => c.rawId),
    ['today-2', 'today-1']
  );
  assert.deepEqual(
    result.rejectedItems.map((r) => r.candidate.rawId).sort(),
    ['old-palace-lineup', 'yesterday-23eat']
  );
});
