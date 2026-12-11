import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  AtSign,
  BadgeCheck,
  Bell,
  BellOff,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  Loader2,
  LogOut,
  MessageCircle,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminGroupConfig,
  AgiWorkspaceState,
  DirectMessage,
  DirectMessageReply,
  EnvExportDownloadResponse,
  EnvExportPreviewResponse,
  GeminiWarningStatus,
  GroupMessage,
  PinnedMessageInfo,
  ProfileTab,
  PublisherConfig,
  TelegramUserProfile,
} from '../types';
import {
  AGI_ADMIN_TITLE,
  formatEthiopianLocalClock,
  formatStandard12hTime,
  getEffectiveWorkingHours,
} from '../utils/publishingLogic';
import {
  buildGroupMembersList,
  computeChatStats,
  formatDisplayPhone,
} from '../utils/profileLogic';
import { ProfileAvatar } from './BrandMark';
import { AdminChatView } from './AdminChatView';
import { AdminDetailsModal } from './AdminDetailsModal';
import { GroupChatView } from './GroupChatView';
import { GroupDetailsModal } from './GroupDetailsModal';
import { RuntimeEnvExporter } from './RuntimeEnvExporter';

export const ADMIN_GROUP_CHAT_ID = '__admins_group__';

interface ProfileViewProps {
  owner: TelegramUserProfile;
  workspaceOwner?: TelegramUserProfile;
  isOwner?: boolean;
  readOnly?: boolean;
  admins: TelegramUserProfile[];
  agiState?: AgiWorkspaceState | null;
  publisherConfig?: PublisherConfig;
  messagesByAdmin: Record<string, DirectMessage[]>;
  pinnedByAdmin: Record<string, PinnedMessageInfo | null>;
  adminGroup: AdminGroupConfig;
  groupMessages: GroupMessage[];
  selectedAdminId: string | null;
  telegramStatus: {
    connected: boolean;
    apiIdConfigured: boolean;
    sessionConfigured: boolean;
    storageMode?: 'env' | 'kv' | 'disk' | 'none';
    hasEnvSession?: boolean;
  };
  lastSyncedAt?: string | null;
  lastMonitoredEventAt?: number | null;
  channelsCount: number;
  publishedCount: number;
  geminiWarning?: GeminiWarningStatus | null;
  onSelectAdmin: (adminId: string | null) => void;
  onRefreshOwner: () => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => Promise<void>;
  onWipeTelegramSession?: () => Promise<void>;
  onCopySessionString?: () => Promise<{ ok: boolean; sessionString?: string | null; error?: string }>;
  onOpenTelegramConnect?: () => void;
  onAddAdminByUsername: (usernameInput: string) => Promise<{ added: boolean; error?: string }>;
  onRefreshAdmin: (admin: TelegramUserProfile) => Promise<void>;
  onToggleAdminMute: (adminId: string) => void;
  onRemoveAdmin: (adminId: string) => void;
  onSendMessage: (
    adminId: string,
    params: { text: string; replyTo?: DirectMessageReply; mediaUrl?: string }
  ) => void;
  onToggleDirectReaction: (adminId: string, messageId: string, emoji: string) => void;
  onPinDirectMessage: (adminId: string, msg: DirectMessage | null) => void;
  onUpdateGroup: (patch: Partial<AdminGroupConfig>) => void;
  onSendGroupMessage: (params: {
    text: string;
    replyTo?: DirectMessageReply;
    mediaUrl?: string;
  }) => void;
  onToggleGroupReaction: (messageId: string, emoji: string) => void;
  onPinGroupMessage: (msg: GroupMessage | null) => void;
  onFetchEnvPreview?: (options: {
    includeWasmerDefaults: boolean;
    includeRuntimeTelegramSession: boolean;
    includeCustomEnvKeys: boolean;
  }) => Promise<EnvExportPreviewResponse>;
  onExportEnv?: (options: {
    selectedKeys: string[];
    includeWasmerDefaults: boolean;
    includeRuntimeTelegramSession: boolean;
    includeCustomEnvKeys: boolean;
  }) => Promise<EnvExportDownloadResponse>;
}

export function ProfileView({
  owner,
  workspaceOwner,
  isOwner = true,
  readOnly = false,
  admins,
  agiState,
  publisherConfig,
  messagesByAdmin,
  pinnedByAdmin,
  adminGroup,
  groupMessages,
  selectedAdminId,
  telegramStatus,
  lastSyncedAt,
  lastMonitoredEventAt,
  channelsCount,
  publishedCount,
  geminiWarning,
  onSelectAdmin,
  onRefreshOwner,
  onSignOut,
  onWipeTelegramSession,
  onCopySessionString,
  onOpenTelegramConnect,
  onAddAdminByUsername,
  onRefreshAdmin,
  onToggleAdminMute,
  onRemoveAdmin,
  onSendMessage,
  onToggleDirectReaction,
  onPinDirectMessage,
  onUpdateGroup,
  onSendGroupMessage,
  onToggleGroupReaction,
  onPinGroupMessage,
  onFetchEnvPreview,
  onExportEnv,
}: ProfileViewProps) {
  const [activeProfileTab, setActiveProfileTab] = useState<ProfileTab>('identity');
  const [ownerRefreshing, setOwnerRefreshing] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [wipingSession, setWipingSession] = useState(false);
  const [copyingSessionKey, setCopyingSessionKey] = useState(false);
  const [sessionKeyCopied, setSessionKeyCopied] = useState(false);
  const [ownerCopied, setOwnerCopied] = useState(false);
  const [copiedInviteAdminId, setCopiedInviteAdminId] = useState<string | null>(null);
  const copyTimerRef = React.useRef<number | null>(null);

  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [adminUsernameInput, setAdminUsernameInput] = useState('');
  const [adminFetching, setAdminFetching] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  const [groupDetailsModalOpen, setGroupDetailsModalOpen] = useState(false);
  const [focusChatCounter, setFocusChatCounter] = useState(0);

  const isGroupChatOpen = selectedAdminId === ADMIN_GROUP_CHAT_ID;

  const groupOwner = workspaceOwner ?? owner;

  const groupMembers = useMemo(
    () => buildGroupMembersList(groupOwner, admins),
    [groupOwner, admins]
  );

  const groupStats = useMemo(
    () => computeChatStats(groupMessages, channelsCount),
    [groupMessages, channelsCount]
  );

  const activeAdmin = useMemo(
    () =>
      !isGroupChatOpen ? admins.find((a) => a.id === selectedAdminId) ?? null : null,
    [admins, selectedAdminId, isGroupChatOpen]
  );

  const activeChatMessages = useMemo(
    () => (activeAdmin ? messagesByAdmin[activeAdmin.id] ?? [] : []),
    [activeAdmin, messagesByAdmin]
  );

  const activeChatStats = useMemo(
    () => computeChatStats(activeChatMessages, channelsCount),
    [activeChatMessages, channelsCount]
  );

  async function handleRefreshOwnerClick() {
    if (ownerRefreshing) return;
    setOwnerRefreshing(true);
    setOwnerError(null);
    try {
      const res = await onRefreshOwner();
      if (!res.ok) {
        setOwnerError(res.error || 'Could not refresh Telegram profile.');
      }
    } finally {
      setOwnerRefreshing(false);
    }
  }

  async function handleSignOutClick() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  async function handleWipeTelegramClick() {
    if (!onWipeTelegramSession || wipingSession) return;
    setWipingSession(true);
    try {
      await onWipeTelegramSession();
    } finally {
      setWipingSession(false);
    }
  }

  async function handleCopySessionKeyClick() {
    if (!onCopySessionString || copyingSessionKey) return;
    setCopyingSessionKey(true);
    setOwnerError(null);
    try {
      const res = await onCopySessionString();
      if (!res.ok || !res.sessionString) {
        setOwnerError(res.error || 'No active Telegram session string is available to copy.');
        return;
      }
      await navigator.clipboard?.writeText(res.sessionString).catch(() => {});
      setSessionKeyCopied(true);
      window.setTimeout(() => setSessionKeyCopied(false), 2000);
    } finally {
      setCopyingSessionKey(false);
    }
  }

  async function handleAddAdminSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || !adminUsernameInput.trim() || adminFetching) return;
    setAdminFetching(true);
    setAdminError(null);
    try {
      const res = await onAddAdminByUsername(adminUsernameInput);
      if (!res.added) {
        setAdminError(res.error || 'Could not fetch Telegram admin details.');
        return;
      }
      setAdminUsernameInput('');
      setAddAdminOpen(false);
    } finally {
      setAdminFetching(false);
    }
  }

  function handleCopyOwnerHandle() {
    if (!owner.username) return;
    navigator.clipboard?.writeText(owner.username).catch(() => {});
    setOwnerCopied(true);
    window.setTimeout(() => setOwnerCopied(false), 1600);
  }

  function handleCopyAdminInvite(e: React.MouseEvent, admin: TelegramUserProfile) {
    e.stopPropagation();
    if (!admin.invitationCode) return;
    navigator.clipboard?.writeText(admin.invitationCode).catch(() => {});
    setCopiedInviteAdminId(admin.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedInviteAdminId((current) => (current === admin.id ? null : current));
      copyTimerRef.current = null;
    }, 1600);
  }

  // Unified Single Admins Group Chat View
  if (isGroupChatOpen) {
    return (
      <>
        <GroupChatView
          group={adminGroup}
          owner={groupOwner}
          members={groupMembers}
          messages={groupMessages}
          readOnly={readOnly}
          onBack={() => {
            setGroupDetailsModalOpen(false);
            onSelectAdmin(null);
          }}
          onOpenGroupDetails={() => setGroupDetailsModalOpen(true)}
          onSendMessage={onSendGroupMessage}
          onToggleReaction={onToggleGroupReaction}
          onPinMessage={onPinGroupMessage}
        />

        <GroupDetailsModal
          open={groupDetailsModalOpen}
          group={adminGroup}
          members={groupMembers}
          stats={groupStats}
          canEdit={!readOnly}
          onClose={() => setGroupDetailsModalOpen(false)}
          onUpdateGroup={onUpdateGroup}
          onSelectMember={(member) => {
            if (member.role === 'admin') {
              onSelectAdmin(member.id);
            }
          }}
        />
      </>
    );
  }

  // P2P Chat View when an individual admin is clicked
  if (activeAdmin) {
    return (
      <>
        <AdminChatView
          admin={activeAdmin}
          messages={activeChatMessages}
          pinnedMessage={pinnedByAdmin[activeAdmin.id] ?? null}
          readOnly={readOnly}
          onBack={() => {
            setDetailsModalOpen(false);
            onSelectAdmin(null);
          }}
          onOpenDetails={() => setDetailsModalOpen(true)}
          onSendMessage={(params) => onSendMessage(activeAdmin.id, params)}
          onToggleReaction={(messageId, emoji) =>
            onToggleDirectReaction(activeAdmin.id, messageId, emoji)
          }
          onPinMessage={(msg) => onPinDirectMessage(activeAdmin.id, msg)}
          focusInputSignal={focusChatCounter}
        />

        <AdminDetailsModal
          admin={detailsModalOpen ? activeAdmin : null}
          isOwner={isOwner}
          stats={activeChatStats}
          onClose={() => setDetailsModalOpen(false)}
          onFocusChat={() => setFocusChatCounter((c) => c + 1)}
          onToggleMute={onToggleAdminMute}
          onRefreshTelegram={onRefreshAdmin}
          onRemoveAdmin={(adminId) => {
            setDetailsModalOpen(false);
            onRemoveAdmin(adminId);
          }}
        />
      </>
    );
  }

  const secondaryIdentityLabel = owner.username || formatDisplayPhone(owner.phone);
  const monitoringTimestampLabel = lastMonitoredEventAt
    ? new Date(lastMonitoredEventAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
    : lastSyncedAt
      ? new Date(lastSyncedAt).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        })
      : null;

  return (
    <div data-testid="profile-view" className="divide-y divide-neutral-200 dark:divide-neutral-900">
      {/* Real Authenticated Telegram Owner Header */}
      <section className="px-4 py-5 bg-neutral-50/70 dark:bg-neutral-950/60">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <ProfileAvatar
              name={owner.name}
              username={owner.username || owner.phone || owner.name}
              avatarUrl={owner.avatarUrl}
              className="w-16 h-16 sm:w-[72px] sm:h-[72px]"
              textSizeClass="text-lg"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2
                  data-testid="owner-profile-name"
                  className="text-lg font-bold tracking-tight text-neutral-950 dark:text-white truncate"
                >
                  {owner.name}
                </h2>
                {owner.verified && (
                  <BadgeCheck className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
                )}
              </div>

              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-500 flex-wrap">
                <span data-testid="owner-profile-handle" className="truncate">
                  {secondaryIdentityLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span data-testid="profile-role-label">
                  {isOwner ? 'Owner' : readOnly ? 'Admin · Read-only' : 'Admin'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-neutral-800 dark:text-neutral-200 font-medium">
                  {owner.lastSeen}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRefreshOwnerClick()}
              disabled={ownerRefreshing || signingOut}
              aria-label="Refresh Telegram profile"
              data-testid="refresh-owner-btn"
              className="min-h-[40px] px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ownerRefreshing ? 'animate-spin' : ''}`} />
              <span>{ownerRefreshing ? 'Syncing' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSignOutClick()}
              disabled={signingOut}
              aria-label="Sign out of Telegram"
              data-testid="profile-signout-btn"
              className="min-h-[40px] px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
            >
              {signingOut ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              <span>Sign out</span>
            </button>
          </div>
        </div>

        {owner.bio && (
          <p className="mt-3.5 text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
            {owner.bio}
          </p>
        )}

        {ownerError && (
          <div
            role="alert"
            className="mt-3 p-2.5 rounded-xl border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{ownerError}</span>
          </div>
        )}

        {/* 3-Column Tabular Overview Strip */}
        <div className="mt-5 grid grid-cols-3 divide-x divide-neutral-200 dark:divide-neutral-800 rounded-2xl border border-neutral-200 dark:border-neutral-900 bg-white dark:bg-black py-3 text-center">
          <div>
            <span className="block text-base font-bold font-mono tabular-nums text-neutral-950 dark:text-white">
              {admins.length}
            </span>
            <span className="text-[11px] text-neutral-500">Admins</span>
          </div>
          <div>
            <span className="block text-base font-bold font-mono tabular-nums text-neutral-950 dark:text-white">
              {channelsCount}
            </span>
            <span className="text-[11px] text-neutral-500">Channels</span>
          </div>
          <div>
            <span className="block text-base font-bold font-mono tabular-nums text-neutral-950 dark:text-white">
              {publishedCount}
            </span>
            <span className="text-[11px] text-neutral-500">Dispatches</span>
          </div>
        </div>
      </section>

      {/* Profile Tabs Bar */}
      <nav
        role="tablist"
        aria-label="Profile sections"
        className={`grid ${isOwner ? 'grid-cols-4' : 'grid-cols-3'} border-b border-neutral-200 dark:border-neutral-900 bg-white dark:bg-black`}
      >
        {(
          [
            { id: 'identity', label: 'Identity' },
            { id: 'admins', label: 'Admins', count: admins.length },
            { id: 'group', label: 'Team Group', count: groupMembers.length },
            ...(isOwner ? [{ id: 'settings' as ProfileTab, label: 'Settings' }] : []),
          ] as { id: ProfileTab; label: string; count?: number }[]
        ).map((tab) => {
          const isActive = activeProfileTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`profile-tab-${tab.id}`}
              onClick={() => setActiveProfileTab(tab.id)}
              className={`min-h-[46px] px-2 flex items-center justify-center gap-1.5 text-xs font-semibold border-b-2 cursor-pointer ${
                isActive
                  ? 'border-neutral-950 text-neutral-950 dark:border-white dark:text-white'
                  : 'border-transparent text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className="font-mono tabular-nums text-[11px] opacity-75">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* TAB 1: REAL TELEGRAM IDENTITY & LIVE SESSION DETAILS */}
      {activeProfileTab === 'identity' && (
        <section
          role="tabpanel"
          data-testid="profile-panel-identity"
          className="divide-y divide-neutral-200/80 dark:divide-neutral-900"
        >
          <div className="px-4 py-3.5">
            <span className="block text-xs text-neutral-500">Full Name</span>
            <p className="mt-0.5 text-sm font-medium text-neutral-950 dark:text-white flex items-center gap-1.5">
              <span>{owner.name}</span>
              {owner.verified && (
                <span className="text-xs text-neutral-500 font-normal">· Verified</span>
              )}
            </p>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="block text-xs text-neutral-500">Username</span>
              <p className="mt-0.5 text-sm font-medium text-neutral-950 dark:text-white truncate">
                {owner.username || 'No public @username set'}
              </p>
            </div>
            {owner.username && (
              <button
                type="button"
                onClick={handleCopyOwnerHandle}
                aria-label="Copy owner username"
                className="min-h-[40px] px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {ownerCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{ownerCopied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>

          <div className="px-4 py-3.5">
            <span className="block text-xs text-neutral-500">Phone</span>
            <p
              data-testid="owner-profile-phone"
              className="mt-0.5 text-sm font-mono tabular-nums font-medium text-neutral-950 dark:text-white"
            >
              {formatDisplayPhone(owner.phone)}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <span className="block text-xs text-neutral-500">Bio</span>
            <p className="mt-0.5 text-sm text-neutral-950 dark:text-neutral-100 leading-relaxed whitespace-pre-line">
              {owner.bio || 'No Telegram bio set.'}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <span className="block text-xs text-neutral-500">Telegram ID</span>
            <p className="mt-0.5 text-sm font-mono tabular-nums font-medium text-neutral-950 dark:text-white">
              {owner.telegramId || 'Connected account'}
            </p>
          </div>

          <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="block text-xs text-neutral-500">Live Session Monitoring</span>
              <p className="mt-0.5 text-sm font-medium text-neutral-950 dark:text-white">
                {telegramStatus.connected
                  ? 'Shared MTProto Session Active · 60s channel polling'
                  : 'Telegram session standing by'}
                {monitoringTimestampLabel ? ` · Updated ${monitoringTimestampLabel}` : ''}
                {telegramStatus.storageMode === 'env'
                  ? ' · Env secret'
                  : telegramStatus.storageMode === 'kv'
                    ? ' · Remote KV'
                    : telegramStatus.storageMode === 'disk'
                      ? ' · Server disk'
                      : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isOwner && !telegramStatus.connected && onOpenTelegramConnect && (
                <button
                  type="button"
                  onClick={onOpenTelegramConnect}
                  data-testid="profile-connect-telegram-btn"
                  className="min-h-[36px] px-3.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Connect session
                </button>
              )}
              {isOwner && onCopySessionString && telegramStatus.sessionConfigured && (
                <button
                  type="button"
                  onClick={() => void handleCopySessionKeyClick()}
                  disabled={copyingSessionKey}
                  data-testid="profile-copy-session-key-btn"
                  title="Copy SESSION_STRING to save in environment Secrets"
                  className="min-h-[36px] px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                >
                  {copyingSessionKey ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : sessionKeyCopied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{sessionKeyCopied ? 'Copied key' : 'Copy key'}</span>
                </button>
              )}
              {isOwner && onWipeTelegramSession && telegramStatus.sessionConfigured && (
                <button
                  type="button"
                  onClick={() => void handleWipeTelegramClick()}
                  disabled={wipingSession}
                  data-testid="profile-wipe-telegram-btn"
                  className="min-h-[36px] px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                >
                  {wipingSession ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Wipe session</span>
                </button>
              )}
              <Radio className="w-4 h-4 text-neutral-600 dark:text-neutral-400 shrink-0" />
            </div>
          </div>

          {isOwner && geminiWarning && (
            <div
              data-testid="profile-gemini-status-row"
              className={`px-4 py-3.5 ${
                geminiWarning.allKeysFailed
                  ? 'bg-red-50/90 dark:bg-red-950/35'
                  : geminiWarning.paused
                    ? 'bg-neutral-100/80 dark:bg-neutral-900/60'
                    : ''
              }`}
            >
              <span
                className={`block text-xs ${
                  geminiWarning.allKeysFailed
                    ? 'font-semibold text-red-700 dark:text-red-300'
                    : 'text-neutral-500'
                }`}
              >
                Gemini AI Engine{geminiWarning.model ? ` · ${geminiWarning.model}` : ''}
              </span>
              {geminiWarning.allKeysFailed ? (
                <div className="mt-1 flex items-start gap-2 text-xs text-red-700 dark:text-red-200">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-red-800 dark:text-red-200">
                      All Gemini API keys failed
                      {geminiWarning.lastErrorCode ? ` (${geminiWarning.lastErrorCode})` : ''}
                      {geminiWarning.paused ? ' · Operations Auto-Paused' : ''}
                    </p>
                    <p className="mt-0.5 leading-relaxed text-red-700/90 dark:text-red-200/90">
                      {geminiWarning.message ||
                        'Every configured Gemini API key hit quota/rate limits or failed. Check Settings > Secrets.'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-sm font-medium text-neutral-950 dark:text-white">
                    {geminiWarning.paused
                      ? 'Operations Paused (Manual)'
                      : geminiWarning.totalKeys > 0
                        ? `${geminiWarning.activeKeys} of ${geminiWarning.totalKeys} Gemini ${
                            geminiWarning.totalKeys === 1 ? 'key' : 'keys'
                          } active`
                        : 'No Gemini API keys configured'}
                  </p>
                  {geminiWarning.totalKeys > 0 && (
                    <span className="text-[11px] font-mono text-neutral-500">
                      RPM {geminiWarning.currentRpmUsed ?? 0}/{geminiWarning.currentRpmCapacity ?? geminiWarning.totalKeys * 15} · TPM {Math.round((geminiWarning.currentTpmUsed ?? 0) / 1000)}K/{Math.round((geminiWarning.currentTpmCapacity ?? geminiWarning.totalKeys * 250_000) / 1000)}K · RPD {geminiWarning.dailyRequestsUsed ?? 0}/{geminiWarning.dailyRequestsCapacity ?? geminiWarning.totalKeys * 500}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: ADMINS (OWNER ONLY CAN ADD ADMINS) */}
      {activeProfileTab === 'admins' && (
        <section role="tabpanel" data-testid="profile-panel-admins">
          <div className="px-4 py-3.5 flex items-center justify-between gap-3 bg-neutral-50/40 dark:bg-neutral-950/40 border-b border-neutral-200 dark:border-neutral-900">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Admins
              </h3>
              <span className="text-xs font-mono tabular-nums text-neutral-500">
                {admins.length}
              </span>
            </div>

            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setAddAdminOpen((prev) => !prev);
                  setAdminError(null);
                }}
                aria-label="Add admin by Telegram username"
                aria-expanded={addAdminOpen}
                data-testid="add-admin-plus-btn"
                className="min-h-[40px] px-3.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
              >
                {addAdminOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{addAdminOpen ? 'Close' : 'Add admin'}</span>
              </button>
            )}
            </div>

          {(() => {
            const wh = getEffectiveWorkingHours(publisherConfig);
            const startLabel = `${formatStandard12hTime(wh.startHour, 0)} EAT / ${formatEthiopianLocalClock(wh.startHour, 0).formatted}`;
            return (
              <div
                data-testid="agi-peer-admin-card"
                className="px-4 py-3.5 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50/70 dark:bg-neutral-950/60 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center text-xs font-bold shrink-0">
                    21
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                        {AGI_ADMIN_TITLE}
                      </span>
                      <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                      <span className="text-[11px] font-mono text-neutral-500">
                        · Channel Admin
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 mt-0.5 truncate">
                      Autonomous Dual-Clock Director · 7d Memory · {startLabel}–Midnight
                      {typeof agiState?.publishedTodayCount === 'number'
                        ? ` · ${agiState.publishedTodayCount} today`
                        : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 shrink-0">
                  {publisherConfig?.autonomousPostEnabled ? 'Live Auto' : 'Queue Mode'}
                </span>
              </div>
            );
          })()}

          {isOwner && addAdminOpen && (
            <form
              onSubmit={(e) => void handleAddAdminSubmit(e)}
              data-testid="add-admin-form"
              className="px-4 py-3.5 bg-neutral-50 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-900 space-y-2"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-full border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black flex items-center justify-center text-neutral-600 dark:text-neutral-300 shrink-0">
                  {adminFetching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <AtSign className="w-4 h-4" />
                  )}
                </div>

                <input
                  type="text"
                  autoFocus
                  value={adminUsernameInput}
                  disabled={adminFetching}
                  onChange={(e) => {
                    setAdminUsernameInput(e.target.value);
                    if (adminError) setAdminError(null);
                  }}
                  placeholder="@username"
                  aria-label="Admin Telegram username"
                  data-testid="add-admin-username-input"
                  className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500"
                />

                <button
                  type="submit"
                  disabled={!adminUsernameInput.trim() || adminFetching}
                  aria-label="Fetch and add admin"
                  data-testid="submit-add-admin-btn"
                  className="min-h-[40px] px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 disabled:opacity-35 cursor-pointer shrink-0"
                >
                  {adminFetching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{adminFetching ? 'Loading' : 'Add'}</span>
                </button>
              </div>

              {adminError && (
                <div
                  role="alert"
                  className="pl-[50px] flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{adminError}</span>
                </div>
              )}
            </form>
          )}

          {admins.length === 0 ? (
            <div
              data-testid="admins-empty-state"
              className="px-6 py-14 flex flex-col items-center justify-center text-center"
            >
              <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 mb-3">
                <Users className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-neutral-950 dark:text-white">
                No admins added yet
              </p>
              <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
                {isOwner
                  ? "Enter an admin's Telegram username to add them and copy their invitation code."
                  : 'Only the owner can add admins.'}
              </p>
              {isOwner && !addAdminOpen && (
                <button
                  type="button"
                  onClick={() => {
                    setAddAdminOpen(true);
                    setAdminError(null);
                  }}
                  data-testid="add-first-admin-btn"
                  className="mt-4 min-h-[42px] px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add first admin</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-neutral-200/80 dark:divide-neutral-900">
              {admins.map((admin) => {
                const thread = messagesByAdmin[admin.id] ?? [];
                const lastMsg = thread[thread.length - 1];
                const previewText = lastMsg
                  ? `${lastMsg.sender === 'owner' ? 'You: ' : ''}${lastMsg.text || 'Photo'}`
                  : admin.bio || `Tap to chat with ${admin.username}`;
                const inviteCopied = copiedInviteAdminId === admin.id;

                return (
                  <div
                    key={admin.id}
                    data-testid={`admin-row-${admin.id}`}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-neutral-50 dark:hover:bg-neutral-950/70 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectAdmin(admin.id)}
                      aria-label={`Open chat with ${admin.name}`}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <ProfileAvatar
                        name={admin.name}
                        username={admin.username}
                        avatarUrl={admin.avatarUrl}
                        className="w-11 h-11"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                              {admin.name}
                            </span>
                            {admin.verified && (
                              <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                            )}
                            {admin.muted && (
                              <>
                                <BellOff
                                  className="w-3 h-3 text-neutral-500 shrink-0"
                                  aria-label="Muted (read-only)"
                                />
                                <span
                                  data-testid={`admin-readonly-badge-${admin.id}`}
                                  className="text-[11px] font-medium text-neutral-500 shrink-0"
                                >
                                  Read-only
                                </span>
                              </>
                            )}
                          </div>
                          <span className="text-[11px] text-neutral-500 max-w-[115px] truncate shrink-0">
                            {lastMsg ? lastMsg.timestamp : admin.lastSeen}
                          </span>
                        </div>

                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-500">
                          <span className="font-medium text-neutral-600 dark:text-neutral-400 shrink-0">
                            {admin.username}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{previewText}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {isOwner && admin.invitationCode && (
                        <button
                          type="button"
                          onClick={(e) => handleCopyAdminInvite(e, admin)}
                          aria-label={`Copy invitation code for ${admin.name}`}
                          title="Copy invitation code"
                          data-testid={`copy-admin-invite-${admin.id}`}
                          data-copied={inviteCopied ? 'true' : 'false'}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                        >
                          {inviteCopied ? (
                            <Check className="w-4 h-4" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      {isOwner && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleAdminMute(admin.id);
                            }}
                            aria-label={
                              admin.muted
                                ? `Unmute ${admin.name} (restore write permission)`
                                : `Mute ${admin.name} (read-only permission)`
                            }
                            aria-pressed={Boolean(admin.muted)}
                            title={
                              admin.muted
                                ? 'Muted (Read-only) · Click to unmute'
                                : 'Mute (Read-only)'
                            }
                            data-testid={`mute-admin-${admin.id}`}
                            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                              admin.muted
                                ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                                : 'text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                            }`}
                          >
                            {admin.muted ? (
                              <BellOff className="w-4 h-4" />
                            ) : (
                              <Bell className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveAdmin(admin.id);
                            }}
                            aria-label={`Remove admin ${admin.name}`}
                            title="Remove admin"
                            data-testid={`remove-admin-${admin.id}`}
                            className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                          >
                            <UserMinus className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectAdmin(admin.id)}
                        aria-label={`Message ${admin.name}`}
                        className="h-9 px-1.5 rounded-full flex items-center gap-1 text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: UNIFIED TEAM GROUP */}
      {activeProfileTab === 'group' && (
        <section
          role="tabpanel"
          data-testid="profile-panel-group"
          className="divide-y divide-neutral-200 dark:divide-neutral-900"
        >
          <div className="px-4 py-5 bg-neutral-50/50 dark:bg-neutral-950/40">
            <div className="flex items-center gap-3.5">
              {adminGroup.avatarUrl ? (
                <img
                  src={adminGroup.avatarUrl}
                  alt={`${adminGroup.name} group photo`}
                  className="w-14 h-14 rounded-full object-cover border border-neutral-200 dark:border-neutral-800 grayscale contrast-110 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0">
                  <Users className="w-6 h-6" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-neutral-950 dark:text-white truncate">
                  {adminGroup.name}
                </h3>
                <p className="mt-0.5 text-xs text-neutral-500">
                  <span className="font-mono tabular-nums">{groupMembers.length}</span>{' '}
                  {groupMembers.length === 1 ? 'member' : 'members'} · Owner &amp; added admins
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectAdmin(ADMIN_GROUP_CHAT_ID)}
                data-testid="admins-group-row"
                aria-label={`Open ${adminGroup.name} group chat`}
                className="min-h-[42px] px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-2 hover:opacity-85 transition-opacity cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Open Group Chat</span>
              </button>

              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setGroupDetailsModalOpen(true)}
                  data-testid="edit-group-btn"
                  aria-label="Edit group name and photo"
                  className="min-h-[42px] px-4 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Group</span>
                </button>
              )}
            </div>
          </div>

          {adminGroup.pinnedMessage && (
            <div className="px-4 py-3 flex items-start gap-2.5 bg-neutral-50/40 dark:bg-neutral-950/30">
              <Pin className="w-3.5 h-3.5 text-neutral-500 mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="block text-[11px] font-medium text-neutral-500">
                  Pinned · {adminGroup.pinnedMessage.senderName}
                </span>
                <p className="text-xs text-neutral-800 dark:text-neutral-200 truncate">
                  {adminGroup.pinnedMessage.text}
                </p>
              </div>
            </div>
          )}

          <div>
            <div className="px-4 py-3 border-b border-neutral-200/80 dark:border-neutral-900">
              <h4 className="text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                Members ({groupMembers.length})
              </h4>
            </div>
            <div className="divide-y divide-neutral-200/80 dark:divide-neutral-900">
              {groupMembers.map((member) => {
                const isAdmin = member.role === 'admin';
                const memberHandle = member.username || formatDisplayPhone(member.phone);

                return isAdmin ? (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => onSelectAdmin(member.id)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-950/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ProfileAvatar
                        name={member.name}
                        username={member.username || member.name}
                        avatarUrl={member.avatarUrl}
                        className="w-10 h-10"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium text-neutral-950 dark:text-white truncate">
                            {member.name}
                          </span>
                          {member.verified && (
                            <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 truncate">
                          {memberHandle} · Admin
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                  </button>
                ) : (
                  <div
                    key={member.id}
                    className="px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ProfileAvatar
                        name={member.name}
                        username={member.username || member.phone || member.name}
                        avatarUrl={member.avatarUrl}
                        className="w-10 h-10"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium text-neutral-950 dark:text-white truncate">
                            {member.name}
                          </span>
                          {member.verified && (
                            <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 truncate">
                          {memberHandle} · Owner
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <GroupDetailsModal
            open={groupDetailsModalOpen}
            group={adminGroup}
            members={groupMembers}
            stats={groupStats}
            canEdit={!readOnly}
            onClose={() => setGroupDetailsModalOpen(false)}
            onUpdateGroup={onUpdateGroup}
            onSelectMember={(member) => {
              setGroupDetailsModalOpen(false);
              if (member.role === 'admin') {
                onSelectAdmin(member.id);
              }
            }}
          />
        </section>
      )}

      {/* TAB 4: OWNER SETTINGS & RUNTIME .ENV EXPORTER */}
      {activeProfileTab === 'settings' && isOwner && onFetchEnvPreview && onExportEnv && (
        <RuntimeEnvExporter
          onFetchPreview={onFetchEnvPreview}
          onExportEnv={onExportEnv}
        />
      )}
    </div>
  );
}
