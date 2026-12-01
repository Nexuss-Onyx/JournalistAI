import React, { useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Check,
  Loader2,
  Lock,
  Plus,
  Radio,
  Send,
  UserMinus,
  VolumeX,
  X,
} from 'lucide-react';
import type { TelegramChannel } from '../types';
import { ChannelAvatar } from './BrandMark';

interface ChannelsViewProps {
  channels: TelegramChannel[];
  telegramStatus: {
    connected: boolean;
    apiIdConfigured: boolean;
    sessionConfigured: boolean;
  };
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
}

export function ChannelsView({
  channels,
  telegramStatus,
  readOnly = false,
  onToggleChannel,
  onUnfollowChannel,
  onAddChannel,
  onFilterByChannel,
}: ChannelsViewProps) {
  const [addingOpen, setAddingOpen] = useState(false);
  const [channelInput, setChannelInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        baselineMessageId:
          typeof data.latestMessageId === 'number' && Number.isFinite(data.latestMessageId)
            ? data.latestMessageId
            : null,
      });

      if (!result.added) {
        setError(result.error || 'Channel is already in your list.');
        return;
      }

      setChannelInput('');
      setAddingOpen(false);
      setError(null);
    } catch {
      setError('Network error while checking Telegram channel.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="divide-y divide-neutral-200 dark:divide-neutral-900">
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
                  ? 'Monitoring every 60s for new original messages published after each channel is added.'
                  : 'Add public Telegram channels below to monitor for new original messages published after adding.'}
            </p>
          </div>
        </div>
      </div>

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
