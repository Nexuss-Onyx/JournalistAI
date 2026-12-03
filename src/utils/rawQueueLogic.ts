import type { NewsPost, PulledTelegramPost, QueuedRawPost } from '../types.js';
import { normalizeCustomEmojiText } from './emojiNormalizer.js';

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
    clean.push(item);
  }

  return clean.sort((a, b) => {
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

  const now = options.now ?? Date.now();
  const orderedIncoming = [...incomingRaw].sort((a, b) => a.messageId - b.messageId);
  const additions: QueuedRawPost[] = [];

  for (const raw of orderedIncoming) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue;
    if (knownIds.has(raw.id)) continue;

    const normalizedOriginal = normalizeCustomEmojiText(raw.originalText ?? raw.text ?? '').trim();
    const mediaItems = Array.isArray(raw.mediaItems) ? raw.mediaItems : [];
    if (!normalizedOriginal && mediaItems.length === 0) continue;

    knownIds.add(raw.id);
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
    });
  }

  if (additions.length === 0) {
    return { queue: baseClean, addedCount: 0 };
  }

  return {
    queue: [...baseClean, ...additions],
    addedCount: additions.length,
  };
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
