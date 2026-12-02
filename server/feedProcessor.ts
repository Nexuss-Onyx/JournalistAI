import type { PulledTelegramPost } from '../src/types.js';

export interface ProcessFeedPostsOptions {
  maxPosts?: number;
  maxTranslateCount?: number;
  concurrency?: number;
  perPostTimeoutMs?: number;
  batchBudgetMs?: number;
  nowFn?: () => number;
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
 * Translates fetched Telegram posts into editorial Amharic with strict concurrency
 * and time budgets. Never drops a fetched Telegram post: if translation fails, hits
 * quota/429, or runs past the batch/per-post deadline, the raw original post is
 * preserved with `processed: false` so it appears immediately and can upgrade later.
 */
export async function processPulledPostsWithBudget(
  rawPosts: PulledTelegramPost[],
  translateFn: (text: string) => Promise<{ amharicText: string | null }>,
  options: ProcessFeedPostsOptions = {}
): Promise<PulledTelegramPost[]> {
  if (rawPosts.length === 0) return [];

  const maxPosts = Math.max(1, options.maxPosts ?? 25);
  const maxTranslateCount = Math.max(0, options.maxTranslateCount ?? 12);
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const perPostTimeoutMs = Math.max(200, options.perPostTimeoutMs ?? 8_000);
  const batchBudgetMs = Math.max(
    400,
    options.batchBudgetMs ?? (process.env.VERCEL ? 12_000 : 18_000)
  );
  const nowFn = options.nowFn ?? (() => Date.now());

  const candidates = rawPosts.slice(0, maxPosts);
  const results: PulledTelegramPost[] = candidates.map((post) =>
    !post.text.trim()
      ? {
          ...post,
          text: '',
          processedText: '',
          processed: true,
        }
      : {
          ...post,
          processed: false,
        }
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
    return results;
  }

  const deadlineAt = nowFn() + batchBudgetMs;
  let queuePos = 0;

  async function worker() {
    while (queuePos < translatableIndices.length) {
      const myPos = queuePos;
      queuePos += 1;
      const idx = translatableIndices[myPos];
      const post = candidates[idx];
      if (!post || !post.text.trim()) continue;

      const remainingMs = deadlineAt - nowFn();
      if (remainingMs < 350) {
        // Out of batch time budget — keep { ...post, processed: false } intact
        continue;
      }

      const timeoutMs = Math.min(perPostTimeoutMs, remainingMs);
      try {
        const translated = await raceWithTimeout(
          translateFn(post.text).catch(() => ({ amharicText: null })),
          timeoutMs,
          { amharicText: null }
        );
        if (translated?.amharicText && translated.amharicText.trim()) {
          results[idx] = {
            ...post,
            text: translated.amharicText,
            processedText: translated.amharicText,
            processed: true,
          };
        }
      } catch {
        // Keep raw fallback { ...post, processed: false }
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, translatableIndices.length) },
      () => worker()
    )
  );

  return results;
}
