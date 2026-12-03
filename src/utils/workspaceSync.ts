import type {
  AdminGroupConfig,
  DirectMessage,
  DraftPost,
  GroupMessage,
  NewsPost,
  PinnedMessageInfo,
  PublisherConfig,
  TelegramChannel,
  TelegramUserProfile,
} from '../types.js';
import { ensureAdminsHaveInvitationCodes } from './profileLogic.js';
import { createDefaultPublisherConfig } from './publishingLogic.js';

export interface SharedWorkspaceState {
  admins: TelegramUserProfile[];
  channels: TelegramChannel[];
  posts: NewsPost[];
  drafts: DraftPost[];
  publisherConfig: PublisherConfig;
  adminGroup: AdminGroupConfig;
  groupMessages: GroupMessage[];
  messagesByAdmin: Record<string, DirectMessage[]>;
  pinnedByAdmin: Record<string, PinnedMessageInfo | null>;
  deletedPostIds?: string[];
  aiOperationsPaused?: {
    paused: boolean;
    reason: 'manual' | 'rate_limit' | null;
    pausedAt: number | null;
    message?: string | null;
  };
  updatedAt: number;
}

export function createEmptyWorkspaceState(): SharedWorkspaceState {
  return {
    admins: [],
    channels: [],
    posts: [],
    drafts: [],
    publisherConfig: createDefaultPublisherConfig(),
    adminGroup: { name: 'Admins Group', avatarUrl: null, pinnedMessage: null },
    groupMessages: [],
    messagesByAdmin: {},
    pinnedByAdmin: {},
    deletedPostIds: [],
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

  const nextPosts = (Array.isArray(incoming.posts)
    ? preferIncoming
      ? mergePostsById(incoming.posts, base.posts)
      : mergePostsById(base.posts, incoming.posts)
    : base.posts
  ).filter(
    (post) =>
      !deletedPostSet.has(post.id) &&
      !(post.rawPulled && !post.amharicText.trim())
  );

  const nextDrafts = Array.isArray(incoming.drafts)
    ? preferIncoming
      ? incoming.drafts
      : mergeById(incoming.drafts, base.drafts)
    : base.drafts;

  const nextPublisherConfig: PublisherConfig =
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

  return {
    admins: nextAdmins,
    channels: nextChannels,
    posts: nextPosts.slice(0, 120),
    drafts: nextDrafts,
    publisherConfig: nextPublisherConfig,
    adminGroup: nextAdminGroup,
    groupMessages: nextGroupMessages,
    messagesByAdmin: nextMessagesByAdmin,
    pinnedByAdmin: nextPinnedByAdmin,
    deletedPostIds: nextDeletedPostIds,
    ...(nextAiPause !== undefined ? { aiOperationsPaused: nextAiPause } : {}),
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

