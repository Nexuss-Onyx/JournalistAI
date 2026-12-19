import test from 'node:test';
import assert from 'node:assert/strict';
import type { PulledTelegramPost } from '../src/types.js';
import type { ConsistencyVerdictResult } from './consistencyAgent.js';
import type { GeminiPoolStatus } from './geminiKeyPool.js';
import { processUpcomingPostsPipeline } from './editorialPipeline.js';

function makePoolStatus(overrides: Partial<GeminiPoolStatus> = {}): GeminiPoolStatus {
  return {
    model: 'gemini-3.5-flash-lite',
    configured: true,
    paused: false,
    pauseReason: null,
    pausedAt: null,
    allKeysFailed: false,
    totalKeys: 1,
    activeKeys: 1,
    exhaustedKeys: 0,
    rpmLimit: 15,
    rpdLimit: 500,
    tpmLimit: 250_000,
    currentRpmUsed: 0,
    currentRpmCapacity: 15,
    currentTpmUsed: 0,
    currentTpmCapacity: 250_000,
    dailyRequestsUsed: 0,
    dailyRequestsCapacity: 500,
    lastErrorCode: null,
    message: null,
    failedAt: null,
    lastSucceededAt: null,
    ...overrides,
  };
}

function makeRawPost(overrides: Partial<PulledTelegramPost> = {}): PulledTelegramPost {
  return {
    id: 'msg-101',
    messageId: 101,
    channelId: 'ch-1',
    channelName: 'MUFC Source',
    channelHandle: '@tg_mufc',
    verified: true,
    text: 'BREAKING: Fabrizio Romano reports Bryan Mbeumo agreed to join Manchester United until 2030.',
    mediaItems: [],
    postedAtMs: Date.now(),
    timestamp: 'Just now',
    ...overrides,
  };
}

function makeApprovedVerdict(
  overrides: Partial<ConsistencyVerdictResult> = {}
): ConsistencyVerdictResult {
  return {
    ok: true,
    accepted: true,
    verdict: 'approve_new',
    polisherMode: 'standard',
    polisherDirective: '',
    reason: 'New story',
    storyKey: 'mbeumo-man-utd',
    storyThreadId: 'thread-mbeumo',
    confirmationStage: 1,
    matchedMemoryIds: [],
    matchedOriginals: [],
    usedFallback: false,
    ...overrides,
  };
}

test('processUpcomingPostsPipeline executes Redundancy -> Translate -> Coherence -> Final Polisher -> onPostAccepted in strict sequential order', async () => {
  const stageLog: string[] = [];
  let acceptedPayloadCount = 0;

  const result = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost()],
    checkRedundancy: async (post) => {
      stageLog.push(`redundancy:${post.messageId}`);
      // Verify redundancy receives the RAW original text, not translated Amharic
      assert.ok(post.text.includes('Fabrizio Romano reports Bryan Mbeumo'));
      return makeApprovedVerdict();
    },
    translatePost: async (rawOriginal) => {
      stageLog.push('translate');
      assert.ok(rawOriginal.includes('Fabrizio Romano'));
      return {
        amharicText: 'ብርያን ኤምቤሞ እስከ 2030 ማንቸስተር ዩናይትድን ለመቀላቀል ተስማምቷል።',
        englishText: rawOriginal,
        isEnglishSource: true,
        memory: {
          summary: 'Bryan Mbeumo agrees to join Man Utd until 2030.',
          entities: ['Bryan Mbeumo', 'Manchester United', 'Fabrizio Romano'],
          claims: ['Contract until 2030'],
          reportedBy: ['Fabrizio Romano'],
          sourceKind: 'transfer',
          storyKey: 'mbeumo-man-utd',
        },
      };
    },
    auditCoherence: async ({ amharicText, sourceText }) => {
      stageLog.push('coherence');
      assert.ok(amharicText.includes('ብርያን ኤምቤሞ'));
      assert.ok(sourceText.includes('Fabrizio Romano'));
      return {
        ok: true,
        auditedAmharic: 'ብርያን ኤምቤሞ እስከ 2030 ማንቸስተር ዩናይትድን ለመቀላቀል ተስማማ።',
        issuesFixed: ['Natural verb aspect'],
        auditSummary: 'Passed',
        usedFallback: false,
      };
    },
    polishFinal: async ({ amharicText }) => {
      stageLog.push('polisher');
      assert.ok(amharicText.includes('ተስማማ'));
      return {
        ok: true,
        polishedText: '🚨 ብርያን ኤምቤሞ እስከ 2030 ማንቸስተር ዩናይትድን ለመቀላቀል ተስማማ!\n\n@mufc_corner',
        archetype: 'breaking_short',
        editSummary: 'Polished final post',
        usedFallback: false,
      };
    },
    onPostAccepted: async ({ post, polishedAmharic }) => {
      stageLog.push(`commit:${post.messageId}`);
      acceptedPayloadCount += 1;
      assert.equal(post.text, polishedAmharic);
    },
  });

  assert.deepEqual(stageLog, [
    'redundancy:101',
    'translate',
    'coherence',
    'polisher',
    'commit:101',
  ]);
  assert.equal(acceptedPayloadCount, 1);
  assert.equal(result.haltedForPauseOrError, false);
  assert.equal(result.consistencyRejectedCount, 0);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].processed, true);
  assert.ok(result.posts[0].text.includes('@mufc_corner'));
  assert.equal(
    result.posts[0].originalText,
    'BREAKING: Fabrizio Romano reports Bryan Mbeumo agreed to join Manchester United until 2030.'
  );
});

test('processUpcomingPostsPipeline skips Translate, Coherence, Polisher, and site emission when Redundancy rejects a duplicate', async () => {
  const stageLog: string[] = [];

  const result = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost({ id: 'msg-200', messageId: 200 })],
    checkRedundancy: async () => {
      stageLog.push('redundancy');
      return makeApprovedVerdict({
        accepted: false,
        verdict: 'reject_duplicate',
        polisherMode: 'none',
        reason: 'Already reported in memory',
      });
    },
    translatePost: async () => {
      stageLog.push('translate');
      throw new Error('translatePost should never run after redundancy rejection');
    },
    auditCoherence: async () => {
      stageLog.push('coherence');
      throw new Error('auditCoherence should never run after redundancy rejection');
    },
    polishFinal: async () => {
      stageLog.push('polisher');
      throw new Error('polishFinal should never run after redundancy rejection');
    },
    onPostAccepted: async () => {
      stageLog.push('commit');
      throw new Error('onPostAccepted should never run after redundancy rejection');
    },
  });

  assert.deepEqual(stageLog, ['redundancy']);
  assert.equal(result.posts.length, 0);
  assert.equal(result.consistencyRejectedCount, 1);
  assert.equal(result.haltedForPauseOrError, false);
});

test('processUpcomingPostsPipeline processes oldest -> newest and updates shared memory so same-batch duplicates are blocked before translation', async () => {
  const inMemorySeen: string[] = [];
  const translatedIds: number[] = [];

  // Notice input order is newest (302) first, oldest (301) second
  const post302 = makeRawPost({
    id: 'msg-302',
    messageId: 302,
    text: 'Ornstein confirms Bryan Mbeumo Man Utd agreement.',
  });
  const post301 = makeRawPost({
    id: 'msg-301',
    messageId: 301,
    text: 'Fabrizio Romano: Bryan Mbeumo agrees Man Utd deal.',
  });

  const result = await processUpcomingPostsPipeline({
    rawPosts: [post302, post301],
    checkRedundancy: async (post) => {
      if (inMemorySeen.length > 0 && post.messageId === 302) {
        return makeApprovedVerdict({
          accepted: false,
          verdict: 'reject_duplicate',
          polisherMode: 'none',
          reason: 'Duplicate of msg-301 already committed in batch',
        });
      }
      return makeApprovedVerdict();
    },
    translatePost: async (rawOriginal) => {
      translatedIds.push(rawOriginal.includes('Romano') ? 301 : 302);
      return {
        amharicText: 'ብርያን ኤምቤሞ ከማንቸስተር ዩናይትድ ጋር ተስማማ።',
        englishText: rawOriginal,
        isEnglishSource: true,
      };
    },
    auditCoherence: async ({ amharicText }) => ({
      ok: true,
      auditedAmharic: amharicText,
      issuesFixed: [],
      auditSummary: 'Clean',
      usedFallback: false,
    }),
    polishFinal: async ({ amharicText }) => ({
      ok: true,
      polishedText: `${amharicText}\n\n@mufc_corner`,
      archetype: 'breaking_short',
      editSummary: 'Polished',
      usedFallback: false,
    }),
    onPostAccepted: async ({ post }) => {
      inMemorySeen.push(post.id);
    },
  });

  assert.deepEqual(translatedIds, [301]);
  assert.deepEqual(inMemorySeen, ['msg-301']);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].messageId, 301);
  assert.equal(result.consistencyRejectedCount, 1);
});

test('processUpcomingPostsPipeline halts and NEVER emits unpolished posts when Redundancy, Translate, Coherence, or Polisher fails or pauses', async () => {
  // 1) Redundancy AI unavailable fallback halts batch
  const redundancyFail = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost()],
    checkRedundancy: async () =>
      makeApprovedVerdict({
        accepted: true,
        usedFallback: true,
        fallbackKind: 'ai_unavailable',
        aiWarning: makePoolStatus({ allKeysFailed: true }),
      }),
    translatePost: async () => {
      throw new Error('Should not translate when redundancy AI failed');
    },
    auditCoherence: async () => {
      throw new Error('Should not audit');
    },
    polishFinal: async () => {
      throw new Error('Should not polish');
    },
  });
  assert.equal(redundancyFail.posts.length, 0);
  assert.equal(redundancyFail.haltedForPauseOrError, true);

  // 2) Translate rate-limited / paused halts batch
  const translateFail = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost()],
    checkRedundancy: async () => makeApprovedVerdict(),
    translatePost: async () => ({
      amharicText: null,
      paused: true,
      rateLimited: true,
      statusCode: 429,
    }),
    auditCoherence: async () => {
      throw new Error('Should not audit when translation paused');
    },
    polishFinal: async () => {
      throw new Error('Should not polish when translation paused');
    },
  });
  assert.equal(translateFail.posts.length, 0);
  assert.equal(translateFail.haltedForPauseOrError, true);

  // 3) Coherence fallback while AI keys are configured halts batch
  const coherenceFail = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost()],
    checkRedundancy: async () => makeApprovedVerdict(),
    translatePost: async () => ({
      amharicText: 'ሙከራ ጽሑፍ።',
      englishText: 'Test text.',
      isEnglishSource: true,
    }),
    auditCoherence: async () => ({
      ok: true,
      auditedAmharic: 'ሙከራ ጽሑፍ።',
      issuesFixed: [],
      auditSummary: 'Fallback',
      usedFallback: true,
      aiWarning: makePoolStatus({ allKeysFailed: true }),
    }),
    polishFinal: async () => {
      throw new Error('Should not reach polisher when coherence fell back');
    },
  });
  assert.equal(coherenceFail.posts.length, 0);
  assert.equal(coherenceFail.haltedForPauseOrError, true);

  // 4) Final Polisher fallback halts batch and never leaks audited-only text
  const polisherFail = await processUpcomingPostsPipeline({
    rawPosts: [makeRawPost()],
    checkRedundancy: async () => makeApprovedVerdict(),
    translatePost: async () => ({
      amharicText: 'ሙከራ ጽሑፍ።',
      englishText: 'Test text.',
      isEnglishSource: true,
    }),
    auditCoherence: async () => ({
      ok: true,
      auditedAmharic: 'ሙከራ ጽሑፍ።',
      issuesFixed: [],
      auditSummary: 'Passed',
      usedFallback: false,
    }),
    polishFinal: async () => ({
      ok: true,
      polishedText: 'ሙከራ ጽሑፍ።',
      archetype: 'summary_headline',
      editSummary: 'Fallback',
      usedFallback: true,
      aiWarning: makePoolStatus({ paused: true, pauseReason: 'rate_limit' }),
    }),
  });
  assert.equal(polisherFail.posts.length, 0);
  assert.equal(polisherFail.haltedForPauseOrError, true);
});

test('processUpcomingPostsPipeline keeps captionless media-only posts while rejecting ad-only posts', async () => {
  const mediaPost = makeRawPost({
    id: 'msg-media',
    messageId: 401,
    text: '   ',
    mediaItems: [
      { id: 'm1', url: 'data:image/png;base64,iVBOR', type: 'image' },
    ],
  });
  const adPost = makeRawPost({
    id: 'msg-ad',
    messageId: 402,
    text: 'Join VIP Betting Channel 1xBet Promo',
  });

  const result = await processUpcomingPostsPipeline({
    rawPosts: [mediaPost, adPost],
    checkRedundancy: async () => makeApprovedVerdict(),
    translatePost: async () => ({ amharicText: null }),
    auditCoherence: async () => ({
      ok: true,
      auditedAmharic: '',
      issuesFixed: [],
      auditSummary: '',
    }),
    polishFinal: async () => ({
      ok: true,
      polishedText: '',
      archetype: 'summary_headline',
      editSummary: '',
    }),
    options: {
      isPureAdOrEmptyFn: (raw) => /1xBet/i.test(raw),
    },
  });

  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, 'msg-media');
  assert.equal(result.posts[0].processed, true);
  assert.equal(result.adOrEmptyRejectedCount, 1);
  assert.equal(result.haltedForPauseOrError, false);
});

test('processUpcomingPostsPipeline normalizes custom emoji artifacts before Redundancy/Translate and converts custom-glyph-only media captions cleanly', async () => {
  let seenRedundancyText = '';
  let seenTranslateText = '';

  const textPost = makeRawPost({
    id: 'msg-custom-1',
    messageId: 501,
    text: '<tg-emoji emoji-id="1"><img alt="🚨"></tg-emoji> \uFFFC\uE002 Bruno Fernandes scores twice! 🔥\uFE0E',
  });
  const unmappedMediaPost = makeRawPost({
    id: 'msg-custom-media',
    messageId: 502,
    text: '\uFFFC\uE001',
    mediaItems: [{ id: 'm-502', url: 'data:image/png;base64,iVBOR', type: 'image' }],
  });

  const result = await processUpcomingPostsPipeline({
    rawPosts: [textPost, unmappedMediaPost],
    checkRedundancy: async (post) => {
      seenRedundancyText = post.text;
      return makeApprovedVerdict();
    },
    translatePost: async (rawOriginal) => {
      seenTranslateText = rawOriginal;
      return {
        amharicText: '🚨 ብሩኖ ፈርናንዴዝ ሁለት ጎሎችን አስቆጠረ! 🔥',
        englishText: rawOriginal,
        isEnglishSource: true,
      };
    },
    auditCoherence: async ({ amharicText }) => ({
      ok: true,
      auditedAmharic: amharicText,
      issuesFixed: [],
      auditSummary: 'Clean',
      usedFallback: false,
    }),
    polishFinal: async ({ amharicText }) => ({
      ok: true,
      polishedText: `${amharicText}\n\n@united_editor`,
      archetype: 'breaking_short',
      editSummary: 'Polished',
      usedFallback: false,
    }),
  });

  assert.equal(seenRedundancyText, '🚨 Bruno Fernandes scores twice! 🔥');
  assert.equal(seenTranslateText, '🚨 Bruno Fernandes scores twice! 🔥');
  assert.equal(result.posts.length, 2);
  assert.equal(result.posts[0].id, 'msg-custom-media');
  assert.equal(result.posts[0].processed, true);
  assert.equal(result.posts[1].id, 'msg-custom-1');
  assert.ok(result.posts[1].text.includes('🚨'));
});

test('processUpcomingPostsPipeline runs translateAndPolishBatch for multiple standard posts, catches intra-batch duplicates, and falls back sequentially on omitted items', async () => {
  let batchCalls = 0;
  let sequentialTranslateCount = 0;
  const acceptedKeys: string[] = [];

  const posts = [
    makeRawPost({ id: 'msg-b1', messageId: 601, text: 'United track Benfica left-back for January.' }),
    makeRawPost({ id: 'msg-b2', messageId: 602, text: 'United also keen on Benfica left-back in January.' }),
    makeRawPost({ id: 'msg-b3', messageId: 603, text: 'Mainoo back in full Carrington training today.' }),
  ];

  const result = await processUpcomingPostsPipeline({
    rawPosts: posts,
    checkRedundancy: async (post) => makeApprovedVerdict({ storyKey: `sk-${post.id}` }),
    checkPostTranslationRedundancy: async ({ post, initialVerdict }) => {
      if (post.id === 'msg-b2' && acceptedKeys.includes('msg-b1')) {
        return makeApprovedVerdict({
          accepted: false,
          verdict: 'reject_duplicate',
          polisherMode: 'none',
          reason: 'Duplicate of earlier batch item msg-b1',
        });
      }
      return initialVerdict;
    },
    translateAndPolishBatch: async (batchItems) => {
      batchCalls += 1;
      assert.equal(batchItems.length, 3);
      return {
        ok: true,
        outputs: [
          {
            itemId: 'msg-b1',
            rejected: false,
            englishText: 'United track Benfica left-back for January.',
            amharicText: 'ዩናይትድ የቤንፊካ የግራ ተከላካይን እየተከታተለ ነው።',
            polishedText: 'ዩናይትድ የቤንፊካ የግራ ተከላካይን እየተከታተለ ነው።\n\n@united_editor\n@united_editor',
            summary: 'Benfica LB tracked',
            entities: ['Benfica'],
            claims: ['tracking'],
            uniqueMarkers: [],
            reportedBy: [],
            sourceKind: 'transfer',
            storyKey: 'sk-msg-b1',
            coherenceFixes: [],
            archetype: 'summary_headline',
            editSummary: '',
          },
          {
            itemId: 'msg-b2',
            rejected: false,
            englishText: 'United keen on Benfica left-back.',
            amharicText: 'ዩናይትድ የቤንፊካ ተከላካይን ይፈልጋል።',
            polishedText: 'ዩናይትድ የቤንፊካ ተከላካይን ይፈልጋል።\n\n@united_editor\n@united_editor',
            summary: 'Benfica LB echo',
            entities: ['Benfica'],
            claims: ['keen'],
            uniqueMarkers: [],
            reportedBy: [],
            sourceKind: 'transfer',
            storyKey: 'sk-msg-b2',
            coherenceFixes: [],
            archetype: 'summary_headline',
            editSummary: '',
          },
          // Intentionally omit msg-b3 to verify automatic sequential fallback
        ],
      };
    },
    translatePost: async (raw) => {
      sequentialTranslateCount += 1;
      return {
        amharicText: 'ሜይኑ ወደ ካሪንግተን ልምምድ ተመልሷል።',
        englishText: raw,
        isEnglishSource: true,
      };
    },
    auditCoherence: async ({ amharicText }) => ({
      ok: true,
      auditedAmharic: amharicText,
      issuesFixed: [],
      auditSummary: 'Clean',
      usedFallback: false,
    }),
    polishFinal: async ({ amharicText }) => ({
      ok: true,
      polishedText: `${amharicText}\n\n@united_editor\n@united_editor`,
      archetype: 'summary_headline',
      editSummary: 'Polished',
      usedFallback: false,
    }),
    onPostAccepted: ({ post }) => {
      acceptedKeys.push(post.id);
    },
  });

  assert.equal(batchCalls, 1);
  assert.equal(sequentialTranslateCount, 1);
  assert.equal(result.consistencyRejectedCount, 1);
  assert.equal(result.posts.length, 2);
  assert.deepEqual(
    result.posts.map((p) => p.id),
    ['msg-b3', 'msg-b1']
  );
  assert.equal(result.haltedForPauseOrError, false);
});
