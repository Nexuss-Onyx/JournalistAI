import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Bot,
  Check,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  Send,
  ShieldCheck,
  UserMinus,
  VolumeX,
  X,
} from 'lucide-react';
import type { PublisherConfig, TelegramChannel } from '../types';
import {
  parseMultipleTelegramChannelInputs,
  type ParsedChannelBatchItem,
} from '../utils/feedLogic';
import { AGI_ADMIN_TITLE } from '../utils/publishingLogic';
import { computeInitialChannelBaseline } from '../utils/telegramPollParser';
import { ChannelAvatar } from './BrandMark';

interface PendingChannelCandidate {
  key: string;
  raw: string;
  id?: string;
  handle?: string;
  name: string;
  verified?: boolean;
  warning?: string | null;
  latestMessageId?: number | null;
  checkedAt?: number;
  status: 'checking' | 'ready' | 'error';
  error?: string;
}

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
  operationsPaused?: boolean;
  pauseReason?: 'manual' | 'rate_limit' | null;
  pauseTogglePending?: boolean;
  readOnly?: boolean;
  onToggleOperationsPause?: () => void;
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
  operationsPaused = false,
  pauseReason = null,
  pauseTogglePending = false,
  readOnly = false,
  onToggleOperationsPause,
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
  const [pendingCandidates, setPendingCandidates] = useState<PendingChannelCandidate[]>([]);
  const pendingKeysRef = useRef<Set<string>>(new Set());
  const activeBatchControllersRef = useRef<Set<AbortController>>(new Set());

  const [destInput, setDestInput] = useState(publisherConfig.targetChannel || '@united_editor');
  const [verifyingDest, setVerifyingDest] = useState(false);
  const [destFeedback, setDestFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const existingChannelKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const ch of channels) {
      keys.add(ch.id.toLowerCase());
      keys.add(ch.handle.toLowerCase());
    }
    return keys;
  }, [channels]);

  useEffect(() => {
    setDestInput(publisherConfig.targetChannel || '@united_editor');
  }, [publisherConfig.targetChannel]);

  useEffect(() => {
    const keys = new Set<string>();
    for (const c of pendingCandidates) {
      keys.add(c.key);
    }
    pendingKeysRef.current = keys;
  }, [pendingCandidates]);

  useEffect(() => {
    return () => {
      for (const controller of activeBatchControllersRef.current) {
        controller.abort();
      }
      activeBatchControllersRef.current.clear();
    };
  }, []);

  async function resolveCandidateChunks(
    itemsToFetch: Array<Extract<ParsedChannelBatchItem, { ok: true }>>,
    signal: AbortSignal
  ) {
    const chunkSize = 6;
    for (let i = 0; i < itemsToFetch.length; i += chunkSize) {
      if (signal.aborted) return;
      const chunk = itemsToFetch.slice(i, i + chunkSize);
      const chunkKeys = new Set(chunk.map((item) => item.id));

      try {
        const response = await fetch('/api/telegram/check-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inputs: chunk.map((item) => item.raw) }),
          signal,
        });

        const data = (await response.json()) as {
          ok?: boolean;
          results?: Array<{
            input?: string;
            valid?: boolean;
            id?: string;
            name?: string;
            handle?: string;
            verified?: boolean;
            warning?: string | null;
            latestMessageId?: number | null;
            checkedAt?: number;
            error?: string;
          }>;
        };

        if (signal.aborted) return;

        if (!response.ok || !Array.isArray(data.results)) {
          setPendingCandidates((prev) =>
            prev.map((c) =>
              chunkKeys.has(c.key)
                ? { ...c, status: 'error', error: 'Could not verify Telegram channel.' }
                : c
            )
          );
          continue;
        }

        const resultByKey = new Map<string, (typeof data.results)[number]>();
        for (let idx = 0; idx < chunk.length; idx += 1) {
          const fallbackKey = chunk[idx].id;
          const resItem = data.results[idx];
          if (resItem) {
            resultByKey.set(resItem.id || fallbackKey, resItem);
          }
        }

        setPendingCandidates((prev) =>
          prev.map((candidate) => {
            if (!chunkKeys.has(candidate.key)) return candidate;
            const resItem = resultByKey.get(candidate.key);
            if (!resItem || !resItem.valid || !resItem.id || !resItem.name || !resItem.handle) {
              return {
                ...candidate,
                status: 'error',
                error: resItem?.error || 'Could not verify Telegram channel.',
              };
            }
            return {
              ...candidate,
              id: resItem.id,
              name: resItem.name,
              handle: resItem.handle,
              verified: Boolean(resItem.verified),
              warning: resItem.warning ?? null,
              latestMessageId: resItem.latestMessageId ?? null,
              checkedAt:
                typeof resItem.checkedAt === 'number' ? resItem.checkedAt : Date.now(),
              status: 'ready',
              error: undefined,
            };
          })
        );
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        setPendingCandidates((prev) =>
          prev.map((c) =>
            chunkKeys.has(c.key)
              ? { ...c, status: 'error', error: 'Network error while checking channel.' }
              : c
          )
        );
      }
    }
  }

  function startBatchFromParsed(parsed: ParsedChannelBatchItem[]) {
    if (readOnly || parsed.length === 0) return;
    setError(null);

    const newValidItems: Array<Extract<ParsedChannelBatchItem, { ok: true }>> = [];
    const additions: PendingChannelCandidate[] = [];
    const seenKeys = new Set(pendingKeysRef.current);

    for (const item of parsed) {
      if (item.ok) {
        if (seenKeys.has(item.id)) continue;
        seenKeys.add(item.id);
        additions.push({
          key: item.id,
          raw: item.raw,
          id: item.id,
          handle: item.handle,
          name: item.name,
          status: 'checking',
        });
        newValidItems.push(item);
      } else {
        const key = `invalid-${item.raw.toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        additions.push({
          key,
          raw: item.raw,
          name: item.raw,
          status: 'error',
          error: item.error,
        });
      }
    }

    if (additions.length === 0) return;
    pendingKeysRef.current = seenKeys;

    setPendingCandidates((prev) => {
      const existingKeys = new Set(prev.map((c) => c.key));
      const uniqueAdditions = additions.filter((c) => !existingKeys.has(c.key));
      return uniqueAdditions.length > 0 ? [...prev, ...uniqueAdditions] : prev;
    });

    if (newValidItems.length === 0) return;

    const controller = new AbortController();
    activeBatchControllersRef.current.add(controller);
    void resolveCandidateChunks(newValidItems, controller.signal).finally(() => {
      activeBatchControllersRef.current.delete(controller);
    });
  }

  function handleChannelInputChange(nextValue: string) {
    if (error) setError(null);
    const parsed = parseMultipleTelegramChannelInputs(nextValue);
    if (parsed.length >= 2 || (/\r|\n/.test(nextValue) && parsed.length >= 1)) {
      setChannelInput('');
      startBatchFromParsed(parsed);
      return;
    }
    setChannelInput(nextValue);
  }

  function handleApproveCandidate(candidate: PendingChannelCandidate) {
    if (readOnly || candidate.status !== 'ready' || !candidate.id || !candidate.handle) {
      return;
    }
    const result = onAddChannel({
      id: candidate.id,
      name: candidate.name,
      handle: candidate.handle,
      verified: candidate.verified,
      addedAt: candidate.checkedAt ?? Date.now(),
      baselineMessageId: computeInitialChannelBaseline(candidate.latestMessageId),
    });

    if (!result.added) {
      setPendingCandidates((prev) =>
        prev.map((item) =>
          item.key === candidate.key
            ? { ...item, error: result.error || 'Channel is already in your list.' }
            : item
        )
      );
      return;
    }

    if (candidate.warning) {
      setReachabilityWarning(candidate.warning);
    }

    pendingKeysRef.current.delete(candidate.key);
    const remainingCount = pendingCandidates.filter((item) => item.key !== candidate.key).length;
    setPendingCandidates((prev) => prev.filter((item) => item.key !== candidate.key));
    if (remainingCount === 0 && !channelInput.trim()) {
      setAddingOpen(false);
    }
  }

  function handleDismissCandidate(candidateKey: string) {
    pendingKeysRef.current.delete(candidateKey);
    setPendingCandidates((prev) => prev.filter((item) => item.key !== candidateKey));
  }

  async function handleCheckAndAdd(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    const raw = channelInput.trim();
    if (!raw || checking) return;

    const multiParsed = parseMultipleTelegramChannelInputs(raw);
    if (multiParsed.length >= 2) {
      setChannelInput('');
      startBatchFromParsed(multiParsed);
      return;
    }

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
        baselineMessageId: computeInitialChannelBaseline(data.latestMessageId),
      });

      if (!result.added) {
        setError(result.error || 'Channel is already in your list.');
        return;
      }

      setReachabilityWarning(data.warning ?? null);
      setChannelInput('');
      if (pendingCandidates.length === 0) {
        setAddingOpen(false);
      }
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
                  ? `Connected via ${botStatus.username || '@journalistairobot'} for direct sends, scheduled queue pacing, and autonomous AI posts to ${publisherConfig.targetChannel || '@united_editor'}.`
                  : `Default target: ${publisherConfig.targetChannel || '@united_editor'}. Add TELEGRAM_BOT_TOKEN in Secrets to connect @journalistairobot for live posting.`}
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
                ? `On — ${AGI_ADMIN_TITLE} posts breaking news live and paces slots across working hours to Midnight EAT.`
                : `Off — ${AGI_ADMIN_TITLE} organizes & schedules drafts by daypart without sending live automatically.`}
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
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Telegram Channel Poller
              </h2>
              <div className="flex items-center gap-2">
                {!readOnly && onToggleOperationsPause && (
                  <button
                    type="button"
                    onClick={onToggleOperationsPause}
                    disabled={pauseTogglePending}
                    data-testid="channels-pause-toggle-btn"
                    className={`h-7 px-2.5 rounded-full text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 ${
                      operationsPaused
                        ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                        : 'border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200/70 dark:hover:bg-neutral-900'
                    }`}
                  >
                    {operationsPaused ? (
                      <Play className="w-3 h-3" />
                    ) : (
                      <Pause className="w-3 h-3" />
                    )}
                    <span>{operationsPaused ? 'Resume' : 'Pause'}</span>
                  </button>
                )}
                <span
                  data-testid={readOnly ? 'channels-readonly-label' : undefined}
                  className="flex items-center gap-1 text-[11px] font-mono text-neutral-500"
                >
                  <Lock className="w-3 h-3" />
                  <span>
                    {readOnly
                      ? 'Read-only'
                      : operationsPaused
                        ? pauseReason === 'rate_limit'
                          ? 'Auto-Paused (429)'
                          : 'Paused'
                        : telegramStatus.connected
                          ? 'MTProto Live'
                          : 'Public Polling'}
                  </span>
                </span>
              </div>
            </div>
            <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
              {readOnly
                ? 'Read-only permission active. You can view channels and filter posts, while adding or modifying channels is disabled.'
                : operationsPaused
                  ? pauseReason === 'rate_limit'
                    ? 'Auto-paused because Gemini API keys hit rate limits (429). Unprocessed posts are blocked; resume once quota resets.'
                    : 'Operations paused. Channel listening and Gemini translations are stopped until you resume.'
                  : telegramStatus.connected
                    ? 'Listening strictly for new posts every 20s and translating them cleanly before presenting.'
                    : 'Add public Telegram channels below (or connect MTProto in Profile for private channels) to listen strictly for new posts every 20s.'}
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
        <div className="bg-neutral-50/70 dark:bg-neutral-950/70 divide-y divide-neutral-200 dark:divide-neutral-900">
          <form
            onSubmit={(e) => void handleCheckAndAdd(e)}
            data-testid="add-channel-inline-form"
            className="px-4 py-3.5 space-y-2.5"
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
                <textarea
                  rows={1}
                  autoFocus
                  value={channelInput}
                  disabled={checking}
                  onChange={(e) => handleChannelInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (channelInput.trim()) {
                        void handleCheckAndAdd(e);
                      }
                    }
                  }}
                  placeholder="t.me/link or paste links"
                  aria-label="Telegram channel link or username"
                  data-testid="add-channel-input"
                  className="w-full min-h-9 max-h-28 px-3 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500 resize-none leading-5"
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
                    for (const controller of activeBatchControllersRef.current) {
                      controller.abort();
                    }
                    activeBatchControllersRef.current.clear();
                    pendingKeysRef.current = new Set();
                    setPendingCandidates([]);
                    setAddingOpen(false);
                    setChannelInput('');
                    setError(null);
                  }}
                  aria-label="Cancel adding channel"
                  data-testid="cancel-add-channel-btn"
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
                className="pl-[52px] flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300 break-words"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </form>

          {pendingCandidates.map((candidate) => {
            const alreadyAdded = Boolean(
              (candidate.id && existingChannelKeys.has(candidate.id.toLowerCase())) ||
                (candidate.handle &&
                  existingChannelKeys.has(candidate.handle.toLowerCase()))
            );
            const subtitle =
              candidate.status === 'checking'
                ? `${candidate.handle || candidate.raw} · Checking...`
                : candidate.status === 'error'
                  ? candidate.error || 'Could not verify Telegram channel.'
                  : alreadyAdded
                    ? `${candidate.handle} · Already in list`
                    : candidate.warning
                      ? `${candidate.handle} · Preview unavailable`
                      : candidate.handle || candidate.raw;

            return (
              <div
                key={candidate.key}
                data-testid={`pending-channel-row-${candidate.key}`}
                className="px-4 py-3 flex items-center justify-between gap-3 bg-white/75 dark:bg-black/30 hover:bg-neutral-50/80 dark:hover:bg-neutral-950/70 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {candidate.status === 'checking' ? (
                    <div className="w-10 h-10 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center text-neutral-600 dark:text-neutral-300 shrink-0">
                      <Loader2 className="w-4 h-4 animate-spin" />
                    </div>
                  ) : candidate.status === 'error' ? (
                    <div className="w-10 h-10 rounded-full border border-neutral-300 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 flex items-center justify-center text-neutral-600 dark:text-neutral-400 shrink-0">
                      <AlertCircle className="w-4 h-4" />
                    </div>
                  ) : (
                    <ChannelAvatar
                      name={candidate.name}
                      handle={candidate.handle || candidate.raw}
                    />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                        {candidate.name}
                      </span>
                      {candidate.status === 'ready' && candidate.verified && (
                        <BadgeCheck className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-neutral-500 truncate">{subtitle}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={candidate.status !== 'ready' || alreadyAdded}
                    onClick={() => handleApproveCandidate(candidate)}
                    aria-label={`Add ${candidate.name}`}
                    data-testid={`confirm-pending-channel-${candidate.key}`}
                    className="group h-9 px-2.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-35 transition-all duration-200 cursor-pointer overflow-hidden"
                  >
                    {candidate.status === 'checking' ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Check className="w-4 h-4 shrink-0" />
                    )}
                    <span className="max-w-0 opacity-0 group-hover:max-w-[56px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
                      {alreadyAdded ? 'Added' : 'Add'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDismissCandidate(candidate.key)}
                    aria-label={`Remove ${candidate.handle || candidate.raw}`}
                    data-testid={`dismiss-pending-channel-${candidate.key}`}
                    className="group h-9 px-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-950 dark:hover:text-white flex items-center justify-center transition-all duration-200 cursor-pointer overflow-hidden"
                  >
                    <X className="w-4 h-4 shrink-0" />
                    <span className="max-w-0 opacity-0 group-hover:max-w-[68px] group-hover:opacity-100 group-hover:ml-1.5 transition-all duration-200 whitespace-nowrap text-xs font-medium overflow-hidden">
                      Remove
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
