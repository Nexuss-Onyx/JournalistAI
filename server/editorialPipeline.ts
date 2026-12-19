import type { PulledTelegramPost } from '../src/types.js';
import { normalizeCustomEmojiText } from '../src/utils/emojiNormalizer.js';
import type { BatchEditorialOutput, BatchEditorialResult } from './batchEditorialAgent.js';
import type { CoherenceAuditResult } from './coherenceAgent.js';
import type { ConsistencyVerdictResult } from './consistencyAgent.js';
import type { TranslationMemoryMetadata, TranslationOutcome } from './feedProcessor.js';
import type { FinalJournalistResult } from './journalistAgent.js';

export interface UpcomingPipelineOptions {
  maxPosts?: number;
  maxProcessCount?: number;
  maxBatchSize?: number;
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

function isLikelyEnglishSource(text: string): boolean {
  return !/[\u1200-\u137F\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF]/.test(text);
}

/**
 * Strict editorial pipeline for ALL UPCOMING posts:
 *   raw source original
 *     => Redundancy / Consistency Verdict Agent (if approved)
 *     => Post Translate / Transliterate Agent (or Batch Editorial for >=2 standard posts)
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
  translateAndPolishBatch?: (
    batchPosts: Array<{
      post: PulledTelegramPost;
      rawOriginal: string;
      verdict: ConsistencyVerdictResult;
    }>
  ) => Promise<BatchEditorialResult>;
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
  const maxBatchSize = Math.max(2, Math.min(8, opts.maxBatchSize ?? 6));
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
  const deadlineAt = nowFn() + batchBudgetMs;

  type StepOutcome =
    | { status: 'accepted'; post: PulledTelegramPost }
    | { status: 'rejected_consistency' }
    | { status: 'rejected_ad' }
    | { status: 'halt' };

  const runSequentialFromTranslation = async (
    normalizedPost: PulledTelegramPost,
    rawOriginal: string,
    verdict: ConsistencyVerdictResult
  ): Promise<StepOutcome> => {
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

    const finalPost: PulledTelegramPost = {
      ...normalizedPost,
      originalText:
        (normalizedPost.originalText ? normalizeCustomEmojiText(normalizedPost.originalText) : '') ||
        rawOriginal,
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
  };

  // Pre-filter captionless media & ads while honoring maxProcessCount
  const textCandidates: Array<{ post: PulledTelegramPost; rawOriginal: string }> = [];
  for (const post of candidates) {
    if (opts.shouldAbortBatch?.()) {
      haltedForPauseOrError = true;
      break;
    }

    const rawOriginal = normalizeCustomEmojiText(post.text).trim();
    const normalizedPost: PulledTelegramPost =
      rawOriginal === post.text ? post : { ...post, text: rawOriginal };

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

    if (textCandidates.length >= maxProcessCount) {
      continue;
    }
    textCandidates.push({ post: normalizedPost, rawOriginal });
  }

  // Batch Editorial Mode when caller wires translateAndPolishBatch AND >= 2 text candidates exist
  if (!haltedForPauseOrError && params.translateAndPolishBatch && textCandidates.length >= 2) {
    const preApproved: Array<{
      post: PulledTelegramPost;
      rawOriginal: string;
      verdict: ConsistencyVerdictResult;
    }> = [];

    for (const item of textCandidates) {
      if (opts.shouldAbortBatch?.()) {
        haltedForPauseOrError = true;
        break;
      }
      const remainingMs = deadlineAt - nowFn();
      if (remainingMs < 500) {
        haltedForPauseOrError = true;
        break;
      }
      const stepRes = await runWithTimeout(
        (async (): Promise<
          | { status: 'ok'; verdict: ConsistencyVerdictResult }
          | { status: 'rejected_consistency' }
          | { status: 'halt' }
        > => {
          const verdict = await params.checkRedundancy(item.post);
          if (!verdict.ok) return { status: 'halt' };
          if (!verdict.accepted) return { status: 'rejected_consistency' };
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
          return { status: 'ok', verdict };
        })().catch(() => ({ status: 'halt' as const })),
        Math.min(perPostTimeoutMs, remainingMs)
      );

      if (stepRes.timedOut || stepRes.value.status === 'halt') {
        haltedForPauseOrError = true;
        break;
      }
      if (stepRes.value.status === 'rejected_consistency') {
        consistencyRejectedCount += 1;
        continue;
      }
      preApproved.push({
        post: item.post,
        rawOriginal: item.rawOriginal,
        verdict: stepRes.value.verdict,
      });
    }

    const batchOutputsById = new Map<string, BatchEditorialOutput>();
    if (!haltedForPauseOrError) {
      const standardItems = preApproved.filter((x) => x.verdict.polisherMode === 'standard');
      for (let i = 0; i < standardItems.length; i += maxBatchSize) {
        if (opts.shouldAbortBatch?.()) {
          haltedForPauseOrError = true;
          break;
        }
        const chunk = standardItems.slice(i, i + maxBatchSize);
        if (chunk.length < 2) break;
        const remainingMs = deadlineAt - nowFn();
        if (remainingMs < 1_000) break;

        const batchCall = await runWithTimeout(
          params.translateAndPolishBatch(chunk).catch(() => ({
            ok: false,
            outputs: [] as BatchEditorialOutput[],
            error: 'Batch editorial invocation threw',
          })),
          remainingMs
        );
        if (!batchCall.timedOut && batchCall.value.ok) {
          for (const out of batchCall.value.outputs) {
            batchOutputsById.set(out.itemId, out);
          }
        }
      }
    }

    let acceptedViaBatchCount = 0;
    for (const item of preApproved) {
      if (opts.shouldAbortBatch?.()) {
        haltedForPauseOrError = true;
        break;
      }
      const remainingMs = deadlineAt - nowFn();
      if (remainingMs < 500) {
        haltedForPauseOrError = true;
        break;
      }

      const batchOut = batchOutputsById.get(item.post.id);
      if (batchOut?.rejected) {
        adOrEmptyRejectedCount += 1;
        continue;
      }

      if (batchOut && batchOut.amharicText.trim() && batchOut.polishedText.trim()) {
        const isEnglishSource = isLikelyEnglishSource(item.rawOriginal);
        const batchMemory: TranslationMemoryMetadata = {
          summary: batchOut.summary,
          entities: batchOut.entities,
          claims: batchOut.claims,
          uniqueMarkers: batchOut.uniqueMarkers,
          reportedBy: batchOut.reportedBy,
          sourceKind: batchOut.sourceKind,
          storyKey: batchOut.storyKey,
        };

        const batchStepRes = await runWithTimeout(
          (async (): Promise<StepOutcome> => {
            let effectiveVerdict = item.verdict;
            // Re-run consistency verdict against live storyMemories for non-English sources
            // or subsequent batch items so intra-batch duplicates from earlier items are caught.
            if (
              params.checkPostTranslationRedundancy &&
              (!isEnglishSource || acceptedViaBatchCount > 0)
            ) {
              const postTransVerdict = await params.checkPostTranslationRedundancy({
                post: item.post,
                rawOriginal: item.rawOriginal,
                englishText: batchOut.englishText,
                memory: batchMemory,
                initialVerdict: item.verdict,
              });
              if (!postTransVerdict.ok) {
                return { status: 'halt' };
              }
              if (!postTransVerdict.accepted) {
                return { status: 'rejected_consistency' };
              }
              effectiveVerdict = postTransVerdict;
            }

            let polishedAmharic = batchOut.polishedText.trim();
            if (effectiveVerdict.polisherMode !== 'standard') {
              const repolished = await params.polishFinal({
                amharicText: batchOut.amharicText,
                sourceText: item.rawOriginal,
                verdict: effectiveVerdict,
              });
              if (!repolished.ok || !repolished.polishedText?.trim()) {
                return { status: 'halt' };
              }
              if (
                requireAi &&
                repolished.usedFallback &&
                (repolished.aiWarning?.paused ||
                  repolished.aiWarning?.allKeysFailed ||
                  repolished.aiWarning?.configured)
              ) {
                return { status: 'halt' };
              }
              polishedAmharic = repolished.polishedText.trim();
            }

            const finalPost: PulledTelegramPost = {
              ...item.post,
              originalText:
                (item.post.originalText ? normalizeCustomEmojiText(item.post.originalText) : '') ||
                item.rawOriginal,
              englishText: batchOut.englishText?.trim() || undefined,
              isEnglishSource,
              text: polishedAmharic,
              processedText: polishedAmharic,
              processed: true,
              editorialVerdict: effectiveVerdict.verdict,
              polisherMode: effectiveVerdict.polisherMode,
              ...(effectiveVerdict.polisherDirective
                ? { polisherDirective: effectiveVerdict.polisherDirective }
                : {}),
              storyThreadId: effectiveVerdict.storyThreadId,
              memoryId: `mem-${item.post.id}`,
            };

            await params.onPostAccepted?.({
              post: finalPost,
              verdict: effectiveVerdict,
              memory: batchMemory,
              englishText: batchOut.englishText,
              auditedAmharic: batchOut.amharicText,
              polishedAmharic,
            });

            return { status: 'accepted', post: finalPost };
          })().catch(() => ({ status: 'halt' as const })),
          Math.min(perPostTimeoutMs, remainingMs)
        );

        if (batchStepRes.timedOut || batchStepRes.value.status === 'halt') {
          haltedForPauseOrError = true;
          break;
        }
        if (batchStepRes.value.status === 'rejected_consistency') {
          consistencyRejectedCount += 1;
          continue;
        }
        if (batchStepRes.value.status === 'rejected_ad') {
          adOrEmptyRejectedCount += 1;
          continue;
        }
        acceptedViaBatchCount += 1;
        acceptedPosts.push(batchStepRes.value.post);
        continue;
      }

      // Sequential fallback for omitted items, partial batch failure, or non-standard polisherMode
      const fallbackRes = await runWithTimeout(
        runSequentialFromTranslation(item.post, item.rawOriginal, item.verdict).catch(() => ({
          status: 'halt' as const,
        })),
        Math.min(perPostTimeoutMs, remainingMs)
      );
      if (fallbackRes.timedOut || fallbackRes.value.status === 'halt') {
        haltedForPauseOrError = true;
        break;
      }
      if (fallbackRes.value.status === 'rejected_consistency') {
        consistencyRejectedCount += 1;
        continue;
      }
      if (fallbackRes.value.status === 'rejected_ad') {
        adOrEmptyRejectedCount += 1;
        continue;
      }
      acceptedViaBatchCount += 1;
      acceptedPosts.push(fallbackRes.value.post);
    }

    acceptedPosts.sort((a, b) => b.messageId - a.messageId);
    return {
      posts: acceptedPosts,
      consistencyRejectedCount,
      adOrEmptyRejectedCount,
      haltedForPauseOrError,
    };
  }

  // Standard single-post sequential loop (used for 0-1 text posts or when batch hook is absent)
  for (const item of textCandidates) {
    if (opts.shouldAbortBatch?.()) {
      haltedForPauseOrError = true;
      break;
    }

    const remainingMs = deadlineAt - nowFn();
    if (remainingMs < 500) {
      haltedForPauseOrError = true;
      break;
    }

    const postBudgetMs = Math.min(perPostTimeoutMs, remainingMs);
    const stepResult = await runWithTimeout(
      (async (): Promise<StepOutcome> => {
        const verdict = await params.checkRedundancy(item.post);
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

        return runSequentialFromTranslation(item.post, item.rawOriginal, verdict);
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

