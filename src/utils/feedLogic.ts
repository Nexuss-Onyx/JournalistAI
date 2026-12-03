import type {
  AdjustmentComment,
  DraftPost,
  ExploreFilter,
  GroupMessageReaction,
  MediaItem,
  NewsPost,
  PostCategory,
  TelegramChannel,
  VoteState,
} from '../types.js';

export interface FilterOptions {
  category?: PostCategory;
  searchQuery: string;
  channelId?: string | null;
  exploreFilter?: ExploreFilter;
}

export function filterPosts(posts: NewsPost[], options: FilterOptions): NewsPost[] {
  const query = options.searchQuery.trim().toLowerCase();

  return posts.filter((post) => {
    if (options.channelId && post.channelId !== options.channelId) {
      return false;
    }

    if (options.category && options.category !== 'All' && post.category !== options.category) {
      return false;
    }

    if (options.exploreFilter === 'liked' && post.vote !== 'up') {
      return false;
    }
    if (options.exploreFilter === 'disliked' && post.vote !== 'down') {
      return false;
    }
    if (options.exploreFilter === 'bookmarked' && !post.bookmarked) {
      return false;
    }

    if (!query) {
      return true;
    }

    return (
      post.amharicText.toLowerCase().includes(query) ||
      post.originalText.toLowerCase().includes(query) ||
      post.sourceName.toLowerCase().includes(query) ||
      post.sourceHandle.toLowerCase().includes(query) ||
      (post.forwardedFrom?.toLowerCase().includes(query) ?? false)
    );
  });
}

export function toggleVote(post: NewsPost, direction: Exclude<VoteState, null>): NewsPost {
  const previousVote = post.vote;
  let upCount = post.upCount;
  let downCount = post.downCount;
  let nextVote: VoteState;

  if (previousVote === direction) {
    nextVote = null;
    if (direction === 'up') {
      upCount = Math.max(0, upCount - 1);
    } else {
      downCount = Math.max(0, downCount - 1);
    }
  } else {
    nextVote = direction;
    if (direction === 'up') {
      upCount += 1;
      if (previousVote === 'down') {
        downCount = Math.max(0, downCount - 1);
      }
    } else {
      downCount += 1;
      if (previousVote === 'up') {
        upCount = Math.max(0, upCount - 1);
      }
    }
  }

  return {
    ...post,
    vote: nextVote,
    upCount,
    downCount,
  };
}

export function toggleBookmark(post: NewsPost): NewsPost {
  return {
    ...post,
    bookmarked: !post.bookmarked,
  };
}

export function togglePostReaction(post: NewsPost, emoji: string): NewsPost {
  const cleanEmoji = emoji.trim();
  if (!cleanEmoji) return post;
  const current = post.reactions ?? [];
  const existing = current.find((item) => item.emoji === cleanEmoji);

  let nextReactions: GroupMessageReaction[];
  if (!existing) {
    nextReactions = [...current, { emoji: cleanEmoji, count: 1, reactedByOwner: true }];
  } else if (existing.reactedByOwner) {
    const nextCount = Math.max(0, existing.count - 1);
    nextReactions =
      nextCount === 0
        ? current.filter((item) => item.emoji !== cleanEmoji)
        : current.map((item) =>
            item.emoji === cleanEmoji
              ? { ...item, count: nextCount, reactedByOwner: false }
              : item
          );
  } else {
    nextReactions = current.map((item) =>
      item.emoji === cleanEmoji
        ? { ...item, count: item.count + 1, reactedByOwner: true }
        : item
    );
  }

  return {
    ...post,
    reactions: nextReactions,
  };
}

export function getPostCopyText(post: NewsPost): string {
  const isRawOriginalOnly = Boolean(post.rawPulled && !post.amharicText.trim());
  const primary = isRawOriginalOnly ? post.originalText : post.amharicText;
  return (primary || post.originalText || '').trim();
}

export function removePostById(posts: NewsPost[], postId: string): NewsPost[] {
  return posts.filter((post) => post.id !== postId);
}

export function markPostViewed(post: NewsPost): NewsPost {
  if (post.viewed) {
    return post;
  }
  return {
    ...post,
    viewed: true,
    viewsCount: post.viewsCount + 1,
  };
}

export function applyAiAdjustment(
  post: NewsPost,
  instruction: string,
  revisedAmharic: string,
  editorNote: string,
  timestampLabel = 'now'
): NewsPost {
  const baseId = Date.now();
  const userComment: AdjustmentComment = {
    id: `c-user-${baseId}`,
    author: 'user',
    text: instruction.trim(),
    timestamp: timestampLabel,
  };

  const aiComment: AdjustmentComment = {
    id: `c-ai-${baseId + 1}`,
    author: 'ai',
    text: editorNote.trim(),
    timestamp: timestampLabel,
    revisedSnapshot: revisedAmharic.trim(),
  };

  return {
    ...post,
    amharicText: revisedAmharic.trim(),
    adjusted: true,
    comments: [...post.comments, userComment, aiComment],
  };
}

export function createTranslatedPost(params: {
  sourceText: string;
  englishText?: string;
  isEnglishSource?: boolean;
  amharicText: string;
  sourceName?: string;
  sourceHandle?: string;
  mediaItems?: MediaItem[];
  forwardedFrom?: string;
}): NewsPost {
  const rawHandle = params.sourceHandle?.trim() || '@journalist_ai';
  const normalizedHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;

  return {
    id: `post-${Date.now()}`,
    channelId: `custom-${normalizedHandle.slice(1).toLowerCase()}`,
    sourceName: params.sourceName?.trim() || 'Journalist AI',
    sourceHandle: normalizedHandle,
    verified: true,
    forwardedFrom: params.forwardedFrom?.trim() || undefined,
    timestamp: 'now',
    amharicText: params.amharicText.trim(),
    englishText: params.englishText?.trim() || undefined,
    isEnglishSource: params.isEnglishSource,
    originalText: params.sourceText.trim(),
    mediaItems: params.mediaItems && params.mediaItems.length > 0 ? params.mediaItems : undefined,
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
  };
}

export type PostDisplayLanguage = 'amharic' | 'english' | 'original';

function isMostlyLatinEnglishText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Detect non-Latin scripts (Cyrillic, Arabic, Persian, Ethiopic, CJK, Greek, etc.)
  return !/[\u0400-\u04FF\u0600-\u06FF\u1200-\u137F\u0370-\u03FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(
    trimmed
  );
}

export function getAvailablePostLanguages(
  post: Pick<NewsPost, 'amharicText' | 'englishText' | 'originalText' | 'isEnglishSource' | 'rawPulled'>
): PostDisplayLanguage[] {
  const isRawOriginalOnly = Boolean(post.rawPulled && !post.amharicText.trim());
  if (isRawOriginalOnly) {
    return ['original'];
  }

  const amh = (post.amharicText ?? '').trim();
  const eng = (post.englishText ?? '').trim();
  const orig = (post.originalText ?? '').trim();

  if (!amh) {
    return orig ? ['original'] : [];
  }

  const sourceIsEnglish =
    post.isEnglishSource === true ||
    (post.isEnglishSource === undefined &&
      Boolean(orig) &&
      (!eng || orig.toLowerCase() === eng.toLowerCase()) &&
      isMostlyLatinEnglishText(orig));

  if (sourceIsEnglish) {
    // Source is already English, so toggle cleanly between Amharic and Original/English
    if (orig && orig !== amh) {
      return ['amharic', 'original'];
    }
    if (eng && eng !== amh) {
      return ['amharic', 'english'];
    }
    return ['amharic'];
  }

  // Non-English source: cycle Amharic -> English -> Original -> Amharic when both exist
  const langs: PostDisplayLanguage[] = ['amharic'];
  if (eng && eng.toLowerCase() !== orig.toLowerCase()) {
    langs.push('english');
  }
  if (orig && orig !== amh) {
    langs.push('original');
  }
  return langs;
}

export function getNextPostLanguage(
  current: PostDisplayLanguage,
  available: PostDisplayLanguage[]
): PostDisplayLanguage {
  if (available.length === 0) return 'amharic';
  const idx = available.indexOf(current);
  if (idx === -1) return available[0];
  return available[(idx + 1) % available.length];
}

export function resolvePostDisplayContent(
  post: Pick<NewsPost, 'amharicText' | 'englishText' | 'originalText' | 'isEnglishSource' | 'rawPulled'>,
  requestedLanguage: PostDisplayLanguage
): {
  language: PostDisplayLanguage;
  text: string;
  langAttr: string | undefined;
  shortLabel: 'AM' | 'EN' | 'ORIG';
  fullLabel: string;
} {
  const available = getAvailablePostLanguages(post);
  const effective = available.includes(requestedLanguage)
    ? requestedLanguage
    : (available[0] ?? 'amharic');

  if (effective === 'english') {
    const text = (post.englishText ?? '').trim() || (post.originalText ?? '').trim();
    return {
      language: 'english',
      text,
      langAttr: 'en',
      shortLabel: 'EN',
      fullLabel: 'English',
    };
  }

  if (effective === 'original') {
    const text = (post.originalText ?? '').trim() || (post.englishText ?? '').trim();
    const isOrigEng =
      post.isEnglishSource === true || isMostlyLatinEnglishText(text);
    return {
      language: 'original',
      text,
      langAttr: isOrigEng ? 'en' : undefined,
      shortLabel: isOrigEng ? 'EN' : 'ORIG',
      fullLabel: isOrigEng ? 'Original (English)' : 'Original',
    };
  }

  return {
    language: 'amharic',
    text: (post.amharicText ?? '').trim(),
    langAttr: 'am',
    shortLabel: 'AM',
    fullLabel: 'Amharic',
  };
}

export function upsertDraft(drafts: DraftPost[], draft: DraftPost): DraftPost[] {
  const existingIndex = drafts.findIndex((item) => item.id === draft.id);
  if (existingIndex === -1) {
    return [draft, ...drafts];
  }
  const updated = drafts.filter((item) => item.id !== draft.id);
  return [draft, ...updated];
}

export function removeDraft(drafts: DraftPost[], draftId: string): DraftPost[] {
  return drafts.filter((item) => item.id !== draftId);
}

export function computeChannelPostCounts(
  channels: TelegramChannel[],
  posts: NewsPost[]
): TelegramChannel[] {
  const counts = new Map<string, number>();
  for (const post of posts) {
    counts.set(post.channelId, (counts.get(post.channelId) ?? 0) + 1);
  }
  return channels.map((ch) => ({
    ...ch,
    postCount: counts.get(ch.id) ?? 0,
  }));
}

export function computeFeedMetrics(posts: NewsPost[]): {
  total: number;
  approved: number;
  flagged: number;
  adjusted: number;
} {
  let approved = 0;
  let flagged = 0;
  let adjusted = 0;

  for (const post of posts) {
    if (post.vote === 'up') approved += 1;
    if (post.vote === 'down') flagged += 1;
    if (post.adjusted) adjusted += 1;
  }

  return {
    total: posts.length,
    approved,
    flagged,
    adjusted,
  };
}

export function computeExploreCounts(posts: NewsPost[]): {
  liked: number;
  disliked: number;
  bookmarked: number;
} {
  let liked = 0;
  let disliked = 0;
  let bookmarked = 0;

  for (const post of posts) {
    if (post.vote === 'up') liked += 1;
    if (post.vote === 'down') disliked += 1;
    if (post.bookmarked) bookmarked += 1;
  }

  return { liked, disliked, bookmarked };
}

export type ParsedTelegramChannel =
  | { ok: true; id: string; handle: string; username: string; name: string }
  | { ok: false; error: string };

export function formatChannelTitle(username: string): string {
  const parts = username
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) return username;
  return parts
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function parseTelegramChannelInput(raw: string): ParsedTelegramChannel {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a Telegram link or @username.' };
  }

  let candidate = trimmed;

  if (/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i.test(candidate)) {
    const normalizedUrl = /^https?:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
    try {
      const url = new URL(normalizedUrl);
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length === 0) {
        return { ok: false, error: 'Telegram link is missing a channel username.' };
      }
      if (segments[0].startsWith('+') || segments[0].toLowerCase() === 'joinchat') {
        return {
          ok: false,
          error: 'Private invite links are not supported. Use a public @username or t.me/username.',
        };
      }
      candidate = segments[0].toLowerCase() === 's' && segments[1] ? segments[1] : segments[0];
    } catch {
      return { ok: false, error: 'Invalid Telegram link format.' };
    }
  } else if (/^https?:\/\//i.test(candidate)) {
    return { ok: false, error: 'Use a valid t.me link or @username.' };
  }

  const username = candidate.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(username)) {
    return {
      ok: false,
      error: 'Username must be 4-32 characters (letters, numbers, underscores).',
    };
  }

  return {
    ok: true,
    id: `ch-${username.toLowerCase()}`,
    username,
    handle: `@${username.toLowerCase()}`,
    name: formatChannelTitle(username),
  };
}

export type ParsedChannelBatchItem =
  | {
      raw: string;
      ok: true;
      id: string;
      handle: string;
      username: string;
      name: string;
    }
  | {
      raw: string;
      ok: false;
      error: string;
    };

function cleanBatchToken(token: string): string {
  return token.replace(/^[\[\(<"']+|[\]\)>"'.,;:!?]+$/g, '').trim();
}

export function parseMultipleTelegramChannelInputs(
  raw: string,
  maxCount = 50
): ParsedChannelBatchItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const rawTokens = trimmed
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (rawTokens.length <= 1) {
    const singleRaw = cleanBatchToken(trimmed) || trimmed;
    const parsed = parseTelegramChannelInput(singleRaw);
    if (parsed.ok) {
      return [{ raw: singleRaw, ...parsed }];
    }
    return [{ raw: singleRaw, ok: false, error: parsed.error }];
  }

  const results: ParsedChannelBatchItem[] = [];
  const seenValidIds = new Set<string>();
  const seenInvalidTokens = new Set<string>();

  for (const token of rawTokens) {
    // Skip common list bullets or numbering markers (e.g. "1.", "2)", "-", "•")
    if (/^(\d+[.)]|[-*•—]+)$/.test(token)) {
      continue;
    }
    const cleaned = cleanBatchToken(token);
    if (!cleaned) continue;

    const parsed = parseTelegramChannelInput(cleaned);
    if (parsed.ok) {
      if (seenValidIds.has(parsed.id)) continue;
      seenValidIds.add(parsed.id);
      results.push({ raw: cleaned, ...parsed });
    } else {
      const invalidKey = cleaned.toLowerCase();
      if (seenInvalidTokens.has(invalidKey)) continue;
      seenInvalidTokens.add(invalidKey);
      results.push({ raw: cleaned, ok: false, error: parsed.error });
    }

    if (results.length >= maxCount) break;
  }

  return results;
}

export function addTelegramChannel(
  channels: TelegramChannel[],
  nextChannel: {
    id: string;
    name: string;
    handle: string;
    verified?: boolean;
    addedAt?: number;
    baselineMessageId?: number | null;
  }
): { channels: TelegramChannel[]; added: boolean; error?: string } {
  const normalizedHandle = nextChannel.handle.toLowerCase();
  const exists = channels.some(
    (ch) => ch.handle.toLowerCase() === normalizedHandle || ch.id === nextChannel.id
  );
  if (exists) {
    return { channels, added: false, error: `${nextChannel.handle} is already in your list.` };
  }

  const addedAt =
    typeof nextChannel.addedAt === 'number' &&
    Number.isFinite(nextChannel.addedAt) &&
    nextChannel.addedAt > 0
      ? Math.floor(nextChannel.addedAt)
      : Date.now();
  const baselineMessageId =
    typeof nextChannel.baselineMessageId === 'number' &&
    Number.isFinite(nextChannel.baselineMessageId) &&
    nextChannel.baselineMessageId >= 0
      ? Math.floor(nextChannel.baselineMessageId)
      : null;

  const channel: TelegramChannel = {
    id: nextChannel.id,
    name: nextChannel.name,
    handle: nextChannel.handle,
    verified: Boolean(nextChannel.verified),
    active: true,
    postCount: 0,
    addedAt,
    baselineMessageId,
  };

  return {
    channels: [...channels, channel],
    added: true,
  };
}

export function ensureChannelCursors(
  channels: TelegramChannel[],
  existingPosts: NewsPost[],
  now = Date.now()
): TelegramChannel[] {
  const maxMsgByChannel = new Map<string, number>();
  for (const post of existingPosts) {
    if (
      typeof post.telegramMessageId === 'number' &&
      Number.isFinite(post.telegramMessageId) &&
      post.telegramMessageId >= 0
    ) {
      const prev = maxMsgByChannel.get(post.channelId);
      maxMsgByChannel.set(
        post.channelId,
        prev === undefined ? post.telegramMessageId : Math.max(prev, post.telegramMessageId)
      );
    }
  }

  return channels.map((ch) => {
    const hasBaseline =
      typeof ch.baselineMessageId === 'number' &&
      Number.isFinite(ch.baselineMessageId) &&
      ch.baselineMessageId >= 0;
    const hasAddedAt =
      typeof ch.addedAt === 'number' && Number.isFinite(ch.addedAt) && ch.addedAt > 0;

    if (hasBaseline && hasAddedAt) {
      return ch;
    }

    const inferredMax = maxMsgByChannel.get(ch.id);
    return {
      ...ch,
      addedAt: hasAddedAt ? ch.addedAt : now,
      baselineMessageId: hasBaseline
        ? ch.baselineMessageId
        : typeof inferredMax === 'number'
          ? inferredMax
          : ch.baselineMessageId ?? null,
    };
  });
}

export function unfollowChannel(
  channels: TelegramChannel[],
  channelId: string
): TelegramChannel[] {
  return channels.filter((ch) => ch.id !== channelId);
}
