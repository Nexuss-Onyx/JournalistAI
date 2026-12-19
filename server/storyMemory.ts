export const STORY_MEMORY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_WEEKLY_MEMORIES = 500;

export type MemorySourceKind =
  | 'breaking'
  | 'transfer'
  | 'coach_quote'
  | 'pundit_quote'
  | 'club_news'
  | 'match_report'
  | 'stat_milestone'
  | 'opinion'
  | 'other';

export interface OriginalPostPointer {
  postId: string;
  channelHandle: string;
  channelName?: string;
  messageId?: number | null;
  telegramUrl?: string;
  postedAtMs: number;
  postedAtIso: string;
  processedAtMs?: number;
  publishedAtMs?: number | null;
  publishedTelegramMessageId?: number | null;
}

export interface StoryMemoryRecord {
  id: string;
  postId?: string;
  storyKey: string;
  storyThreadId: string;
  createdAt: number;
  postedAtMs?: number;
  postedAtIso?: string;
  channelHandle: string;
  channelName?: string;
  messageId?: number | null;
  summary: string;
  entities: string[];
  claims: string[];
  uniqueMarkers?: string[];
  reportedBy: string[];
  sourceKind: MemorySourceKind;
  confirmationCount: number;
  confirmedSources: string[];
  originalText: string;
  englishText?: string;
  amharicText: string;
  originalPostRef?: OriginalPostPointer;
  correctnessVerified?: boolean;
  correctnessNotes?: string;
  publishedToChannel?: boolean;
}

export interface MemorySearchQuery {
  text?: string;
  storyKey?: string;
  entities?: string[];
  claims?: string[];
  reportedBy?: string[];
  channelHandle?: string;
  sourceKind?: MemorySourceKind;
  excludeIds?: string[];
  limit?: number;
  now?: number;
}

export interface ScoredStoryMemory {
  memory: StoryMemoryRecord;
  score: number;
  matchedTerms: string[];
}

const VALID_SOURCE_KINDS = new Set<MemorySourceKind>([
  'breaking',
  'transfer',
  'coach_quote',
  'pundit_quote',
  'club_news',
  'match_report',
  'stat_milestone',
  'opinion',
  'other',
]);

export function normalizeMemorySourceKind(raw: unknown): MemorySourceKind {
  if (typeof raw === 'string' && VALID_SOURCE_KINDS.has(raw as MemorySourceKind)) {
    return raw as MemorySourceKind;
  }
  return 'other';
}

export function normalizeChannelKey(handle?: string | null): string {
  const raw = (handle || '').trim();
  if (!raw) return '@unknown';
  const stripped = raw
    .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?/i, '')
    .replace(/^@+/, '')
    .replace(/\/+.*$/, '')
    .trim()
    .toLowerCase();
  return stripped ? `@${stripped}` : '@unknown';
}

const CANONICAL_SOURCE_ALIASES: Array<[RegExp, string]> = [
  [/\b(?:fabrizio\s+)?romano\b|ፋብሪዝዮ\s*ሮማኖ/i, 'Fabrizio Romano'],
  [/\b(?:david\s+)?ornstein\b|ዴቪድ\s*ኦርንስታይን|ኦርኔስቴን/i, 'David Ornstein'],
  [/\b(?:sam(?:uel)?\s+)?luckhurst\b|ሳሙ?ኤል\s*ላክኸርስት|ላክበርስት|ላክሃርስት/i, 'Samuel Luckhurst'],
  [/\b(?:kathryn|kat)\s+walsh\b|ካት(?:ሪን)?\s*ዎልሽ/i, 'Kathryn Walsh'],
  [/\bsky\s*sports?\b|ስካይ\s*ስፖርት/i, 'Sky Sports'],
  [/\bthe\s+athletic\b/i, 'The Athletic'],
  [/\bthe\s+sun\b|ዘ\s*ሰን/i, 'The Sun'],
  [/\bbbc(?:\s+sport)?\b|ቢቢሲ/i, 'BBC Sport'],
  [/\bopta(?:\s+analyst|\s+joe)?\b|ኦፕታ/i, 'Opta'],
  [/\bben\s+jacobs\b/i, 'Ben Jacobs'],
  [/\bflorian\s+plettenberg\b|\bpletti\b/i, 'Florian Plettenberg'],
  [/\bmirror\b/i, 'Daily Mirror'],
  [/\btelegraph\b/i, 'The Telegraph'],
  [/\bguardian\b/i, 'The Guardian'],
  [/\bespn\b/i, 'ESPN'],
];

export function canonicalizeReportedSource(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  for (const [pattern, canonical] of CANONICAL_SOURCE_ALIASES) {
    if (pattern.test(cleaned)) {
      return canonical;
    }
  }
  return cleaned;
}

export function normalizeSourceList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const canonical = canonicalizeReportedSource(item);
    if (!canonical) continue;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(canonical);
  }
  return out.slice(0, 12);
}

export function normalizeStringList(items: unknown, maxItems = 18): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/\s+/g, ' ');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeStoryKey(raw: unknown, fallbackText = ''): string {
  const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : fallbackText;
  const slug = candidate
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@[a-z0-9_]+/gi, ' ')
    .replace(/[^a-z0-9\u1200-\u137f]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || `story-${Date.now()}`;
}

export function normalizePostFingerprintText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[a-z0-9_]{3,64}/gi, ' ')
    .replace(/\bshow\s+(?:more|less)\b/gi, ' ')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function buildTelegramPostUrl(
  channelHandle?: string | null,
  messageId?: number | null
): string | undefined {
  const clean = normalizeChannelKey(channelHandle).replace(/^@+/, '');
  if (!clean || clean === 'unknown') return undefined;
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(clean)) return undefined;
  if (typeof messageId !== 'number' || !Number.isFinite(messageId) || messageId <= 0) {
    return `https://t.me/${clean}`;
  }
  return `https://t.me/${clean}/${Math.floor(messageId)}`;
}

export function buildOriginalPostPointer(params: {
  postId?: string;
  channelHandle?: string | null;
  channelName?: string;
  messageId?: number | null;
  postedAtMs?: number;
  processedAtMs?: number;
  publishedAtMs?: number | null;
  publishedTelegramMessageId?: number | null;
}): OriginalPostPointer {
  const normalizedChannel = normalizeChannelKey(params.channelHandle);
  const postedAtMs =
    typeof params.postedAtMs === 'number' &&
    Number.isFinite(params.postedAtMs) &&
    params.postedAtMs > 0
      ? Math.floor(params.postedAtMs)
      : Date.now();
  const messageId =
    typeof params.messageId === 'number' && Number.isFinite(params.messageId)
      ? Math.floor(params.messageId)
      : null;
  const postId =
    (params.postId && params.postId.trim()) ||
    `${normalizedChannel.replace(/^@/, '')}-${messageId ?? postedAtMs}`;
  const telegramUrl = buildTelegramPostUrl(normalizedChannel, messageId);

  return {
    postId,
    channelHandle: normalizedChannel,
    ...(params.channelName?.trim() ? { channelName: params.channelName.trim() } : {}),
    ...(messageId !== null ? { messageId } : {}),
    ...(telegramUrl ? { telegramUrl } : {}),
    postedAtMs,
    postedAtIso: new Date(postedAtMs).toISOString(),
    ...(typeof params.processedAtMs === 'number' && Number.isFinite(params.processedAtMs)
      ? { processedAtMs: Math.floor(params.processedAtMs) }
      : {}),
    ...(params.publishedAtMs !== undefined ? { publishedAtMs: params.publishedAtMs } : {}),
    ...(params.publishedTelegramMessageId !== undefined
      ? { publishedTelegramMessageId: params.publishedTelegramMessageId }
      : {}),
  };
}

export function isVagueOrTruncatedSummary(
  summary?: string,
  originalText?: string,
  amharicText?: string
): boolean {
  const s = (summary || '').trim();
  if (!s || s.length < 24) return true;
  const orig = (originalText || '').trim();
  const amh = (amharicText || '').trim();
  if (orig && (s === orig || s === orig.slice(0, s.length))) {
    // Raw un-summarized copy-paste is not a distilled unique summary when text is non-English or long
    if (orig.length > 260 || /[^\u0000-\u024F\s.,!?'"():;/%€£$+-]/.test(orig)) {
      return true;
    }
  }
  if (amh && (s === amh || s === amh.slice(0, s.length))) {
    return true;
  }
  return false;
}

export function hasRichMemoryMetadata(record?: Partial<StoryMemoryRecord> | null): boolean {
  if (!record) return false;
  const hasEntities = Array.isArray(record.entities) && record.entities.length > 0;
  const hasClaims = Array.isArray(record.claims) && record.claims.length > 0;
  const hasPointer = Boolean(record.originalPostRef?.postId && record.originalPostRef?.postedAtMs);
  const vague = isVagueOrTruncatedSummary(
    record.summary,
    record.originalText,
    record.amharicText
  );
  return !vague && (hasEntities || hasClaims) && hasPointer;
}

export function normalizeStoryMemoryRecord(raw: unknown): StoryMemoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<StoryMemoryRecord>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const originalText = typeof obj.originalText === 'string' ? obj.originalText.trim() : '';
  const amharicText = typeof obj.amharicText === 'string' ? obj.amharicText.trim() : '';
  if (!id || (!summary && !originalText && !amharicText)) {
    return null;
  }

  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt > 0
      ? obj.createdAt
      : Date.now();
  const postedAtMs =
    typeof obj.postedAtMs === 'number' && Number.isFinite(obj.postedAtMs) && obj.postedAtMs > 0
      ? obj.postedAtMs
      : typeof obj.originalPostRef?.postedAtMs === 'number' &&
          Number.isFinite(obj.originalPostRef.postedAtMs) &&
          obj.originalPostRef.postedAtMs > 0
        ? obj.originalPostRef.postedAtMs
        : createdAt;
  const reportedBy = normalizeSourceList(obj.reportedBy);
  const confirmedSources = normalizeSourceList(
    Array.isArray(obj.confirmedSources) && obj.confirmedSources.length > 0
      ? obj.confirmedSources
      : reportedBy
  );
  const storyKey = normalizeStoryKey(obj.storyKey, summary || originalText);
  const storyThreadId =
    typeof obj.storyThreadId === 'string' && obj.storyThreadId.trim()
      ? obj.storyThreadId.trim()
      : `thread-${storyKey}`;
  const confirmationCount = Math.max(
    1,
    typeof obj.confirmationCount === 'number' && Number.isFinite(obj.confirmationCount)
      ? Math.floor(obj.confirmationCount)
      : Math.max(1, confirmedSources.length)
  );
  const normalizedChannel = normalizeChannelKey(
    obj.channelHandle || obj.originalPostRef?.channelHandle
  );
  const messageId =
    typeof obj.messageId === 'number' || obj.messageId === null
      ? obj.messageId
      : obj.originalPostRef?.messageId ?? null;
  const originalPostRef = buildOriginalPostPointer({
    postId: obj.originalPostRef?.postId || obj.postId || id,
    channelHandle: obj.originalPostRef?.channelHandle || normalizedChannel,
    channelName: obj.originalPostRef?.channelName || obj.channelName,
    messageId,
    postedAtMs,
    processedAtMs: obj.originalPostRef?.processedAtMs ?? createdAt,
    publishedAtMs: obj.originalPostRef?.publishedAtMs,
    publishedTelegramMessageId: obj.originalPostRef?.publishedTelegramMessageId,
  });

  return {
    id,
    ...(typeof obj.postId === 'string' && obj.postId.trim() ? { postId: obj.postId.trim() } : {}),
    storyKey,
    storyThreadId,
    createdAt,
    postedAtMs,
    postedAtIso: new Date(postedAtMs).toISOString(),
    channelHandle: normalizedChannel,
    ...(typeof obj.channelName === 'string' && obj.channelName.trim()
      ? { channelName: obj.channelName.trim() }
      : {}),
    ...(messageId !== null ? { messageId } : {}),
    summary: summary || originalText.slice(0, 280),
    entities: normalizeStringList(obj.entities, 20),
    claims: normalizeStringList(obj.claims, 12),
    ...(Array.isArray(obj.uniqueMarkers) && obj.uniqueMarkers.length > 0
      ? { uniqueMarkers: normalizeStringList(obj.uniqueMarkers, 12) }
      : {}),
    reportedBy,
    sourceKind: normalizeMemorySourceKind(obj.sourceKind),
    confirmationCount,
    confirmedSources,
    originalText: originalText.slice(0, 4000),
    ...(typeof obj.englishText === 'string' && obj.englishText.trim()
      ? { englishText: obj.englishText.trim().slice(0, 4000) }
      : {}),
    amharicText: amharicText.slice(0, 4000),
    originalPostRef,
    ...(typeof obj.correctnessVerified === 'boolean'
      ? { correctnessVerified: obj.correctnessVerified }
      : {}),
    ...(typeof obj.correctnessNotes === 'string' && obj.correctnessNotes.trim()
      ? { correctnessNotes: obj.correctnessNotes.trim().slice(0, 500) }
      : {}),
    ...(typeof obj.publishedToChannel === 'boolean'
      ? { publishedToChannel: obj.publishedToChannel }
      : {}),
  };
}

export function getCurrentWeekMemories(
  memories: StoryMemoryRecord[],
  now = Date.now(),
  maxCount = MAX_WEEKLY_MEMORIES
): StoryMemoryRecord[] {
  const cutoff = now - STORY_MEMORY_WINDOW_MS;
  const deduped = new Map<string, StoryMemoryRecord>();

  for (const item of memories) {
    const norm = normalizeStoryMemoryRecord(item);
    if (!norm) continue;
    if (norm.createdAt < cutoff) continue;
    const prev = deduped.get(norm.id);
    if (!prev) {
      deduped.set(norm.id, norm);
      continue;
    }

    const newer = norm.createdAt >= prev.createdAt ? norm : prev;
    // Publication is monotonic: a memory that was sent to the channel can never
    // revert to "unpublished" because a stale instance loaded an older copy.
    const published = prev.publishedToChannel === true || norm.publishedToChannel === true;
    if (published && newer.publishedToChannel !== true) {
      const refSource =
        newer.originalPostRef ?? prev.originalPostRef ?? norm.originalPostRef ?? undefined;
      deduped.set(norm.id, {
        ...newer,
        publishedToChannel: true,
        originalPostRef: buildOriginalPostPointer({
          postId: refSource?.postId || newer.postId || newer.id,
          channelHandle: refSource?.channelHandle || newer.channelHandle,
          channelName: refSource?.channelName || newer.channelName,
          messageId: refSource?.messageId,
          postedAtMs: refSource?.postedAtMs ?? newer.postedAtMs ?? newer.createdAt,
          processedAtMs: refSource?.processedAtMs,
          publishedAtMs:
            prev.originalPostRef?.publishedAtMs ??
            norm.originalPostRef?.publishedAtMs ??
            newer.originalPostRef?.publishedAtMs ??
            null,
          publishedTelegramMessageId:
            prev.originalPostRef?.publishedTelegramMessageId ??
            norm.originalPostRef?.publishedTelegramMessageId ??
            newer.originalPostRef?.publishedTelegramMessageId ??
            null,
        }),
      });
    } else {
      deduped.set(norm.id, newer);
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, maxCount);
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'will', 'have', 'has',
  'been', 'are', 'was', 'were', 'not', 'but', 'after', 'before', 'about', 'over',
  'manchester', 'united', 'man', 'utd', 'club', 'news', 'update', 'report', 'reports',
  'reported', 'says', 'said', 'according', 'new', 'on', 'in', 'to', 'of', 'at', 'by',
]);

function tokenizeForSearch(input: string): string[] {
  const tokens = input
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

export function searchStoryMemories(
  memories: StoryMemoryRecord[],
  query: string | MemorySearchQuery,
  options?: { now?: number; limit?: number }
): ScoredStoryMemory[] {
  const q: MemorySearchQuery =
    typeof query === 'string' ? { text: query, ...options } : { ...query };
  const now = q.now ?? options?.now ?? Date.now();
  const limit = Math.max(1, q.limit ?? options?.limit ?? 12);
  const excludeSet = new Set(
    (q.excludeIds ?? []).filter((id) => typeof id === 'string' && id.trim().length > 0)
  );

  const weekMemories = getCurrentWeekMemories(memories, now).filter(
    (m) => !excludeSet.has(m.id) && (!m.postId || !excludeSet.has(m.postId))
  );
  if (weekMemories.length === 0) return [];

  const queryTokens = new Set<string>([
    ...tokenizeForSearch(q.text ?? ''),
    ...tokenizeForSearch(q.storyKey ?? ''),
    ...tokenizeForSearch((q.claims ?? []).join(' ')),
  ]);
  const queryEntities = new Set(
    normalizeStringList(q.entities ?? [], 24).map((e) => e.toLowerCase())
  );
  const querySources = new Set(
    normalizeSourceList(q.reportedBy ?? []).map((s) => s.toLowerCase())
  );
  const targetChannel = q.channelHandle ? normalizeChannelKey(q.channelHandle) : null;

  // Allow pure channel / sourceKind filter queries even when text query is empty
  const hasStructuredFilters =
    queryTokens.size > 0 ||
    queryEntities.size > 0 ||
    querySources.size > 0 ||
    Boolean(targetChannel) ||
    Boolean(q.sourceKind);

  if (!hasStructuredFilters) {
    return weekMemories.slice(0, limit).map((memory) => ({
      memory,
      score: 1,
      matchedTerms: [],
    }));
  }

  const scored: ScoredStoryMemory[] = [];
  for (const memory of weekMemories) {
    let score = 0;
    const matchedTerms: string[] = [];

    if (q.storyKey && memory.storyKey === normalizeStoryKey(q.storyKey)) {
      score += 18;
      matchedTerms.push(`storyKey:${memory.storyKey}`);
    }

    const memEntitySet = new Set(memory.entities.map((e) => e.toLowerCase()));
    for (const ent of queryEntities) {
      if (memEntitySet.has(ent)) {
        score += 9;
        matchedTerms.push(ent);
      }
    }

    const memSources = new Set(
      [...memory.reportedBy, ...memory.confirmedSources].map((s) => s.toLowerCase())
    );
    for (const src of querySources) {
      if (memSources.has(src)) {
        score += 5;
        matchedTerms.push(`source:${src}`);
      }
    }

    const searchableBlob = [
      memory.summary,
      memory.storyKey.replace(/-/g, ' '),
      memory.entities.join(' '),
      memory.claims.join(' '),
      (memory.uniqueMarkers ?? []).join(' '),
      memory.reportedBy.join(' '),
      memory.originalText,
      memory.englishText ?? '',
      memory.amharicText,
    ]
      .join(' ')
      .toLowerCase();

    for (const marker of memory.uniqueMarkers ?? []) {
      const mLow = marker.toLowerCase().trim();
      if (mLow.length >= 3 && queryTokens.has(mLow)) {
        score += 6;
        if (matchedTerms.length < 10) {
          matchedTerms.push(`marker:${mLow}`);
        }
      }
    }

    for (const token of queryTokens) {
      if (searchableBlob.includes(token)) {
        score += token.length >= 5 ? 3 : 2;
        if (matchedTerms.length < 10) {
          matchedTerms.push(token);
        }
      }
    }

    if (targetChannel && memory.channelHandle === targetChannel) {
      score += 1.5;
    }
    if (q.sourceKind && memory.sourceKind === q.sourceKind) {
      score += 2;
    }

    if (score > 0) {
      // Slight recency boost within current week (up to +1.5)
      const ageHours = Math.max(0, (now - memory.createdAt) / 3_600_000);
      score += Math.max(0, 1.5 - ageHours / 112);
      scored.push({
        memory,
        score: Number(score.toFixed(2)),
        matchedTerms,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

function computeTokenJaccard(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let intersection = 0;
  for (const t of aSet) {
    if (bSet.has(t)) intersection += 1;
  }
  const union = aSet.size + bSet.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function findFastDeterministicDuplicate(params: {
  originalText: string;
  amharicText?: string;
  channelHandle?: string;
  postId?: string | null;
  excludeIds?: string[];
  weekMemories: StoryMemoryRecord[];
}): { matchedMemory: StoryMemoryRecord; reason: string } | null {
  const normOrig = normalizePostFingerprintText(params.originalText || '');
  const normAmh = normalizePostFingerprintText(params.amharicText || '');
  const origTokens = tokenizeForSearch(params.originalText || '');
  const amhTokens = tokenizeForSearch(params.amharicText || '');
  const excludeSet = new Set(
    [params.postId, ...(params.excludeIds ?? [])].filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0
    )
  );
  const incomingChannel = normalizeChannelKey(params.channelHandle);

  if (!normOrig && !normAmh) return null;

  for (const mem of params.weekMemories) {
    if (
      excludeSet.has(mem.id) ||
      (mem.postId && excludeSet.has(mem.postId)) ||
      (mem.originalPostRef?.postId && excludeSet.has(mem.originalPostRef.postId))
    ) {
      continue;
    }

    const memOrig = normalizePostFingerprintText(mem.originalText);
    const memAmh = normalizePostFingerprintText(mem.amharicText);
    const crossChannel = mem.channelHandle !== incomingChannel;
    const origRefLabel = mem.originalPostRef?.postId
      ? `${mem.channelHandle} (${mem.originalPostRef.postId})`
      : mem.channelHandle;

    if (normOrig.length >= 36 && memOrig === normOrig) {
      return {
        matchedMemory: mem,
        reason: crossChannel
          ? `Exact same post already recorded from ${origRefLabel} this week.`
          : `Identical post already exists in this channel's weekly memory (${origRefLabel}).`,
      };
    }

    if (normAmh.length >= 36 && memAmh === normAmh) {
      return {
        matchedMemory: mem,
        reason: crossChannel
          ? `Identical Amharic dispatch already recorded from ${origRefLabel} this week.`
          : `Identical Amharic dispatch already recorded this week (${origRefLabel}).`,
      };
    }

    if (origTokens.length >= 10) {
      const memOrigTokens = tokenizeForSearch(mem.originalText);
      if (memOrigTokens.length >= 10 && computeTokenJaccard(origTokens, memOrigTokens) >= 0.65) {
        return {
          matchedMemory: mem,
          reason: crossChannel
            ? `Near-identical cross-channel repost matching ${origRefLabel}.`
            : `Near-identical repeat matching ${origRefLabel}.`,
        };
      }
    }

    if (amhTokens.length >= 10) {
      const memAmhTokens = tokenizeForSearch(mem.amharicText);
      // Amharic retellings of one story measured 0.65–0.75 Jaccard across real
      // channel variants, while unrelated stories stay below 0.10. The old 0.88
      // threshold meant reworded duplicates were never detected.
      if (memAmhTokens.length >= 10 && computeTokenJaccard(amhTokens, memAmhTokens) >= 0.55) {
        return {
          matchedMemory: mem,
          reason: crossChannel
            ? `Near-identical Amharic repost matching ${origRefLabel}.`
            : `Near-identical Amharic repeat matching ${origRefLabel}.`,
        };
      }
    }
  }

  return null;
}

function mergeMemoryFields(
  existing: StoryMemoryRecord | undefined,
  incoming: StoryMemoryRecord
): StoryMemoryRecord {
  if (!existing) return incoming;

  const existingSummaryRich = !isVagueOrTruncatedSummary(
    existing.summary,
    existing.originalText,
    existing.amharicText
  );
  const incomingSummaryRich = !isVagueOrTruncatedSummary(
    incoming.summary,
    incoming.originalText,
    incoming.amharicText
  );

  const summary =
    incomingSummaryRich && (!existingSummaryRich || incoming.summary.length >= existing.summary.length * 0.7)
      ? incoming.summary
      : existingSummaryRich
        ? existing.summary
        : incoming.summary || existing.summary;

  const entities = normalizeStringList([...existing.entities, ...incoming.entities], 20);
  const claims = normalizeStringList([...existing.claims, ...incoming.claims], 12);
  const uniqueMarkers = normalizeStringList(
    [...(existing.uniqueMarkers ?? []), ...(incoming.uniqueMarkers ?? [])],
    12
  );
  const reportedBy = normalizeSourceList([...existing.reportedBy, ...incoming.reportedBy]);
  const confirmedSources = normalizeSourceList([
    ...existing.confirmedSources,
    ...incoming.confirmedSources,
    ...reportedBy,
  ]);
  const sourceKind =
    incoming.sourceKind !== 'other' ? incoming.sourceKind : existing.sourceKind;
  const postedAtMs = existing.postedAtMs ?? incoming.postedAtMs ?? Math.min(existing.createdAt, incoming.createdAt);
  const originalText =
    existing.originalText.length >= incoming.originalText.length
      ? existing.originalText
      : incoming.originalText;
  const englishText = incoming.englishText || existing.englishText;
  const amharicText = incoming.amharicText || existing.amharicText;
  const originalPostRef = buildOriginalPostPointer({
    postId: existing.originalPostRef?.postId || incoming.originalPostRef?.postId || incoming.postId || incoming.id,
    channelHandle:
      existing.originalPostRef?.channelHandle && existing.originalPostRef.channelHandle !== '@unknown'
        ? existing.originalPostRef.channelHandle
        : incoming.originalPostRef?.channelHandle || incoming.channelHandle,
    channelName: existing.originalPostRef?.channelName || incoming.originalPostRef?.channelName || incoming.channelName,
    messageId: existing.originalPostRef?.messageId ?? incoming.originalPostRef?.messageId ?? incoming.messageId,
    postedAtMs,
    processedAtMs: existing.originalPostRef?.processedAtMs ?? incoming.originalPostRef?.processedAtMs ?? existing.createdAt,
    publishedAtMs:
      incoming.originalPostRef?.publishedAtMs ??
      existing.originalPostRef?.publishedAtMs ??
      (incoming.publishedToChannel ? incoming.createdAt : null),
    publishedTelegramMessageId:
      incoming.originalPostRef?.publishedTelegramMessageId ??
      existing.originalPostRef?.publishedTelegramMessageId,
  });

  return {
    ...existing,
    ...incoming,
    id: existing.id,
    postId: existing.postId || incoming.postId,
    storyKey:
      incoming.storyKey && !incoming.storyKey.startsWith('story-')
        ? incoming.storyKey
        : existing.storyKey,
    storyThreadId: existing.storyThreadId || incoming.storyThreadId,
    createdAt: Math.min(existing.createdAt, incoming.createdAt),
    postedAtMs,
    postedAtIso: new Date(postedAtMs).toISOString(),
    channelHandle:
      existing.channelHandle && existing.channelHandle !== '@unknown'
        ? existing.channelHandle
        : incoming.channelHandle,
    channelName: existing.channelName || incoming.channelName,
    messageId: existing.messageId ?? incoming.messageId,
    summary,
    entities,
    claims,
    ...(uniqueMarkers.length > 0 ? { uniqueMarkers } : {}),
    reportedBy,
    sourceKind,
    confirmationCount: Math.max(
      existing.confirmationCount,
      incoming.confirmationCount,
      confirmedSources.length || 1
    ),
    confirmedSources,
    originalText,
    ...(englishText ? { englishText } : {}),
    amharicText,
    originalPostRef,
    correctnessVerified: incoming.correctnessVerified ?? existing.correctnessVerified,
    correctnessNotes: incoming.correctnessNotes || existing.correctnessNotes,
    publishedToChannel: Boolean(existing.publishedToChannel || incoming.publishedToChannel),
  };
}

export function recordStoryMemory(
  existingMemories: StoryMemoryRecord[],
  record: StoryMemoryRecord,
  options?: { now?: number; maxCount?: number }
): StoryMemoryRecord[] {
  const now = options?.now ?? Date.now();
  const normalized = normalizeStoryMemoryRecord(record);
  if (!normalized) {
    return getCurrentWeekMemories(existingMemories, now, options?.maxCount);
  }

  const active = getCurrentWeekMemories(existingMemories, now, options?.maxCount);
  const existingSelf = active.find(
    (m) =>
      m.id === normalized.id ||
      (normalized.postId &&
        (m.postId === normalized.postId || m.originalPostRef?.postId === normalized.postId))
  );
  const mergedRecord = mergeMemoryFields(existingSelf, normalized);

  const threadPeers = active.filter(
    (m) => m.storyThreadId === mergedRecord.storyThreadId && m.id !== mergedRecord.id
  );

  const combinedSources = normalizeSourceList([
    ...threadPeers.flatMap((p) => p.confirmedSources),
    ...mergedRecord.confirmedSources,
    ...mergedRecord.reportedBy,
  ]);
  const nextConfirmationCount = Math.max(
    mergedRecord.confirmationCount,
    combinedSources.length || 1,
    ...threadPeers.map((p) => p.confirmationCount)
  );

  const enrichedNewRecord: StoryMemoryRecord = {
    ...mergedRecord,
    confirmedSources: combinedSources,
    confirmationCount: nextConfirmationCount,
  };

  const updatedActive = active
    .filter((m) => m.id !== enrichedNewRecord.id)
    .map((m) =>
      m.storyThreadId === enrichedNewRecord.storyThreadId
        ? {
            ...m,
            confirmedSources: combinedSources,
            confirmationCount: nextConfirmationCount,
          }
        : m
    );

  return getCurrentWeekMemories(
    [enrichedNewRecord, ...updatedActive],
    now,
    options?.maxCount
  );
}

export function removeMemoryByPostId(
  memories: StoryMemoryRecord[],
  postId: string
): StoryMemoryRecord[] {
  const cleanId = postId.trim();
  if (!cleanId) return memories;
  return memories.filter(
    (m) =>
      m.id !== cleanId &&
      m.postId !== cleanId &&
      m.originalPostRef?.postId !== cleanId
  );
}
