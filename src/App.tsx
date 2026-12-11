import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, Pause, Play, Plus, X, Layers } from 'lucide-react';
import {
  EMPTY_OWNER_PROFILE,
  INITIAL_ADMINS,
  INITIAL_ADMIN_GROUP,
  INITIAL_CHANNELS,
  INITIAL_DIRECT_MESSAGES,
  INITIAL_DRAFTS,
  INITIAL_GROUP_MESSAGES,
  INITIAL_POSTS,
} from './data/seedPosts';
import type {
  AdminGroupConfig,
  AgiWorkspaceState,
  ComposerSessionDraft,
  DirectMessage,
  DirectMessageReply,
  DraftPost,
  ExploreFilter,
  GeminiWarningStatus,
  GroupMessage,
  InviteSession,
  NavTab,
  NewsPost,
  PinnedMessageInfo,
  PublisherConfig,
  PulledTelegramPost,
  QueuedRawPost,
  TelegramAuthStatusResponse,
  TelegramChannel,
  TelegramPollResponse,
  TelegramRefreshResponse,
  TelegramUserProfile,
} from './types';
import {
  addTelegramChannel,
  applyAiAdjustment,
  computeChannelPostCounts,
  computeExploreCounts,
  createTranslatedPost,
  ensureChannelCursors,
  filterPosts,
  getPostCopyText,
  markPostViewed,
  removeDraft,
  removePostById,
  toggleBookmark,
  togglePostReaction,
  toggleVote,
  unfollowChannel,
  upsertDraft,
} from './utils/feedLogic';
import {
  OWNER_INVITATION_CODE,
  addAdminProfile,
  appendDirectMessage,
  appendGroupMessage,
  canManageAdmins,
  canWriteWorkspace,
  ensureAdminsHaveInvitationCodes,
  isAdminMutedReadOnly,
  removeAdminProfile,
  toggleAdminMute,
  toggleDirectMessageReaction,
  toggleGroupMessageReaction,
  updateAdminProfile,
  updateGroupConfig,
  verifyLocalInvitationCode,
} from './utils/profileLogic';
import {
  applyPolledMessages,
  computeManualRefreshCursor,
  computeNextChannelBaseline,
  filterIncomingPostsSinceAdded,
  flushPendingPosts,
  getPollTargetUsernames,
  type IncomingPostCursor,
  shouldTriggerImmediatePoll,
} from './utils/telegramPollParser';
import { TopBar } from './components/TopBar';
import { PostCard } from './components/PostCard';
import { InstagramCommentSheet } from './components/InstagramCommentSheet';
import { ComposeModal } from './components/ComposeModal';
import { DesktopNavRail } from './components/DesktopNavRail';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ChannelsView } from './components/ChannelsView';
import { DraftsView } from './components/DraftsView';
import { ExploreView } from './components/ExploreView';
import { QueueView } from './components/QueueView';
import { ProfileView } from './components/ProfileView';
import { InvitationGate } from './components/InvitationGate';
import { TelegramSessionGate } from './components/TelegramSessionGate';
import { BrandMark } from './components/BrandMark';
import {
  removePublishedPostFromFeed,
  removeQueuedRawPost,
  sanitizeRawQueue,
} from './utils/rawQueueLogic';
import {
  mergeWorkspaceStates,
  normalizeDraftDedupBody,
  sanitizeAdminsForRole,
  sanitizeDraftQueue,
  shouldShowTelegramSessionNotice,
  type SharedWorkspaceState,
} from './utils/workspaceSync';
import {
  AGI_ADMIN_TITLE,
  computeFeedAverageViews,
  computeLogicalDraftSchedule,
  createDefaultPublisherConfig,
  getDueScheduledDrafts,
  parseScheduleInstruction,
} from './utils/publishingLogic';

const STORAGE_KEY_POSTS = 'journalist_ai_posts_v4';
const STORAGE_KEY_DRAFTS = 'journalist_ai_drafts_v2';
const STORAGE_KEY_COMPOSER = 'journalist_ai_composer_v2';
const STORAGE_KEY_CHANNELS = 'journalist_ai_channels_v2';
const STORAGE_KEY_THEME = 'journalist_ai_theme_v1';
const STORAGE_KEY_ADMINS = 'journalist_ai_admins_v2';
const STORAGE_KEY_DMS = 'journalist_ai_dm_v2';
const STORAGE_KEY_DM_PINS = 'journalist_ai_dm_pins_v2';
const STORAGE_KEY_ADMIN_GROUP = 'journalist_ai_admin_group_v2';
const STORAGE_KEY_GROUP_MSGS = 'journalist_ai_group_msgs_v2';
const STORAGE_KEY_INVITE_SESSION = 'journalist_ai_invite_session_v1';
const STORAGE_KEY_PUBLISHER = 'journalist_ai_publisher_v1';
const STORAGE_KEY_DELETED_POST_IDS = 'journalist_ai_deleted_posts_v1';
const STORAGE_KEY_DELETED_DRAFT_IDS = 'journalist_ai_deleted_drafts_v1';
const STORAGE_KEY_RAW_QUEUE = 'journalist_ai_raw_queue_v1';
const DEFAULT_TARGET_CHANNEL = '@united_editor';
const POLL_INTERVAL_MS = 20_000;

const LEGACY_SEEDED_STORAGE_KEYS = [
  'journalist_ai_posts_v3',
  'journalist_ai_drafts_v1',
  'journalist_ai_composer_v1',
  'journalist_ai_channels_v1',
  'journalist_ai_admins_v1',
  'journalist_ai_dm_v1',
  'journalist_ai_admin_group_v1',
  'journalist_ai_group_msgs_v1',
  'journalist_ai_owner_v1',
];

const EMPTY_COMPOSER_DRAFT: ComposerSessionDraft = {
  editingDraftId: null,
  sourceText: '',
  amharicText: '',
  sourceName: '',
  sourceHandle: '',
  mediaItems: [],
  stage: 'compose',
};

function loadInitialPosts(): NewsPost[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_POSTS);
    if (!raw) return INITIAL_POSTS;
    const parsed = JSON.parse(raw) as NewsPost[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (p) => !p.publishedToChannelAt && !(p.rawPulled && !p.amharicText?.trim())
        )
      : INITIAL_POSTS;
  } catch {
    return INITIAL_POSTS;
  }
}

function loadInitialRawQueue(): QueuedRawPost[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RAW_QUEUE);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedRawPost[];
    return Array.isArray(parsed) ? sanitizeRawQueue(parsed) : [];
  } catch {
    return [];
  }
}

function loadInitialDeletedDraftIds(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DELETED_DRAFT_IDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(-300)
      : [];
  } catch {
    return [];
  }
}

function loadInitialDrafts(): DraftPost[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DRAFTS);
    if (!raw) return INITIAL_DRAFTS;
    const parsed = JSON.parse(raw) as DraftPost[];
    return Array.isArray(parsed)
      ? sanitizeDraftQueue(parsed, { deletedDraftIds: loadInitialDeletedDraftIds() })
      : INITIAL_DRAFTS;
  } catch {
    return INITIAL_DRAFTS;
  }
}

function loadInitialComposerDraft(): ComposerSessionDraft {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_COMPOSER);
    if (!raw) return EMPTY_COMPOSER_DRAFT;
    const parsed = JSON.parse(raw) as Partial<ComposerSessionDraft>;
    return {
      editingDraftId: parsed.editingDraftId ?? null,
      sourceText: typeof parsed.sourceText === 'string' ? parsed.sourceText : '',
      amharicText: typeof parsed.amharicText === 'string' ? parsed.amharicText : '',
      sourceName: typeof parsed.sourceName === 'string' ? parsed.sourceName : '',
      sourceHandle: typeof parsed.sourceHandle === 'string' ? parsed.sourceHandle : '',
      mediaItems: Array.isArray(parsed.mediaItems) ? parsed.mediaItems : [],
      stage: parsed.stage === 'review' ? 'review' : 'compose',
    };
  } catch {
    return EMPTY_COMPOSER_DRAFT;
  }
}

function loadInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_THEME);
    if (saved === 'light') return false;
    return true;
  } catch {
    return true;
  }
}

function loadInitialChannels(): TelegramChannel[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CHANNELS);
    if (!raw) return INITIAL_CHANNELS;
    const parsed = JSON.parse(raw) as TelegramChannel[];
    return Array.isArray(parsed)
      ? ensureChannelCursors(parsed, loadInitialPosts())
      : INITIAL_CHANNELS;
  } catch {
    return INITIAL_CHANNELS;
  }
}

function loadInitialAdmins(): TelegramUserProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ADMINS);
    if (!raw) return INITIAL_ADMINS;
    const parsed = JSON.parse(raw) as TelegramUserProfile[];
    return Array.isArray(parsed) ? ensureAdminsHaveInvitationCodes(parsed) : INITIAL_ADMINS;
  } catch {
    return INITIAL_ADMINS;
  }
}

function loadInitialInviteSession(): InviteSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_INVITE_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<InviteSession>;
    if (parsed.role !== 'owner' && parsed.role !== 'admin') return null;
    if (typeof parsed.code !== 'string' || !parsed.code.trim()) return null;
    return {
      role: parsed.role,
      code: parsed.code,
      unlockedAt: typeof parsed.unlockedAt === 'number' ? parsed.unlockedAt : Date.now(),
      adminId: typeof parsed.adminId === 'string' ? parsed.adminId : undefined,
      adminProfile: parsed.adminProfile,
    };
  } catch {
    return null;
  }
}

function loadInitialDirectMessages(): Record<string, DirectMessage[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DMS);
    if (!raw) return INITIAL_DIRECT_MESSAGES;
    const parsed = JSON.parse(raw) as Record<string, DirectMessage[]>;
    return parsed && typeof parsed === 'object' ? parsed : INITIAL_DIRECT_MESSAGES;
  } catch {
    return INITIAL_DIRECT_MESSAGES;
  }
}

function loadInitialAdminGroup(): AdminGroupConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ADMIN_GROUP);
    if (!raw) return INITIAL_ADMIN_GROUP;
    const parsed = JSON.parse(raw) as AdminGroupConfig;
    return parsed && typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed
      : INITIAL_ADMIN_GROUP;
  } catch {
    return INITIAL_ADMIN_GROUP;
  }
}

function loadInitialGroupMessages(): GroupMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_GROUP_MSGS);
    if (!raw) return INITIAL_GROUP_MESSAGES;
    const parsed = JSON.parse(raw) as GroupMessage[];
    return Array.isArray(parsed) ? parsed : INITIAL_GROUP_MESSAGES;
  } catch {
    return INITIAL_GROUP_MESSAGES;
  }
}

function loadInitialDirectPins(): Record<string, PinnedMessageInfo | null> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DM_PINS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PinnedMessageInfo | null>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function loadInitialPublisherConfig(): PublisherConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PUBLISHER);
    if (!raw) return createDefaultPublisherConfig(DEFAULT_TARGET_CHANNEL);
    const parsed = JSON.parse(raw) as Partial<PublisherConfig>;
    const merged = {
      ...createDefaultPublisherConfig(DEFAULT_TARGET_CHANNEL),
      ...parsed,
    };
    return {
      ...merged,
      targetChannel: merged.targetChannel?.trim() ? merged.targetChannel : DEFAULT_TARGET_CHANNEL,
    };
  } catch {
    return createDefaultPublisherConfig(DEFAULT_TARGET_CHANNEL);
  }
}

function loadInitialDeletedPostIds(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DELETED_POST_IDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(-300)
      : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [sessionChecking, setSessionChecking] = useState(true);
  const [retryingEnvSession, setRetryingEnvSession] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [inviteSession, setInviteSession] = useState<InviteSession | null>(loadInitialInviteSession);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastMonitoredEventAt, setLastMonitoredEventAt] = useState<number | null>(null);
  const isOwnerSession = canManageAdmins(inviteSession?.role);

  const [posts, setPosts] = useState<NewsPost[]>(loadInitialPosts);
  const [rawQueue, setRawQueue] = useState<QueuedRawPost[]>(loadInitialRawQueue);
  const [processingQueuePostId, setProcessingQueuePostId] = useState<string | null>(null);
  const [drainingRawQueue, setDrainingRawQueue] = useState(false);
  const [drafts, setDrafts] = useState<DraftPost[]>(loadInitialDrafts);
  const [agiState, setAgiState] = useState<AgiWorkspaceState | null>(null);
  const [agiRunning, setAgiRunning] = useState(false);
  const [publisherConfig, setPublisherConfig] = useState<PublisherConfig>(
    loadInitialPublisherConfig
  );
  const [botStatus, setBotStatus] = useState<{
    configured: boolean;
    username: string | null;
    firstName: string | null;
  }>({ configured: false, username: null, firstName: null });
  const [composerDraft, setComposerDraft] = useState<ComposerSessionDraft>(
    loadInitialComposerDraft
  );
  const [channels, setChannels] = useState<TelegramChannel[]>(loadInitialChannels);
  const [ownerProfile, setOwnerProfile] = useState<TelegramUserProfile>(EMPTY_OWNER_PROFILE);
  const [admins, setAdmins] = useState<TelegramUserProfile[]>(loadInitialAdmins);
  const [messagesByAdmin, setMessagesByAdmin] = useState<Record<string, DirectMessage[]>>(
    loadInitialDirectMessages
  );
  const [pinnedByAdmin, setPinnedByAdmin] = useState<Record<string, PinnedMessageInfo | null>>(
    loadInitialDirectPins
  );
  const [adminGroup, setAdminGroup] = useState<AdminGroupConfig>(loadInitialAdminGroup);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>(loadInitialGroupMessages);
  const [selectedAdminId, setSelectedAdminId] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(loadInitialDarkMode);
  const [activeTab, setActiveTab] = useState<NavTab>('feed');
  const [searchQuery, setSearchQuery] = useState('');
  const [exploreFilter, setExploreFilter] = useState<ExploreFilter>(null);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [pendingNewPosts, setPendingNewPosts] = useState<NewsPost[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [geminiWarning, setGeminiWarning] = useState<GeminiWarningStatus | null>(null);
  const [dismissedGeminiWarningAt, setDismissedGeminiWarningAt] = useState<number | null>(null);
  const [pauseTogglePending, setPauseTogglePending] = useState(false);
  const [sendingPostIds, setSendingPostIds] = useState<Set<string>>(() => new Set());
  const [polishingPostIds, setPolishingPostIds] = useState<Set<string>>(() => new Set());
  const [channelToast, setChannelToast] = useState<string | null>(null);
  const [telegramStatus, setTelegramStatus] = useState<{
    connected: boolean;
    apiIdConfigured: boolean;
    sessionConfigured: boolean;
    storageMode?: 'env' | 'kv' | 'disk' | 'none';
    hasEnvSession?: boolean;
  }>({
    connected: false,
    apiIdConfigured: false,
    sessionConfigured: false,
    storageMode: 'none',
    hasEnvSession: false,
  });
  const [telegramModalOpen, setTelegramModalOpen] = useState(false);
  const [dismissedTelegramBanner, setDismissedTelegramBanner] = useState(false);
  const [deletedPostIds, setDeletedPostIds] = useState<string[]>(loadInitialDeletedPostIds);
  const [deletedDraftIds, setDeletedDraftIds] = useState<string[]>(loadInitialDeletedDraftIds);

  const feedTopRef = useRef<HTMLDivElement>(null);
  const postsRef = useRef<NewsPost[]>(posts);
  const rawQueueRef = useRef<QueuedRawPost[]>(rawQueue);
  const deletedPostIdsRef = useRef<string[]>(deletedPostIds);
  const deletedDraftIdsRef = useRef<string[]>(deletedDraftIds);
  const draftsRef = useRef<DraftPost[]>(drafts);
  const publisherConfigRef = useRef<PublisherConfig>(publisherConfig);
  const pendingPostsRef = useRef<NewsPost[]>(pendingNewPosts);
  const channelsRef = useRef<TelegramChannel[]>(channels);
  const isScrolledDownRef = useRef(false);
  const inFlightPollsRef = useRef<
    Map<
      string,
      Promise<{ ok: boolean; available: boolean; addedCount: number; reason?: string } | void>
    >
  >(new Map());
  const inFlightScheduledDraftsRef = useRef<Set<string>>(new Set());
  const queueDrainBusyRef = useRef(false);
  const lastPollAtRef = useRef<number>(0);
  const lastLocalMutationAtRef = useRef<number>(0);
  const lastPushedUpdatedAtRef = useRef<number>(0);
  const channelToastTimerRef = useRef<number | null>(null);
  const quickPollTimersRef = useRef<number[]>([]);
  const isOperationsPaused = Boolean(geminiWarning?.paused);
  const operationsPausedRef = useRef<boolean>(isOperationsPaused);
  const aiControlEpochRef = useRef<number>(0);
  operationsPausedRef.current = isOperationsPaused;

  postsRef.current = posts;
  rawQueueRef.current = rawQueue;
  deletedPostIdsRef.current = deletedPostIds;
  deletedDraftIdsRef.current = deletedDraftIds;
  draftsRef.current = drafts;
  publisherConfigRef.current = publisherConfig;
  pendingPostsRef.current = pendingNewPosts;
  channelsRef.current = channels;

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(STORAGE_KEY_THEME, 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(posts));
    } catch {
      // Ignore storage quota errors
    }
  }, [posts]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_RAW_QUEUE, JSON.stringify(rawQueue));
    } catch {
      // Ignore storage quota errors
    }
  }, [rawQueue]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DELETED_POST_IDS, JSON.stringify(deletedPostIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [deletedPostIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DELETED_DRAFT_IDS, JSON.stringify(deletedDraftIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [deletedDraftIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DRAFTS, JSON.stringify(drafts));
    } catch {
      // Ignore storage quota errors
    }
  }, [drafts]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PUBLISHER, JSON.stringify(publisherConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [publisherConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_COMPOSER, JSON.stringify(composerDraft));
    } catch {
      // Ignore storage quota errors
    }
  }, [composerDraft]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CHANNELS, JSON.stringify(channels));
    } catch {
      // Ignore storage quota errors
    }
  }, [channels]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ADMINS, JSON.stringify(admins));
    } catch {
      // Ignore storage quota errors
    }
  }, [admins]);

  useEffect(() => {
    try {
      if (inviteSession) {
        localStorage.setItem(STORAGE_KEY_INVITE_SESSION, JSON.stringify(inviteSession));
      } else {
        localStorage.removeItem(STORAGE_KEY_INVITE_SESSION);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [inviteSession]);

  useEffect(() => {
    if (!isOwnerSession) return;
    void fetch('/api/invites/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerCode: OWNER_INVITATION_CODE,
        replace: true,
        admins,
      }),
    }).catch(() => {});
  }, [isOwnerSession, admins]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    function handleStorageSync(e: StorageEvent) {
      if (e.key === STORAGE_KEY_ADMINS && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as TelegramUserProfile[];
          if (Array.isArray(parsed)) {
            setAdmins(ensureAdminsHaveInvitationCodes(parsed));
          }
        } catch {
          // Ignore malformed storage payload
        }
      }
    }
    window.addEventListener('storage', handleStorageSync);
    return () => window.removeEventListener('storage', handleStorageSync);
  }, []);

  useEffect(() => {
    if (!inviteSession || inviteSession.role !== 'admin') return;
    let cancelled = false;

    async function checkAdminInviteStatus() {
      if (!inviteSession || inviteSession.role !== 'admin') return;
      try {
        const res = await fetch(
          `/api/invites/status?code=${encodeURIComponent(inviteSession.code)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          valid?: boolean;
          revoked?: boolean;
          admin?: TelegramUserProfile;
        };
        if (cancelled) return;
        if (data.valid === false && data.revoked) {
          try {
            localStorage.removeItem(STORAGE_KEY_INVITE_SESSION);
          } catch {
            // Ignore storage removal errors
          }
          setInviteSession(null);
          setSelectedAdminId(null);
          setActiveTab('feed');
          return;
        }
        if (data.valid && data.admin) {
          const serverAdmin = data.admin;
          setInviteSession((prev) => {
            if (!prev || prev.role !== 'admin') return prev;
            if (prev.adminProfile?.muted === serverAdmin.muted) return prev;
            return {
              ...prev,
              adminId: serverAdmin.id,
              adminProfile: {
                ...(prev.adminProfile ?? serverAdmin),
                ...serverAdmin,
              },
            };
          });
        }
      } catch {
        // Ignore transient network errors during invite status check
      }
    }

    void checkAdminInviteStatus();
    const timer = window.setInterval(() => {
      void checkAdminInviteStatus();
    }, 15_000);
    const onFocus = () => {
      void checkAdminInviteStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [inviteSession?.role, inviteSession?.code]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DMS, JSON.stringify(messagesByAdmin));
    } catch {
      // Ignore storage quota errors
    }
  }, [messagesByAdmin]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DM_PINS, JSON.stringify(pinnedByAdmin));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedByAdmin]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ADMIN_GROUP, JSON.stringify(adminGroup));
    } catch {
      // Ignore storage quota errors
    }
  }, [adminGroup]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_GROUP_MSGS, JSON.stringify(groupMessages));
    } catch {
      // Ignore storage quota errors
    }
  }, [groupMessages]);

  const workspaceHydratedRef = useRef(false);
  const lastWorkspacePushJsonRef = useRef('');

  // Hydrate and periodically sync shared workspace state across devices via invitation code
  useEffect(() => {
    if (!inviteSession?.code) {
      workspaceHydratedRef.current = false;
      return;
    }
    let cancelled = false;

    async function pullWorkspaceState() {
      if (!inviteSession?.code) return;
      try {
        const res = await fetch('/api/workspace/state', {
          cache: 'no-store',
          headers: { 'x-invite-code': inviteSession.code },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          ok?: boolean;
          workspace?: Partial<SharedWorkspaceState>;
        };
        if (!data.ok || !data.workspace || cancelled) return;

        const remote = data.workspace;
        const remoteHasData = Boolean(
          (remote.admins && remote.admins.length > 0) ||
            (remote.channels && remote.channels.length > 0) ||
            (remote.posts && remote.posts.length > 0) ||
            (remote.rawQueue && remote.rawQueue.length > 0) ||
            (remote.deletedPostIds && remote.deletedPostIds.length > 0) ||
            (remote.deletedDraftIds && remote.deletedDraftIds.length > 0) ||
            (remote.drafts && remote.drafts.length > 0) ||
            remote.publisherConfig?.targetChannel ||
            Boolean(remote.agiState) ||
            (remote.groupMessages && remote.groupMessages.length > 0)
        );

        if (remoteHasData) {
          const remoteUpdatedAt = remote.updatedAt ?? 0;
          const isEchoOfLocalPush =
            lastPushedUpdatedAtRef.current > 0 &&
            remoteUpdatedAt > 0 &&
            remoteUpdatedAt <= lastPushedUpdatedAtRef.current;
          const localIsNewer =
            isEchoOfLocalPush ||
            (lastLocalMutationAtRef.current > 0 &&
              remoteUpdatedAt > 0 &&
              remoteUpdatedAt <= lastLocalMutationAtRef.current);

          const merged = mergeWorkspaceStates(
            {
              admins,
              channels: channelsRef.current,
              posts: postsRef.current,
              rawQueue: rawQueueRef.current,
              drafts: draftsRef.current,
              publisherConfig: publisherConfigRef.current,
              adminGroup,
              groupMessages,
              messagesByAdmin,
              pinnedByAdmin,
              deletedPostIds: deletedPostIdsRef.current,
              deletedDraftIds: deletedDraftIdsRef.current,
              updatedAt: lastLocalMutationAtRef.current,
            },
            remote,
            {
              allowAdminsReplace: Boolean(remote.admins && remote.admins.length > 0),
              preferIncomingCollections:
                !localIsNewer && (!isOwnerSession || remoteUpdatedAt > 0),
            }
          );

          if (remote.admins && remote.admins.length > 0) {
            setAdmins(
              isOwnerSession
                ? ensureAdminsHaveInvitationCodes(merged.admins)
                : merged.admins
            );
          }
          if (
            !localIsNewer &&
            (merged.channels.length > 0 || channelsRef.current.length === 0)
          ) {
            const normalizedChannels = ensureChannelCursors(merged.channels, merged.posts);
            channelsRef.current = normalizedChannels;
            setChannels(normalizedChannels);
          }
          const nextDeletedIds = merged.deletedPostIds ?? [];
          if (nextDeletedIds.length > 0) {
            deletedPostIdsRef.current = nextDeletedIds;
            setDeletedPostIds(nextDeletedIds);
          }
          const nextDeletedDraftIds = merged.deletedDraftIds ?? [];
          if (nextDeletedDraftIds.length > 0) {
            deletedDraftIdsRef.current = nextDeletedDraftIds;
            setDeletedDraftIds(nextDeletedDraftIds);
          }
          if (
            merged.posts.length > 0 ||
            nextDeletedIds.length > 0 ||
            (!localIsNewer && remote.posts !== undefined)
          ) {
            const sanitizedPosts = merged.posts.filter(
              (p) => !p.publishedToChannelAt && !(p.rawPulled && !p.amharicText?.trim())
            );
            postsRef.current = sanitizedPosts;
            setPosts(sanitizedPosts);
          }
          if (!queueDrainBusyRef.current) {
            const nextQueue = sanitizeRawQueue(merged.rawQueue ?? [], {
              deletedPostIds: nextDeletedIds,
              existingPostIds: merged.posts.map((p) => p.id),
            });
            rawQueueRef.current = nextQueue;
            setRawQueue(nextQueue);
          }
          if (
            merged.drafts.length > 0 ||
            nextDeletedDraftIds.length > 0 ||
            (!localIsNewer && remote.drafts !== undefined)
          ) {
            const cleanDrafts = sanitizeDraftQueue(merged.drafts, {
              deletedDraftIds: nextDeletedDraftIds,
            });
            draftsRef.current = cleanDrafts;
            setDrafts(cleanDrafts);
          }
          if (merged.publisherConfig) {
            setPublisherConfig(merged.publisherConfig);
          }
          if (merged.agiState !== undefined) {
            setAgiState(merged.agiState ?? null);
          }
          setAdminGroup(merged.adminGroup);
          if (merged.groupMessages.length > 0) {
            setGroupMessages(merged.groupMessages);
          }
          if (Object.keys(merged.messagesByAdmin).length > 0) {
            setMessagesByAdmin(merged.messagesByAdmin);
          }
          if (Object.keys(merged.pinnedByAdmin).length > 0) {
            setPinnedByAdmin(merged.pinnedByAdmin);
          }
        }
      } catch {
        // Ignore transient workspace sync failures
      } finally {
        if (!cancelled) {
          workspaceHydratedRef.current = true;
        }
      }
    }

    void pullWorkspaceState();
    const timer = window.setInterval(() => {
      void pullWorkspaceState();
    }, 20_000);
    const onFocus = () => {
      void pullWorkspaceState();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteSession?.code, inviteSession?.role]);

  // Push local workspace updates so other invited devices stay synced
  useEffect(() => {
    if (!inviteSession?.code || !workspaceHydratedRef.current) return;
    if (inviteSession.role === 'admin' && inviteSession.adminProfile?.muted) return;

    const pushTimestamp = Date.now();
    const payload: Partial<SharedWorkspaceState> = {
      ...(isOwnerSession ? { admins } : {}),
      channels,
      posts: posts.slice(0, 120),
      deletedPostIds,
      deletedDraftIds,
      drafts,
      publisherConfig,
      adminGroup,
      groupMessages,
      messagesByAdmin,
      pinnedByAdmin,
      updatedAt: pushTimestamp,
    };

    const snapshotKey = JSON.stringify({
      admins: isOwnerSession ? admins : undefined,
      channels,
      postsCount: posts.length,
      topPostId: posts[0]?.id,
      postSignatures: posts.slice(0, 60).map((p) => ({
        id: p.id,
        vote: p.vote,
        bookmarked: p.bookmarked,
        reactions: p.reactions,
        len: p.amharicText.length,
      })),
      deletedPostIds,
      deletedDraftIds,
      drafts,
      publisherConfig,
      adminGroup,
      groupMessages,
      messagesByAdmin,
      pinnedByAdmin,
    });

    if (snapshotKey === lastWorkspacePushJsonRef.current) return;

    const timer = window.setTimeout(() => {
      lastWorkspacePushJsonRef.current = snapshotKey;
      lastPushedUpdatedAtRef.current = Math.max(lastPushedUpdatedAtRef.current, pushTimestamp);
      void fetch('/api/workspace/state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({ workspace: payload }),
      }).catch(() => {});
    }, 500);

    return () => window.clearTimeout(timer);
  }, [
    inviteSession?.code,
    inviteSession?.role,
    inviteSession?.adminProfile?.muted,
    isOwnerSession,
    admins,
    channels,
    posts,
    deletedPostIds,
    deletedDraftIds,
    drafts,
    publisherConfig,
    adminGroup,
    groupMessages,
    messagesByAdmin,
    pinnedByAdmin,
  ]);

  const inviteCodeRef = useRef<string | undefined>(inviteSession?.code);
  inviteCodeRef.current = inviteSession?.code;

  const fetchSessionStatus = useCallback(async (isRetry = false): Promise<boolean> => {
    try {
      const code = inviteCodeRef.current;
      const res = await fetch('/api/telegram/auth/status', {
        cache: 'no-store',
        headers: code ? { 'x-invite-code': code } : undefined,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as TelegramAuthStatusResponse;
      setLastSyncedAt(data.lastSyncedAt ?? null);
      setLastMonitoredEventAt(data.lastMonitoredEventAt ?? null);
      setTelegramStatus({
        connected: Boolean(data.authenticated),
        apiIdConfigured: Boolean(data.apiConfigured),
        sessionConfigured: Boolean(data.sessionConfigured),
        storageMode: data.storageMode ?? 'none',
        hasEnvSession: Boolean(data.hasEnvSession),
      });
      if (data.authenticated) {
        if (data.user) {
          setOwnerProfile({ ...data.user, lastSeen: 'online' });
        }
        setAuthError(null);
        setDismissedTelegramBanner(false);
      } else {
        setOwnerProfile(
          data.user
            ? { ...data.user, lastSeen: 'last seen recently' }
            : EMPTY_OWNER_PROFILE
        );
        setAuthError(
          data.error ||
            (!data.apiConfigured
              ? 'Telegram API credentials (TELEGRAM_API_ID, TELEGRAM_API_HASH) are not configured in Secrets.'
              : !data.sessionConfigured
                ? 'No active shared Telegram session. Connect once so MTProto channels stay synced.'
                : 'Configured Telegram session could not connect.')
        );
      }
      return true;
    } catch {
      if (!isRetry) {
        setTelegramStatus((prev) => ({
          ...prev,
          connected: false,
        }));
        setAuthError('Could not connect to Telegram session endpoint.');
      }
      return false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    try {
      for (const key of LEGACY_SEEDED_STORAGE_KEYS) {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage removal errors
    }

    async function initSession() {
      const ok = await fetchSessionStatus(true);
      if (cancelled) return;
      if (ok) {
        setSessionChecking(false);
        return;
      }
      window.setTimeout(() => {
        if (cancelled) return;
        void fetchSessionStatus(false).finally(() => {
          if (!cancelled) setSessionChecking(false);
        });
      }, 1200);
    }

    void initSession();

    return () => {
      cancelled = true;
    };
  }, [fetchSessionStatus]);

  // Keep MTProto connection status synced in background and on window focus/visibility
  useEffect(() => {
    if (!inviteSession?.code || sessionChecking) return;

    const timer = window.setInterval(() => {
      void fetchSessionStatus(true);
    }, 60_000);

    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchSessionStatus(true);
    };

    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [inviteSession?.code, sessionChecking, fetchSessionStatus]);

  // Track feed scroll position; auto-flush pending new posts when user returns to top
  useEffect(() => {
    function handleScroll() {
      const scrolledDown = window.scrollY > 120;
      isScrolledDownRef.current = scrolledDown;

      if (window.scrollY <= 40 && pendingPostsRef.current.length > 0) {
        const flushed = flushPendingPosts(postsRef.current, pendingPostsRef.current);
        postsRef.current = flushed.posts;
        pendingPostsRef.current = [];
        setPosts(flushed.posts);
        setPendingNewPosts([]);
      }
    }

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleGeminiStatusUpdate = useCallback(
    (nextStatus: GeminiWarningStatus | null | undefined) => {
      if (!nextStatus) return;
      aiControlEpochRef.current += 1;
      setGeminiWarning(nextStatus);
      if (!nextStatus.allKeysFailed) {
        setDismissedGeminiWarningAt(null);
      }
      if (nextStatus.paused) {
        for (const id of quickPollTimersRef.current) {
          window.clearTimeout(id);
        }
        quickPollTimersRef.current = [];
      }
    },
    []
  );

  const fetchOwnerAiStatus = useCallback(async () => {
    if (!inviteSession?.code) return;
    const startEpoch = aiControlEpochRef.current;
    try {
      const res = await fetch('/api/ai/status', {
        cache: 'no-store',
        headers: { 'x-invite-code': inviteSession.code },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        status?: GeminiWarningStatus;
      };
      if (aiControlEpochRef.current !== startEpoch) {
        return;
      }
      if (data.ok && data.status) {
        handleGeminiStatusUpdate(data.status);
      }
    } catch {
      // Ignore transient AI status check errors
    }
  }, [inviteSession?.code, handleGeminiStatusUpdate]);

  useEffect(() => {
    if (!inviteSession?.code) {
      setGeminiWarning(null);
      setDismissedGeminiWarningAt(null);
      return;
    }

    void fetchOwnerAiStatus();
    const timer = window.setInterval(() => {
      void fetchOwnerAiStatus();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [inviteSession?.code, fetchOwnerAiStatus]);

  useEffect(() => {
    if (!inviteSession?.code) return;
    let cancelled = false;
    async function loadBotStatus() {
      try {
        const res = await fetch('/api/telegram/bot/status', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          configured?: boolean;
          bot?: { username?: string; firstName?: string } | null;
          publisherConfig?: Partial<PublisherConfig>;
        };
        if (cancelled) return;
        setBotStatus({
          configured: Boolean(data.configured),
          username: data.bot?.username ?? null,
          firstName: data.bot?.firstName ?? null,
        });
        if (
          data.publisherConfig?.targetChannel &&
          (!publisherConfigRef.current.targetChannel ||
            (data.publisherConfig.channelVerified && !publisherConfigRef.current.channelVerified))
        ) {
          setPublisherConfig((prev) => ({
            ...prev,
            ...data.publisherConfig,
          }));
        }
      } catch {
        // Ignore transient bot status error
      }
    }
    void loadBotStatus();
    return () => {
      cancelled = true;
    };
  }, [inviteSession?.code]);

  const getChannelSkipMessageIds = useCallback(
    (channelId: string, channelHandle: string): number[] => {
      const ids = new Set<number>();
      for (const post of [...postsRef.current, ...pendingPostsRef.current]) {
        if (post.channelId !== channelId) continue;
        const alreadyTranslated = !post.rawPulled && Boolean(post.amharicText.trim());
        if (
          alreadyTranslated &&
          typeof post.telegramMessageId === 'number' &&
          Number.isFinite(post.telegramMessageId) &&
          post.telegramMessageId >= 0
        ) {
          ids.add(Math.floor(post.telegramMessageId));
        }
      }
      for (const queued of rawQueueRef.current) {
        if (queued.channelId !== channelId) continue;
        if (
          typeof queued.messageId === 'number' &&
          Number.isFinite(queued.messageId) &&
          queued.messageId >= 0
        ) {
          ids.add(Math.floor(queued.messageId));
        }
      }
      const cleanHandle = channelHandle.replace(/^@+/, '').trim().toLowerCase();
      if (cleanHandle) {
        const prefix = `tg-${cleanHandle}-`;
        for (const delId of deletedPostIdsRef.current) {
          if (!delId.startsWith(prefix)) continue;
          const parsed = Number.parseInt(delId.slice(prefix.length), 10);
          if (Number.isFinite(parsed) && parsed >= 0) {
            ids.add(parsed);
          }
        }
      }
      return Array.from(ids).sort((a, b) => b - a).slice(0, 80);
    },
    []
  );

  const applyPollPayload = useCallback(
    (data: TelegramPollResponse, options?: { cursorOverride?: IncomingPostCursor }): number => {
      if (data.aiWarning) {
        handleGeminiStatusUpdate(data.aiWarning);
      }
      if (!data.ok || !Array.isArray(data.posts)) {
        return 0;
      }

      const stillTracked = channelsRef.current.find(
        (ch) =>
          ch.active &&
          (ch.id === `ch-${data.channel}` ||
            ch.handle.replace(/^@+/, '').trim().toLowerCase() === data.channel)
      );
      if (!stillTracked) {
        return 0;
      }

      let addedCount = 0;
      const hasEstablishedBaseline =
        typeof stillTracked.baselineMessageId === 'number' &&
        Number.isFinite(stillTracked.baselineMessageId) &&
        stillTracked.baselineMessageId >= 0;

      if (data.posts.length > 0 && !data.paused && !data.aiWarning?.paused) {
        const skipIds = getChannelSkipMessageIds(stillTracked.id, stillTracked.handle);
        const baseCursor: IncomingPostCursor = options?.cursorOverride ?? {
          afterMessageId: stillTracked.baselineMessageId,
          sinceMs: stillTracked.addedAt,
        };
        const effectiveCursor: IncomingPostCursor =
          skipIds.length > 0
            ? {
                ...baseCursor,
                skipMessageIds: Array.from(
                  new Set([...(baseCursor.skipMessageIds ?? []), ...skipIds])
                ).slice(0, 80),
              }
            : baseCursor;

        // If baselineMessageId was not yet set on this channel, snap baseline first without emitting old posts
        const scopedIncoming = hasEstablishedBaseline
          ? filterIncomingPostsSinceAdded(data.posts, effectiveCursor)
          : [];

        if (scopedIncoming.length > 0) {
          const merged = applyPolledMessages({
            existingPosts: postsRef.current,
            pendingPosts: pendingPostsRef.current,
            incoming: scopedIncoming,
            isScrolledDown: isScrolledDownRef.current,
            deletedPostIds: deletedPostIdsRef.current,
          });

          addedCount = merged.addedCount;

          if (
            merged.addedCount > 0 ||
            merged.posts !== postsRef.current ||
            merged.pendingPosts !== pendingPostsRef.current
          ) {
            postsRef.current = merged.posts;
            pendingPostsRef.current = merged.pendingPosts;
            setPosts(merged.posts);
            setPendingNewPosts(merged.pendingPosts);
            if (merged.addedCount > 0) {
              lastLocalMutationAtRef.current = Date.now();
              setLastMonitoredEventAt(Date.now());
            }
          }
        }
      }

      const channelPostsAfterMerge = [
        ...postsRef.current,
        ...pendingPostsRef.current,
      ].filter((p) => p.channelId === stillTracked.id);

      const isPausedPayload = Boolean(data.paused || data.aiWarning?.paused);
      const effectiveFilteredCount = Math.max(0, (data.filteredCount ?? 0) - (data.rejectedCount ?? 0));
      const droppedForTranslationFailure =
        isPausedPayload ||
        (effectiveFilteredCount > 0 && data.posts.length === 0);

      const computedBaseline = !hasEstablishedBaseline
        ? !isPausedPayload &&
          typeof data.latestMessageId === 'number' &&
          Number.isFinite(data.latestMessageId) &&
          data.latestMessageId >= 0
          ? Math.floor(data.latestMessageId)
          : stillTracked.baselineMessageId
        : droppedForTranslationFailure
          ? stillTracked.baselineMessageId
          : computeNextChannelBaseline({
              currentBaseline: stillTracked.baselineMessageId,
              latestMessageId: data.latestMessageId,
              channelPosts: channelPostsAfterMerge,
              fetchedPostsCount: data.posts.length,
            });
      const nextBaseline =
        typeof stillTracked.baselineMessageId === 'number' &&
        typeof computedBaseline === 'number'
          ? Math.max(stillTracked.baselineMessageId, computedBaseline)
          : computedBaseline ?? stillTracked.baselineMessageId;

      const metadataChanged =
        Boolean(data.channelName && data.channelName !== stillTracked.name) ||
        Boolean(data.verified && !stillTracked.verified) ||
        nextBaseline !== stillTracked.baselineMessageId;

      if (metadataChanged) {
        lastLocalMutationAtRef.current = Date.now();
        const nextChannels = channelsRef.current.map((ch) =>
          ch.id === stillTracked.id
            ? {
                ...ch,
                name: data.channelName || ch.name,
                verified: data.verified || ch.verified,
                baselineMessageId: nextBaseline,
              }
            : ch
        );
        channelsRef.current = nextChannels;
        setChannels(nextChannels);
      }

      return addedCount;
    },
    [handleGeminiStatusUpdate, getChannelSkipMessageIds]
  );

  const syncRawQueueFromServer = useCallback((serverQueue: QueuedRawPost[] | undefined) => {
    if (!Array.isArray(serverQueue)) return;
    const existingIds = [
      ...postsRef.current.map((p) => p.id),
      ...pendingPostsRef.current.map((p) => p.id),
    ];
    const clean = sanitizeRawQueue(serverQueue, {
      deletedPostIds: deletedPostIdsRef.current,
      existingPostIds: existingIds,
    });
    rawQueueRef.current = clean;
    setRawQueue(clean);
  }, []);

  const emitAcceptedQueuePostToFeed = useCallback((accepted: PulledTelegramPost) => {
    const merged = applyPolledMessages({
      existingPosts: postsRef.current,
      pendingPosts: pendingPostsRef.current,
      incoming: [accepted],
      isScrolledDown: isScrolledDownRef.current,
      deletedPostIds: deletedPostIdsRef.current,
    });

    if (
      merged.addedCount > 0 ||
      merged.posts !== postsRef.current ||
      merged.pendingPosts !== pendingPostsRef.current
    ) {
      postsRef.current = merged.posts;
      pendingPostsRef.current = merged.pendingPosts;
      setPosts(merged.posts);
      setPendingNewPosts(merged.pendingPosts);
      if (merged.addedCount > 0) {
        lastLocalMutationAtRef.current = Date.now();
        setLastMonitoredEventAt(Date.now());
      }
    }

    const nextChannels = channelsRef.current.map((ch) => {
      if (ch.id !== accepted.channelId) return ch;
      const msgId = Math.floor(accepted.messageId);
      const currentBase =
        typeof ch.baselineMessageId === 'number' && Number.isFinite(ch.baselineMessageId)
          ? Math.floor(ch.baselineMessageId)
          : null;
      if (currentBase !== null && currentBase >= msgId) return ch;
      return { ...ch, baselineMessageId: msgId };
    });
    channelsRef.current = nextChannels;
    setChannels(nextChannels);
  }, []);

  const applyIntakeRefreshMetadata = useCallback(
    (data: TelegramRefreshResponse) => {
      if (data.aiWarning) {
        handleGeminiStatusUpdate(data.aiWarning);
      }
      if (Array.isArray(data.rawQueue)) {
        syncRawQueueFromServer(data.rawQueue);
      }
      if (!Array.isArray(data.results) || data.results.length === 0) return;

      let channelsChanged = false;
      const nextChannels = channelsRef.current.map((ch) => {
        if (!ch.active) return ch;
        const cleanHandle = ch.handle.replace(/^@+/, '').trim().toLowerCase();
        const resItem = data.results.find(
          (r) => ch.id === `ch-${r.channel}` || cleanHandle === r.channel
        );
        if (!resItem) return ch;

        const hasBaseline =
          typeof ch.baselineMessageId === 'number' &&
          Number.isFinite(ch.baselineMessageId) &&
          ch.baselineMessageId >= 0;
        const maxQueuedForChannel = (data.rawQueue ?? [])
          .filter((q) => q.channelId === ch.id && typeof q.messageId === 'number')
          .reduce((max, q) => Math.max(max, Math.floor(q.messageId)), -1);
        const latestMsg =
          typeof resItem.latestMessageId === 'number' &&
          Number.isFinite(resItem.latestMessageId) &&
          resItem.latestMessageId >= 0
            ? Math.floor(resItem.latestMessageId)
            : null;

        let nextBaseline = ch.baselineMessageId;
        if (!hasBaseline && !resItem.paused && latestMsg !== null) {
          nextBaseline = latestMsg;
        } else if (hasBaseline) {
          const baselineNum = Math.floor(ch.baselineMessageId as number);
          const candidateMax =
            maxQueuedForChannel > baselineNum
              ? maxQueuedForChannel
              : (resItem.filteredCount ?? 0) === 0 && latestMsg !== null && latestMsg > baselineNum
                ? latestMsg
                : baselineNum;
          if (candidateMax > baselineNum) {
            nextBaseline = candidateMax;
          }
        }

        const nameChanged = Boolean(resItem.channelName && resItem.channelName !== ch.name);
        const verifiedChanged = Boolean(resItem.verified && !ch.verified);
        const baselineChanged = nextBaseline !== ch.baselineMessageId;
        if (!nameChanged && !verifiedChanged && !baselineChanged) {
          return ch;
        }
        channelsChanged = true;
        return {
          ...ch,
          name: resItem.channelName || ch.name,
          verified: resItem.verified || ch.verified,
          baselineMessageId: nextBaseline,
        };
      });

      if (channelsChanged) {
        lastLocalMutationAtRef.current = Date.now();
        channelsRef.current = nextChannels;
        setChannels(nextChannels);
      }
    },
    [handleGeminiStatusUpdate, syncRawQueueFromServer]
  );

  const drainRawQueue = useCallback(
    async (options?: { maxItems?: number; targetPostId?: string }): Promise<{
      processedCount: number;
      acceptedCount: number;
      paused: boolean;
    }> => {
      if (operationsPausedRef.current || !inviteCodeRef.current) {
        return { processedCount: 0, acceptedCount: 0, paused: operationsPausedRef.current };
      }
      if (queueDrainBusyRef.current) {
        return { processedCount: 0, acceptedCount: 0, paused: false };
      }
      if (rawQueueRef.current.length === 0 && !options?.targetPostId) {
        return { processedCount: 0, acceptedCount: 0, paused: false };
      }

      queueDrainBusyRef.current = true;
      setDrainingRawQueue(true);
      const maxItems = options?.targetPostId ? 1 : (options?.maxItems ?? 12);
      let processedCount = 0;
      let acceptedCount = 0;
      let pausedOutcome = false;

      try {
        while (processedCount < maxItems) {
          if (operationsPausedRef.current) {
            pausedOutcome = true;
            break;
          }
          const nextItemId = options?.targetPostId || rawQueueRef.current[0]?.id;
          if (!nextItemId) break;

          setProcessingQueuePostId(nextItemId);
          const response = await fetch('/api/telegram/queue/process', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-invite-code': inviteCodeRef.current,
            },
            cache: 'no-store',
            body: JSON.stringify(
              options?.targetPostId ? { postId: options.targetPostId } : { postId: nextItemId }
            ),
          });
          if (!response.ok) break;

          const data = (await response.json()) as {
            ok?: boolean;
            outcome?: 'empty' | 'paused' | 'accepted' | 'rejected' | 'halted';
            processedPostId?: string;
            acceptedPost?: PulledTelegramPost;
            rawQueue?: QueuedRawPost[];
            aiWarning?: GeminiWarningStatus | null;
          };

          if (data.aiWarning) {
            handleGeminiStatusUpdate(data.aiWarning);
          }

          if (data.outcome === 'accepted' && data.acceptedPost) {
            emitAcceptedQueuePostToFeed(data.acceptedPost);
            acceptedCount += 1;
          } else if (data.outcome === 'rejected' && data.processedPostId) {
            const nextDeleted = Array.from(
              new Set([...deletedPostIdsRef.current, data.processedPostId])
            ).slice(-300);
            deletedPostIdsRef.current = nextDeleted;
            setDeletedPostIds(nextDeleted);
          }

          if (Array.isArray(data.rawQueue)) {
            syncRawQueueFromServer(data.rawQueue);
          }

          processedCount += 1;

          if (
            data.outcome === 'empty' ||
            data.outcome === 'paused' ||
            data.outcome === 'halted'
          ) {
            if (data.outcome === 'paused') pausedOutcome = true;
            break;
          }

          if (options?.targetPostId) break;
        }
      } catch {
        // Leave remaining queued raw items untouched in Queue for retry
      } finally {
        setProcessingQueuePostId(null);
        setDrainingRawQueue(false);
        queueDrainBusyRef.current = false;
      }

      return { processedCount, acceptedCount, paused: pausedOutcome };
    },
    [emitAcceptedQueuePostToFeed, handleGeminiStatusUpdate, syncRawQueueFromServer]
  );

  const pollTelegramChannel = useCallback(
    async (
      channelUsername: string,
      options?: { refresh?: boolean; cursorOverride?: IncomingPostCursor }
    ): Promise<{ ok: boolean; available: boolean; addedCount: number; reason?: string } | void> => {
      if (operationsPausedRef.current) {
        return { ok: true, available: true, addedCount: 0, reason: 'operations_paused' };
      }
      const clean = channelUsername.replace(/^@+/, '').trim().toLowerCase();
      if (!clean) return;

      const forceRefresh = Boolean(options?.refresh);
      const existingPromise = inFlightPollsRef.current.get(clean);
      if (existingPromise) {
        if (!forceRefresh) {
          return existingPromise;
        }
        await existingPromise.catch(() => {});
      }

      const targetChannel = channelsRef.current.find(
        (ch) =>
          ch.id === `ch-${clean}` ||
          ch.handle.replace(/^@+/, '').trim().toLowerCase() === clean
      );
      const skipIds = targetChannel
        ? getChannelSkipMessageIds(targetChannel.id, targetChannel.handle)
        : [];
      const baseCursor: IncomingPostCursor | undefined =
        options?.cursorOverride !== undefined
          ? options.cursorOverride
          : targetChannel
            ? computeManualRefreshCursor({
                channel: targetChannel,
              })
            : undefined;
      const effectiveCursor: IncomingPostCursor | undefined = baseCursor
        ? skipIds.length > 0
          ? {
              ...baseCursor,
              skipMessageIds: Array.from(
                new Set([...(baseCursor.skipMessageIds ?? []), ...skipIds])
              ).slice(0, 80),
            }
          : baseCursor
        : skipIds.length > 0
          ? { skipMessageIds: skipIds }
          : undefined;
      const afterMessageIdVal = effectiveCursor?.afterMessageId;
      const sinceMsVal = effectiveCursor?.sinceMs;
      const skipMessageIdsVal = effectiveCursor?.skipMessageIds;

      const queryParams = new URLSearchParams({ channel: clean });
      if (
        typeof afterMessageIdVal === 'number' &&
        Number.isFinite(afterMessageIdVal) &&
        afterMessageIdVal >= 0
      ) {
        queryParams.set('afterMessageId', String(afterMessageIdVal));
      }
      if (
        typeof sinceMsVal === 'number' &&
        Number.isFinite(sinceMsVal) &&
        sinceMsVal > 0
      ) {
        queryParams.set('sinceMs', String(sinceMsVal));
      }
      if (Array.isArray(skipMessageIdsVal) && skipMessageIdsVal.length > 0) {
        queryParams.set('skipMessageIds', skipMessageIdsVal.join(','));
      }
      if (forceRefresh) {
        queryParams.set('refresh', '1');
      }

      let task: Promise<{ ok: boolean; available: boolean; addedCount: number; reason?: string } | void> | null = null;
      task = (async () => {
        const controller =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller
          ? window.setTimeout(() => controller.abort(), 35_000)
          : null;
        try {
          const response = await fetch(
            `/api/telegram/poll?${queryParams.toString()}`,
            { cache: 'no-store', signal: controller?.signal }
          );
          if (!response.ok) {
            return { ok: false, available: false, addedCount: 0, reason: `HTTP ${response.status}` };
          }
          const data = (await response.json()) as TelegramPollResponse;
          const addedCount = applyPollPayload(
            data,
            effectiveCursor ? { cursorOverride: effectiveCursor } : undefined
          );
          return {
            ok: Boolean(data.ok),
            available: Boolean(data.available),
            addedCount,
            reason: data.reason,
          };
        } catch {
          return { ok: false, available: false, addedCount: 0, reason: 'network_error' };
        } finally {
          if (timeoutId !== null) window.clearTimeout(timeoutId);
          if (inFlightPollsRef.current.get(clean) === task) {
            inFlightPollsRef.current.delete(clean);
          }
        }
      })();

      inFlightPollsRef.current.set(clean, task);
      return task;
    },
    [applyPollPayload, getChannelSkipMessageIds]
  );

  const activeChannelKeys = useMemo(
    () => getPollTargetUsernames(channels).join(','),
    [channels]
  );

  const canAccessApp = Boolean(inviteSession) && !sessionChecking;

  // 20s polling engine + live SSE trigger + visibility/focus catch-up (accumulates into Queue, then processes into Feed)
  const intakeChannelsToQueue = useCallback(
    async (
      targets: string[],
      options?: { drain?: boolean; signal?: AbortSignal }
    ): Promise<TelegramRefreshResponse | null> => {
      if (operationsPausedRef.current || targets.length === 0) return null;
      lastPollAtRef.current = Date.now();
      const channelCursors = targets.map((target) => {
        const matched = channelsRef.current.find(
          (ch) =>
            ch.id === `ch-${target}` ||
            ch.handle.replace(/^@+/, '').trim().toLowerCase() === target
        );
        if (!matched) {
          return {
            channel: target,
            afterMessageId: null,
            sinceMs: null,
            skipMessageIds: null,
          };
        }
        const cursor = computeManualRefreshCursor({ channel: matched });
        const skipMessageIds = getChannelSkipMessageIds(matched.id, matched.handle);
        return {
          channel: target,
          afterMessageId: cursor.afterMessageId ?? null,
          sinceMs: cursor.sinceMs ?? null,
          skipMessageIds: skipMessageIds.length > 0 ? skipMessageIds : null,
        };
      });

      const res = await fetch('/api/telegram/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: options?.signal,
        body: JSON.stringify({
          channels: targets,
          channelCursors,
          intakeOnly: true,
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as TelegramRefreshResponse;
      applyIntakeRefreshMetadata(data);
      setLastSyncedAt(data.lastSyncedAt || new Date().toISOString());
      if (options?.drain !== false && !operationsPausedRef.current) {
        void drainRawQueue({ maxItems: 10 });
      }
      return data;
    },
    [getChannelSkipMessageIds, applyIntakeRefreshMetadata, drainRawQueue]
  );

  useEffect(() => {
    if (!canAccessApp || isOperationsPaused) return;

    let cancelled = false;

    async function pollAllActiveChannels() {
      if (operationsPausedRef.current || cancelled) return;
      const targets = getPollTargetUsernames(channelsRef.current);
      if (targets.length === 0) {
        if (rawQueueRef.current.length > 0) {
          void drainRawQueue({ maxItems: 10 });
        }
        return;
      }

      try {
        const data = await intakeChannelsToQueue(targets, { drain: false });
        if (!cancelled && data && !operationsPausedRef.current) {
          await drainRawQueue({ maxItems: 10 });
          return;
        }
      } catch {
        // Fallback below only if intake refresh fails and not paused
      }

      if (!cancelled && !operationsPausedRef.current && targets.length === 1) {
        await pollTelegramChannel(targets[0], { refresh: true });
        if (!cancelled) {
          setLastSyncedAt(new Date().toISOString());
        }
      }
    }

    function handleWakeSync() {
      if (cancelled || operationsPausedRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (!shouldTriggerImmediatePoll(lastPollAtRef.current, Date.now(), 3000)) {
        return;
      }
      void pollAllActiveChannels();
    }

    void pollAllActiveChannels();
    const timer = window.setInterval(() => {
      void pollAllActiveChannels();
    }, POLL_INTERVAL_MS);

    document.addEventListener('visibilitychange', handleWakeSync);
    window.addEventListener('focus', handleWakeSync);
    window.addEventListener('online', handleWakeSync);
    window.addEventListener('pageshow', handleWakeSync);

    let eventSource: EventSource | null = null;
    if (activeChannelKeys && typeof EventSource !== 'undefined') {
      eventSource = new EventSource(
        `/api/telegram/stream?channels=${encodeURIComponent(activeChannelKeys)}`
      );
      eventSource.addEventListener('connected', (evt) => {
        if (cancelled || operationsPausedRef.current) return;
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            serverless?: boolean;
          };
          if (payload.serverless) {
            eventSource?.close();
            eventSource = null;
            return;
          }
        } catch {
          // Ignore malformed event payload
        }
        if (shouldTriggerImmediatePoll(lastPollAtRef.current, Date.now(), 5000)) {
          void pollAllActiveChannels();
        }
      });
      eventSource.addEventListener('telegram_update', (evt) => {
        if (cancelled || operationsPausedRef.current) return;
        const activeTargets = getPollTargetUsernames(channelsRef.current);
        if (activeTargets.length === 0) return;

        let updatedChannels: string[] = ['*'];
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            channels?: string[];
          };
          if (Array.isArray(payload.channels) && payload.channels.length > 0) {
            updatedChannels = payload.channels.map((c) => c.toLowerCase());
          }
        } catch {
          updatedChannels = ['*'];
        }

        const targetsToRefresh = updatedChannels.includes('*')
          ? activeTargets
          : activeTargets.filter((target) => updatedChannels.includes(target));

        if (targetsToRefresh.length > 0) {
          void intakeChannelsToQueue(targetsToRefresh, { drain: true }).catch(() => {});
        }
      });
    }

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleWakeSync);
      window.removeEventListener('focus', handleWakeSync);
      window.removeEventListener('online', handleWakeSync);
      window.removeEventListener('pageshow', handleWakeSync);
      eventSource?.close();
    };
  }, [
    canAccessApp,
    isOperationsPaused,
    activeChannelKeys,
    pollTelegramChannel,
    intakeChannelsToQueue,
    drainRawQueue,
  ]);

  const exploreCounts = useMemo(() => computeExploreCounts(posts), [posts]);

  const averageViews = useMemo(() => computeFeedAverageViews(posts), [posts]);

  const channelsWithCounts = useMemo(
    () => computeChannelPostCounts(channels, posts),
    [channels, posts]
  );

  const activeChannelSet = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const ch of channels) {
      map.set(ch.id, ch.active);
    }
    return map;
  }, [channels]);

  const visiblePosts = useMemo(() => {
    const filtered = filterPosts(posts, {
      searchQuery,
      channelId: selectedChannelId,
      exploreFilter: activeTab === 'explore' ? exploreFilter : null,
    });
    return filtered.filter((post) => activeChannelSet.get(post.channelId) ?? true);
  }, [posts, activeTab, exploreFilter, searchQuery, selectedChannelId, activeChannelSet]);

  const activeCommentPost = useMemo(
    () => posts.find((p) => p.id === commentPostId) ?? null,
    [posts, commentPostId]
  );

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId]
  );

  function handleVote(postId: string, direction: 'up' | 'down') {
    if (!canWrite) return;
    setPosts((prev) =>
      prev.map((post) => (post.id === postId ? toggleVote(post, direction) : post))
    );
  }

  function handleReactPost(postId: string, emoji: string) {
    if (!canWrite) return;
    setPosts((prev) =>
      prev.map((post) => (post.id === postId ? togglePostReaction(post, emoji) : post))
    );
  }

  function handleCopyPost(post: NewsPost) {
    const text = getPostCopyText(post);
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    showTransientChannelNotice('Copied post');
  }

  function handleDeletePost(postId: string) {
    if (!canWrite) return;
    lastLocalMutationAtRef.current = Date.now();
    const nextDeleted = Array.from(new Set([...deletedPostIdsRef.current, postId])).slice(-300);
    deletedPostIdsRef.current = nextDeleted;
    setDeletedPostIds(nextDeleted);

    const remainingPosts = removePostById(postsRef.current, postId);
    const remainingPending = removePostById(pendingPostsRef.current, postId);
    postsRef.current = remainingPosts;
    pendingPostsRef.current = remainingPending;
    setPosts(remainingPosts);
    setPendingNewPosts(remainingPending);

    if (commentPostId === postId) {
      setCommentPostId(null);
    }
    showTransientChannelNotice('Post deleted');
  }

  function handleToggleBookmark(postId: string) {
    if (!canWrite) return;
    setPosts((prev) =>
      prev.map((post) => (post.id === postId ? toggleBookmark(post) : post))
    );
  }

  const handleMarkViewed = useCallback((postId: string) => {
    setPosts((prev) =>
      prev.map((post) => (post.id === postId ? markPostViewed(post) : post))
    );
  }, []);

  function handleApplyRevision(
    postId: string,
    instruction: string,
    revisedAmharic: string,
    editorNote: string
  ) {
    if (!canWrite) return;
    setPosts((prev) =>
      prev.map((post) =>
        post.id === postId
          ? applyAiAdjustment(post, instruction, revisedAmharic, editorNote, 'now')
          : post
      )
    );
  }

  function findMatchingDraftId(candidate: {
    sourcePostId?: string;
    amharicText?: string;
    sourceText?: string;
  }): string | null {
    const bodyKey = normalizeDraftDedupBody(candidate.amharicText || candidate.sourceText || '');
    const sourceKey = normalizeDraftDedupBody(candidate.sourceText || '');
    const existing = draftsRef.current.find((d) => {
      if (candidate.sourcePostId && d.sourcePostId === candidate.sourcePostId) {
        return true;
      }
      if (d.status === 'published') return false;
      const existingBody = normalizeDraftDedupBody(d.amharicText || d.sourceText || '');
      const existingSource = normalizeDraftDedupBody(d.sourceText || '');
      if (bodyKey.length >= 24 && existingBody === bodyKey) return true;
      if (sourceKey.length >= 24 && existingSource === sourceKey) return true;
      return false;
    });
    return existing?.id ?? null;
  }

  function pushDeletedDraftsImmediately(
    nextDrafts: DraftPost[],
    nextDeletedDraftIds: string[],
    updatedAt: number
  ) {
    if (!inviteSession?.code) return;
    lastPushedUpdatedAtRef.current = Math.max(lastPushedUpdatedAtRef.current, updatedAt);
    void fetch('/api/workspace/state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-invite-code': inviteSession.code,
      },
      body: JSON.stringify({
        workspace: {
          drafts: nextDrafts,
          deletedDraftIds: nextDeletedDraftIds,
          updatedAt,
        },
      }),
    }).catch(() => {});
  }

  function handleSaveDraft(currentDraft: ComposerSessionDraft) {
    if (!canWrite) return;
    const now = Date.now();
    lastLocalMutationAtRef.current = now;
    const fallbackHandle =
      ownerProfile.username || (ownerProfile.phone ? ownerProfile.phone : '@telegram');
    const rawHandle = currentDraft.sourceHandle.trim() || fallbackHandle;
    const normalizedHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    const matchedId =
      currentDraft.editingDraftId ??
      findMatchingDraftId({
        amharicText: currentDraft.amharicText,
        sourceText: currentDraft.sourceText,
      });
    const draftToSave: DraftPost = {
      id: matchedId ?? `draft-${now}`,
      sourceText: currentDraft.sourceText.trim(),
      englishText: currentDraft.englishText?.trim() || undefined,
      isEnglishSource: currentDraft.isEnglishSource,
      amharicText: currentDraft.amharicText.trim(),
      sourceName: currentDraft.sourceName.trim() || ownerProfile.name || 'Telegram User',
      sourceHandle: normalizedHandle,
      mediaItems: currentDraft.mediaItems,
      updatedAt: now,
      timestampLabel: 'now',
    };

    const nextDrafts = sanitizeDraftQueue(upsertDraft(draftsRef.current, draftToSave), {
      deletedDraftIds: deletedDraftIdsRef.current,
    });
    draftsRef.current = nextDrafts;
    setDrafts(nextDrafts);
    setComposerDraft(EMPTY_COMPOSER_DRAFT);
    setComposeOpen(false);
    setActiveTab('drafts');
  }

  function handlePublishPost(currentDraft: ComposerSessionDraft) {
    if (!canWrite) return;
    const amharicBody = currentDraft.amharicText.trim() || currentDraft.sourceText.trim();
    if (!amharicBody) return;

    const fallbackHandle =
      ownerProfile.username || (ownerProfile.phone ? ownerProfile.phone : '@telegram');
    const newPost = createTranslatedPost({
      sourceText: currentDraft.sourceText.trim() || amharicBody,
      englishText: currentDraft.englishText?.trim() || undefined,
      isEnglishSource: currentDraft.isEnglishSource,
      amharicText: amharicBody,
      sourceName: currentDraft.sourceName.trim() || ownerProfile.name || 'Telegram User',
      sourceHandle: currentDraft.sourceHandle.trim() || fallbackHandle,
      mediaItems: currentDraft.mediaItems,
    });

    setPosts((prev) => [newPost, ...prev]);
    if (currentDraft.editingDraftId) {
      handleDeleteDraft(currentDraft.editingDraftId);
    }
    setComposerDraft(EMPTY_COMPOSER_DRAFT);
    setComposeOpen(false);
    setActiveTab('feed');
    setSelectedChannelId(null);
  }

  function handleOpenSavedDraft(draftId: string) {
    if (!canWrite) return;
    const target = drafts.find((d) => d.id === draftId);
    if (!target) return;
    setComposerDraft({
      editingDraftId: target.id,
      sourceText: target.sourceText,
      englishText: target.englishText,
      isEnglishSource: target.isEnglishSource,
      amharicText: target.amharicText,
      sourceName: target.sourceName,
      sourceHandle: target.sourceHandle,
      mediaItems: target.mediaItems,
      stage: target.amharicText.trim() ? 'review' : 'compose',
    });
    setComposeOpen(true);
  }

  function handleDeleteDraft(draftId: string) {
    if (!canWrite) return;
    const now = Date.now();
    lastLocalMutationAtRef.current = now;
    const nextDeletedDraftIds = Array.from(
      new Set([...deletedDraftIdsRef.current, draftId])
    ).slice(-300);
    const nextDrafts = removeDraft(draftsRef.current, draftId);
    deletedDraftIdsRef.current = nextDeletedDraftIds;
    draftsRef.current = nextDrafts;
    setDeletedDraftIds(nextDeletedDraftIds);
    setDrafts(nextDrafts);
    if (composerDraft.editingDraftId === draftId) {
      setComposerDraft(EMPTY_COMPOSER_DRAFT);
    }
    pushDeletedDraftsImmediately(nextDrafts, nextDeletedDraftIds, now);
  }

  function handleClearPublishedDrafts() {
    if (!canWrite) return;
    const publishedIds = draftsRef.current
      .filter((d) => d.status === 'published')
      .map((d) => d.id);
    if (publishedIds.length === 0) return;
    const now = Date.now();
    lastLocalMutationAtRef.current = now;
    const publishedSet = new Set(publishedIds);
    const nextDeletedDraftIds = Array.from(
      new Set([...deletedDraftIdsRef.current, ...publishedIds])
    ).slice(-300);
    const nextDrafts = draftsRef.current.filter((d) => !publishedSet.has(d.id));
    deletedDraftIdsRef.current = nextDeletedDraftIds;
    draftsRef.current = nextDrafts;
    setDeletedDraftIds(nextDeletedDraftIds);
    setDrafts(nextDrafts);
    if (composerDraft.editingDraftId && publishedSet.has(composerDraft.editingDraftId)) {
      setComposerDraft(EMPTY_COMPOSER_DRAFT);
    }
    pushDeletedDraftsImmediately(nextDrafts, nextDeletedDraftIds, now);
  }

  function handleStartNewDraft() {
    if (!canWrite) return;
    setComposerDraft(EMPTY_COMPOSER_DRAFT);
    setComposeOpen(true);
  }

  const showTransientChannelNotice = useCallback((msg: string) => {
    setChannelToast(msg);
    if (channelToastTimerRef.current !== null) {
      window.clearTimeout(channelToastTimerRef.current);
    }
    channelToastTimerRef.current = window.setTimeout(() => {
      setChannelToast((prev) => (prev === msg ? null : prev));
      channelToastTimerRef.current = null;
    }, 4500);
  }, []);

  async function publishDraftOrTextToChannel(params: {
    text: string;
    mediaItems: DraftPost['mediaItems'];
    draftId?: string;
    postId?: string;
  }): Promise<{
    ok: boolean;
    messageId?: number | null;
    chatId?: string;
    publishedAt?: number;
    error?: string;
  }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    const targetChannel =
      publisherConfigRef.current.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;
    try {
      const response = await fetch('/api/telegram/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          text: params.text,
          mediaItems: params.mediaItems,
          targetChannel,
          draftId: params.draftId ?? null,
          postId: params.postId ?? null,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        messageId?: number | null;
        chatId?: string;
        publishedAt?: number;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to publish to Telegram channel.' };
      }
      const sentAt = data.publishedAt ?? Date.now();
      const resolvedChatId = data.chatId || targetChannel;
      setPublisherConfig((prev) => ({
        ...prev,
        targetChannel: resolvedChatId,
        channelVerified: true,
        botIsAdmin: true,
        lastPublishedAt: sentAt,
      }));
      const linkedDraft = params.draftId
        ? draftsRef.current.find((d) => d.id === params.draftId)
        : undefined;
      const removeIds = [params.postId, linkedDraft?.sourcePostId].filter(
        (id): id is string => Boolean(id && id.trim())
      );
      if (removeIds.length > 0) {
        lastLocalMutationAtRef.current = sentAt;
        const cleaned = removePublishedPostFromFeed({
          posts: postsRef.current,
          pendingPosts: pendingPostsRef.current,
          deletedPostIds: deletedPostIdsRef.current,
          postIds: removeIds,
        });
        postsRef.current = cleaned.posts;
        pendingPostsRef.current = cleaned.pendingPosts;
        deletedPostIdsRef.current = cleaned.deletedPostIds;
        setPosts(cleaned.posts);
        setPendingNewPosts(cleaned.pendingPosts);
        setDeletedPostIds(cleaned.deletedPostIds);
        if (commentPostId && removeIds.includes(commentPostId)) {
          setCommentPostId(null);
        }
      }
      if (params.draftId) {
        lastLocalMutationAtRef.current = sentAt;
        const nextDrafts = draftsRef.current.map((d) =>
          d.id === params.draftId
            ? {
                ...d,
                status: 'published' as const,
                publishedAt: sentAt,
                scheduledFor: null,
                queueOrder: undefined,
                pacingReason: undefined,
                telegramMessageId: data.messageId ?? null,
              }
            : d
        );
        draftsRef.current = nextDrafts;
        setDrafts(nextDrafts);
      }
      return {
        ok: true,
        messageId: data.messageId ?? null,
        chatId: resolvedChatId,
        publishedAt: sentAt,
      };
    } catch {
      return { ok: false, error: 'Network error while posting to Telegram channel.' };
    }
  }

  async function handleSendDraftNow(draftId: string): Promise<{ ok: boolean; error?: string }> {
    const target = draftsRef.current.find((d) => d.id === draftId);
    if (!target) return { ok: false, error: 'Draft not found.' };
    const bodyText = target.amharicText.trim() || target.sourceText.trim();
    if (!bodyText && target.mediaItems.length === 0) {
      return { ok: false, error: 'Draft has no content to send.' };
    }
    return publishDraftOrTextToChannel({
      text: bodyText,
      mediaItems: target.mediaItems,
      draftId: target.id,
    });
  }

  function handleApplyScheduleInstruction(instruction: string): { summary: string } {
    if (!canWrite) return { summary: 'Read-only permission active.' };
    lastLocalMutationAtRef.current = Date.now();
    const parsed = parseScheduleInstruction(
      instruction,
      publisherConfigRef.current.defaultGapMinutes
    );
    const scheduled = computeLogicalDraftSchedule({
      drafts: draftsRef.current,
      posts: postsRef.current,
      instruction,
      lastPublishedAt: publisherConfigRef.current.lastPublishedAt,
      defaultGapMinutes: parsed.gapMinutes,
    });
    const cleanDrafts = sanitizeDraftQueue(scheduled.drafts, {
      deletedDraftIds: deletedDraftIdsRef.current,
    });
    draftsRef.current = cleanDrafts;
    setDrafts(cleanDrafts);
    setPublisherConfig((prev) => ({
      ...prev,
      scheduleInstruction: instruction.trim() || prev.scheduleInstruction,
      defaultGapMinutes: scheduled.gapMinutes,
    }));
    return { summary: scheduled.summary };
  }

  function handleScheduleSingleDraft(draftId: string) {
    if (!canWrite) return;
    lastLocalMutationAtRef.current = Date.now();
    const cfg = publisherConfigRef.current;
    const updatedDrafts = draftsRef.current.map((d) =>
      d.id === draftId && d.status === 'published'
        ? { ...d, status: 'draft' as const, publishedAt: null }
        : d
    );
    const scheduled = computeLogicalDraftSchedule({
      drafts: updatedDrafts,
      posts: postsRef.current,
      instruction: cfg.scheduleInstruction,
      lastPublishedAt: cfg.lastPublishedAt,
      defaultGapMinutes: cfg.defaultGapMinutes,
    });
    const cleanDrafts = sanitizeDraftQueue(scheduled.drafts, {
      deletedDraftIds: deletedDraftIdsRef.current,
    });
    draftsRef.current = cleanDrafts;
    setDrafts(cleanDrafts);
  }

  async function handleVerifyTargetChannel(
    targetChannel: string
  ): Promise<{ ok: boolean; error?: string | null }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    try {
      const response = await fetch('/api/telegram/bot/verify-channel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({ targetChannel }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        publisherConfig?: PublisherConfig;
        error?: string | null;
      };
      if (data.publisherConfig) {
        setPublisherConfig((prev) => ({
          ...prev,
          ...data.publisherConfig,
        }));
      }
      return { ok: Boolean(data.ok), error: data.error ?? null };
    } catch {
      return { ok: false, error: 'Network error while verifying destination channel.' };
    }
  }

  function handleToggleAutonomousPost(enabled: boolean) {
    if (!canWrite) return;
    setPublisherConfig((prev) => ({
      ...prev,
      autonomousPostEnabled: enabled,
    }));
  }

  function handleUpdateWorkingHours(startHour: number) {
    if (!canWrite) return;
    const normalizedStart = startHour === 13 ? 13 : 7;
    lastLocalMutationAtRef.current = Date.now();
    setPublisherConfig((prev) => ({
      ...prev,
      workingHoursStartHour: normalizedStart,
      workingHoursEndHour: 24,
      workingTimezone: 'Africa/Addis_Ababa',
    }));
  }

  async function handleRunAgiCycle(): Promise<{
    ok: boolean;
    summary?: string;
    error?: string;
  }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    if (agiRunning) {
      return { ok: false, error: `${AGI_ADMIN_TITLE} is already running a cycle.` };
    }
    setAgiRunning(true);
    try {
      const cfg = publisherConfigRef.current;
      const response = await fetch('/api/agi/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          executeLive: true,
          workingHoursStartHour: cfg.workingHoursStartHour ?? 7,
          workingHoursEndHour: cfg.workingHoursEndHour ?? 24,
          autonomousPostEnabled: cfg.autonomousPostEnabled,
          defaultGapMinutes: cfg.defaultGapMinutes,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        report?: {
          situationAnalysis?: string;
          aiWarning?: GeminiWarningStatus | null;
        };
        agiState?: AgiWorkspaceState | null;
        workspace?: Partial<SharedWorkspaceState>;
      };
      if (data.report?.aiWarning) {
        handleGeminiStatusUpdate(data.report.aiWarning);
      }
      if (!response.ok || !data.ok) {
        return { ok: false, error: data.error || 'Could not run AGI editorial director.' };
      }

      const nextWs = data.workspace;
      if (nextWs) {
        const now = Date.now();
        lastLocalMutationAtRef.current = now;
        lastPushedUpdatedAtRef.current = Math.max(
          lastPushedUpdatedAtRef.current,
          nextWs.updatedAt ?? now
        );
        if (Array.isArray(nextWs.deletedPostIds)) {
          deletedPostIdsRef.current = nextWs.deletedPostIds;
          setDeletedPostIds(nextWs.deletedPostIds);
        }
        if (Array.isArray(nextWs.deletedDraftIds)) {
          deletedDraftIdsRef.current = nextWs.deletedDraftIds;
          setDeletedDraftIds(nextWs.deletedDraftIds);
        }
        if (Array.isArray(nextWs.posts)) {
          postsRef.current = nextWs.posts;
          setPosts(nextWs.posts);
        }
        if (Array.isArray(nextWs.rawQueue)) {
          rawQueueRef.current = nextWs.rawQueue;
          setRawQueue(nextWs.rawQueue);
        }
        if (Array.isArray(nextWs.drafts)) {
          const clean = sanitizeDraftQueue(nextWs.drafts, {
            deletedDraftIds: nextWs.deletedDraftIds ?? deletedDraftIdsRef.current,
          });
          draftsRef.current = clean;
          setDrafts(clean);
        }
        if (nextWs.publisherConfig) {
          setPublisherConfig(nextWs.publisherConfig);
        }
      }
      if (data.agiState !== undefined) {
        setAgiState(data.agiState ?? null);
      }
      return {
        ok: true,
        summary:
          data.report?.situationAnalysis ||
          data.agiState?.lastCycleSummary ||
          `${AGI_ADMIN_TITLE} updated the schedule.`,
      };
    } catch {
      return { ok: false, error: 'Network error running AGI editorial director.' };
    } finally {
      setAgiRunning(false);
    }
  }

  async function handleSendComposerToChannel(
    currentDraft: ComposerSessionDraft
  ): Promise<{ ok: boolean; error?: string }> {
    const bodyText = currentDraft.amharicText.trim() || currentDraft.sourceText.trim();
    const res = await publishDraftOrTextToChannel({
      text: bodyText,
      mediaItems: currentDraft.mediaItems,
      draftId: currentDraft.editingDraftId ?? undefined,
    });
    if (res.ok) {
      setComposerDraft(EMPTY_COMPOSER_DRAFT);
      setComposeOpen(false);
      showTransientChannelNotice(
        `Sent to ${publisherConfigRef.current.targetChannel || 'Telegram channel'}.`
      );
    }
    return res;
  }

  async function handleRunComposerAgent(
    currentDraft: ComposerSessionDraft,
    customInstruction?: string
  ): Promise<{ ok: boolean; message?: string; error?: string }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    const bodyText = currentDraft.amharicText.trim() || currentDraft.sourceText.trim();
    if (!bodyText) return { ok: false, error: 'Enter post text first.' };
    const cfg = publisherConfigRef.current;

    try {
      const response = await fetch('/api/ai/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          amharicText: currentDraft.amharicText,
          sourceText: currentDraft.sourceText,
          instruction: customInstruction?.trim() || cfg.scheduleInstruction,
          autonomousPostEnabled: cfg.autonomousPostEnabled,
          targetChannel: cfg.targetChannel,
          mediaItems: currentDraft.mediaItems,
          averageViews: computeFeedAverageViews(postsRef.current),
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        rejected?: boolean;
        tool?: 'draft_post' | 'schedule_draft' | 'publish_post' | 'rejected_duplicate';
        published?: boolean;
        publishedAt?: number;
        amharicText?: string;
        scheduledFor?: number | null;
        reason?: string;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      handleGeminiStatusUpdate(data.aiWarning);
      if (!response.ok || !data.ok || data.rejected || data.tool === 'rejected_duplicate') {
        return {
          ok: false,
          error: data.reason || data.error || 'Duplicate or invalid post was not queued.',
        };
      }

      if (data.tool === 'publish_post' && data.published) {
        const sentAt = data.publishedAt ?? Date.now();
        setPublisherConfig((prev) => ({
          ...prev,
          lastPublishedAt: sentAt,
        }));
        const linkedDraft = currentDraft.editingDraftId
          ? draftsRef.current.find((d) => d.id === currentDraft.editingDraftId)
          : undefined;
        if (linkedDraft?.sourcePostId) {
          lastLocalMutationAtRef.current = sentAt;
          const cleaned = removePublishedPostFromFeed({
            posts: postsRef.current,
            pendingPosts: pendingPostsRef.current,
            deletedPostIds: deletedPostIdsRef.current,
            postIds: [linkedDraft.sourcePostId],
          });
          postsRef.current = cleaned.posts;
          pendingPostsRef.current = cleaned.pendingPosts;
          deletedPostIdsRef.current = cleaned.deletedPostIds;
          setPosts(cleaned.posts);
          setPendingNewPosts(cleaned.pendingPosts);
          setDeletedPostIds(cleaned.deletedPostIds);
        }
        if (currentDraft.editingDraftId) {
          handleDeleteDraft(currentDraft.editingDraftId);
        }
        setComposerDraft(EMPTY_COMPOSER_DRAFT);
        setComposeOpen(false);
        showTransientChannelNotice(
          `AI Agent posted autonomously to ${cfg.targetChannel || 'Telegram channel'}.`
        );
        return { ok: true, message: data.reason };
      }

      const fallbackHandle =
        ownerProfile.username || (ownerProfile.phone ? ownerProfile.phone : '@telegram');
      const now = Date.now();
      lastLocalMutationAtRef.current = now;
      const matchedId =
        currentDraft.editingDraftId ??
        findMatchingDraftId({
          amharicText: data.amharicText || bodyText,
          sourceText: currentDraft.sourceText,
        });
      const nextDraft: DraftPost = {
        id: matchedId ?? `draft-${now}`,
        sourceText: currentDraft.sourceText.trim(),
        amharicText: (data.amharicText || bodyText).trim(),
        sourceName: currentDraft.sourceName.trim() || ownerProfile.name || 'Telegram User',
        sourceHandle: currentDraft.sourceHandle.trim() || fallbackHandle,
        mediaItems: currentDraft.mediaItems,
        updatedAt: now,
        timestampLabel: 'now',
        status: data.tool === 'schedule_draft' ? 'scheduled' : 'draft',
        scheduledFor: data.tool === 'schedule_draft' ? (data.scheduledFor ?? null) : null,
        pacingReason: data.reason,
      };
      if (data.tool === 'schedule_draft') {
        const merged = sanitizeDraftQueue(upsertDraft(draftsRef.current, nextDraft), {
          deletedDraftIds: deletedDraftIdsRef.current,
        });
        const scheduled = computeLogicalDraftSchedule({
          drafts: merged,
          posts: postsRef.current,
          instruction: customInstruction?.trim() || cfg.scheduleInstruction,
          lastPublishedAt: cfg.lastPublishedAt,
          defaultGapMinutes: cfg.defaultGapMinutes,
        });
        draftsRef.current = scheduled.drafts;
        setDrafts(scheduled.drafts);
      } else {
        const nextList = sanitizeDraftQueue(upsertDraft(draftsRef.current, nextDraft), {
          deletedDraftIds: deletedDraftIdsRef.current,
        });
        draftsRef.current = nextList;
        setDrafts(nextList);
      }
      return {
        ok: true,
        message:
          data.reason ||
          (data.tool === 'schedule_draft'
            ? 'Scheduled in Drafts queue.'
            : 'Saved in Drafts for review.'),
      };
    } catch {
      return { ok: false, error: 'Network error calling AI publishing agent.' };
    }
  }

  function handleSendPostToDraft(post: NewsPost) {
    if (!canWrite) return;
    const existingId = findMatchingDraftId({
      sourcePostId: post.id,
      amharicText: post.amharicText,
      sourceText: post.originalText,
    });
    if (existingId) {
      setActiveTab('drafts');
      return;
    }
    const now = Date.now();
    lastLocalMutationAtRef.current = now;
    const nextDraft: DraftPost = {
      id: `draft-${now}`,
      sourceText: post.originalText,
      amharicText: post.amharicText,
      sourceName: post.sourceName,
      sourceHandle: post.sourceHandle,
      mediaItems: post.mediaItems ?? [],
      updatedAt: now,
      timestampLabel: 'now',
      status: 'draft',
      sourcePostId: post.id,
      sourceViewsCount: post.viewsCount,
    };
    const nextList = sanitizeDraftQueue(upsertDraft(draftsRef.current, nextDraft), {
      deletedDraftIds: deletedDraftIdsRef.current,
    });
    draftsRef.current = nextList;
    setDrafts(nextList);
    setActiveTab('drafts');
  }

  async function handleSendPostToChannel(post: NewsPost) {
    if (!canWrite || sendingPostIds.has(post.id)) return;
    const text = post.amharicText.trim() || post.originalText.trim();
    if (!text && (post.mediaItems?.length ?? 0) === 0) {
      showTransientChannelNotice('Post has no text or media to send.');
      return;
    }
    setSendingPostIds((prev) => {
      const next = new Set(prev);
      next.add(post.id);
      return next;
    });
    try {
      const res = await publishDraftOrTextToChannel({
        text,
        mediaItems: post.mediaItems ?? [],
        postId: post.id,
      });
      if (res.ok) {
        showTransientChannelNotice(
          `Posted to ${res.chatId || publisherConfigRef.current.targetChannel || DEFAULT_TARGET_CHANNEL}.`
        );
      } else {
        showTransientChannelNotice(res.error || 'Could not post to channel.');
      }
    } finally {
      setSendingPostIds((prev) => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
    }
  }

  async function handlePolishPost(
    post: NewsPost,
    options: { publishNow?: boolean } = {}
  ) {
    if (!canWrite || !inviteSession?.code || polishingPostIds.has(post.id)) return;
    const amharic = post.amharicText.trim();
    const source = post.originalText.trim();
    if (!amharic && !source) {
      showTransientChannelNotice('Post has no text to polish.');
      return;
    }

    setPolishingPostIds((prev) => {
      const next = new Set(prev);
      next.add(post.id);
      return next;
    });

    const targetChannel =
      publisherConfigRef.current.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;

    try {
      const response = await fetch('/api/ai/journalist-polish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          amharicText: amharic,
          sourceText: source,
          targetChannel,
          watermarkHandle: targetChannel,
          mediaItems: post.mediaItems ?? [],
          postId: post.id,
          publishNow: Boolean(options.publishNow),
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        polishedText?: string;
        archetype?: string;
        editSummary?: string;
        published?: boolean;
        messageId?: number | null;
        chatId?: string;
        publishedAt?: number;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      handleGeminiStatusUpdate(data.aiWarning);

      if (data.published) {
        const publishedAt = data.publishedAt ?? Date.now();
        lastLocalMutationAtRef.current = publishedAt;
        const cleaned = removePublishedPostFromFeed({
          posts: postsRef.current,
          pendingPosts: pendingPostsRef.current,
          deletedPostIds: deletedPostIdsRef.current,
          postIds: [post.id],
        });
        postsRef.current = cleaned.posts;
        pendingPostsRef.current = cleaned.pendingPosts;
        deletedPostIdsRef.current = cleaned.deletedPostIds;
        setPosts(cleaned.posts);
        setPendingNewPosts(cleaned.pendingPosts);
        setDeletedPostIds(cleaned.deletedPostIds);
        if (commentPostId === post.id) {
          setCommentPostId(null);
        }
        setPublisherConfig((prev) => ({
          ...prev,
          targetChannel: data.chatId || targetChannel,
          channelVerified: true,
          botIsAdmin: true,
          lastPublishedAt: publishedAt,
        }));
        showTransientChannelNotice(
          `Polished & posted to ${data.chatId || targetChannel}.`
        );
      } else if (data.polishedText) {
        const updatedAt = Date.now();
        lastLocalMutationAtRef.current = updatedAt;
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id
              ? {
                  ...p,
                  amharicText: data.polishedText!,
                  adjusted: true,
                }
              : p
          )
        );
        if (data.ok) {
          showTransientChannelNotice(
            `Polished into human ${targetChannel} format.`
          );
        } else {
          showTransientChannelNotice(data.error || 'Could not polish post.');
        }
      } else {
        showTransientChannelNotice(data.error || 'Could not polish post.');
      }
    } catch {
      showTransientChannelNotice('Network error while contacting Final Journalist AI.');
    } finally {
      setPolishingPostIds((prev) => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
    }
  }

  async function handleJournalistPolishComposer(
    currentDraft: ComposerSessionDraft,
    publishNow = false
  ): Promise<{
    ok: boolean;
    polishedText?: string;
    archetype?: string;
    editSummary?: string;
    published?: boolean;
    error?: string;
  }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    const amharic = currentDraft.amharicText.trim();
    const source = currentDraft.sourceText.trim();
    if (!amharic && !source) {
      return { ok: false, error: 'Enter post text first.' };
    }
    const targetChannel =
      publisherConfigRef.current.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;

    try {
      const response = await fetch('/api/ai/journalist-polish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          amharicText: amharic,
          sourceText: source,
          targetChannel,
          watermarkHandle: targetChannel,
          mediaItems: currentDraft.mediaItems,
          draftId: currentDraft.editingDraftId ?? undefined,
          publishNow,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        polishedText?: string;
        archetype?: string;
        editSummary?: string;
        published?: boolean;
        messageId?: number | null;
        chatId?: string;
        publishedAt?: number;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      handleGeminiStatusUpdate(data.aiWarning);

      if (data.polishedText) {
        onChangeComposerAfterPolish(data.polishedText, currentDraft);
      }

      if (publishNow && data.published) {
        const sentAt = data.publishedAt ?? Date.now();
        const resolvedChatId = data.chatId || targetChannel;
        setPublisherConfig((prev) => ({
          ...prev,
          targetChannel: resolvedChatId,
          channelVerified: true,
          botIsAdmin: true,
          lastPublishedAt: sentAt,
        }));
        const linkedDraft = currentDraft.editingDraftId
          ? draftsRef.current.find((d) => d.id === currentDraft.editingDraftId)
          : undefined;
        if (linkedDraft?.sourcePostId) {
          lastLocalMutationAtRef.current = sentAt;
          const cleaned = removePublishedPostFromFeed({
            posts: postsRef.current,
            pendingPosts: pendingPostsRef.current,
            deletedPostIds: deletedPostIdsRef.current,
            postIds: [linkedDraft.sourcePostId],
          });
          postsRef.current = cleaned.posts;
          pendingPostsRef.current = cleaned.pendingPosts;
          deletedPostIdsRef.current = cleaned.deletedPostIds;
          setPosts(cleaned.posts);
          setPendingNewPosts(cleaned.pendingPosts);
          setDeletedPostIds(cleaned.deletedPostIds);
        }
        if (currentDraft.editingDraftId) {
          lastLocalMutationAtRef.current = sentAt;
          const nextDrafts = draftsRef.current.map((d) =>
            d.id === currentDraft.editingDraftId
              ? {
                  ...d,
                  amharicText: data.polishedText ?? d.amharicText,
                  status: 'published' as const,
                  publishedAt: sentAt,
                  scheduledFor: null,
                  queueOrder: undefined,
                  pacingReason: undefined,
                  telegramMessageId: data.messageId ?? null,
                }
              : d
          );
          draftsRef.current = nextDrafts;
          setDrafts(nextDrafts);
        }
        setComposerDraft(EMPTY_COMPOSER_DRAFT);
        setComposeOpen(false);
        showTransientChannelNotice(`Polished & posted to ${resolvedChatId}.`);
        return {
          ok: true,
          polishedText: data.polishedText,
          archetype: data.archetype,
          editSummary: data.editSummary,
          published: true,
        };
      }

      if (!response.ok || !data.ok || !data.polishedText) {
        return {
          ok: false,
          polishedText: data.polishedText,
          error: data.error || 'Final Journalist AI could not polish draft.',
        };
      }

      return {
        ok: true,
        polishedText: data.polishedText,
        archetype: data.archetype,
        editSummary: data.editSummary,
        published: false,
      };
    } catch {
      return { ok: false, error: 'Network error contacting Final Journalist AI.' };
    }
  }

  function onChangeComposerAfterPolish(
    polishedText: string,
    _draftSnapshot: ComposerSessionDraft
  ) {
    setComposerDraft((prev) => ({
      ...prev,
      amharicText: polishedText,
      stage: 'review',
    }));
  }

  async function handlePolishSavedDraft(
    draftId: string
  ): Promise<{ ok: boolean; editSummary?: string; error?: string }> {
    if (!canWrite || !inviteSession?.code) {
      return { ok: false, error: 'Read-only permission active.' };
    }
    const target = draftsRef.current.find((d) => d.id === draftId);
    if (!target) return { ok: false, error: 'Draft not found.' };
    const amharic = target.amharicText.trim();
    const source = target.sourceText.trim();
    if (!amharic && !source) {
      return { ok: false, error: 'Draft has no text to polish.' };
    }
    const targetChannel =
      publisherConfigRef.current.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;
    try {
      const response = await fetch('/api/ai/journalist-polish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({
          amharicText: amharic,
          sourceText: source,
          targetChannel,
          watermarkHandle: targetChannel,
          mediaItems: target.mediaItems,
          draftId: target.id,
          publishNow: false,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        polishedText?: string;
        editSummary?: string;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      handleGeminiStatusUpdate(data.aiWarning);
      if (!response.ok || !data.ok || !data.polishedText) {
        return { ok: false, error: data.error || 'Could not polish draft.' };
      }
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === draftId
            ? { ...d, amharicText: data.polishedText!, updatedAt: Date.now() }
            : d
        )
      );
      return { ok: true, editSummary: data.editSummary };
    } catch {
      return { ok: false, error: 'Network error while polishing draft.' };
    }
  }

  function handleToggleChannel(channelId: string) {
    if (!canWrite) return;
    lastLocalMutationAtRef.current = Date.now();
    const toggled = channelsRef.current.find((ch) => ch.id === channelId);
    const nextChannels = channelsRef.current.map((ch) =>
      ch.id === channelId ? { ...ch, active: !ch.active } : ch
    );
    channelsRef.current = nextChannels;
    setChannels(nextChannels);
    if (toggled && !toggled.active && !operationsPausedRef.current) {
      const clean = toggled.handle.replace(/^@+/, '').trim().toLowerCase();
      if (clean) {
        void intakeChannelsToQueue([clean], { drain: true }).catch(() => {});
      }
    }
  }

  function handleUnfollowChannel(channelId: string) {
    if (!canWrite) return;
    lastLocalMutationAtRef.current = Date.now();
    const nextChannels = unfollowChannel(channelsRef.current, channelId);
    channelsRef.current = nextChannels;
    setChannels(nextChannels);

    const remainingPosts = postsRef.current.filter((p) => p.channelId !== channelId);
    const remainingPending = pendingPostsRef.current.filter((p) => p.channelId !== channelId);
    postsRef.current = remainingPosts;
    pendingPostsRef.current = remainingPending;
    setPosts(remainingPosts);
    setPendingNewPosts(remainingPending);

    if (selectedChannelId === channelId) {
      setSelectedChannelId(null);
    }
  }

  function handleAddChannel(nextChannel: {
    id: string;
    name: string;
    handle: string;
    verified?: boolean;
    addedAt?: number;
    baselineMessageId?: number | null;
  }): { added: boolean; error?: string } {
    if (!canWrite) {
      return { added: false, error: 'Read-only permission active.' };
    }
    const outcome = addTelegramChannel(channelsRef.current, nextChannel);
    if (outcome.added) {
      lastLocalMutationAtRef.current = Date.now();
      channelsRef.current = outcome.channels;
      setChannels(outcome.channels);
      if (!operationsPausedRef.current) {
        const clean = nextChannel.handle.replace(/^@+/, '').trim().toLowerCase();
        if (clean) {
          void intakeChannelsToQueue([clean], { drain: true }).catch(() => {});
        }
      }
    }
    return { added: outcome.added, error: outcome.error };
  }

  async function handleRefreshOwner(): Promise<{ ok: boolean; error?: string }> {
    try {
      const response = await fetch('/api/telegram/owner');
      const data = (await response.json()) as {
        connected?: boolean;
        owner?: TelegramUserProfile | null;
      };
      if (!response.ok || !data.connected || !data.owner) {
        return { ok: false, error: 'Could not refresh authenticated Telegram profile.' };
      }
      setOwnerProfile({ ...data.owner, lastSeen: 'online' });
      setLastSyncedAt(new Date().toISOString());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while refreshing Telegram profile.' };
    }
  }

  async function handleVerifyInvitationCode(
    rawCode: string
  ): Promise<{ ok: boolean; error?: string }> {
    const localResult = verifyLocalInvitationCode(rawCode, admins);
    if (localResult.ok) {
      const nextSession: InviteSession =
        localResult.role === 'owner'
          ? { role: 'owner', code: localResult.code, unlockedAt: Date.now() }
          : {
              role: 'admin',
              code: localResult.code,
              unlockedAt: Date.now(),
              adminId: localResult.admin.id,
              adminProfile: localResult.admin,
            };
      try {
        localStorage.setItem(STORAGE_KEY_INVITE_SESSION, JSON.stringify(nextSession));
      } catch {
        // Ignore storage quota errors
      }
      setInviteSession(nextSession);
      return { ok: true };
    }

    try {
      const res = await fetch('/api/invites/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: rawCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        role?: 'owner' | 'admin';
        admin?: TelegramUserProfile;
        error?: string;
      };
      if (res.ok && data.ok && data.role) {
        const nextSession: InviteSession =
          data.role === 'owner'
            ? { role: 'owner', code: OWNER_INVITATION_CODE, unlockedAt: Date.now() }
            : {
                role: 'admin',
                code: rawCode.trim().toUpperCase(),
                unlockedAt: Date.now(),
                adminId: data.admin?.id,
                adminProfile: data.admin,
              };
        try {
          localStorage.setItem(STORAGE_KEY_INVITE_SESSION, JSON.stringify(nextSession));
        } catch {
          // Ignore storage quota errors
        }
        setInviteSession(nextSession);
        return { ok: true };
      }
      return { ok: false, error: data.error || localResult.error };
    } catch {
      return { ok: false, error: localResult.error };
    }
  }

  async function handleSignOut(): Promise<void> {
    try {
      localStorage.removeItem(STORAGE_KEY_INVITE_SESSION);
    } catch {
      // Ignore storage error
    }
    setInviteSession(null);
    setSelectedAdminId(null);
    setActiveTab('feed');
  }

  async function handleWipeTelegramSession(): Promise<void> {
    if (!isOwnerSession || !inviteSession?.code) return;
    try {
      await fetch('/api/telegram/auth/wipe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        body: JSON.stringify({ ownerCode: inviteSession.code }),
      });
    } finally {
      await fetchSessionStatus(false);
    }
  }

  async function handleCopySessionString(): Promise<{
    ok: boolean;
    sessionString?: string | null;
    error?: string;
  }> {
    if (!isOwnerSession || !inviteSession?.code) {
      return { ok: false, error: 'Only the workspace owner can export the session string.' };
    }
    try {
      const res = await fetch('/api/telegram/auth/session-export', {
        cache: 'no-store',
        headers: { 'x-invite-code': inviteSession.code },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sessionString?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.sessionString) {
        return {
          ok: false,
          error: data.error || 'No active shared Telegram session is saved right now.',
        };
      }
      return { ok: true, sessionString: data.sessionString };
    } catch {
      return { ok: false, error: 'Network error while exporting Telegram session string.' };
    }
  }

  async function handleAddAdminByUsername(
    usernameInput: string
  ): Promise<{ added: boolean; error?: string }> {
    if (!isOwnerSession) {
      return { added: false, error: 'Only the owner can add admins.' };
    }

    try {
      const response = await fetch('/api/telegram/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: usernameInput }),
      });
      const data = (await response.json()) as {
        valid?: boolean;
        id?: string;
        name?: string;
        username?: string;
        bio?: string;
        avatarUrl?: string | null;
        lastSeen?: string;
        verified?: boolean;
        fetchedFromTelegram?: boolean;
        error?: string;
      };
      if (!response.ok || !data.valid || !data.username || !data.name) {
        return { added: false, error: data.error || 'Could not verify Telegram username.' };
      }
      const outcome = addAdminProfile(
        admins,
        {
          id: data.id,
          name: data.name,
          username: data.username,
          bio: data.bio,
          avatarUrl: data.avatarUrl,
          lastSeen: data.lastSeen,
          verified: data.verified,
          groupsInCommon: Math.max(1, Math.min(channels.length, 3)),
          fetchedFromTelegram: data.fetchedFromTelegram,
        },
        ownerProfile.username,
        inviteSession?.role ?? 'admin'
      );
      if (outcome.added && outcome.addedAdmin) {
        setAdmins(outcome.admins);
        void fetch('/api/invites/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerCode: OWNER_INVITATION_CODE, admin: outcome.addedAdmin }),
        }).catch(() => {});
      }
      return { added: outcome.added, error: outcome.error };
    } catch {
      return { added: false, error: 'Network error while loading Telegram details.' };
    }
  }

  async function handleRefreshAdmin(admin: TelegramUserProfile) {
    try {
      const response = await fetch('/api/telegram/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: admin.username }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        valid?: boolean;
        name?: string;
        bio?: string;
        avatarUrl?: string | null;
        verified?: boolean;
        lastSeen?: string;
        fetchedFromTelegram?: boolean;
      };
      if (data.valid) {
        setAdmins((prev) =>
          updateAdminProfile(prev, {
            id: admin.id,
            name: data.name || admin.name,
            bio: data.bio || admin.bio,
            avatarUrl: data.avatarUrl ?? admin.avatarUrl,
            verified: Boolean(data.verified || admin.verified),
            lastSeen: data.lastSeen || admin.lastSeen,
            fetchedFromTelegram: Boolean(data.fetchedFromTelegram),
          })
        );
      }
    } catch {
      // Ignore refresh error when offline
    }
  }

  function handleToggleAdminMute(adminId: string) {
    if (!isOwnerSession) return;
    setAdmins((prev) => toggleAdminMute(prev, adminId, inviteSession?.role ?? 'admin'));
  }

  function handleRemoveAdmin(adminId: string) {
    if (!isOwnerSession) return;
    setAdmins((prev) => removeAdminProfile(prev, adminId, inviteSession?.role ?? 'admin'));
    if (selectedAdminId === adminId) {
      setSelectedAdminId(null);
    }
  }

  function handleSendDirectMessage(
    adminId: string,
    params: { text: string; replyTo?: DirectMessageReply; mediaUrl?: string }
  ) {
    if (!canWrite) return;
    setMessagesByAdmin((prev) =>
      appendDirectMessage(prev, {
        adminId,
        sender: isOwnerSession ? 'owner' : 'admin',
        text: params.text,
        replyTo: params.replyTo,
        mediaUrl: params.mediaUrl,
      })
    );
  }

  function handleToggleDirectReaction(adminId: string, messageId: string, emoji: string) {
    if (!canWrite) return;
    setMessagesByAdmin((prev) =>
      toggleDirectMessageReaction(prev, adminId, messageId, emoji)
    );
  }

  function handlePinDirectMessage(adminId: string, msg: DirectMessage | null) {
    if (!canWrite) return;
    const adminName = admins.find((a) => a.id === adminId)?.name ?? 'Admin';
    setPinnedByAdmin((prev) => ({
      ...prev,
      [adminId]: msg
        ? {
            id: msg.id,
            senderName: msg.sender === 'owner' ? ownerProfile.name : adminName,
            text: msg.text || 'Photo',
          }
        : null,
    }));
  }

  function handleUpdateGroup(patch: Partial<AdminGroupConfig>) {
    if (!canWrite) return;
    setAdminGroup((prev) => updateGroupConfig(prev, patch));
  }

  function handleSendGroupMessage(params: {
    text: string;
    replyTo?: DirectMessageReply;
    mediaUrl?: string;
  }) {
    if (!canWrite) return;
    setGroupMessages((prev) =>
      appendGroupMessage(prev, {
        sender: currentUserProfile,
        text: params.text,
        replyTo: params.replyTo,
        mediaUrl: params.mediaUrl,
      })
    );
  }

  function handleToggleGroupReaction(messageId: string, emoji: string) {
    if (!canWrite) return;
    setGroupMessages((prev) => toggleGroupMessageReaction(prev, messageId, emoji));
  }

  function handlePinGroupMessage(msg: GroupMessage | null) {
    if (!canWrite) return;
    setAdminGroup((prev) =>
      updateGroupConfig(prev, {
        pinnedMessage: msg
          ? {
              id: msg.id,
              senderName: msg.senderName,
              text: msg.text || 'Photo',
            }
          : null,
      })
    );
  }

  useEffect(() => {
    return () => {
      for (const id of quickPollTimersRef.current) {
        window.clearTimeout(id);
      }
      quickPollTimersRef.current = [];
    };
  }, []);

  const handleToggleOperationsPause = useCallback(async () => {
    if (!inviteSession?.code || pauseTogglePending) return;
    aiControlEpochRef.current += 1;
    setPauseTogglePending(true);
    try {
      const endpoint = isOperationsPaused ? '/api/ai/resume' : '/api/ai/pause';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-invite-code': inviteSession.code,
        },
        cache: 'no-store',
      });
      const data = (await response.json()) as {
        ok?: boolean;
        status?: GeminiWarningStatus;
        error?: string;
      };
      if (data.status) {
        handleGeminiStatusUpdate(data.status);
      }
      if (response.ok && data.ok) {
        showTransientChannelNotice(
          data.status?.paused
            ? 'Operations paused — translations and polling stopped'
            : 'Operations resumed — listening for new posts'
        );
      } else {
        showTransientChannelNotice(data.error || 'Could not update operations state.');
      }
    } catch {
      showTransientChannelNotice('Network error updating pause state.');
    } finally {
      setPauseTogglePending(false);
    }
  }, [
    inviteSession?.code,
    pauseTogglePending,
    isOperationsPaused,
    handleGeminiStatusUpdate,
    showTransientChannelNotice,
  ]);

  const handleRemoveQueuedItem = useCallback(
    async (postId: string) => {
      if (!canWrite || !inviteSession?.code) return;
      lastLocalMutationAtRef.current = Date.now();
      const optimisticQueue = removeQueuedRawPost(rawQueueRef.current, postId);
      const nextDeleted = Array.from(new Set([...deletedPostIdsRef.current, postId])).slice(-300);
      rawQueueRef.current = optimisticQueue;
      deletedPostIdsRef.current = nextDeleted;
      setRawQueue(optimisticQueue);
      setDeletedPostIds(nextDeleted);
      try {
        const res = await fetch('/api/telegram/queue/remove', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-invite-code': inviteSession.code,
          },
          body: JSON.stringify({ postId }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            rawQueue?: QueuedRawPost[];
            deletedPostIds?: string[];
          };
          if (Array.isArray(data.deletedPostIds)) {
            deletedPostIdsRef.current = data.deletedPostIds;
            setDeletedPostIds(data.deletedPostIds);
          }
          syncRawQueueFromServer(data.rawQueue);
        }
      } catch {
        // Keep optimistic removal locally
      }
      showTransientChannelNotice('Removed raw post from Queue');
    },
    [inviteSession?.code, syncRawQueueFromServer, showTransientChannelNotice]
  );

  const handleManualRefresh = useCallback(async () => {
    if (isRefreshing) return;
    if (operationsPausedRef.current) {
      showTransientChannelNotice(
        'Operations paused — resume first to fetch and translate new posts.'
      );
      return;
    }
    setIsRefreshing(true);

    for (const id of quickPollTimersRef.current) {
      window.clearTimeout(id);
    }
    quickPollTimersRef.current = [];

    const targets = getPollTargetUsernames(channelsRef.current);
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), 40_000)
      : null;

    let handledViaRefreshEndpoint = false;
    let addedTotal = 0;
    let availableCount = 0;
    let unavailableCount = 0;
    let pausedDuringRefresh = false;

    try {
      const data = await intakeChannelsToQueue(targets, {
        drain: false,
        signal: controller?.signal,
      });
      if (data) {
        handledViaRefreshEndpoint = true;
        if (data.paused || data.aiWarning?.paused) {
          pausedDuringRefresh = true;
        }
        if (Array.isArray(data.results)) {
          for (const item of data.results) {
            if (item.available) availableCount += 1;
            else unavailableCount += 1;
          }
        }
        setTelegramStatus((prev) => ({
          ...prev,
          connected: Boolean(data.connected),
          apiIdConfigured:
            typeof data.apiConfigured === 'boolean' ? data.apiConfigured : prev.apiIdConfigured,
          sessionConfigured:
            typeof data.sessionConfigured === 'boolean'
              ? data.sessionConfigured
              : prev.sessionConfigured,
        }));
        if (data.connected) {
          setAuthError(null);
          setDismissedTelegramBanner(false);
        } else if (data.error) {
          setAuthError(data.error);
        } else {
          void fetchSessionStatus(false);
        }
        if (!pausedDuringRefresh && !operationsPausedRef.current) {
          const drained = await drainRawQueue({ maxItems: 10 });
          addedTotal += drained.acceptedCount;
          if (drained.paused) pausedDuringRefresh = true;
        }
      }
    } catch {
      // Fall back to regular single-channel polls below if needed
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }

    if (!handledViaRefreshEndpoint && targets.length > 0 && !operationsPausedRef.current) {
      const fallbackOutcomes = await Promise.all(
        targets.map((target) => pollTelegramChannel(target, { refresh: true }))
      );
      lastPollAtRef.current = Date.now();
      for (const outcome of fallbackOutcomes) {
        if (!outcome) continue;
        if (outcome.available) availableCount += 1;
        else unavailableCount += 1;
        addedTotal += outcome.addedCount;
      }
      setLastSyncedAt(new Date().toISOString());
    }

    if (targets.length === 0 && rawQueueRef.current.length === 0) {
      showTransientChannelNotice('Add a Telegram channel first to listen for posts.');
    } else if (pausedDuringRefresh || operationsPausedRef.current) {
      showTransientChannelNotice(
        'Operations auto-paused because Gemini keys reached rate limit (429).'
      );
    } else if (addedTotal > 0) {
      showTransientChannelNotice(
        addedTotal === 1 ? 'Processed 1 new post to Feed' : `Processed ${addedTotal} new posts to Feed`
      );
    } else if (unavailableCount > 0 && availableCount === 0) {
      showTransientChannelNotice(
        telegramStatus.connected
          ? 'Could not reach target channel(s).'
          : 'Target unavailable via public preview. Connect MTProto in Profile if private.'
      );
    } else if (rawQueueRef.current.length > 0) {
      showTransientChannelNotice(`${rawQueueRef.current.length} raw post(s) in Queue`);
    } else {
      showTransientChannelNotice(
        targets.length === 1
          ? 'Channel checked · listening for new posts'
          : `${targets.length} channels checked · listening for new posts`
      );
    }

    setIsRefreshing(false);
  }, [
    isRefreshing,
    telegramStatus.connected,
    intakeChannelsToQueue,
    drainRawQueue,
    pollTelegramChannel,
    fetchSessionStatus,
    showTransientChannelNotice,
  ]);

  function handleScrollTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleRevealNewMessages() {
    const flushed = flushPendingPosts(postsRef.current, pendingPostsRef.current);
    postsRef.current = flushed.posts;
    pendingPostsRef.current = [];
    setPosts(flushed.posts);
    setPendingNewPosts([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleSelectTab(nextTab: NavTab) {
    setActiveTab(nextTab);
    if (nextTab !== 'profile') {
      setSelectedAdminId(null);
    }
    window.scrollTo({ top: 0 });
  }

  const currentUserProfile: TelegramUserProfile = useMemo(() => {
    if (inviteSession?.role === 'admin') {
      const matched =
        admins.find((a) => a.id === inviteSession.adminId) ?? inviteSession.adminProfile;
      if (matched) {
        return { ...matched, role: 'admin', lastSeen: 'online' };
      }
      return {
        ...EMPTY_OWNER_PROFILE,
        id: inviteSession.adminId || 'admin-session',
        name: 'Admin',
        role: 'admin',
      };
    }
    return ownerProfile;
  }, [inviteSession, admins, ownerProfile]);

  const isReadOnly = isAdminMutedReadOnly(inviteSession?.role, currentUserProfile.muted);
  const canWrite = canWriteWorkspace(inviteSession?.role, currentUserProfile.muted);

  useEffect(() => {
    if (isReadOnly && composeOpen) {
      setComposeOpen(false);
    }
  }, [isReadOnly, composeOpen]);

  const handleSendDraftNowRef = useRef(handleSendDraftNow);
  handleSendDraftNowRef.current = handleSendDraftNow;

  // Background due-scheduled-draft dispatcher while active editor session is open
  useEffect(() => {
    if (!canAccessApp || !canWrite || !publisherConfig.targetChannel.trim()) return;

    async function checkDueDrafts() {
      const due = getDueScheduledDrafts(draftsRef.current, Date.now());
      if (due.length === 0) return;
      const nextDraft = due[0];
      if (inFlightScheduledDraftsRef.current.has(nextDraft.id)) return;
      inFlightScheduledDraftsRef.current.add(nextDraft.id);
      try {
        const res = await handleSendDraftNowRef.current(nextDraft.id);
        if (res.ok) {
          showTransientChannelNotice(
            `Scheduled draft #${nextDraft.queueOrder ?? 1} posted to ${publisherConfigRef.current.targetChannel}.`
          );
        }
      } finally {
        inFlightScheduledDraftsRef.current.delete(nextDraft.id);
      }
    }

    const timer = window.setInterval(() => {
      void checkDueDrafts();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [canAccessApp, canWrite, publisherConfig.targetChannel]);

  const activeChannelCount = channels.filter((c) => c.active).length;

  if (sessionChecking) {
    return (
      <div
        data-testid="auth-checking-screen"
        className="min-h-screen bg-white text-neutral-950 dark:bg-black dark:text-neutral-50 flex items-center justify-center transition-colors"
      >
        <BrandMark className="w-16 h-16 sm:w-20 sm:h-20 animate-pulse" />
      </div>
    );
  }

  if (!inviteSession) {
    return (
      <InvitationGate
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((prev) => !prev)}
        onVerifyCode={handleVerifyInvitationCode}
      />
    );
  }

  return (
    <div className="min-h-screen bg-white text-neutral-950 dark:bg-black dark:text-neutral-50 transition-colors">
      <div className="min-h-screen w-full flex">
        {/* Left Navigation Rail (Icon-Only Desktop) */}
        <DesktopNavRail
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          onOpenCompose={() => {
            if (canWrite) setComposeOpen(true);
          }}
          queueCount={rawQueue.length}
          draftCount={drafts.length}
          channelCount={activeChannelCount}
          adminCount={admins.length}
          ownerProfile={currentUserProfile}
          readOnly={isReadOnly}
        />

        {/* Central Focus Column */}
        <main
          className={`flex-1 min-w-0 min-h-screen ${
            activeTab === 'profile' && selectedAdminId ? '' : 'pb-24 md:pb-12'
          }`}
        >
          <div ref={feedTopRef} />

          <TopBar
            activeTab={activeTab}
            darkMode={darkMode}
            onToggleTheme={() => setDarkMode((prev) => !prev)}
            onScrollTop={handleScrollTop}
            exploreActive={activeTab === 'explore'}
            onOpenExplore={() => handleSelectTab('explore')}
            refreshing={isRefreshing}
            onRefresh={() => void handleManualRefresh()}
            operationsPaused={isOperationsPaused}
            pauseTogglePending={pauseTogglePending}
            canControlOperations={canWrite}
            onTogglePauseOperations={() => void handleToggleOperationsPause()}
          />

          {/* Owner-only Red Warning Banner when ALL configured Gemini API keys failed */}
          {isOwnerSession &&
            geminiWarning?.allKeysFailed &&
            (!dismissedGeminiWarningAt ||
              (geminiWarning.failedAt ?? 0) > dismissedGeminiWarningAt) && (
              <div
                role="alert"
                data-testid="owner-gemini-red-warning"
                className="px-4 sm:px-6 py-3 bg-red-600/12 dark:bg-red-950/80 border-b border-red-500/45 text-red-800 dark:text-red-100 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 text-xs">
                    <p className="font-semibold text-red-900 dark:text-red-100">
                      Gemini API Warning — All keys failed
                      {geminiWarning.lastErrorCode ? ` (${geminiWarning.lastErrorCode})` : ''}
                      {geminiWarning.paused ? ' · Operations Auto-Paused' : ''}
                    </p>
                    <p className="mt-0.5 text-red-800/90 dark:text-red-200/90 leading-relaxed">
                      {geminiWarning.message ||
                        'Every configured Gemini API key hit 429 rate limit or failed. Update keys in Settings > Secrets.'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {geminiWarning.paused && canWrite && (
                    <button
                      type="button"
                      disabled={pauseTogglePending}
                      data-testid="banner-resume-operations-btn"
                      onClick={() => void handleToggleOperationsPause()}
                      className="h-7 px-2.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1 disabled:opacity-50"
                    >
                      <Play className="w-3 h-3" />
                      <span>Resume</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void fetchOwnerAiStatus()}
                    className="h-7 px-2.5 rounded-full border border-red-500/50 hover:bg-red-500/15 text-red-800 dark:text-red-100 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    Recheck
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss Gemini warning"
                    onClick={() =>
                      setDismissedGeminiWarningAt(geminiWarning.failedAt ?? Date.now())
                    }
                    className="w-7 h-7 rounded-full flex items-center justify-center text-red-700 dark:text-red-300 hover:bg-red-500/15 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

          {/* Monochrome Paused Operations Banner (manual pause or non-owner auto-pause notice) */}
          {isOperationsPaused &&
            !(isOwnerSession && geminiWarning?.allKeysFailed && (!dismissedGeminiWarningAt || (geminiWarning.failedAt ?? 0) > dismissedGeminiWarningAt)) && (
              <div
                role="status"
                data-testid="operations-paused-banner"
                className="px-4 sm:px-6 py-2.5 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100 flex flex-wrap items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <Pause className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400 shrink-0" />
                  <span className="truncate">
                    {geminiWarning?.pauseReason === 'rate_limit'
                      ? 'Operations auto-paused (Gemini 429 / quota limit reached). Polling and translations stopped.'
                      : 'Operations paused — background channel listening and Gemini translations are stopped.'}
                  </span>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    disabled={pauseTogglePending}
                    data-testid="paused-banner-resume-btn"
                    onClick={() => void handleToggleOperationsPause()}
                    className="h-7 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer flex items-center gap-1 disabled:opacity-50 shrink-0"
                  >
                    <Play className="w-3 h-3" />
                    <span>Resume</span>
                  </button>
                )}
              </div>
            )}

          {/* Owner-only non-blocking Telegram MTProto connection notice (admins never see this) */}
          {shouldShowTelegramSessionNotice({
            role: inviteSession.role,
            telegramConnected: telegramStatus.connected,
          }) &&
            !dismissedTelegramBanner && (
              <div
                role="status"
                data-testid="owner-telegram-session-banner"
                className="px-4 sm:px-6 py-2.5 bg-neutral-100/90 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-200 flex flex-wrap items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <AlertTriangle className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400 shrink-0" />
                  <span className="truncate">
                    {authError ||
                      'Telegram MTProto is offline. Public channel previews and Bot publishing continue working.'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {telegramStatus.apiIdConfigured && (
                    <button
                      type="button"
                      data-testid="open-telegram-connect-modal-btn"
                      onClick={() => setTelegramModalOpen(true)}
                      className="h-7 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      {telegramStatus.sessionConfigured ? 'Reconnect Telegram' : 'Connect Telegram'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={retryingEnvSession}
                    onClick={() => {
                      if (retryingEnvSession) return;
                      setRetryingEnvSession(true);
                      void fetchSessionStatus(false).finally(() => {
                        setRetryingEnvSession(false);
                      });
                    }}
                    className="h-7 px-2.5 rounded-full border border-neutral-300 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-200/70 dark:hover:bg-neutral-900 transition-colors cursor-pointer disabled:opacity-45"
                  >
                    {retryingEnvSession ? 'Checking...' : 'Recheck'}
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss Telegram session notice"
                    onClick={() => setDismissedTelegramBanner(true)}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-neutral-900 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

          {/* Main Tab Content */}
          {activeTab === 'profile' ? (
            <ProfileView
              owner={currentUserProfile}
              workspaceOwner={ownerProfile}
              isOwner={isOwnerSession}
              readOnly={isReadOnly}
              admins={admins}
              agiState={agiState}
              publisherConfig={publisherConfig}
              messagesByAdmin={messagesByAdmin}
              pinnedByAdmin={pinnedByAdmin}
              adminGroup={adminGroup}
              groupMessages={groupMessages}
              selectedAdminId={selectedAdminId}
              telegramStatus={telegramStatus}
              lastSyncedAt={lastSyncedAt}
              lastMonitoredEventAt={lastMonitoredEventAt}
              channelsCount={channels.length}
              publishedCount={posts.length}
              geminiWarning={isOwnerSession ? geminiWarning : null}
              onSelectAdmin={setSelectedAdminId}
              onRefreshOwner={handleRefreshOwner}
              onSignOut={handleSignOut}
              onWipeTelegramSession={isOwnerSession ? handleWipeTelegramSession : undefined}
              onCopySessionString={isOwnerSession ? handleCopySessionString : undefined}
              onOpenTelegramConnect={
                isOwnerSession ? () => setTelegramModalOpen(true) : undefined
              }
              onAddAdminByUsername={handleAddAdminByUsername}
              onRefreshAdmin={handleRefreshAdmin}
              onToggleAdminMute={handleToggleAdminMute}
              onRemoveAdmin={handleRemoveAdmin}
              onSendMessage={handleSendDirectMessage}
              onToggleDirectReaction={handleToggleDirectReaction}
              onPinDirectMessage={handlePinDirectMessage}
              onUpdateGroup={handleUpdateGroup}
              onSendGroupMessage={handleSendGroupMessage}
              onToggleGroupReaction={handleToggleGroupReaction}
              onPinGroupMessage={handlePinGroupMessage}
            />
          ) : activeTab === 'sources' ? (
            <ChannelsView
              channels={channelsWithCounts}
              telegramStatus={telegramStatus}
              publisherConfig={publisherConfig}
              botStatus={botStatus}
              operationsPaused={isOperationsPaused}
              pauseReason={geminiWarning?.pauseReason ?? null}
              pauseTogglePending={pauseTogglePending}
              readOnly={isReadOnly}
              onToggleOperationsPause={canWrite ? () => void handleToggleOperationsPause() : undefined}
              onToggleChannel={handleToggleChannel}
              onUnfollowChannel={handleUnfollowChannel}
              onAddChannel={handleAddChannel}
              onFilterByChannel={(channelId) => {
                setSelectedChannelId(channelId);
                handleSelectTab('feed');
              }}
              onVerifyTargetChannel={handleVerifyTargetChannel}
              onToggleAutonomousPost={handleToggleAutonomousPost}
            />
          ) : activeTab === 'queue' ? (
            <QueueView
              items={rawQueue}
              processingPostId={processingQueuePostId}
              drainingAll={drainingRawQueue}
              operationsPaused={isOperationsPaused}
              readOnly={isReadOnly}
              onProcessItem={(postId) => {
                void drainRawQueue({ targetPostId: postId });
              }}
              onProcessAll={() => {
                void drainRawQueue({ maxItems: 50 });
              }}
              onRemoveItem={(postId) => {
                void handleRemoveQueuedItem(postId);
              }}
            />
          ) : activeTab === 'drafts' ? (
            <DraftsView
              drafts={drafts}
              publisherConfig={publisherConfig}
              averageViews={averageViews}
              agiState={agiState}
              agiRunning={agiRunning}
              readOnly={isReadOnly}
              onOpenDraft={handleOpenSavedDraft}
              onDeleteDraft={handleDeleteDraft}
              onNewDraft={handleStartNewDraft}
              onSendDraftNow={handleSendDraftNow}
              onPolishDraft={handlePolishSavedDraft}
              onApplyScheduleInstruction={handleApplyScheduleInstruction}
              onScheduleSingleDraft={handleScheduleSingleDraft}
              onToggleAutonomousPost={handleToggleAutonomousPost}
              onRunAgiCycle={handleRunAgiCycle}
              onUpdateWorkingHours={handleUpdateWorkingHours}
              onOpenChannelSetup={() => handleSelectTab('sources')}
              onClearPublishedDrafts={handleClearPublishedDrafts}
            />
          ) : activeTab === 'explore' ? (
            <ExploreView
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              exploreFilter={exploreFilter}
              onChangeFilter={setExploreFilter}
              counts={exploreCounts}
              posts={visiblePosts}
              channels={channelsWithCounts}
              selectedChannelId={selectedChannelId}
              sendingPostIds={sendingPostIds}
              polishingPostIds={polishingPostIds}
              targetChannelLabel={publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL}
              readOnly={isReadOnly}
              onSelectChannel={setSelectedChannelId}
              onVote={handleVote}
              onOpenComments={setCommentPostId}
              onToggleBookmark={handleToggleBookmark}
              onMarkViewed={handleMarkViewed}
              onReactPost={handleReactPost}
              onCopyPost={handleCopyPost}
              onDeletePost={handleDeletePost}
              onSendPostToDraft={handleSendPostToDraft}
              onSendPostToChannel={(post) => void handleSendPostToChannel(post)}
              onPolishPost={(post) => void handlePolishPost(post, { publishNow: false })}
              onPolishAndSendPost={(post) => void handlePolishPost(post, { publishNow: true })}
            />
          ) : (
            <>
              {/* Scrolled-down ArrowUp + New Message Count Pill */}
              {pendingNewPosts.length > 0 && (
                <div className="sticky top-[53px] z-30 h-0 overflow-visible flex justify-center pointer-events-none">
                  <button
                    type="button"
                    onClick={handleRevealNewMessages}
                    data-testid="new-messages-banner"
                    aria-label={`${pendingNewPosts.length} new ${
                      pendingNewPosts.length === 1 ? 'message' : 'messages'
                    }, scroll to top`}
                    className="mt-3 pointer-events-auto h-9 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black shadow-lg border border-neutral-800 dark:border-neutral-200 text-xs font-semibold flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" strokeWidth={2.25} />
                    <span>
                      {pendingNewPosts.length}{' '}
                      {pendingNewPosts.length === 1 ? 'new message' : 'new messages'}
                    </span>
                  </button>
                </div>
              )}

              {/* X-Style Channel Filter Tabs */}
              {channels.length > 0 && (
                <div
                  role="tablist"
                  aria-label="Channel feed filter"
                  className="flex items-center overflow-x-auto border-b border-neutral-200 dark:border-neutral-800/80 px-2 sm:px-4"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedChannelId === null}
                    onClick={() => setSelectedChannelId(null)}
                    className={`relative shrink-0 px-4 h-11 text-sm font-medium transition-colors cursor-pointer ${
                      selectedChannelId === null
                        ? 'text-neutral-950 dark:text-white font-semibold'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <span>All</span>
                    {selectedChannelId === null && (
                      <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-neutral-950 dark:bg-white" />
                    )}
                  </button>
                  {channelsWithCounts.map((ch) => {
                    const active = selectedChannelId === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedChannelId(active ? null : ch.id)}
                        className={`relative shrink-0 px-4 h-11 text-sm font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                          active
                            ? 'text-neutral-950 dark:text-white font-semibold'
                            : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                        }`}
                      >
                        <span className="whitespace-nowrap">{ch.name}</span>
                        {active && (
                          <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-neutral-950 dark:bg-white" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Active Channel Filter Strip */}
              {selectedChannel && (
                <div className="px-4 sm:px-6 py-2.5 bg-neutral-50/70 dark:bg-white/[0.02] border-b border-neutral-200 dark:border-neutral-800/80 flex items-center justify-between text-xs">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Filtered by{' '}
                    <strong className="text-neutral-950 dark:text-white">
                      {selectedChannel.name}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedChannelId(null)}
                    className="text-neutral-500 hover:text-neutral-950 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                </div>
              )}

              {/* Feed Posts */}
              {visiblePosts.length === 0 ? (
                <div
                  data-testid="feed-empty-state"
                  className="px-6 py-24 sm:py-32 flex flex-col items-center justify-center text-center"
                >
                  <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 mb-4">
                    <Layers className="w-5 h-5" />
                  </div>
                  <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                    {searchQuery || selectedChannelId
                      ? 'No matching messages'
                      : channels.length === 0
                        ? 'No channels added yet'
                        : 'Waiting for new messages'}
                  </h2>
                  <p className="text-sm text-neutral-500 mt-1.5 max-w-sm leading-relaxed">
                    {searchQuery || selectedChannelId
                      ? 'Adjust your search or channel filter to view messages.'
                      : channels.length === 0
                        ? isReadOnly
                          ? 'Read-only permission active. Waiting for an editor to add Telegram channels.'
                          : 'Add a Telegram channel to listen for new posts and translate them every 20s.'
                        : 'Listening for newly posted messages every 20s. Only translated new posts appear here.'}
                  </p>
                  {searchQuery || selectedChannelId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedChannelId(null);
                      }}
                      className="mt-5 h-10 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      Reset filters
                    </button>
                  ) : channels.length === 0 ? (
                    !isReadOnly && (
                      <button
                        type="button"
                        data-testid="empty-feed-add-channel-btn"
                        onClick={() => handleSelectTab('sources')}
                        className="mt-5 h-10 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                      >
                        Add Telegram channel
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={isRefreshing}
                      data-testid="empty-feed-refresh-btn"
                      onClick={() => void handleManualRefresh()}
                      className="mt-5 h-10 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                    >
                      {isRefreshing ? 'Refreshing...' : 'Refresh channels'}
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  {visiblePosts.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      readOnly={isReadOnly}
                      sendingToChannel={sendingPostIds.has(post.id)}
                      polishingPost={polishingPostIds.has(post.id)}
                      targetChannelLabel={publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL}
                      onVote={handleVote}
                      onOpenComments={setCommentPostId}
                      onToggleBookmark={handleToggleBookmark}
                      onMarkViewed={handleMarkViewed}
                      onReactPost={handleReactPost}
                      onCopyPost={handleCopyPost}
                      onDeletePost={handleDeletePost}
                      onSendPostToDraft={handleSendPostToDraft}
                      onSendPostToChannel={(targetPost) => void handleSendPostToChannel(targetPost)}
                      onPolishPost={(targetPost) =>
                        void handlePolishPost(targetPost, { publishNow: false })
                      }
                      onPolishAndSendPost={(targetPost) =>
                        void handlePolishPost(targetPost, { publishNow: true })
                      }
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Transient Channel Publishing Feedback Toast */}
      {channelToast && (
        <div
          role="status"
          data-testid="channel-publish-toast"
          className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-xs px-4 py-2.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium shadow-lg"
        >
          {channelToast}
        </div>
      )}

      {/* Mobile Floating + Button (hidden on Telegram, Profile, or read-only muted admins) */}
      {!isReadOnly && activeTab !== 'sources' && activeTab !== 'profile' && (
        <button
          type="button"
          onClick={() => setComposeOpen(true)}
          aria-label="Translate new post"
          className="md:hidden fixed right-4 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 w-12 h-12 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black shadow-lg flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
        >
          <Plus className="w-6 h-6" strokeWidth={2.25} />
        </button>
      )}

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        queueCount={rawQueue.length}
        draftCount={drafts.length}
        channelCount={activeChannelCount}
        adminCount={admins.length}
      />

      {/* Instagram-style Comment & AI Adjustment Sheet */}
      <InstagramCommentSheet
        post={activeCommentPost}
        readOnly={isReadOnly}
        onClose={() => setCommentPostId(null)}
        onApplyRevision={handleApplyRevision}
        onAiStatusUpdate={handleGeminiStatusUpdate}
      />

      {/* Big Modern Composer & Pre-Publish Editor Modal */}
      <ComposeModal
        open={composeOpen && canWrite}
        draft={composerDraft}
        targetChannel={publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL}
        autonomousPostEnabled={publisherConfig.autonomousPostEnabled}
        onChangeDraft={setComposerDraft}
        onResetDraft={() => setComposerDraft(EMPTY_COMPOSER_DRAFT)}
        onClose={() => setComposeOpen(false)}
        onSaveDraft={handleSaveDraft}
        onPublishPost={handlePublishPost}
        onSendToChannel={handleSendComposerToChannel}
        onJournalistPolish={handleJournalistPolishComposer}
        onRunAgent={handleRunComposerAgent}
        onAiStatusUpdate={handleGeminiStatusUpdate}
      />

      {/* Owner-only Telegram MTProto Session Setup / Reconnect Modal */}
      {isOwnerSession && telegramModalOpen && (
        <TelegramSessionGate
          role={inviteSession.role}
          inviteCode={inviteSession.code}
          authError={authError}
          apiConfigured={telegramStatus.apiIdConfigured}
          sessionConfigured={telegramStatus.sessionConfigured}
          retrying={retryingEnvSession}
          isModal
          onClose={() => setTelegramModalOpen(false)}
          onRetry={async () => {
            if (retryingEnvSession) return;
            setRetryingEnvSession(true);
            try {
              await fetchSessionStatus(false);
            } finally {
              setRetryingEnvSession(false);
            }
          }}
          onSignOut={handleSignOut}
          onSessionConnected={async () => {
            await fetchSessionStatus(false);
            setTelegramModalOpen(false);
          }}
        />
      )}
    </div>
  );
}
