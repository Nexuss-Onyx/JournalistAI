import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  Copy,
  Languages,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { GroupMessageReaction } from '../types';

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '👏', '😂', '😮'];

const EXTRA_REACTIONS = [
  '⚽',
  '🏆',
  '🎯',
  '⚡',
  '🙏',
  '💯',
  '👀',
  '✅',
  '🎉',
  '😭',
  '📰',
  '✍️',
];

export interface PostContextMenuTarget {
  postId: string;
  reactions: GroupMessageReaction[];
  x: number;
  y: number;
}

interface PostContextMenuProps {
  target: PostContextMenuTarget | null;
  readOnly?: boolean;
  hasOriginalSource: boolean;
  showOriginal: boolean;
  switchLanguageLabel?: string;
  canInstructAi: boolean;
  canSendToDraft: boolean;
  canSendToChannel: boolean;
  canPolishPost?: boolean;
  sendToChannelLabel?: string;
  onClose: () => void;
  onSelectReaction: (emoji: string) => void;
  onCopy: () => void;
  onDelete?: () => void;
  onInstructAi?: () => void;
  onSendToDraft?: () => void;
  onSendToChannel?: () => void;
  onPolishPost?: () => void;
  onPolishAndSendPost?: () => void;
  onToggleOriginal?: () => void;
}

export function PostContextMenu({
  target,
  readOnly = false,
  hasOriginalSource,
  showOriginal,
  switchLanguageLabel,
  canInstructAi,
  canSendToDraft,
  canSendToChannel,
  canPolishPost = false,
  sendToChannelLabel,
  onClose,
  onSelectReaction,
  onCopy,
  onDelete,
  onInstructAi,
  onSendToDraft,
  onSendToChannel,
  onPolishPost,
  onPolishAndSendPost,
  onToggleOriginal,
}: PostContextMenuProps) {
  const [showAllEmojis, setShowAllEmojis] = useState(false);

  useEffect(() => {
    setShowAllEmojis(false);
  }, [target?.postId]);

  useEffect(() => {
    if (!target) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const menuWidth = 264;
  const secondaryCount =
    (canInstructAi ? 1 : 0) +
    (canPolishPost ? 1 : 0) +
    (canPolishPost && onPolishAndSendPost ? 1 : 0) +
    (canSendToDraft ? 1 : 0) +
    (canSendToChannel ? 1 : 0) +
    (hasOriginalSource ? 1 : 0);
  const baseActionCount = 1 + (!readOnly && onDelete ? 1 : 0) + secondaryCount;
  const estimatedHeight =
    (readOnly ? 16 : showAllEmojis ? 148 : 64) + baseActionCount * 42 + 16;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 844;

  const clampedLeft = Math.max(
    12,
    Math.min(target.x - menuWidth / 2, viewportW - menuWidth - 12)
  );
  const clampedTop = Math.max(
    16,
    Math.min(target.y, viewportH - estimatedHeight - 16)
  );

  const activeOwnerEmojis = new Set(
    target.reactions.filter((r) => r.reactedByOwner).map((r) => r.emoji)
  );

  const hasSecondaryActions =
    canInstructAi || canPolishPost || canSendToDraft || canSendToChannel || hasOriginalSource;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 dark:bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        role="menu"
        aria-label="Post actions"
        data-testid="post-context-menu"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: `${menuWidth}px`,
          left: `${clampedLeft}px`,
          top: `${clampedTop}px`,
        }}
        className="fixed rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shadow-2xl overflow-hidden text-neutral-950 dark:text-white"
      >
        {!readOnly && (
          <div className="p-2 border-b border-neutral-200 dark:border-neutral-900">
            <div className="flex items-center justify-between gap-1">
              {QUICK_REACTIONS.map((emoji) => {
                const active = activeOwnerEmojis.has(emoji);
                return (
                  <button
                    key={emoji}
                    type="button"
                    role="menuitem"
                    aria-label={`React with ${emoji}`}
                    data-testid={`post-ctx-react-${emoji}`}
                    onClick={() => {
                      onSelectReaction(emoji);
                      onClose();
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-base transition-transform active:scale-90 cursor-pointer ${
                      active
                        ? 'bg-neutral-950 text-white dark:bg-white dark:text-black ring-1 ring-neutral-400 dark:ring-neutral-600'
                        : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'
                    }`}
                  >
                    <span>{emoji}</span>
                  </button>
                );
              })}

              <button
                type="button"
                aria-label={showAllEmojis ? 'Show fewer emojis' : 'More reaction emojis'}
                aria-expanded={showAllEmojis}
                data-testid="post-ctx-more-emojis-btn"
                onClick={() => setShowAllEmojis((prev) => !prev)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              >
                {showAllEmojis ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
              </button>
            </div>

            {showAllEmojis && (
              <div
                data-testid="post-ctx-extra-emojis-grid"
                className="mt-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-900 grid grid-cols-6 gap-1"
              >
                {EXTRA_REACTIONS.map((emoji) => {
                  const active = activeOwnerEmojis.has(emoji);
                  return (
                    <button
                      key={emoji}
                      type="button"
                      role="menuitem"
                      aria-label={`React with ${emoji}`}
                      data-testid={`post-ctx-react-${emoji}`}
                      onClick={() => {
                        onSelectReaction(emoji);
                        onClose();
                      }}
                      className={`h-8 rounded-lg flex items-center justify-center text-base transition-transform active:scale-90 cursor-pointer ${
                        active
                          ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                          : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'
                      }`}
                    >
                      <span>{emoji}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="p-1.5 divide-y divide-neutral-100 dark:divide-neutral-900/70">
          <div>
            <button
              type="button"
              role="menuitem"
              data-testid="post-ctx-copy"
              onClick={() => {
                onCopy();
                onClose();
              }}
              className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-4 h-4 text-neutral-500 shrink-0" />
              <span>Copy</span>
            </button>

            {!readOnly && onDelete && (
              <button
                type="button"
                role="menuitem"
                data-testid="post-ctx-delete"
                onClick={() => {
                  onDelete();
                  onClose();
                }}
                className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Delete</span>
              </button>
            )}
          </div>

          {hasSecondaryActions && (
            <div className="pt-1">
              {canInstructAi && onInstructAi && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-instruct-ai"
                  onClick={() => {
                    onInstructAi();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>Instruct AI editor</span>
                </button>
              )}

              {canPolishPost && onPolishPost && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-polish"
                  onClick={() => {
                    onPolishPost();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>Polish to human post</span>
                </button>
              )}

              {canPolishPost && onPolishAndSendPost && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-polish-send"
                  onClick={() => {
                    onPolishAndSendPost();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-semibold text-neutral-950 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>Polish &amp; Post to channel</span>
                </button>
              )}

              {canSendToDraft && onSendToDraft && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-save-draft"
                  onClick={() => {
                    onSendToDraft();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <CalendarClock className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>Schedule for channel</span>
                </button>
              )}

              {canSendToChannel && onSendToChannel && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-send-channel"
                  onClick={() => {
                    onSendToChannel();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>{sendToChannelLabel || 'Send to Channel'}</span>
                </button>
              )}

              {hasOriginalSource && onToggleOriginal && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="post-ctx-toggle-source"
                  onClick={() => {
                    onToggleOriginal();
                    onClose();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Languages className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>{switchLanguageLabel ?? (showOriginal ? 'Hide source' : 'View source')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
