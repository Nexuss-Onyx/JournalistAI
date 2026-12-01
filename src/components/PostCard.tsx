import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Repeat2,
  Languages,
  MessageCircle,
  ThumbsUp,
  ThumbsDown,
  BarChart2,
  Bookmark,
  MoreHorizontal,
  Sparkles,
  FilePenLine,
  Send,
} from 'lucide-react';
import type { NewsPost } from '../types';
import { ChannelAvatar } from './BrandMark';
import { MediaAlbumGrid } from './MediaAlbumGrid';

interface PostCardProps {
  post: NewsPost;
  readOnly?: boolean;
  onVote: (postId: string, direction: 'up' | 'down') => void;
  onOpenComments: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onMarkViewed: (postId: string) => void;
  onSendPostToDraft?: (post: NewsPost) => void;
  onSendPostToChannel?: (post: NewsPost) => void;
}

export function PostCard({
  post,
  readOnly = false,
  onVote,
  onOpenComments,
  onToggleBookmark,
  onMarkViewed,
  onSendPostToDraft,
  onSendPostToChannel,
}: PostCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (post.viewed) return;
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry?.isIntersecting && entry.intersectionRatio >= 0.45) {
          if (!timer) {
            timer = setTimeout(() => {
              onMarkViewed(post.id);
            }, 300);
          }
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: [0.45] }
    );

    observer.observe(node);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [post.id, post.viewed, onMarkViewed]);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const isRawOriginalOnly = Boolean(post.rawPulled && !post.amharicText.trim());
  const hasOriginalSource = Boolean(!isRawOriginalOnly && post.originalText.trim());
  const displayBody = isRawOriginalOnly ? post.originalText : post.amharicText;
  const isLong = displayBody.length > 195;
  const visibleBody =
    isLong && !expanded
      ? `${displayBody.slice(0, 195).trimEnd()}...`
      : displayBody;

  return (
    <article
      ref={cardRef}
      data-testid={`post-card-${post.id}`}
      className="px-4 sm:px-6 py-4 border-b border-neutral-200 dark:border-neutral-800/80 hover:bg-neutral-50/70 dark:hover:bg-white/[0.03] transition-colors"
    >
      <div className="flex gap-3">
        <ChannelAvatar
          name={post.sourceName}
          handle={post.sourceHandle}
          className="w-9 h-9 sm:w-10 sm:h-10"
        />

        <div className="flex-1 min-w-0">
          {/* Header line */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 text-sm">
              <span className="font-semibold text-neutral-950 dark:text-neutral-50 truncate">
                {post.sourceName}
              </span>
              {post.verified && (
                <BadgeCheck
                  className="w-4 h-4 shrink-0 text-neutral-900 dark:text-neutral-100"
                  aria-label="Verified channel"
                />
              )}
              <span className="text-neutral-500 dark:text-neutral-500 truncate max-w-[92px] sm:max-w-none">
                {post.sourceHandle}
              </span>
              <span aria-hidden="true" className="text-neutral-400 dark:text-neutral-600 shrink-0">
                ·
              </span>
              <time className="text-neutral-500 dark:text-neutral-500 font-mono text-xs tabular-nums shrink-0">
                {post.timestamp}
              </time>
              {post.adjusted && (
                <Sparkles
                  className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0 ml-0.5"
                  aria-label="AI adjusted"
                />
              )}
            </div>

            <div className="flex items-center shrink-0 relative" ref={menuRef}>
              {hasOriginalSource && (
                <button
                  type="button"
                  onClick={() => setShowOriginal((prev) => !prev)}
                  aria-label={showOriginal ? 'Hide original English text' : 'Show original English text'}
                  aria-pressed={showOriginal}
                  title="Toggle original source"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    showOriginal
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-black'
                      : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label={`More actions for ${post.sourceName} post`}
                aria-expanded={menuOpen}
                className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-10 w-48 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 shadow-lg py-1 z-20"
                >
                  {!readOnly && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenComments(post.id);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Instruct AI editor</span>
                    </button>
                  )}
                  {!readOnly && onSendPostToDraft && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSendPostToDraft(post);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                    >
                      <FilePenLine className="w-3.5 h-3.5" />
                      <span>Save to Drafts</span>
                    </button>
                  )}
                  {!readOnly && onSendPostToChannel && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSendPostToChannel(post);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send to Channel</span>
                    </button>
                  )}
                  {hasOriginalSource && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setShowOriginal((prev) => !prev);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Languages className="w-3.5 h-3.5" />
                      <span>{showOriginal ? 'Hide source' : 'View source'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Forwarded metadata line */}
          {post.forwardedFrom && (
            <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 mb-1.5">
              <Repeat2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Forwarded from {post.forwardedFrom}</span>
            </div>
          )}

          {/* Main post text (original pulled text or translated Amharic) */}
          {displayBody && (
            <div className="mt-1">
              <p
                lang={isRawOriginalOnly ? undefined : 'am'}
                className={`${
                  isRawOriginalOnly ? '' : 'font-[family-name:var(--font-ethiopic)]'
                } text-[15px] leading-[1.6] text-neutral-950 dark:text-neutral-100 whitespace-pre-line break-words max-w-[76ch]`}
              >
                {visibleBody}
              </p>
              {isLong && (
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  className="mt-1 text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                >
                  {expanded ? 'Show less' : 'Show more'}
                </button>
              )}
            </div>
          )}

          {/* Original Source Toggle Block */}
          {showOriginal && hasOriginalSource && (
            <div className="mt-2.5 p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mb-1">
                <Languages className="w-3 h-3" />
                <span>Original</span>
              </div>
              <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
                {post.originalText}
              </p>
            </div>
          )}

          {/* Telegram-Grouped Media Attachment */}
          <MediaAlbumGrid items={post.mediaItems} />

          {/* Action Row: Comment (Instagram AI Sheet), Thumbs Up, Thumbs Down, Views, Bookmark & Share */}
          <div className="mt-2.5 -ml-2 flex items-center justify-between text-neutral-500 dark:text-neutral-500">
            <div className="flex items-center gap-1 sm:gap-3">
              {/* Comment / Instruct AI */}
              <button
                type="button"
                onClick={() => onOpenComments(post.id)}
                aria-label={`Open AI adjustment comments for ${post.sourceName} post (${post.comments.length})`}
                className="min-h-[40px] px-2 rounded-full flex items-center gap-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
              >
                <MessageCircle className="w-[18px] h-[18px]" strokeWidth={1.75} />
                <span className="text-xs font-mono tabular-nums">
                  {post.comments.length}
                </span>
              </button>

              {/* Thumbs Up */}
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (!readOnly) onVote(post.id, 'up');
                }}
                aria-label={`Thumbs up ${post.sourceName} post (${post.upCount})`}
                aria-pressed={post.vote === 'up'}
                className={`min-h-[40px] px-2.5 rounded-full flex items-center gap-1.5 transition-colors disabled:opacity-55 ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
                  post.vote === 'up'
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black font-medium'
                    : readOnly
                      ? ''
                      : 'hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <ThumbsUp
                  className="w-[17px] h-[17px]"
                  strokeWidth={post.vote === 'up' ? 2.25 : 1.75}
                />
                <span className="text-xs font-mono tabular-nums">{post.upCount}</span>
              </button>

              {/* Thumbs Down */}
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (!readOnly) onVote(post.id, 'down');
                }}
                aria-label={`Thumbs down ${post.sourceName} post (${post.downCount})`}
                aria-pressed={post.vote === 'down'}
                className={`min-h-[40px] px-2.5 rounded-full flex items-center gap-1.5 transition-colors disabled:opacity-55 ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
                  post.vote === 'down'
                    ? 'bg-neutral-800 text-white dark:bg-neutral-200 dark:text-black font-medium'
                    : readOnly
                      ? ''
                      : 'hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <ThumbsDown
                  className="w-[17px] h-[17px]"
                  strokeWidth={post.vote === 'down' ? 2.25 : 1.75}
                />
                <span className="text-xs font-mono tabular-nums">{post.downCount}</span>
              </button>

              {/* Real View Counter */}
              <span
                className={`min-h-[40px] px-2 flex items-center gap-1.5 select-none transition-colors ${
                  post.viewed
                    ? 'text-neutral-700 dark:text-neutral-300'
                    : 'text-neutral-400 dark:text-neutral-600'
                }`}
                aria-label={`${post.viewsCount} views${post.viewed ? ', viewed' : ''}`}
              >
                <BarChart2 className="w-[17px] h-[17px]" strokeWidth={post.viewed ? 2.1 : 1.75} />
                <span className="text-xs font-mono tabular-nums">{post.viewsCount}</span>
              </span>
            </div>

            <div className="flex items-center">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (!readOnly) onToggleBookmark(post.id);
                }}
                aria-label={post.bookmarked ? 'Remove bookmark' : 'Bookmark post'}
                aria-pressed={post.bookmarked}
                className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors disabled:opacity-55 ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
                  post.bookmarked
                    ? 'text-neutral-950 dark:text-white'
                    : readOnly
                      ? ''
                      : 'hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Bookmark
                  className="w-[17px] h-[17px]"
                  strokeWidth={1.75}
                  fill={post.bookmarked ? 'currentColor' : 'none'}
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
