import type { NewsPost, PulledTelegramPost, QueuedRawPost } from '../types.js';
import { normalizeCustomEmojiText } from './emojiNormalizer.js';
import { normalizeDraftDedupBody } from './workspaceSync.js';

/** Hard ceiling so a channel flood can never grow the queue without bound. */
export const MAX_RAW_QUEUE = 200;
/** After this many failed processing passes an item is tombstoned instead of retried forever. */
export const MAX_PROCESS_ATTEMPTS = 5;
export const RETRY_BASE_MS = 60_000;
export const RETRY_MAX_MS = 30 * 60_000;
const CONTENT_DEDUP_MIN_LENGTH = 24;

function bodyKeyOf(text: string): string {
  return normalizeDraftDedupBody(normalizeCustomEmojiText(text).trim());
}

export function sanitizeRawQueue(
  queue: QueuedRawPost[],
  options: {
    deletedPostIds?: string[];
    existingPostIds?: string[];
  } = {}
): QueuedRawPost[] {
  if (!Array.isArray(queue) || queue.length === 0) return [];
  const blockedIds = new Set<string>([
    ...(options.deletedPostIds ?? []),
    ...(options.existingPostIds ?? []),
  ]);
  const seenIds = new Set<string>();
  const clean: QueuedRawPost[] = [];

  for (const item of queue) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
    if (blockedIds.has(item.id) || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    // A 'processing' flag left behind by a crash or restart must not strand the item.
    clean.push(item.status === 'processing' ? { ...item, status: 'queued' as const } : item);
  }

  const capped = clean.length > MAX_RAW_QUEUE ? clean.slice(-MAX_RAW_QUEUE) : clean;
  return capped.sort((a, b) => {
    if (a.queuedAt !== b.queuedAt) return a.queuedAt - b.queuedAt;
    return a.messageId - b.messageId;
  });
}

export function enqueueRawPosts(
  existingQueue: QueuedRawPost[],
  incomingRaw: PulledTelegramPost[],
  options: {
    deletedPostIds?: string[];
    existingPostIds?: string[];
    paused?: boolean;
    now?: number;
  } = {}
): { queue: QueuedRawPost[]; addedCount: number } {
  const baseClean = sanitizeRawQueue(existingQueue, {
    deletedPostIds: options.deletedPostIds,
    existingPostIds: options.existingPostIds,
  });

  if (!Array.isArray(incomingRaw) || incomingRaw.length === 0) {
    return { queue: baseClean, addedCount: 0 };
  }

  const knownIds = new Set<string>([
    ...baseClean.map((item) => item.id),
    ...(options.deletedPostIds ?? []),
    ...(options.existingPostIds ?? []),
  ]);
  const knownBodies = new Set<string>();
  for (const item of baseClean) {
    const key = bodyKeyOf(item.originalText);
    if (key.length >= CONTENT_DEDUP_MIN_LENGTH) knownBodies.add(key);
  }

  const now = options.now ?? Date.now();
  const orderedIncoming = [...incomingRaw].sort((a, b) => a.messageId - b.messageId);
  const additions: QueuedRawPost[] = [];

  for (const raw of orderedIncoming) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue;
    if (knownIds.has(raw.id)) continue;

    const normalizedOriginal = normalizeCustomEmojiText(raw.originalText ?? raw.text ?? '').trim();
    const mediaItems = Array.isArray(raw.mediaItems) ? raw.mediaItems : [];
    if (!normalizedOriginal && mediaItems.length === 0) continue;

    const bodyKey = bodyKeyOf(normalizedOriginal);
    if (bodyKey.length >= CONTENT_DEDUP_MIN_LENGTH && knownBodies.has(bodyKey)) continue;

    knownIds.add(raw.id);
    if (bodyKey.length >= CONTENT_DEDUP_MIN_LENGTH) knownBodies.add(bodyKey);
    additions.push({
      id: raw.id,
      messageId: raw.messageId,
      channelId: raw.channelId,
      channelName: raw.channelName,
      channelHandle: raw.channelHandle,
      verified: Boolean(raw.verified),
      originalText: normalizedOriginal,
      mediaItems,
      ...(raw.forwardedFrom ? { forwardedFrom: raw.forwardedFrom } : {}),
      postedAtMs: raw.postedAtMs || now,
      timestamp: raw.timestamp || 'now',
      queuedAt: now,
      status: options.paused ? 'paused' : 'queued',
      lastError: null,
      attempts: 0,
      lastAttemptAt: null,
      nextRetryAt: null,
    });
  }

  if (additions.length === 0) {
    return { queue: baseClean, addedCount: 0 };
  }

  // Newest items win the cap; older queued raw and older additions are dropped.
  const keptAdditions =
    additions.length > MAX_RAW_QUEUE ? additions.slice(-MAX_RAW_QUEUE) : additions;
  const room = Math.max(0, MAX_RAW_QUEUE - keptAdditions.length);
  const keptBase = baseClean.length > room ? baseClean.slice(-room) : baseClean;
  return {
    queue: [...keptBase, ...keptAdditions],
    addedCount: keptAdditions.length,
  };
}

/**
 * Picks the first item that is actually due. Items backed off after a failed
 * pass (`nextRetryAt`) cannot block the head of the queue, and a paused or
 * in-flight item is skipped.
 */
export function pickNextRawQueueItem(
  queue: QueuedRawPost[],
  now: number = Date.now()
): QueuedRawPost | null {
  for (const item of queue) {
    if (item.status === 'paused' || item.status === 'processing') continue;
    if (typeof item.nextRetryAt === 'number' && item.nextRetryAt > now) continue;
    return item;
  }
  return null;
}

/** Records a failed/halted pass with exponential backoff. */
export function markQueueAttempt(
  item: QueuedRawPost,
  now: number,
  reason: string
): QueuedRawPost {
  const attempts = (item.attempts ?? 0) + 1;
  const delayMs = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempts - 1));
  return {
    ...item,
    attempts,
    lastAttemptAt: now,
    lastError: reason,
    status: 'queued',
    nextRetryAt: now + delayMs,
  };
}

export function shouldTombstoneQueueItem(item: QueuedRawPost): boolean {
  return (item.attempts ?? 0) >= MAX_PROCESS_ATTEMPTS;
}

export function removeQueuedRawPost(queue: QueuedRawPost[], postId: string): QueuedRawPost[] {
  return queue.filter((item) => item.id !== postId);
}

export function queuedRawPostToPulled(item: QueuedRawPost): PulledTelegramPost {
  return {
    id: item.id,
    messageId: item.messageId,
    channelId: item.channelId,
    channelName: item.channelName,
    channelHandle: item.channelHandle,
    verified: item.verified,
    text: item.originalText,
    originalText: item.originalText,
    mediaItems: item.mediaItems,
    forwardedFrom: item.forwardedFrom,
    postedAtMs: item.postedAtMs,
    timestamp: item.timestamp,
  };
}

export function removePublishedPostFromFeed(params: {
  posts: NewsPost[];
  pendingPosts: NewsPost[];
  deletedPostIds: string[];
  postIds: string[];
}): {
  posts: NewsPost[];
  pendingPosts: NewsPost[];
  deletedPostIds: string[];
} {
  const removeSet = new Set(
    params.postIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
  );
  if (removeSet.size === 0) {
    return {
      posts: params.posts,
      pendingPosts: params.pendingPosts,
      deletedPostIds: params.deletedPostIds,
    };
  }

  const nextDeleted = Array.from(new Set([...params.deletedPostIds, ...removeSet])).slice(-300);
  return {
    posts: params.posts.filter((p) => !removeSet.has(p.id)),
    pendingPosts: params.pendingPosts.filter((p) => !removeSet.has(p.id)),
    deletedPostIds: nextDeleted,
  };
}
