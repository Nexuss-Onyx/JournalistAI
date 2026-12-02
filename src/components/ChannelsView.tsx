import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Bot,
  Check,
  Loader2,
  Lock,
  Plus,
  Radio,
  Send,
  ShieldCheck,
  UserMinus,
  VolumeX,
  X,
} from 'lucide-react';
import type { PublisherConfig, TelegramChannel } from '../types';
import { computeInitialChannelBaseline } from '../utils/telegramPollParser';
import { ChannelAvatar } from './BrandMark';

interface BotStatusInfo {
  configured: boolean;
  username: string | null;
  firstName: string | null;
}

interface ChannelsViewProps {
  channels: TelegramChannel[];
  telegramStatus: {
    connected: boolean;
    apiIdConfigured: boolean;
    sessionConfigured: boolean;
  };
  publisherConfig: PublisherConfig;
  botStatus: BotStatusInfo;
  readOnly?: boolean;
  onToggleChannel: (channelId: string) => void;
  onUnfollowChannel: (channelId: string) => void;
  onAddChannel: (channel: {
    id: string;
    name: string;
    handle: string;
    verified?: boolean;
    addedAt?: number;
    baselineMessageId?: number | null;
  }) => { added: boolean; error?: string };
  onFilterByChannel: (channelId: string) => void;
  onVerifyTargetChannel: (
    targetChannel: string
  ) => Promise<{ ok: boolean; error?: string | null }>;
  onToggleAutonomousPost: (enabled: boolean) => void;
}

export function ChannelsView({
  channels,
  telegramStatus,
  publisherConfig,
  botStatus,
  readOnly = false,
  onToggleChannel,
  onUnfollowChannel,
  onAddChannel,
  onFilterByChannel,
  onVerifyTargetChannel,
  onToggleAutonomousPost,
}: ChannelsViewProps) {
  const [addingOpen, setAddingOpen] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reachabilityWarning, setReachabilityWarning] = useState<string | null>(null);

  const [destInput, setDestInput] = useState(publisherConfig.targetChannel);
  const [verifyingDest, setVerifyingDest] = useState(false);
  const [destFeedback, setDestFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setDestInput(publisherConfig.targetChannel);
  }, [publisherConfig.targetChannel]);

  async function handleCheckAndAdd(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    const raw = channelInput.trim();
    if (!raw || checking) return;

    setChecking(true);
    setError(null);

    try {
      const response = await fetch('/api/telegram/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: raw }),
      });

      const data = (await response.json()) as {
        valid?: boolean;
        id?: string;
        name?: string;
        handle?: string;
        verified?: boolean;
        isPublicChannel?: boolean;
        warning?: string | null;
        latestMessageId?: number | null;
        checkedAt?: number;
        error?: string;
      };

      if (!response.ok || !data.valid || !data.id || !data.name || !data.handle) {
        setError(data.error || 'Could not verify Telegram channel.');
        return;
      }

      const result = onAddChannel({
        id: data.id,
        name: data.name,
        handle: data.handle,
        verified: data.verified,
        addedAt: typeof data.checkedAt === 'number' ? data.checkedAt : Date.now(),
        baselineMessageId: computeInitialChannelBaseline(data.latestMessageId, 5),
      });

      if (!result.added) {
        setError(result.error || 'Channel is already in your list.');
        return;
      }

      setReachabilityWarning(data.warning ?? null);
      setChannelInput('');
      setAddingOpen(false);
      setError(null);
    } catch {
      setError('Network error while checking Telegram channel.');
    } finally {
      setChecking(false);
    }
  }

  async function handleSaveTargetChannel(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || verifyingDest || !destInput.trim()) return;
    setVerifyingDest(true);
    setDestFeedback(null);
    try {
      const res = await onVerifyTargetChannel(destInput.trim());
      if (res.ok) {
        setDestFeedback({
          ok: true,
          text: `Connected! ${botStatus.username || 'Bot'} can post to ${destInput.trim()}.`,
        });
      } else {
        setDestFeedback({
          ok: false,
          text:
            res.error ||
            `Saved destination. Make sure ${botStatus.username || 'the bot'} is added as Admin with Post Messages permission.`,
        });
      }
    } finally {
      setVerifyingDest(false);
    }
  }

  return (
    <div className="divide-y divide-neutral-200 dark:divide-neutral-900">
      {/* Telegram Bot Destination Publisher Card */}
      <div
        data-testid="channel-publisher-card"
        className="p-4 sm:p-5 bg-neutral-50/90 dark:bg-neutral-950 space-y-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
                  Channel Publisher
                </h2>
                {botStatus.configured && botStatus.username && (
                  <span
                    data-testid="bot-username-badge"
                    className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300"
                  >
                    {botStatus.username}
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                {botStatus.configured
                  ? 'Destination channel for direct sends, scheduled queue pacing, and autonomous AI posts.'
                  : 'Configure TELEGRAM_BOT_TOKEN in Secrets to enable live Telegram channel posting.'}
              </p>
            </div>
          </div>

          {publisherConfig.channelVerified && publisherConfig.botIsAdmin && (
            <span
              data-testid="publisher-admin-verified"
              className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin OK</span>
            </span>
          )}
        </div>

        {/* Target Channel Form */}
        <form onSubmit={(e) => void handleSaveTargetChannel(e)} className="flex items-center gap-2">
          <input
            type="text"
            value={destInput}
            disabled={readOnly || verifyingDest}
            onChange={(e) => {
              setDestInput(e.target.value);
              if (destFeedback) setDestFeedback(null);
            }}
            placeholder="@destination_channel or -100..."
            aria-label="Destination Telegram channel"
            data-testid="destination-channel-input"
            className="flex-1 h-9 px-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500 disabled:opacity-60"
          />
          {!readOnly && (
            <button
              type="submit"
              disabled={!destInput.trim() || verifyingDest}
              data-testid="verify-destination-channel-btn"
              className="h-9 px-3.5 rounded-xl bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 disabled:opacity-35 cursor-pointer shrink-0"
            >
              {verifyingDest ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{verifyingDest ? 'Checking' : 'Verify & Save'}</span>
            </button>
          )}
        </form>

        {destFeedback && (
          <p
            role={destFeedback.ok ? 'status' : 'alert'}
            data-testid="destination-channel-feedback"
            className="text-xs text-neutral-700 dark:text-neutral-300 flex items-start gap-1.5"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{destFeedback.text}</span>
          </p>
        )}

        {/* Autonomous AI Post Toggle */}
        <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
              Autonomous AI Post
            </p>
            <p className="text-[11px] text-neutral-500 mt-0.5 leading-snug">
              {publisherConfig.autonomousPostEnabled
                ? 'On — AI agent can post directly to the destination channel.'
                : 'Off — AI agent keeps posts in Drafts for review or scheduled pacing.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={publisherConfig.autonomousPostEnabled}
            aria-label="Toggle Autonomous AI Post"
            data-testid="autonomous-post-switch"
            disabled={readOnly}
            onClick={() => onToggleAutonomousPost(!publisherConfig.autonomousPostEnabled)}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-45 ${
              publisherConfig.autonomousPostEnabled
                ? 'bg-neutral-950 dark:bg-white'
                : 'bg-neutral-300 dark:bg-neutral-800'
            }`}
          >
            <span
              className={`block w-4 h-4 rounded-full transition-transform ${
                publisherConfig.autonomousPostEnabled
                  ? 'translate-x-6 bg-white dark:bg-black'
                  : 'translate-x-1 bg-white dark:bg-neutral-400'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Telegram MTProto Connection Status Card */}
      <div className="p-4 bg-neutral-50 dark:bg-neutral-950/60">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0">
            <Send className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Telegram Channel Poller
              </h2>
              <span
                data-testid={readOnly ? 'channels-readonly-label' : undefined}
                className="flex items-center gap-1 text-[11px] font-mono text-neutral-500"
              >
                <Lock className="w-3 h-3" />
                <span>
                  {readOnly
                    ? 'Read-only'
                    : telegramStatus.connected
                      ? 'MTProto Live'
                      : 'Public Polling'}
                </span>
              </span>
            </div>
            <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
              {readOnly
                ? 'Read-only permission active. You can view channels and filter posts, while adding or modifying channels is disabled.'
                : telegramStatus.connected
                  ? 'Monitoring every 20s and streaming live updates from added Telegram channels.'
                  : 'Add public Telegram channels below (or connect MTProto in Profile for private channels) to fetch recent posts and monitor new updates every 20s.'}
            </p>
          </div>
        </div>
      </div>

      {reachabilityWarning && (
        <div
          role="alert"
          data-testid="channel-reachability-warning"
          className="px-4 py-3 bg-neutral-100/80 dark:bg-neutral-900/60 flex items-start justify-between gap-2.5 text-xs text-neutral-700 dark:text-neutral-300"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-neutral-600 dark:text-neutral-400" />
            <span className="leading-relaxed">{reachabilityWarning}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss channel reachability warning"
            onClick={() => setReachabilityWarning(null)}
            className="w-6 h-6 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-900 dark:hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Empty State Notice when 0 channels added */}
      {channels.length === 0 && (
        <div
          data-testid="channels-empty-state"
          className="px-4 py-8 flex flex-col items-center justify-center text-center"
        >
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            No channels added yet
          </p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
            {readOnly
              ? 'Only the owner or unmuted admins can add Telegram channels.'
              : 'Add a Telegram channel link or @username below to start monitoring original posts.'}
          </p>
        </div>
      )}

      {/* Tracked Channels */}
      {channels.map((channel) => (
        <div
          key={channel.id}
          data-testid={`channel-row-${channel.id}`}
          className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-neutral-50/70 dark:hover:bg-neutral-950/70 transition-colors"
        >
          <button
            type="button"
            onClick={() => onFilterByChannel(channel.id)}
            className="flex items-center gap-3 min-w-0 text-left flex-1 cursor-pointer"
          >
            <ChannelAvatar name={channel.name} handle={channel.handle} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                  {channel.name}
                </span>
                {channel.verified && (
                  <BadgeCheck className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-neutral-500">
                <span className="truncate">{channel.handle}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{channel.postCount}</span>
              </div>
            </div>
          </button>

          {/* Icon-first action buttons (hidden when read-only) */}
          {!readOnly && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleChannel(channel.id)}
                aria-label={`${channel.active ? 'Mute' : 'Activate'} ${channel.name}`}
                aria-pressed={channel.active}
                className={`group h-9 px-2.5 rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer overflow-hidden ${
                  channel.active
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                    : 'border border-neutral-300 dark:border-neutral-800 text-neutral-500 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                {channel.active ? (
                  <Radio className="w-4 h-4 shrink-0" />
                ) : (
                  <VolumeX className="w-4 h-4 shrink-0" />
                )}
                <span className="max-w-0 opacity-0 group-hover:max-w-[68px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
                  {channel.active ? 'Active' : 'Muted'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onUnfollowChannel(channel.id)}
                aria-label={`Unfollow ${channel.name}`}
                data-testid={`unfollow-${channel.id}`}
                className="group h-9 px-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 flex items-center justify-center transition-all duration-200 cursor-pointer overflow-hidden"
              >
                <UserMinus className="w-4 h-4 shrink-0" />
                <span className="max-w-0 opacity-0 group-hover:max-w-[72px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
                  Unfollow
                </span>
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Inline Add Channel Row ("button list like the above") */}
      {!readOnly && (!addingOpen ? (
        <div
          data-testid="add-channel-slot"
          className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-neutral-50/70 dark:hover:bg-neutral-950/70 transition-colors"
        >
          <button
            type="button"
            onClick={() => {
              setAddingOpen(true);
              setError(null);
            }}
            aria-label="Add Telegram channel"
            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
          >
            <div className="w-10 h-10 rounded-full border border-dashed border-neutral-300 dark:border-neutral-700 flex items-center justify-center text-neutral-500 dark:text-neutral-400 shrink-0">
              <Plus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <span className="block text-sm font-medium text-neutral-700 dark:text-neutral-300">
                Add channel
              </span>
              <span className="block text-xs text-neutral-500 truncate">
                t.me/link or @username
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setAddingOpen(true);
              setError(null);
            }}
            aria-label="Open add Telegram channel input"
            data-testid="add-channel-plus-btn"
            className="group h-9 px-2.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center transition-all duration-200 cursor-pointer overflow-hidden shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span className="max-w-0 opacity-0 group-hover:max-w-[56px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
              Add
            </span>
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleCheckAndAdd(e)}
          data-testid="add-channel-inline-form"
          className="px-4 py-3.5 bg-neutral-50/70 dark:bg-neutral-950/70 space-y-2.5"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black flex items-center justify-center text-neutral-700 dark:text-neutral-300 shrink-0">
              {checking ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <input
                type="text"
                autoFocus
                value={channelInput}
                disabled={checking}
                onChange={(e) => {
                  setChannelInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="t.me/channel or @username"
                aria-label="Telegram channel link or username"
                className="w-full h-9 px-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="submit"
                disabled={!channelInput.trim() || checking}
                aria-label="Check and add Telegram channel"
                data-testid="verify-add-channel-btn"
                className="group h-9 px-2.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-35 transition-all duration-200 cursor-pointer overflow-hidden"
              >
                {checking ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Check className="w-4 h-4 shrink-0" />
                )}
                <span
                  className={`whitespace-nowrap text-xs font-medium overflow-hidden transition-all duration-200 ${
                    checking
                      ? 'max-w-[72px] opacity-100 ml-1.5'
                      : 'max-w-0 opacity-0 group-hover:max-w-[68px] group-hover:opacity-100 group-hover:ml-1.5'
                  }`}
                >
                  {checking ? 'Checking' : 'Check'}
                </span>
              </button>

              <button
                type="button"
                disabled={checking}
                onClick={() => {
                  setAddingOpen(false);
                  setChannelInput('');
                  setError(null);
                }}
                aria-label="Cancel adding channel"
                className="group h-9 px-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-950 dark:hover:text-white flex items-center justify-center transition-all duration-200 cursor-pointer overflow-hidden disabled:opacity-35"
              >
                <X className="w-4 h-4 shrink-0" />
                <span className="max-w-0 opacity-0 group-hover:max-w-[68px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
                  Cancel
                </span>
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="pl-[52px] flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </form>
      ))}
    </div>
  );
}
