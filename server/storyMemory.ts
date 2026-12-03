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

export interface StoryMemoryRecord {
  id: string;
  postId?: string;
  storyKey: string;
  storyThreadId: string;
  createdAt: number;
  channelHandle: string;
  channelName?: string;
  messageId?: number | null;
  summary: string;
  entities: string[];
  claims: string[];
  reportedBy: string[];
  sourceKind: MemorySourceKind;
  confirmationCount: number;
  confirmedSources: string[];
  originalText: string;
  englishText?: string;
  amharicText: string;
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

  return {
    id,
    ...(typeof obj.postId === 'string' && obj.postId.trim() ? { postId: obj.postId.trim() } : {}),
    storyKey,
    storyThreadId,
    createdAt,
    channelHandle: normalizeChannelKey(obj.channelHandle),
    ...(typeof obj.channelName === 'string' && obj.channelName.trim()
      ? { channelName: obj.channelName.trim() }
      : {}),
    ...(typeof obj.messageId === 'number' || obj.messageId === null
      ? { messageId: obj.messageId }
      : {}),
    summary: summary || originalText.slice(0, 280),
    entities: normalizeStringList(obj.entities, 20),
    claims: normalizeStringList(obj.claims, 12),
    reportedBy,
    sourceKind: normalizeMemorySourceKind(obj.sourceKind),
    confirmationCount,
    confirmedSources,
    originalText: originalText.slice(0, 4000),
    ...(typeof obj.englishText === 'string' && obj.englishText.trim()
      ? { englishText: obj.englishText.trim().slice(0, 4000) }
      : {}),
    amharicText: amharicText.slice(0, 4000),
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
    if (!prev || norm.createdAt >= prev.createdAt) {
      deduped.set(norm.id, norm);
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
      memory.reportedBy.join(' '),
      memory.originalText,
      memory.englishText ?? '',
      memory.amharicText,
    ]
      .join(' ')
      .toLowerCase();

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
  const excludeSet = new Set(
    [params.postId, ...(params.excludeIds ?? [])].filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0
    )
  );
  const incomingChannel = normalizeChannelKey(params.channelHandle);

  if (!normOrig && !normAmh) return null;

  for (const mem of params.weekMemories) {
    if (excludeSet.has(mem.id) || (mem.postId && excludeSet.has(mem.postId))) {
      continue;
    }

    const memOrig = normalizePostFingerprintText(mem.originalText);
    const memAmh = normalizePostFingerprintText(mem.amharicText);
    const crossChannel = mem.channelHandle !== incomingChannel;

    if (normOrig.length >= 36 && memOrig === normOrig) {
      return {
        matchedMemory: mem,
        reason: crossChannel
          ? `Exact same post already recorded from ${mem.channelHandle} this week.`
          : `Identical post already exists in this channel's weekly memory.`,
      };
    }

    if (normAmh.length >= 36 && memAmh === normAmh) {
      return {
        matchedMemory: mem,
        reason: crossChannel
          ? `Identical Amharic dispatch already recorded from ${mem.channelHandle} this week.`
          : `Identical Amharic dispatch already recorded this week.`,
      };
    }
  }

  return null;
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
  const threadPeers = active.filter(
    (m) => m.storyThreadId === normalized.storyThreadId && m.id !== normalized.id
  );

  const combinedSources = normalizeSourceList([
    ...threadPeers.flatMap((p) => p.confirmedSources),
    ...normalized.confirmedSources,
    ...normalized.reportedBy,
  ]);
  const nextConfirmationCount = Math.max(
    normalized.confirmationCount,
    combinedSources.length || 1,
    ...threadPeers.map((p) => p.confirmationCount)
  );

  const enrichedNewRecord: StoryMemoryRecord = {
    ...normalized,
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
  return memories.filter((m) => m.id !== cleanId && m.postId !== cleanId);
}
