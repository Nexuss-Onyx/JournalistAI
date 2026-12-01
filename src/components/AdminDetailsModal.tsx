import React, { useState } from 'react';
import {
  BadgeCheck,
  Bell,
  BellOff,
  Check,
  Copy,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type { TelegramUserProfile } from '../types';
import { ProfileAvatar } from './BrandMark';

interface AdminDetailsModalProps {
  admin: TelegramUserProfile | null;
  isOwner?: boolean;
  stats: {
    photosCount: number;
    linksCount: number;
    groupsInCommon: number;
  };
  onClose: () => void;
  onFocusChat: () => void;
  onToggleMute: (adminId: string) => void;
  onRefreshTelegram: (admin: TelegramUserProfile) => Promise<void>;
  onRemoveAdmin: (adminId: string) => void;
}

export function AdminDetailsModal({
  admin,
  isOwner = true,
  stats,
  onClose,
  onFocusChat,
  onToggleMute,
  onRefreshTelegram,
  onRemoveAdmin,
}: AdminDetailsModalProps) {
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  if (!admin) return null;

  function handleCopyUsername() {
    if (!admin) return;
    navigator.clipboard?.writeText(admin.username).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  async function handleRefresh() {
    if (!admin || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshTelegram(admin);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${admin.name} Telegram details`}
      data-testid="admin-details-modal"
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full sm:max-w-[400px] max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 shadow-2xl">
        {/* Header Bar */}
        <div className="sticky top-0 z-10 px-4 py-3.5 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-900 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
            User Info
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin details"
            className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Centered Telegram Profile Hero */}
        <div className="px-5 pt-6 pb-5 flex flex-col items-center text-center border-b border-neutral-200 dark:border-neutral-900">
          <ProfileAvatar
            name={admin.name}
            username={admin.username}
            avatarUrl={admin.avatarUrl}
            className="w-20 h-20"
            textSizeClass="text-xl"
          />

          <div className="mt-3 flex items-center justify-center gap-1.5">
            <h4 className="text-lg font-bold tracking-tight text-neutral-950 dark:text-white">
              {admin.name}
            </h4>
            {admin.verified && (
              <BadgeCheck className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
            )}
          </div>

          <p className="mt-0.5 text-xs text-neutral-500">
            {admin.muted ? `${admin.lastSeen} · read-only` : admin.lastSeen}
          </p>

          {/* Quick Action Strip */}
          <div className={`mt-5 w-full grid ${isOwner ? 'grid-cols-4' : 'grid-cols-2'} gap-2`}>
            <button
              type="button"
              onClick={() => {
                onClose();
                onFocusChat();
              }}
              className="py-2.5 px-2 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-neutral-950 dark:text-white transition-colors cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span className="text-[11px] font-medium whitespace-nowrap">Message</span>
            </button>

            {isOwner && (
              <button
                type="button"
                onClick={() => onToggleMute(admin.id)}
                aria-pressed={Boolean(admin.muted)}
                aria-label={
                  admin.muted
                    ? `Unmute ${admin.name} (restore write permission)`
                    : `Mute ${admin.name} (read-only permission)`
                }
                data-testid="modal-mute-admin-btn"
                className={`py-2.5 px-2 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  admin.muted
                    ? 'bg-neutral-950 text-white border-neutral-950 dark:bg-white dark:text-black dark:border-white'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-950 dark:text-white'
                }`}
              >
                {admin.muted ? (
                  <BellOff className="w-4 h-4" />
                ) : (
                  <Bell className="w-4 h-4" />
                )}
                <span className="text-[11px] font-medium whitespace-nowrap">
                  {admin.muted ? 'Read-only' : 'Mute'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="py-2.5 px-2 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-neutral-950 dark:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              {refreshing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              <span className="text-[11px] font-medium whitespace-nowrap">Sync</span>
            </button>

            {isOwner && (
              <button
                type="button"
                onClick={() => onRemoveAdmin(admin.id)}
                aria-label={`Remove admin ${admin.name}`}
                data-testid="remove-admin-btn"
                className="py-2.5 px-2 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 flex flex-col items-center justify-center gap-1 text-neutral-700 dark:text-neutral-300 transition-colors cursor-pointer"
              >
                <UserMinus className="w-4 h-4" />
                <span className="text-[11px] font-medium whitespace-nowrap">Remove</span>
              </button>
            )}
          </div>
        </div>

        {/* Telegram Identity Details */}
        <div className="divide-y divide-neutral-200 dark:divide-neutral-900">
          <div className="px-5 py-3.5">
            <p className="text-sm text-neutral-950 dark:text-neutral-100 leading-relaxed whitespace-pre-line">
              {admin.bio || 'No public Telegram bio set.'}
            </p>
            <span className="mt-1 block text-xs text-neutral-500">Bio</span>
          </div>

          <div className="px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-neutral-950 dark:text-white truncate">
                {admin.username}
              </p>
              <span className="mt-0.5 block text-xs text-neutral-500">Username</span>
            </div>
            <button
              type="button"
              onClick={handleCopyUsername}
              aria-label="Copy username"
              className="h-9 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="px-5 py-3.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-neutral-950 dark:text-white">
                Desk Admin · {admin.muted ? 'Read-only (Muted)' : admin.fetchedFromTelegram ? 'Telegram Synced' : 'App Linked'}
              </p>
              <span className="mt-0.5 block text-xs text-neutral-500">Role & App Access</span>
            </div>
            <ShieldCheck className="w-4 h-4 text-neutral-500 shrink-0" />
          </div>
        </div>

        {/* Shared Activity Rows (matching Reference 1 bottom rows in monochrome) */}
        <div className="border-t-4 border-neutral-100 dark:border-neutral-900 divide-y divide-neutral-200/70 dark:divide-neutral-900">
          <div className="px-5 py-3 flex items-center gap-3.5 text-sm text-neutral-800 dark:text-neutral-200">
            <ImageIcon className="w-4 h-4 text-neutral-500 shrink-0" />
            <span className="font-mono tabular-nums text-xs font-semibold">
              {stats.photosCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {stats.photosCount === 1 ? 'photo' : 'photos'}
            </span>
          </div>

          <div className="px-5 py-3 flex items-center gap-3.5 text-sm text-neutral-800 dark:text-neutral-200">
            <Link2 className="w-4 h-4 text-neutral-500 shrink-0" />
            <span className="font-mono tabular-nums text-xs font-semibold">
              {stats.linksCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {stats.linksCount === 1 ? 'shared link' : 'shared links'}
            </span>
          </div>

          <div className="px-5 py-3 flex items-center gap-3.5 text-sm text-neutral-800 dark:text-neutral-200">
            <Users className="w-4 h-4 text-neutral-500 shrink-0" />
            <span className="font-mono tabular-nums text-xs font-semibold">
              {admin.groupsInCommon ?? stats.groupsInCommon}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {(admin.groupsInCommon ?? stats.groupsInCommon) === 1
                ? 'channel in common'
                : 'channels in common'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
