import type { PulledTelegramPost } from '../src/types.js';
import { normalizeCustomEmojiText } from '../src/utils/emojiNormalizer.js';
import type { CoherenceAuditResult } from './coherenceAgent.js';
import type { ConsistencyVerdictResult } from './consistencyAgent.js';
import type { TranslationMemoryMetadata, TranslationOutcome } from './feedProcessor.js';
import type { FinalJournalistResult } from './journalistAgent.js';

export interface UpcomingPipelineOptions {
  maxPosts?: number;
  maxProcessCount?: number;
  perPostTimeoutMs?: number;
  batchBudgetMs?: number;
  requireAiCompletion?: boolean;
  nowFn?: () => number;
  shouldAbortBatch?: () => boolean;
  isPureAdOrEmptyFn?: (rawText: string, mediaCount?: number) => boolean;
}

export interface UpcomingPipelineResult {
  posts: PulledTelegramPost[];
  consistencyRejectedCount: number;
  adOrEmptyRejectedCount: number;
  haltedForPauseOrError: boolean;
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { timedOut: true };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Strict sequential pipeline for ALL UPCOMING posts:
 *   raw source original
 *     => Redundancy / Consistency Verdict Agent (if approved)
 *     => Post Translate / Transliterate Agent
 *     => Amharic Grammar, Coherence, and Naturalness Auditor Agent
 *     => Final Polisher Agent
 *     => Post to JournalistAI
 *
 * Only posts that genuinely pass every required gate from Redundancy through Final Polisher
 * are emitted to the JournalistAI site. Rejected duplicates, ads, failed stages, or paused/timed-out
 * posts are NEVER emitted raw or unpolished.
 */
export async function processUpcomingPostsPipeline(params: {
  rawPosts: PulledTelegramPost[];
  checkRedundancy: (post: PulledTelegramPost) => Promise<ConsistencyVerdictResult>;
  checkPostTranslationRedundancy?: (input: {
    post: PulledTelegramPost;
    rawOriginal: string;
    englishText?: string;
    memory?: TranslationMemoryMetadata;
    initialVerdict: ConsistencyVerdictResult;
  }) => Promise<ConsistencyVerdictResult>;
  translatePost: (rawOriginal: string, post?: PulledTelegramPost) => Promise<TranslationOutcome>;
  auditCoherence: (input: {
    amharicText: string;
    sourceText: string;
    englishText?: string;
  }) => Promise<CoherenceAuditResult>;
  polishFinal: (input: {
    amharicText: string;
    sourceText: string;
    verdict: ConsistencyVerdictResult;
  }) => Promise<FinalJournalistResult>;
  onPostAccepted?: (payload: {
    post: PulledTelegramPost;
    verdict: ConsistencyVerdictResult;
    memory?: TranslationMemoryMetadata;
    englishText?: string;
    auditedAmharic: string;
    polishedAmharic: string;
  }) => Promise<void> | void;
  options?: UpcomingPipelineOptions;
}): Promise<UpcomingPipelineResult> {
  const opts = params.options ?? {};
  const maxPosts = Math.max(1, opts.maxPosts ?? 25);
  const maxProcessCount = Math.max(0, opts.maxProcessCount ?? 8);
  const perPostTimeoutMs = Math.max(
    500,
    opts.perPostTimeoutMs ?? (process.env.VERCEL ? 25_000 : 65_000)
  );
  const batchBudgetMs = Math.max(
    1_000,
    opts.batchBudgetMs ?? (process.env.VERCEL ? 25_000 : 120_000)
  );
  const requireAi = opts.requireAiCompletion !== false;
  const nowFn = opts.nowFn ?? (() => Date.now());

  if (params.rawPosts.length === 0 || opts.shouldAbortBatch?.()) {
    return {
      posts: [],
      consistencyRejectedCount: 0,
      adOrEmptyRejectedCount: 0,
      haltedForPauseOrError: Boolean(opts.shouldAbortBatch?.()),
    };
  }

  // Process upcoming posts in chronological order (oldest -> newest) so sequential memory
  // checks in the same batch accurately catch later duplicates against earlier posts.
  const candidates = [...params.rawPosts]
    .slice(0, maxPosts)
    .sort((a, b) => a.messageId - b.messageId);

  const acceptedPosts: PulledTelegramPost[] = [];
  let consistencyRejectedCount = 0;
  let adOrEmptyRejectedCount = 0;
  let haltedForPauseOrError = false;
  let processedTextPostsCount = 0;
  const deadlineAt = nowFn() + batchBudgetMs;

  for (const post of candidates) {
    if (opts.shouldAbortBatch?.()) {
      haltedForPauseOrError = true;
      break;
    }

    const rawOriginal = normalizeCustomEmojiText(post.text).trim();
    const normalizedPost: PulledTelegramPost =
      rawOriginal === post.text ? post : { ...post, text: rawOriginal };

    // Captionless media-only posts have no text to translate/audit/polish
    if (!rawOriginal) {
      if (normalizedPost.mediaItems.length > 0) {
        acceptedPosts.push({
          ...normalizedPost,
          text: '',
          originalText: normalizedPost.originalText ?? '',
          processedText: '',
          processed: true,
        });
      } else {
        adOrEmptyRejectedCount += 1;
      }
      continue;
    }

    if (opts.isPureAdOrEmptyFn?.(rawOriginal, normalizedPost.mediaItems.length)) {
      adOrEmptyRejectedCount += 1;
      continue;
    }

    if (processedTextPostsCount >= maxProcessCount) {
      continue;
    }

    const remainingMs = deadlineAt - nowFn();
    if (remainingMs < 500) {
      haltedForPauseOrError = true;
      break;
    }

    processedTextPostsCount += 1;
    const postBudgetMs = Math.min(perPostTimeoutMs, remainingMs);

    const stepResult = await runWithTimeout(
      (async (): Promise<
        | { status: 'accepted'; post: PulledTelegramPost }
        | { status: 'rejected_consistency' }
        | { status: 'rejected_ad' }
        | { status: 'halt' }
      > => {
        // 1. Redundancy / Consistency Verdict Agent on RAW SOURCE ORIGINAL first
        const verdict = await params.checkRedundancy(normalizedPost);
        if (!verdict.ok) {
          return { status: 'halt' };
        }
        if (!verdict.accepted) {
          return { status: 'rejected_consistency' };
        }
        if (
          requireAi &&
          verdict.usedFallback &&
          (verdict.fallbackKind === 'ai_paused' ||
            verdict.fallbackKind === 'ai_unavailable' ||
            verdict.aiWarning?.paused ||
            verdict.aiWarning?.allKeysFailed)
        ) {
          return { status: 'halt' };
        }

        // 2. Post Translate / Transliterate Agent
        const translated = await params.translatePost(rawOriginal, normalizedPost);
        if (translated.rejected) {
          return { status: 'rejected_ad' };
        }
        if (
          translated.paused ||
          translated.rateLimited ||
          translated.statusCode === 429 ||
          !translated.amharicText?.trim()
        ) {
          return { status: 'halt' };
        }

        // 2b. Optional post-translation cross-lingual redundancy check using extracted English summary & metadata
        let effectiveVerdict = verdict;
        if (params.checkPostTranslationRedundancy && !translated.isEnglishSource) {
          const postTransVerdict = await params.checkPostTranslationRedundancy({
            post: normalizedPost,
            rawOriginal,
            englishText: translated.englishText,
            memory: translated.memory,
            initialVerdict: verdict,
          });
          if (!postTransVerdict.ok) {
            return { status: 'halt' };
          }
          if (!postTransVerdict.accepted) {
            return { status: 'rejected_consistency' };
          }
          effectiveVerdict = postTransVerdict;
        }

        // 3. Amharic Grammar, Coherence, and Naturalness Auditor Agent
        const coherence = await params.auditCoherence({
          amharicText: translated.amharicText,
          sourceText: rawOriginal,
          englishText: translated.englishText,
        });
        if (!coherence.ok || !coherence.auditedAmharic?.trim()) {
          return { status: 'halt' };
        }
        if (
          requireAi &&
          coherence.usedFallback &&
          (coherence.aiWarning?.paused ||
            coherence.aiWarning?.allKeysFailed ||
            coherence.aiWarning?.configured)
        ) {
          return { status: 'halt' };
        }

        // 4. Final Polisher Agent
        const polished = await params.polishFinal({
          amharicText: coherence.auditedAmharic,
          sourceText: rawOriginal,
          verdict: effectiveVerdict,
        });
        if (!polished.ok || !polished.polishedText?.trim()) {
          return { status: 'halt' };
        }
        if (
          requireAi &&
          polished.usedFallback &&
          (polished.aiWarning?.paused ||
            polished.aiWarning?.allKeysFailed ||
            polished.aiWarning?.configured)
        ) {
          return { status: 'halt' };
        }

        // 5. All gates passed -> build final JournalistAI feed post & record in memory
        const finalPost: PulledTelegramPost = {
          ...normalizedPost,
          originalText:
            (normalizedPost.originalText
              ? normalizeCustomEmojiText(normalizedPost.originalText)
              : '') || rawOriginal,
          englishText: translated.englishText?.trim() || undefined,
          isEnglishSource: translated.isEnglishSource,
          text: polished.polishedText,
          processedText: polished.polishedText,
          processed: true,
          editorialVerdict: effectiveVerdict.verdict,
          polisherMode: effectiveVerdict.polisherMode,
          ...(effectiveVerdict.polisherDirective
            ? { polisherDirective: effectiveVerdict.polisherDirective }
            : {}),
          storyThreadId: effectiveVerdict.storyThreadId,
          memoryId: `mem-${normalizedPost.id}`,
        };

        await params.onPostAccepted?.({
          post: finalPost,
          verdict: effectiveVerdict,
          memory: translated.memory,
          englishText: translated.englishText,
          auditedAmharic: coherence.auditedAmharic,
          polishedAmharic: polished.polishedText,
        });

        return { status: 'accepted', post: finalPost };
      })().catch(() => ({ status: 'halt' as const })),
      postBudgetMs
    );

    if (stepResult.timedOut) {
      haltedForPauseOrError = true;
      break;
    }

    if (stepResult.value.status === 'rejected_consistency') {
      consistencyRejectedCount += 1;
      continue;
    }
    if (stepResult.value.status === 'rejected_ad') {
      adOrEmptyRejectedCount += 1;
      continue;
    }
    if (stepResult.value.status === 'halt') {
      haltedForPauseOrError = true;
      break;
    }

    acceptedPosts.push(stepResult.value.post);
  }

  acceptedPosts.sort((a, b) => b.messageId - a.messageId);

  return {
    posts: acceptedPosts,
    consistencyRejectedCount,
    adOrEmptyRejectedCount,
    haltedForPauseOrError,
  };
}
