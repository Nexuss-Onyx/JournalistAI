import React, { useEffect, useState } from 'react';
import { ChevronDown, Copy, Pin, PinOff, Plus, Reply } from 'lucide-react';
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

export interface ContextMenuTarget {
  messageId: string;
  senderName: string;
  text: string;
  isPinned: boolean;
  reactions: GroupMessageReaction[];
  x: number;
  y: number;
}

interface MessageContextMenuProps {
  target: ContextMenuTarget | null;
  onClose: () => void;
  onSelectReaction: (emoji: string) => void;
  onReply: () => void;
  onTogglePin: () => void;
  onCopy: () => void;
}

export function MessageContextMenu({
  target,
  onClose,
  onSelectReaction,
  onReply,
  onTogglePin,
  onCopy,
}: MessageContextMenuProps) {
  const [showAllEmojis, setShowAllEmojis] = useState(false);

  useEffect(() => {
    setShowAllEmojis(false);
  }, [target?.messageId]);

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
  const estimatedHeight = showAllEmojis ? 316 : 228;
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 844;

  const clampedLeft = Math.max(12, Math.min(target.x - menuWidth / 2, viewportW - menuWidth - 12));
  const clampedTop = Math.max(16, Math.min(target.y, viewportH - estimatedHeight - 16));

  const activeOwnerEmojis = new Set(
    target.reactions.filter((r) => r.reactedByOwner).map((r) => r.emoji)
  );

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
        aria-label="Message actions"
        data-testid="message-context-menu"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: `${menuWidth}px`,
          left: `${clampedLeft}px`,
          top: `${clampedTop}px`,
        }}
        className="fixed rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shadow-2xl overflow-hidden text-neutral-950 dark:text-white"
      >
        {/* Top Emoji Reaction Bar */}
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
                  data-testid={`ctx-react-${emoji}`}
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
              data-testid="ctx-more-emojis-btn"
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
              data-testid="ctx-extra-emojis-grid"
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
                    data-testid={`ctx-react-${emoji}`}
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

        {/* Context Actions: Reply, Pin / Unpin, Copy */}
        <div className="p-1.5 divide-y divide-neutral-100 dark:divide-neutral-900/70">
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-reply"
            onClick={() => {
              onReply();
              onClose();
            }}
            className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <Reply className="w-4 h-4 text-neutral-500 shrink-0" />
            <span>Reply</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-pin"
            onClick={() => {
              onTogglePin();
              onClose();
            }}
            className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            {target.isPinned ? (
              <>
                <PinOff className="w-4 h-4 text-neutral-500 shrink-0" />
                <span>Unpin</span>
              </>
            ) : (
              <>
                <Pin className="w-4 h-4 text-neutral-500 shrink-0" />
                <span>Pin</span>
              </>
            )}
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-copy"
            onClick={() => {
              onCopy();
              onClose();
            }}
            className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left text-xs font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <Copy className="w-4 h-4 text-neutral-500 shrink-0" />
            <span>Copy</span>
          </button>
        </div>
      </div>
    </div>
  );
}
