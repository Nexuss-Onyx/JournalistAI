import type {
  AdminGroupConfig,
  AgiWorkspaceState,
  DirectMessage,
  DraftPost,
  GroupMessage,
  NewsPost,
  PinnedMessageInfo,
  PublisherConfig,
  QueuedRawPost,
  TelegramChannel,
  TelegramUserProfile,
} from '../types.js';
import { ensureAdminsHaveInvitationCodes } from './profileLogic.js';
import {
  createDefaultPublisherConfig,
  DEFAULT_SCHEDULE_INSTRUCTION,
  DEFAULT_WORKING_START_HOUR,
} from './publishingLogic.js';
import { sanitizeRawQueue } from './rawQueueLogic.js';

export interface SharedWorkspaceState {
  admins: TelegramUserProfile[];
  channels: TelegramChannel[];
  posts: NewsPost[];
  rawQueue?: QueuedRawPost[];
  triagedQueue?: QueuedRawPost[];
  lastTriageAt?: number;
  drafts: DraftPost[];
  publisherConfig: PublisherConfig;
  adminGroup: AdminGroupConfig;
  groupMessages: GroupMessage[];
  messagesByAdmin: Record<string, DirectMessage[]>;
  pinnedByAdmin: Record<string, PinnedMessageInfo | null>;
  deletedPostIds?: string[];
  deletedDraftIds?: string[];
  aiOperationsPaused?: {
    paused: boolean;
    reason: 'manual' | 'rate_limit' | null;
    pausedAt: number | null;
    message?: string | null;
  };
  agiState?: AgiWorkspaceState;
  updatedAt: number;
}

export function createEmptyWorkspaceState(): SharedWorkspaceState {
  return {
    admins: [],
    channels: [],
    posts: [],
    rawQueue: [],
    triagedQueue: [],
    lastTriageAt: 0,
    drafts: [],
    publisherConfig: createDefaultPublisherConfig(),
    adminGroup: { name: 'Admins Group', avatarUrl: null, pinnedMessage: null },
    groupMessages: [],
    messagesByAdmin: {},
    pinnedByAdmin: {},
    deletedPostIds: [],
    deletedDraftIds: [],
    updatedAt: 0,
  };
}

export function sanitizeAdminsForRole(
  admins: TelegramUserProfile[],
  role: 'owner' | 'admin'
): TelegramUserProfile[] {
  const normalized = ensureAdminsHaveInvitationCodes(admins);
  if (role === 'owner') {
    return normalized;
  }
  return normalized.map((admin) => {
    const { invitationCode: _omitted, ...safeProfile } = admin;
    return safeProfile;
  });
}

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of primary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  for (const item of secondary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/**
 * Publication is monotonic: once a draft is sent, no stale instance may turn it
 * back into a `scheduled` draft. This is what previously caused the same story
 * to be re-polished and re-published several times per minute.
 */
function mergeDraftRecord(primary: DraftPost, secondary: DraftPost): DraftPost {
  const primaryPublished = primary.status === 'published';
  const secondaryPublished = secondary.status === 'published';
  if (secondaryPublished && !primaryPublished) {
    return {
      ...primary,
      ...secondary,
      replyToMessageId: secondary.replyToMessageId ?? primary.replyToMessageId ?? null,
    };
  }
  if (primaryPublished && !secondaryPublished) {
    return {
      ...secondary,
      ...primary,
      replyToMessageId: primary.replyToMessageId ?? secondary.replyToMessageId ?? null,
    };
  }

  const winner =
    (primary.updatedAt ?? 0) >= (secondary.updatedAt ?? 0) ? primary : secondary;
  const loser = winner === primary ? secondary : primary;
  return {
    ...loser,
    ...winner,
    publishedAt: winner.publishedAt ?? loser.publishedAt ?? null,
    telegramMessageId: winner.telegramMessageId ?? loser.telegramMessageId ?? null,
    replyToMessageId: winner.replyToMessageId ?? loser.replyToMessageId ?? null,
  };
}

function mergeDraftsById(primary: DraftPost[], secondary: DraftPost[]): DraftPost[] {
  const byId = new Map<string, DraftPost>();
  const order: string[] = [];
  for (const draft of primary) {
    if (!draft || typeof draft.id !== 'string' || byId.has(draft.id)) continue;
    byId.set(draft.id, draft);
    order.push(draft.id);
  }
  for (const draft of secondary) {
    if (!draft || typeof draft.id !== 'string') continue;
    const existing = byId.get(draft.id);
    if (existing) {
      byId.set(draft.id, mergeDraftRecord(draft, existing));
    } else {
      byId.set(draft.id, draft);
      order.push(draft.id);
    }
  }
  return order.map((id) => byId.get(id)).filter((d): d is DraftPost => Boolean(d));
}

function preserveHigherChannelBaseline(
  target: TelegramChannel,
  other?: TelegramChannel
): TelegramChannel {
  if (
    !other ||
    typeof other.baselineMessageId !== 'number' ||
    !Number.isFinite(other.baselineMessageId) ||
    other.baselineMessageId < 0
  ) {
    return target;
  }
  const otherBaseline = Math.floor(other.baselineMessageId);
  const targetBaseline =
    typeof target.baselineMessageId === 'number' &&
    Number.isFinite(target.baselineMessageId) &&
    target.baselineMessageId >= 0
      ? Math.floor(target.baselineMessageId)
      : null;

  if (targetBaseline === null || otherBaseline > targetBaseline) {
    return { ...target, baselineMessageId: otherBaseline };
  }
  return target;
}

function pickPreferredPost(preferred: NewsPost, fallback?: NewsPost): NewsPost {
  if (!fallback) return preferred;
  let winner = preferred;
  if (fallback.adjusted && !preferred.adjusted) {
    winner = fallback;
  } else if (preferred.adjusted && !fallback.adjusted) {
    winner = preferred;
  } else {
    const prefTranslated = !preferred.rawPulled && Boolean(preferred.amharicText.trim());
    const fallTranslated = !fallback.rawPulled && Boolean(fallback.amharicText.trim());
    if (fallTranslated && !prefTranslated) {
      winner = fallback;
    }
  }

  const other = winner === preferred ? fallback : preferred;
  if (
    other.publishedToChannelAt &&
    (!winner.publishedToChannelAt || other.publishedToChannelAt > winner.publishedToChannelAt)
  ) {
    return {
      ...winner,
      publishedToChannelAt: other.publishedToChannelAt,
      publishedChannelHandle: other.publishedChannelHandle ?? winner.publishedChannelHandle,
      publishedTelegramMessageId:
        other.publishedTelegramMessageId ?? winner.publishedTelegramMessageId,
    };
  }
  return winner;
}

function mergePostsById(primary: NewsPost[], secondary: NewsPost[]): NewsPost[] {
  const secondaryById = new Map<string, NewsPost>();
  for (const item of secondary) {
    if (item && typeof item.id === 'string' && !secondaryById.has(item.id)) {
      secondaryById.set(item.id, item);
    }
  }

  const seen = new Set<string>();
  const result: NewsPost[] = [];
  for (const item of primary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(pickPreferredPost(item, secondaryById.get(item.id)));
  }
  for (const item of secondary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

const REJECTED_DUPLICATE_REASON_RE =
  /^(?:Exact same post already recorded\b|Duplicate (?:post|story|of)\b|Redundant(?:\s+(?:duplicate|source))?\b|Rejected as redundant)/i;

export function normalizeDraftDedupBody(text: string): string {
  return (text || '')
    .replace(/(?:\s*@[a-zA-Z0-9_]{3,64})+\s*$/g, '')
    .replace(/^[🌖🌗🌘🌑🌒🌓🌔🌕ℹ️✅⚠️🚨🔥]+\s*\|\s*/u, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}



/**
 * Removes deleted drafts, redundancy-rejection cards, and duplicate drafts sharing
 * the same sourcePostId, normalized body, or sourceText (including pending duplicates
 * of already-published drafts).
 */
export function sanitizeDraftQueue(
  drafts: DraftPost[],
  options: { deletedDraftIds?: string[] } = {}
): DraftPost[] {
  if (!Array.isArray(drafts) || drafts.length === 0) return [];
  const deletedSet = new Set(
    (options.deletedDraftIds ?? []).filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0
    )
  );
  const publishedSourceIds = new Set<string>();
  const publishedBodyKeys = new Set<string>();

  for (const draft of drafts) {
    if (!draft || typeof draft.id !== 'string' || deletedSet.has(draft.id)) continue;
    if (draft.status === 'published') {
      if (draft.sourcePostId) publishedSourceIds.add(draft.sourcePostId);
      const pubBody = normalizeDraftDedupBody(draft.amharicText || draft.sourceText || '');
      if (pubBody.length >= 24) publishedBodyKeys.add(pubBody);
    }
  }

  const seenIds = new Set<string>();
  const seenSourcePostIds = new Set<string>();
  const seenPendingBodies = new Set<string>();
  const clean: DraftPost[] = [];

  for (const draft of drafts) {
    if (!draft || typeof draft.id !== 'string' || deletedSet.has(draft.id) || seenIds.has(draft.id)) {
      continue;
    }
    if (
      typeof draft.pacingReason === 'string' &&
      REJECTED_DUPLICATE_REASON_RE.test(draft.pacingReason.trim())
    ) {
      continue;
    }
    if (draft.status !== 'published') {
      if (draft.sourcePostId && publishedSourceIds.has(draft.sourcePostId)) {
        continue;
      }
      const bodyKey = normalizeDraftDedupBody(draft.amharicText || draft.sourceText || '');
      if (bodyKey.length >= 24 && publishedBodyKeys.has(bodyKey)) {
        continue;
      }
      if (draft.sourcePostId) {
        if (seenSourcePostIds.has(draft.sourcePostId)) continue;
        seenSourcePostIds.add(draft.sourcePostId);
      }
      if (bodyKey.length >= 24) {
        if (seenPendingBodies.has(bodyKey)) continue;
        seenPendingBodies.add(bodyKey);
      }
    } else if (draft.sourcePostId) {
      if (seenSourcePostIds.has(draft.sourcePostId)) continue;
      seenSourcePostIds.add(draft.sourcePostId);
    }
    seenIds.add(draft.id);
    clean.push(draft);
  }
  return clean;
}

export function mergeWorkspaceStates(
  base: SharedWorkspaceState,
  incoming: Partial<SharedWorkspaceState>,
  options: {
    allowAdminsReplace?: boolean;
    preferIncomingCollections?: boolean;
  } = {}
): SharedWorkspaceState {
  const preferIncoming = options.preferIncomingCollections ?? true;

  const nextAdmins =
    options.allowAdminsReplace && Array.isArray(incoming.admins)
      ? ensureAdminsHaveInvitationCodes(incoming.admins)
      : base.admins;

  const baseChannelsById = new Map(base.channels.map((ch) => [ch.id, ch]));
  const incomingChannelsById = new Map(
    (Array.isArray(incoming.channels) ? incoming.channels : []).map((ch) => [ch.id, ch])
  );

  const nextChannels = Array.isArray(incoming.channels)
    ? preferIncoming
      ? incoming.channels.map((ch) =>
          preserveHigherChannelBaseline(ch, baseChannelsById.get(ch.id))
        )
      : mergeById(incoming.channels, base.channels).map((ch) =>
          preserveHigherChannelBaseline(
            preserveHigherChannelBaseline(ch, baseChannelsById.get(ch.id)),
            incomingChannelsById.get(ch.id)
          )
        )
    : base.channels;

  const nextDeletedPostIds = Array.from(
    new Set([
      ...(Array.isArray(base.deletedPostIds) ? base.deletedPostIds : []),
      ...(Array.isArray(incoming.deletedPostIds) ? incoming.deletedPostIds : []),
    ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  ).slice(-300);
  const deletedPostSet = new Set(nextDeletedPostIds);

  const nextDeletedDraftIds = Array.from(
    new Set([
      ...(Array.isArray(base.deletedDraftIds) ? base.deletedDraftIds : []),
      ...(Array.isArray(incoming.deletedDraftIds) ? incoming.deletedDraftIds : []),
    ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  ).slice(-300);

  const nextPosts = (Array.isArray(incoming.posts)
    ? preferIncoming
      ? mergePostsById(incoming.posts, base.posts)
      : mergePostsById(base.posts, incoming.posts)
    : base.posts
  ).filter(
    (post) =>
      !deletedPostSet.has(post.id) &&
      !post.publishedToChannelAt &&
      !(post.rawPulled && !post.amharicText.trim())
  );

  const rawNextDrafts = Array.isArray(incoming.drafts)
    ? preferIncoming
      ? mergeDraftsById(incoming.drafts, base.drafts)
      : mergeDraftsById(base.drafts, incoming.drafts)
    : base.drafts;
  const nextDrafts = sanitizeDraftQueue(rawNextDrafts, {
    deletedDraftIds: nextDeletedDraftIds,
  });

  const rawNextQueue = Array.isArray(incoming.rawQueue)
    ? preferIncoming
      ? incoming.rawQueue
      : mergeById(incoming.rawQueue, base.rawQueue ?? [])
    : (base.rawQueue ?? []);
  const nextRawQueue = sanitizeRawQueue(rawNextQueue, {
    deletedPostIds: nextDeletedPostIds,
    existingPostIds: nextPosts.map((p) => p.id),
  });

  const rawNextTriagedQueue = Array.isArray(incoming.triagedQueue)
    ? preferIncoming
      ? incoming.triagedQueue
      : mergeById(incoming.triagedQueue, base.triagedQueue ?? [])
    : (base.triagedQueue ?? []);
  const nextTriagedQueue = sanitizeRawQueue(rawNextTriagedQueue, {
    deletedPostIds: nextDeletedPostIds,
    existingPostIds: nextPosts.map((p) => p.id),
  });

  const mergedPublisherConfig: PublisherConfig =
    incoming.publisherConfig && typeof incoming.publisherConfig === 'object'
      ? {
          ...base.publisherConfig,
          ...incoming.publisherConfig,
          lastPublishedAt: Math.max(
            base.publisherConfig.lastPublishedAt ?? 0,
            incoming.publisherConfig.lastPublishedAt ?? 0
          ) || null,
        }
      : base.publisherConfig;

  // Upgrade the legacy 20-minute / 07:00 defaults in place. Without this, an
  // instance that loaded state before a deploy can write the old cadence back
  // and silently undo the fast-news configuration.
  const legacyCadenceInstruction = /every\s+20\s*minute/i.test(
    mergedPublisherConfig.scheduleInstruction || ''
  );
  const nextPublisherConfig: PublisherConfig = {
    ...mergedPublisherConfig,
    scheduleInstruction: legacyCadenceInstruction
      ? DEFAULT_SCHEDULE_INSTRUCTION
      : mergedPublisherConfig.scheduleInstruction,
    defaultGapMinutes:
      mergedPublisherConfig.defaultGapMinutes === 20
        ? 15
        : mergedPublisherConfig.defaultGapMinutes,
    workingHoursStartHour:
      mergedPublisherConfig.workingHoursStartHour === 7
        ? DEFAULT_WORKING_START_HOUR
        : mergedPublisherConfig.workingHoursStartHour,
  };

  const nextAdminGroup =
    incoming.adminGroup &&
    typeof incoming.adminGroup.name === 'string' &&
    incoming.adminGroup.name.trim()
      ? incoming.adminGroup
      : base.adminGroup;

  const nextGroupMessages = Array.isArray(incoming.groupMessages)
    ? mergeById(base.groupMessages, incoming.groupMessages).sort(
        (a, b) => a.createdAt - b.createdAt
      )
    : base.groupMessages;

  const nextMessagesByAdmin: Record<string, DirectMessage[]> = { ...base.messagesByAdmin };
  if (incoming.messagesByAdmin && typeof incoming.messagesByAdmin === 'object') {
    for (const [adminId, list] of Object.entries(incoming.messagesByAdmin)) {
      if (!Array.isArray(list)) continue;
      const existingList = nextMessagesByAdmin[adminId] ?? [];
      nextMessagesByAdmin[adminId] = mergeById(existingList, list).sort(
        (a, b) => a.createdAt - b.createdAt
      );
    }
  }

  const nextPinnedByAdmin: Record<string, PinnedMessageInfo | null> =
    incoming.pinnedByAdmin && typeof incoming.pinnedByAdmin === 'object'
      ? { ...base.pinnedByAdmin, ...incoming.pinnedByAdmin }
      : base.pinnedByAdmin;

  const nextAiPause =
    incoming.aiOperationsPaused !== undefined
      ? incoming.aiOperationsPaused
      : base.aiOperationsPaused;

  const nextAgiState =
    incoming.agiState !== undefined
      ? incoming.agiState
      : base.agiState;

  return {
    admins: nextAdmins,
    channels: nextChannels,
    posts: nextPosts.slice(0, 120),
    rawQueue: nextRawQueue,
    triagedQueue: nextTriagedQueue,
    lastTriageAt:
      typeof incoming.lastTriageAt === 'number'
        ? incoming.lastTriageAt
        : (base.lastTriageAt ?? 0),
    drafts: nextDrafts,
    publisherConfig: nextPublisherConfig,
    adminGroup: nextAdminGroup,
    groupMessages: nextGroupMessages,
    messagesByAdmin: nextMessagesByAdmin,
    pinnedByAdmin: nextPinnedByAdmin,
    deletedPostIds: nextDeletedPostIds,
    deletedDraftIds: nextDeletedDraftIds,
    ...(nextAiPause !== undefined ? { aiOperationsPaused: nextAiPause } : {}),
    ...(nextAgiState !== undefined ? { agiState: nextAgiState } : {}),
    updatedAt: Math.max(base.updatedAt, incoming.updatedAt ?? Date.now()),
  };
}

export function resolveEffectiveTelegramSession(params: {
  runtimeSessionString: string | null;
  envSessionString: string;
  invalidatedEnvSession: string | null;
  invalidatedSessionHashes?: string[];
  hashFn?: (session: string) => string;
  sessionWiped: boolean;
  loggedOutManually: boolean;
}): string {
  if (params.sessionWiped || params.loggedOutManually) {
    return '';
  }
  const hashSet =
    params.invalidatedSessionHashes && params.invalidatedSessionHashes.length > 0
      ? new Set(params.invalidatedSessionHashes)
      : null;

  const isRevoked = (candidate: string): boolean => {
    if (!candidate) return true;
    if (params.invalidatedEnvSession && candidate === params.invalidatedEnvSession) {
      return true;
    }
    if (hashSet && params.hashFn) {
      const hashed = params.hashFn(candidate);
      if (hashed && hashSet.has(hashed)) {
        return true;
      }
    }
    return false;
  };

  const runtime = (params.runtimeSessionString || '').trim();
  if (runtime && !isRevoked(runtime)) {
    return runtime;
  }
  const env = (params.envSessionString || '').trim();
  if (!env || isRevoked(env)) {
    return '';
  }
  return env;
}

export function shouldShowTelegramSessionNotice(params: {
  role: 'owner' | 'admin' | null | undefined;
  telegramConnected: boolean;
}): boolean {
  return params.role === 'owner' && !params.telegramConnected;
}

export function isPermanentTelegramAuthError(message: string | null | undefined): boolean {
  if (!message || typeof message !== 'string') return false;
  return /AUTH_KEY_UNREGISTERED|SESSION_REVOKED|AUTH_KEY_DUPLICATED|AUTH_KEY_PERM_EMPTY|AUTH_KEY_INVALID|SESSION_EXPIRED|USER_DEACTIVATED(?:_BAN)?/i.test(
    message
  );
}

