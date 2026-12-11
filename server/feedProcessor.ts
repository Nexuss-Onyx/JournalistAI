import type { PulledTelegramPost } from '../src/types.js';

export interface ProcessFeedPostsOptions {
  maxPosts?: number;
  maxTranslateCount?: number;
  concurrency?: number;
  perPostTimeoutMs?: number;
  batchBudgetMs?: number;
  nowFn?: () => number;
  shouldAbortBatch?: () => boolean;
}

export interface TranslationMemoryMetadata {
  summary: string;
  entities: string[];
  claims: string[];
  uniqueMarkers?: string[];
  reportedBy: string[];
  sourceKind: string;
  storyKey: string;
}

export interface TranslationOutcome {
  amharicText: string | null;
  englishText?: string;
  isEnglishSource?: boolean;
  memory?: TranslationMemoryMetadata;
  rejected?: boolean;
  rejectReason?: string;
  statusCode?: number | null;
  paused?: boolean;
  rateLimited?: boolean;
}

async function raceWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fallbackValue;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Translates fetched Telegram posts into editorial Amharic with strict concurrency,
 * pacing, and time budgets. Unprocessed text posts and rejected ad/spam posts NEVER
 * land in the feed: if translation fails, times out, is rejected as pure ad/noise,
 * is paused, or hits rate limits/budget, the post is omitted rather than emitted raw.
 */
export async function processPulledPostsWithBudget(
  rawPosts: PulledTelegramPost[],
  translateFn: (text: string) => Promise<TranslationOutcome>,
  options: ProcessFeedPostsOptions = {}
): Promise<PulledTelegramPost[]> {
  if (rawPosts.length === 0) return [];
  if (options.shouldAbortBatch?.()) return [];

  const maxPosts = Math.max(1, options.maxPosts ?? 25);
  const maxTranslateCount = Math.max(0, options.maxTranslateCount ?? 10);
  const concurrency = Math.max(1, options.concurrency ?? 1);
  const perPostTimeoutMs = Math.max(200, options.perPostTimeoutMs ?? 25_000);
  const batchBudgetMs = Math.max(
    400,
    options.batchBudgetMs ?? (process.env.VERCEL ? 25_000 : 55_000)
  );
  const nowFn = options.nowFn ?? (() => Date.now());

  const candidates = rawPosts.slice(0, maxPosts);
  const results: Array<PulledTelegramPost | null> = candidates.map((post) =>
    !post.text.trim() && post.mediaItems.length > 0
      ? {
          ...post,
          text: '',
          originalText: post.originalText ?? '',
          processedText: '',
          processed: true,
        }
      : null
  );

  const translatableIndices: number[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (candidates[i]?.text.trim()) {
      translatableIndices.push(i);
      if (translatableIndices.length >= maxTranslateCount) {
        break;
      }
    }
  }

  if (translatableIndices.length === 0) {
    return results.filter((item): item is PulledTelegramPost => item !== null);
  }

  const deadlineAt = nowFn() + batchBudgetMs;
  let queuePos = 0;
  let batchHalted = false;

  async function worker() {
    while (!batchHalted && queuePos < translatableIndices.length) {
      if (options.shouldAbortBatch?.()) {
        batchHalted = true;
        break;
      }
      const myPos = queuePos;
      queuePos += 1;
      const idx = translatableIndices[myPos];
      const post = candidates[idx];
      if (!post || !post.text.trim()) continue;

      const remainingMs = deadlineAt - nowFn();
      if (remainingMs < 350) {
        batchHalted = true;
        break;
      }

      const timeoutMs = Math.min(perPostTimeoutMs, remainingMs);
      try {
        const translated = await raceWithTimeout<TranslationOutcome>(
          translateFn(post.text).catch((err) => {
            const msg = err instanceof Error ? err.message : String(err ?? '');
            const is429 = /\b429\b|RESOURCE_EXHAUSTED|rate[_\s-]*limit/i.test(msg);
            return {
              amharicText: null,
              statusCode: is429 ? 429 : null,
              rateLimited: is429,
            };
          }),
          timeoutMs,
          { amharicText: null }
        );

        if (translated?.rejected) {
          // Pure ad / non-news / empty post rejected cleanly; continue processing remaining posts
          continue;
        }

        if (translated?.amharicText && translated.amharicText.trim()) {
          const enriched: PulledTelegramPost & {
            _memory?: TranslationMemoryMetadata;
          } = {
            ...post,
            originalText: post.originalText ?? post.text,
            englishText: translated.englishText?.trim() || undefined,
            isEnglishSource: translated.isEnglishSource,
            text: translated.amharicText,
            processedText: translated.amharicText,
            processed: true,
            ...(translated.memory ? { _memory: translated.memory } : {}),
          };
          results[idx] = enriched;
        } else if (
          translated?.paused ||
          translated?.rateLimited ||
          translated?.statusCode === 429 ||
          options.shouldAbortBatch?.()
        ) {
          batchHalted = true;
          break;
        }
      } catch {
        if (options.shouldAbortBatch?.()) {
          batchHalted = true;
          break;
        }
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, translatableIndices.length) },
      () => worker()
    )
  );

  return results.filter((item): item is PulledTelegramPost => item !== null);
}
