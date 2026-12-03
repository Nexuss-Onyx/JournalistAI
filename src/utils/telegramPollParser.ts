import type { MediaItem, NewsPost, PulledTelegramPost, TelegramChannel } from '../types.js';
import {
  normalizeCustomEmojiText,
  normalizeTelegramHtmlCustomEmojis,
} from './emojiNormalizer.js';
import { formatChannelTitle } from './feedLogic.js';

export function getPollTargetUsernames(channels: TelegramChannel[]): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();

  for (const ch of channels) {
    if (!ch.active) continue;
    const clean = ch.handle.replace(/^@+/, '').trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    targets.push(clean);
  }

  return targets;
}

export function normalizeChannelHandles(inputs: string[], maxCount = 50): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of inputs) {
    if (typeof raw !== 'string') continue;
    const clean = raw
      .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\/(s\/)?/i, '')
      .replace(/^@+/, '')
      .replace(/\/+.*$/, '')
      .trim()
      .toLowerCase();
    if (!/^[a-z][a-z0-9_]{3,31}$/i.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= maxCount) break;
  }

  return result;
}

export const QUICK_POLL_DELAYS_MS = [5_000, 10_000, 15_000] as const;

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .trim();
}

export function formatRelativeTimeLabel(timestampMs: number, now = Date.now()): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return 'now';
  const diffSec = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d`;
}

function extractDivInnerHtml(source: string, classSubstring: string): string | null {
  const openRegex = new RegExp(`<div[^>]*class="[^"]*${classSubstring}[^"]*"[^>]*>`, 'i');
  const match = openRegex.exec(source);
  if (!match) return null;

  const contentStart = match.index + match[0].length;
  let depth = 1;
  const tagRegex = /<\/?div\b[^>]*>/gi;
  tagRegex.lastIndex = contentStart;

  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(source)) !== null) {
    if (tagMatch[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return source.slice(contentStart, tagMatch.index);
      }
    } else {
      depth += 1;
    }
  }

  return source.slice(contentStart);
}

function htmlMessageTextToPlain(rawHtml: string): string {
  const withNormalizedCustomEmojis = normalizeTelegramHtmlCustomEmojis(rawHtml);
  const withBreaks = withNormalizedCustomEmojis
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|blockquote|pre|li)>/gi, '\n');
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return normalizeCustomEmojiText(decodeHtmlEntities(stripped));
}

function toProxiedTelegramMediaUrl(rawUrl: string): string {
  const cleaned = decodeHtmlEntities(rawUrl).replace(/^\/\//, 'https://');
  if (!/^https?:\/\//i.test(cleaned)) return cleaned;
  return `/api/telegram/avatar?url=${encodeURIComponent(cleaned)}`;
}

export interface ParsedTelegramChannelPage {
  channelId: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  posts: PulledTelegramPost[];
  latestMessageId: number | null;
}

export function parseTelegramChannelHtml(
  html: string,
  channelUsername: string,
  now = Date.now()
): ParsedTelegramChannelPage {
  const cleanChannel = channelUsername.replace(/^@+/, '').trim().toLowerCase();
  const channelId = `ch-${cleanChannel}`;
  const channelHandle = `@${cleanChannel}`;

  // Channel header title & verification
  const headerTitleHtml = extractDivInnerHtml(html, 'tgme_channel_info_header_title');
  const ogTitle = html.match(
    /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i
  )?.[1];
  const rawChannelTitle = headerTitleHtml
    ? normalizeCustomEmojiText(
        decodeHtmlEntities(
          normalizeTelegramHtmlCustomEmojis(headerTitleHtml)
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
        )
      )
    : ogTitle
      ? normalizeCustomEmojiText(decodeHtmlEntities(ogTitle))
      : formatChannelTitle(cleanChannel);

  const verified =
    Boolean(headerTitleHtml && /verified-icon/i.test(headerTitleHtml)) ||
    /[✓✔☑]/.test(rawChannelTitle);

  const channelName =
    rawChannelTitle
      .replace(/[✓✔☑]/g, '')
      .replace(/^Telegram:\s*View\s*@\S+/i, '')
      .replace(/\s+/g, ' ')
      .trim() || formatChannelTitle(cleanChannel);

  const messageChunks = html.split(
    /<div\b[^>]*\bclass=["'][^"']*\btgme_widget_message_wrap\b[^"']*["'][^>]*>/i
  );
  const posts: PulledTelegramPost[] = [];
  const seenIds = new Set<number>();
  let maxSeenPostId: number | null = null;

  for (let i = 1; i < messageChunks.length; i += 1) {
    const chunk = messageChunks[i];

    const postMatch = chunk.match(/data-post="([^/"]+)\/(\d+)"/i);
    if (postMatch) {
      const rawId = Number.parseInt(postMatch[2], 10);
      if (Number.isFinite(rawId)) {
        maxSeenPostId = maxSeenPostId === null ? rawId : Math.max(maxSeenPostId, rawId);
      }
    }

    // Skip Telegram service messages (pinned notifications, channel created, etc.)
    const msgTagMatch = chunk.match(
      /<div\b[^>]*\bclass=["'][^"']*\btgme_widget_message\b[^"']*["'][^>]*>/i
    );
    if (msgTagMatch && /\bservice_message\b/i.test(msgTagMatch[0])) {
      continue;
    }

    const fwdHtml = extractDivInnerHtml(chunk, 'tgme_widget_message_forwarded_from');
    const forwardedFrom = fwdHtml
      ? htmlMessageTextToPlain(fwdHtml).replace(/^forwarded from\s*/i, '').trim() || undefined
      : undefined;

    if (!postMatch) continue;

    const messageId = Number.parseInt(postMatch[2], 10);
    if (!Number.isFinite(messageId) || seenIds.has(messageId)) {
      continue;
    }

    const textHtml =
      extractDivInnerHtml(chunk, 'js-message_text') ??
      extractDivInnerHtml(chunk, 'tgme_widget_message_text');
    const text = textHtml ? htmlMessageTextToPlain(textHtml) : '';

    const mediaItems: MediaItem[] = [];
    const seenUrls = new Set<string>();

    const mediaTagRegex =
      /<(?:a|i|div|span)\b[^>]*class=["'][^"']*tgme_widget_message_(?:photo_wrap|video_thumb|roundvideo_thumb)[^"']*["'][^>]*>/gi;
    let mediaTagMatch: RegExpExecArray | null;
    while ((mediaTagMatch = mediaTagRegex.exec(chunk)) !== null) {
      const tag = mediaTagMatch[0];
      const bgMatch = tag.match(/background-image:\s*url\(['"]?([^'")]+)['"]?\)/i);
      const url = bgMatch?.[1];
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url);
        const isVideoThumb = /video_thumb|roundvideo_thumb/i.test(tag);
        mediaItems.push({
          id: `${isVideoThumb ? 'tg-v' : 'tg-m'}-${messageId}-${mediaItems.length + 1}`,
          url: toProxiedTelegramMediaUrl(url),
          type: 'image',
          alt: isVideoThumb ? `${channelName} video preview` : `${channelName} post media`,
        });
      }
    }

    if (mediaItems.length === 0) {
      const videoPosterMatch = chunk.match(/<video\b[^>]*poster=["']([^"']+)["'][^>]*>/i);
      const posterUrl = videoPosterMatch?.[1];
      if (posterUrl && !seenUrls.has(posterUrl)) {
        seenUrls.add(posterUrl);
        mediaItems.push({
          id: `tg-vp-${messageId}-1`,
          url: toProxiedTelegramMediaUrl(posterUrl),
          type: 'image',
          alt: `${channelName} video preview`,
        });
      }
    }

    if (!text && mediaItems.length === 0) {
      const videoSrcMatch = chunk.match(/<video\b[^>]*src=["']([^"']+)["'][^>]*>/i);
      const rawSrc = videoSrcMatch?.[1];
      if (rawSrc) {
        const cleanedSrc = decodeHtmlEntities(rawSrc).replace(/^\/\//, 'https://');
        if (/^https?:\/\//i.test(cleanedSrc)) {
          mediaItems.push({
            id: `tg-vs-${messageId}-1`,
            url: cleanedSrc,
            type: 'video',
            alt: `${channelName} video`,
          });
        }
      }
    }

    if (!text && mediaItems.length === 0) {
      continue;
    }

    const timeMatch = chunk.match(/<time[^>]+datetime="([^"]+)"/i);
    const parsedTime = timeMatch ? Date.parse(timeMatch[1]) : NaN;
    const postedAtMs = Number.isFinite(parsedTime) ? parsedTime : now;

    seenIds.add(messageId);
    posts.push({
      id: `tg-${cleanChannel}-${messageId}`,
      messageId,
      channelId,
      channelName,
      channelHandle,
      verified,
      text,
      mediaItems,
      forwardedFrom,
      postedAtMs,
      timestamp: formatRelativeTimeLabel(postedAtMs, now),
    });
  }

  posts.sort((a, b) => b.messageId - a.messageId);

  return {
    channelId,
    channelName,
    channelHandle,
    verified,
    posts,
    latestMessageId: maxSeenPostId ?? (posts.length > 0 ? posts[0].messageId : null),
  };
}

export interface IncomingPostCursor {
  afterMessageId?: number | null;
  sinceMs?: number | null;
  backfillLimit?: number | null;
  skipMessageIds?: number[] | null;
}

function parseSkipMessageIds(raw: unknown, maxCount = 80): number[] {
  const seen = new Set<number>();
  const parsedIds: number[] = [];

  const pushCandidate = (value: unknown) => {
    if (parsedIds.length >= maxCount) return;
    let num: number | null = null;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      num = Math.floor(value);
    } else if (typeof value === 'string' && value.trim()) {
      const n = Number.parseInt(value.trim(), 10);
      if (Number.isFinite(n) && n >= 0) {
        num = n;
      }
    }
    if (num !== null && !seen.has(num)) {
      seen.add(num);
      parsedIds.push(num);
    }
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      pushCandidate(item);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const part of raw.split(',')) {
      pushCandidate(part);
    }
  }

  return parsedIds;
}

export function normalizeIncomingPollCursor(
  afterMessageIdRaw: unknown,
  sinceMsRaw: unknown,
  backfillLimitRaw?: unknown,
  skipMessageIdsRaw?: unknown
): IncomingPostCursor {
  let afterMessageId: number | null = null;
  if (typeof afterMessageIdRaw === 'number' && Number.isFinite(afterMessageIdRaw) && afterMessageIdRaw >= 0) {
    afterMessageId = Math.floor(afterMessageIdRaw);
  } else if (typeof afterMessageIdRaw === 'string' && afterMessageIdRaw.trim()) {
    const parsed = Number.parseInt(afterMessageIdRaw.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      afterMessageId = parsed;
    }
  }

  let sinceMs: number | null = null;
  if (typeof sinceMsRaw === 'number' && Number.isFinite(sinceMsRaw) && sinceMsRaw > 0) {
    sinceMs = Math.floor(sinceMsRaw);
  } else if (typeof sinceMsRaw === 'string' && sinceMsRaw.trim()) {
    const parsed = Number.parseInt(sinceMsRaw.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      sinceMs = parsed;
    }
  }

  let backfillLimit: number | null = null;
  if (typeof backfillLimitRaw === 'number' && Number.isFinite(backfillLimitRaw) && backfillLimitRaw > 0) {
    backfillLimit = Math.min(25, Math.floor(backfillLimitRaw));
  } else if (typeof backfillLimitRaw === 'string' && backfillLimitRaw.trim()) {
    const parsed = Number.parseInt(backfillLimitRaw.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      backfillLimit = Math.min(25, parsed);
    }
  }

  const skipMessageIds = parseSkipMessageIds(skipMessageIdsRaw);

  const cursor: IncomingPostCursor = { afterMessageId, sinceMs };
  if (backfillLimit !== null) {
    cursor.backfillLimit = backfillLimit;
  }
  if (skipMessageIds.length > 0) {
    cursor.skipMessageIds = skipMessageIds;
  }
  return cursor;
}

export function filterIncomingPostsSinceAdded(
  posts: PulledTelegramPost[],
  cursor?: IncomingPostCursor
): PulledTelegramPost[] {
  if (!cursor) return posts;

  const skipSet =
    Array.isArray(cursor.skipMessageIds) && cursor.skipMessageIds.length > 0
      ? new Set(
          cursor.skipMessageIds.filter(
            (id): id is number => typeof id === 'number' && Number.isFinite(id) && id >= 0
          )
        )
      : null;

  const withoutSkipped = skipSet
    ? posts.filter((post) => !skipSet.has(post.messageId))
    : posts;

  const applyBackfillLimit = (list: PulledTelegramPost[]): PulledTelegramPost[] => {
    const rawLimit = cursor.backfillLimit;
    if (typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0) {
      const limit = Math.floor(rawLimit);
      if (list.length <= limit) return list;
      return [...list].sort((a, b) => b.messageId - a.messageId).slice(0, limit);
    }
    return list;
  };

  const hasAfterMessageId =
    typeof cursor.afterMessageId === 'number' &&
    Number.isFinite(cursor.afterMessageId) &&
    cursor.afterMessageId >= 0;

  if (hasAfterMessageId) {
    const cutoffId = cursor.afterMessageId as number;
    return applyBackfillLimit(withoutSkipped.filter((post) => post.messageId > cutoffId));
  }

  const hasSinceMs =
    typeof cursor.sinceMs === 'number' &&
    Number.isFinite(cursor.sinceMs) &&
    cursor.sinceMs > 0;

  if (hasSinceMs) {
    // Telegram message dates have 1-second resolution; floor cutoff to the start of that second
    const cutoffSecMs = Math.floor((cursor.sinceMs as number) / 1000) * 1000;
    return applyBackfillLimit(withoutSkipped.filter((post) => post.postedAtMs >= cutoffSecMs));
  }

  return applyBackfillLimit(withoutSkipped);
}

export function pulledPostToNewsPost(
  pulled: PulledTelegramPost,
  now = Date.now()
): NewsPost {
  const isProcessed = Boolean(pulled.processed || pulled.processedText?.trim());
  const processedBody = isProcessed ? (pulled.processedText ?? pulled.text).trim() : '';
  const preservedOriginal =
    pulled.originalText !== undefined
      ? pulled.originalText.trim()
      : isProcessed
        ? ''
        : pulled.text.trim();

  return {
    id: pulled.id,
    channelId: pulled.channelId,
    sourceName: pulled.channelName,
    sourceHandle: pulled.channelHandle,
    verified: pulled.verified,
    forwardedFrom: pulled.forwardedFrom,
    timestamp: pulled.postedAtMs ? formatRelativeTimeLabel(pulled.postedAtMs, now) : pulled.timestamp,
    amharicText: processedBody,
    englishText: pulled.englishText?.trim() || undefined,
    isEnglishSource: pulled.isEnglishSource,
    originalText: preservedOriginal,
    mediaItems: pulled.mediaItems.length > 0 ? pulled.mediaItems : undefined,
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    telegramMessageId: pulled.messageId,
    rawPulled: !isProcessed,
    postedAtMs: pulled.postedAtMs,
    ...(pulled.editorialVerdict ? { editorialVerdict: pulled.editorialVerdict } : {}),
    ...(pulled.polisherMode ? { polisherMode: pulled.polisherMode } : {}),
    ...(pulled.polisherDirective ? { polisherDirective: pulled.polisherDirective } : {}),
    ...(pulled.storyThreadId ? { storyThreadId: pulled.storyThreadId } : {}),
    ...(pulled.memoryId ? { memoryId: pulled.memoryId } : {}),
  };
}

function areMediaListsEqual(a?: MediaItem[], b?: MediaItem[]): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  return listA.every((item, idx) => item.url === listB[idx]?.url);
}

export function applyPolledMessages(params: {
  existingPosts: NewsPost[];
  pendingPosts: NewsPost[];
  incoming: PulledTelegramPost[];
  isScrolledDown: boolean;
  now?: number;
  cursor?: IncomingPostCursor;
  deletedPostIds?: string[];
}): {
  posts: NewsPost[];
  pendingPosts: NewsPost[];
  addedCount: number;
} {
  const now = params.now ?? Date.now();
  const deletedSet = new Set(params.deletedPostIds ?? []);
  const existingById = new Map<string, NewsPost>();
  for (const post of params.existingPosts) {
    existingById.set(post.id, post);
  }
  const pendingById = new Map<string, NewsPost>();
  for (const post of params.pendingPosts) {
    pendingById.set(post.id, post);
  }

  const scopedIncoming = filterIncomingPostsSinceAdded(params.incoming, params.cursor);
  const incomingOrdered = [...scopedIncoming].sort((a, b) => b.messageId - a.messageId);
  const freshNew: NewsPost[] = [];
  const updatedInPlaceById = new Map<string, NewsPost>();

  for (const item of incomingOrdered) {
    if (deletedSet.has(item.id)) {
      continue;
    }

    const isProcessedIncoming = Boolean(
      item.processed || item.processedText?.trim() || (!item.text.trim() && item.mediaItems.length > 0)
    );
    // Strict invariant: unprocessed posts must NEVER land in the feed.
    if (!isProcessedIncoming) {
      continue;
    }

    const existing = existingById.get(item.id);
    const pending = pendingById.get(item.id);

    if (!existing && !pending) {
      freshNew.push(pulledPostToNewsPost(item, now));
      continue;
    }

    const base = pending ?? existing!;
    const baseAlreadyTranslated = !base.rawPulled && Boolean(base.amharicText.trim());
    // Hard lock: once a post is translated, NEVER reprocess, overwrite Amharic text, or re-bump to top.
    if (baseAlreadyTranslated) {
      continue;
    }

    const hasProcessedText = Boolean(item.processed || item.processedText?.trim());
    const nextProcessedBody = hasProcessedText
      ? (item.processedText ?? item.text).trim()
      : '';

    const needsUpgradeFromRaw =
      hasProcessedText && (Boolean(base.rawPulled) || !base.amharicText.trim());
    const rawTextChanged = !hasProcessedText && base.originalText !== item.text;
    const mediaChanged = !areMediaListsEqual(base.mediaItems, item.mediaItems);

    if (needsUpgradeFromRaw || rawTextChanged || mediaChanged) {
      const nextOriginal =
        item.originalText !== undefined
          ? item.originalText.trim()
          : hasProcessedText
            ? ''
            : item.text;
      updatedInPlaceById.set(item.id, {
        ...base,
        sourceName: item.channelName,
        verified: item.verified,
        forwardedFrom: item.forwardedFrom ?? base.forwardedFrom,
        amharicText: hasProcessedText ? nextProcessedBody : base.amharicText,
        englishText: item.englishText?.trim() || base.englishText,
        isEnglishSource:
          item.isEnglishSource !== undefined ? item.isEnglishSource : base.isEnglishSource,
        originalText: nextOriginal,
        rawPulled: hasProcessedText ? false : base.rawPulled,
        mediaItems: item.mediaItems.length > 0 ? item.mediaItems : base.mediaItems,
        timestamp: item.postedAtMs
          ? formatRelativeTimeLabel(item.postedAtMs, now)
          : item.timestamp,
        postedAtMs: item.postedAtMs,
      });
    }
  }

  const refreshTimestamp = (post: NewsPost): { post: NewsPost; changed: boolean } => {
    if (!post.postedAtMs) return { post, changed: false };
    const nextTs = formatRelativeTimeLabel(post.postedAtMs, now);
    if (nextTs === post.timestamp) return { post, changed: false };
    return { post: { ...post, timestamp: nextTs }, changed: true };
  };

  const applyInPlaceUpdates = (list: NewsPost[]): { list: NewsPost[]; changed: boolean } => {
    let changed = false;
    const next = list.map((p) => {
      const upgraded = updatedInPlaceById.get(p.id);
      if (upgraded) {
        changed = true;
        return upgraded;
      }
      const res = refreshTimestamp(p);
      if (res.changed) changed = true;
      return res.post;
    });
    return { list: changed ? next : list, changed };
  };

  const updatedExisting = applyInPlaceUpdates(params.existingPosts);
  const updatedPending = applyInPlaceUpdates(params.pendingPosts);

  if (freshNew.length === 0) {
    return {
      posts: updatedExisting.list,
      pendingPosts: updatedPending.list,
      addedCount: 0,
    };
  }

  if (params.isScrolledDown) {
    return {
      posts: updatedExisting.list,
      pendingPosts: [...freshNew, ...updatedPending.list],
      addedCount: freshNew.length,
    };
  }

  return {
    posts: [...freshNew, ...updatedPending.list, ...updatedExisting.list],
    pendingPosts: [],
    addedCount: freshNew.length,
  };
}

export function shouldTriggerImmediatePoll(
  lastPollAtMs: number,
  now = Date.now(),
  minGapMs = 3000
): boolean {
  if (!Number.isFinite(lastPollAtMs) || lastPollAtMs <= 0) return true;
  return now - lastPollAtMs >= minGapMs;
}

export function flushPendingPosts(
  existingPosts: NewsPost[],
  pendingPosts: NewsPost[]
): { posts: NewsPost[]; pendingPosts: NewsPost[] } {
  if (pendingPosts.length === 0) {
    return { posts: existingPosts, pendingPosts: [] };
  }
  const pendingIds = new Set(pendingPosts.map((p) => p.id));
  const filteredExisting = existingPosts.filter((p) => !pendingIds.has(p.id));
  return {
    posts: [...pendingPosts, ...filteredExisting],
    pendingPosts: [],
  };
}

/**
 * Computes the safe next baselineMessageId for a channel so already-translated
 * posts are never redundantly re-translated on future polls or cold starts, while
 * never skipping past any rawPulled post that still needs Amharic translation.
 */
export function computeNextChannelBaseline(params: {
  currentBaseline: number | null | undefined;
  latestMessageId?: number | null;
  channelPosts: NewsPost[];
  fetchedPostsCount: number;
}): number | null | undefined {
  const current =
    typeof params.currentBaseline === 'number' &&
    Number.isFinite(params.currentBaseline) &&
    params.currentBaseline >= 0
      ? Math.floor(params.currentBaseline)
      : null;

  if (
    current === null &&
    params.fetchedPostsCount === 0 &&
    typeof params.latestMessageId === 'number' &&
    Number.isFinite(params.latestMessageId) &&
    params.latestMessageId >= 0
  ) {
    return Math.floor(params.latestMessageId);
  }

  let minRawId: number | null = null;
  let maxTranslatedId: number | null = null;

  for (const post of params.channelPosts) {
    const msgId = post.telegramMessageId;
    if (typeof msgId !== 'number' || !Number.isFinite(msgId) || msgId < 0) continue;
    const isRaw = Boolean(post.rawPulled && !post.amharicText.trim());
    if (isRaw) {
      if (current === null || msgId > current) {
        minRawId = minRawId === null ? msgId : Math.min(minRawId, msgId);
      }
    } else {
      maxTranslatedId = maxTranslatedId === null ? msgId : Math.max(maxTranslatedId, msgId);
    }
  }

  if (minRawId !== null) {
    const safeCeiling = Math.max(0, minRawId - 1);
    if (current !== null) {
      return Math.max(current, safeCeiling);
    }
    return safeCeiling > 0 ? safeCeiling : current;
  }

  if (maxTranslatedId !== null) {
    return current === null ? maxTranslatedId : Math.max(current, maxTranslatedId);
  }

  return params.currentBaseline;
}

/**
 * Computes the initial baselineMessageId when a channel is first added so it
 * listens strictly for NEW messages posted after the channel was added (no historical backfill).
 */
export function computeInitialChannelBaseline(
  latestMessageId: number | null | undefined
): number | null {
  if (
    typeof latestMessageId !== 'number' ||
    !Number.isFinite(latestMessageId) ||
    latestMessageId < 0
  ) {
    return null;
  }
  return Math.floor(latestMessageId);
}

export function hasDeletedPostsForChannel(
  channelHandle: string,
  deletedPostIds: string[]
): boolean {
  const cleanHandle = channelHandle.replace(/^@+/, '').trim().toLowerCase();
  return (
    cleanHandle.length > 0 &&
    deletedPostIds.some((id) => id.startsWith(`tg-${cleanHandle}-`))
  );
}

/**
 * Computes the cursor to use during polling or an explicit Refresh action.
 * Strictly preserves the channel's baselineMessageId and addedAt timestamp so
 * tracked channels listen only for new posts without backfilling old history.
 */
export function computeManualRefreshCursor(params: {
  channel: Pick<TelegramChannel, 'id' | 'handle' | 'baselineMessageId' | 'addedAt'>;
  channelPostsCount?: number;
  deletedPostIds?: string[];
}): IncomingPostCursor {
  const baseline =
    typeof params.channel.baselineMessageId === 'number' &&
    Number.isFinite(params.channel.baselineMessageId) &&
    params.channel.baselineMessageId >= 0
      ? Math.floor(params.channel.baselineMessageId)
      : null;
  const sinceMs =
    typeof params.channel.addedAt === 'number' &&
    Number.isFinite(params.channel.addedAt) &&
    params.channel.addedAt > 0
      ? Math.floor(params.channel.addedAt)
      : null;

  return {
    afterMessageId: baseline,
    sinceMs,
  };
}
