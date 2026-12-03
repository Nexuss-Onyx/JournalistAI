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
  CheckCircle2,
  Loader2,
  MoreHorizontal,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { NewsPost } from '../types';
import {
  getAvailablePostLanguages,
  getNextPostLanguage,
  resolvePostDisplayContent,
  type PostDisplayLanguage,
} from '../utils/feedLogic';
import { ChannelAvatar } from './BrandMark';
import { MediaAlbumGrid } from './MediaAlbumGrid';
import { PostContextMenu } from './PostContextMenu';

interface PostCardProps {
  post: NewsPost;
  readOnly?: boolean;
  sendingToChannel?: boolean;
  polishingPost?: boolean;
  targetChannelLabel?: string;
  onVote: (postId: string, direction: 'up' | 'down') => void;
  onOpenComments: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onMarkViewed: (postId: string) => void;
  onReactPost?: (postId: string, emoji: string) => void;
  onCopyPost?: (post: NewsPost) => void;
  onDeletePost?: (postId: string) => void;
  onSendPostToDraft?: (post: NewsPost) => void;
  onSendPostToChannel?: (post: NewsPost) => void;
  onPolishPost?: (post: NewsPost) => void;
  onPolishAndSendPost?: (post: NewsPost) => void;
}

export function PostCard({
  post,
  readOnly = false,
  sendingToChannel = false,
  polishingPost = false,
  targetChannelLabel = '@united_editor',
  onVote,
  onOpenComments,
  onToggleBookmark,
  onMarkViewed,
  onReactPost,
  onCopyPost,
  onDeletePost,
  onSendPostToDraft,
  onSendPostToChannel,
  onPolishPost,
  onPolishAndSendPost,
}: PostCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [displayLanguage, setDisplayLanguage] = useState<PostDisplayLanguage>('amharic');
  const [contextCoords, setContextCoords] = useState<{ x: number; y: number } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const longPressTimerRef = useRef<number | null>(null);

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
    return () => {
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const availableLanguages = getAvailablePostLanguages(post);
  const canSwitchLanguage = availableLanguages.length > 1;
  const resolvedDisplay = resolvePostDisplayContent(post, displayLanguage);
  const nextLanguage = getNextPostLanguage(resolvedDisplay.language, availableLanguages);
  const nextDisplayMeta = resolvePostDisplayContent(post, nextLanguage);
  const displayBody = resolvedDisplay.text;
  const isLong = displayBody.length > 195;
  const visibleBody =
    isLong && !expanded
      ? `${displayBody.slice(0, 195).trimEnd()}...`
      : displayBody;
  const reactions = post.reactions ?? [];

  function handleCycleLanguage() {
    if (!canSwitchLanguage) return;
    setDisplayLanguage((prev) => getNextPostLanguage(prev, availableLanguages));
  }

  function openMenuAt(x: number, y: number) {
    setContextCoords({ x, y });
  }

  return (
    <article
      ref={cardRef}
      data-testid={`post-card-${post.id}`}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input, textarea')) return;
        e.preventDefault();
        openMenuAt(e.clientX, e.clientY);
      }}
      onTouchStart={(e) => {
        const touch = e.touches[0];
        if (!touch) return;
        const tx = touch.clientX;
        const ty = touch.clientY;
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
        }
        longPressTimerRef.current = window.setTimeout(() => {
          openMenuAt(tx, ty);
        }, 420);
      }}
      onTouchEnd={() => {
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }}
      onTouchMove={() => {
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }}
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

            <div className="flex items-center gap-0.5 shrink-0 relative">
              {!readOnly && onPolishPost && (
                <button
                  type="button"
                  disabled={polishingPost}
                  data-testid={`post-polish-${post.id}`}
                  onClick={() => onPolishPost(post)}
                  aria-label="Polish into human Telegram post"
                  title={`Final Journalist AI · Humanize for ${targetChannelLabel}`}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {polishingPost ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                </button>
              )}

              {canSwitchLanguage && (
                <button
                  type="button"
                  data-testid={`post-lang-switch-${post.id}`}
                  onClick={handleCycleLanguage}
                  aria-label={`Viewing ${resolvedDisplay.fullLabel}. Switch to ${nextDisplayMeta.fullLabel}`}
                  aria-pressed={resolvedDisplay.language !== 'amharic'}
                  title={`Viewing ${resolvedDisplay.fullLabel} · Click for ${nextDisplayMeta.fullLabel}`}
                  className={`h-8 rounded-full flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                    resolvedDisplay.language !== 'amharic'
                      ? 'px-2.5 bg-neutral-900 text-white dark:bg-white dark:text-black'
                      : 'w-8 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5 shrink-0" />
                  {resolvedDisplay.language !== 'amharic' && (
                    <span className="text-[10px] font-mono font-semibold tracking-tight">
                      {resolvedDisplay.shortLabel}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                data-testid={`post-menu-btn-${post.id}`}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  openMenuAt(rect.right - 24, rect.bottom + 6);
                }}
                aria-label={`More actions for ${post.sourceName} post`}
                aria-expanded={Boolean(contextCoords)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Forwarded metadata line */}
          {post.forwardedFrom && (
            <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 mb-1.5">
              <Repeat2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Forwarded from {post.forwardedFrom}</span>
            </div>
          )}

          {/* Main post text (cycles Amharic -> English -> Original for non-English, or Amharic <-> Original for English) */}
          {displayBody && (
            <div className="mt-1">
              <p
                lang={resolvedDisplay.langAttr}
                data-testid={`post-body-${post.id}`}
                data-language={resolvedDisplay.language}
                className={`${
                  resolvedDisplay.language === 'amharic'
                    ? 'font-[family-name:var(--font-ethiopic)]'
                    : ''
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

          {/* Telegram-Grouped Media Attachment */}
          <MediaAlbumGrid items={post.mediaItems} />

          {/* Interactive Emoji Reactions Bar */}
          {reactions.length > 0 && (
            <div
              data-testid={`post-reactions-${post.id}`}
              className="mt-2.5 flex items-center gap-1.5 flex-wrap"
            >
              {reactions.map((r) => (
                <button
                  key={r.emoji}
                  type="button"
                  disabled={readOnly}
                  data-testid={`post-reaction-${post.id}-${r.emoji}`}
                  onClick={() => {
                    if (!readOnly) onReactPost?.(post.id, r.emoji);
                  }}
                  aria-label={`${r.emoji} reaction (${r.count})`}
                  aria-pressed={Boolean(r.reactedByOwner)}
                  className={`h-7 px-2.5 rounded-full text-xs font-mono tabular-nums flex items-center gap-1 transition-colors ${
                    readOnly ? 'cursor-default' : 'cursor-pointer'
                  } ${
                    r.reactedByOwner
                      ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                      : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800'
                  }`}
                >
                  <span>{r.emoji}</span>
                  <span>{r.count}</span>
                </button>
              ))}
            </div>
          )}

          {/* Action Row: Comment (Instagram AI Sheet), Thumbs Up, Thumbs Down, Views, Send, Bookmark */}
          <div className="mt-2.5 -ml-2 flex items-center justify-between text-neutral-500 dark:text-neutral-500">
            <div className="flex items-center gap-0.5 sm:gap-2.5">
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

            <div className="flex items-center gap-0.5">
              {!readOnly && onSendPostToChannel && (
                <button
                  type="button"
                  disabled={sendingToChannel}
                  onClick={() => onSendPostToChannel(post)}
                  data-testid={`post-send-channel-${post.id}`}
                  aria-label={
                    post.publishedToChannelAt
                      ? `Re-send post to ${post.publishedChannelHandle || targetChannelLabel}`
                      : `Send post to ${targetChannelLabel}`
                  }
                  title={
                    post.publishedToChannelAt
                      ? `Sent to ${post.publishedChannelHandle || targetChannelLabel} · Click to re-send`
                      : `Post to ${targetChannelLabel}`
                  }
                  className={`h-8 px-2.5 rounded-full flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-55 ${
                    post.publishedToChannelAt
                      ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100 hover:bg-neutral-200 dark:hover:bg-neutral-800'
                      : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  {sendingToChannel ? (
                    <Loader2 className="w-[15px] h-[15px] animate-spin shrink-0" />
                  ) : post.publishedToChannelAt ? (
                    <CheckCircle2 className="w-[15px] h-[15px] shrink-0" strokeWidth={2} />
                  ) : (
                    <Send className="w-[15px] h-[15px] shrink-0" strokeWidth={1.85} />
                  )}
                  <span className="text-[11px] font-medium whitespace-nowrap">
                    {sendingToChannel
                      ? 'Sending'
                      : post.publishedToChannelAt
                        ? 'Sent'
                        : 'Send'}
                  </span>
                </button>
              )}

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

      <PostContextMenu
        target={
          contextCoords
            ? {
                postId: post.id,
                reactions,
                x: contextCoords.x,
                y: contextCoords.y,
              }
            : null
        }
        readOnly={readOnly}
        hasOriginalSource={canSwitchLanguage}
        showOriginal={resolvedDisplay.language !== 'amharic'}
        switchLanguageLabel={`Switch to ${nextDisplayMeta.fullLabel}`}
        canInstructAi={!readOnly}
        canSendToDraft={!readOnly && Boolean(onSendPostToDraft)}
        canSendToChannel={!readOnly && Boolean(onSendPostToChannel)}
        canPolishPost={!readOnly && Boolean(onPolishPost)}
        sendToChannelLabel={
          post.publishedToChannelAt
            ? `Re-send to ${post.publishedChannelHandle || targetChannelLabel}`
            : `Send to ${targetChannelLabel}`
        }
        onClose={() => setContextCoords(null)}
        onSelectReaction={(emoji) => onReactPost?.(post.id, emoji)}
        onCopy={() => onCopyPost?.(post)}
        onDelete={onDeletePost ? () => onDeletePost(post.id) : undefined}
        onInstructAi={() => onOpenComments(post.id)}
        onSendToDraft={onSendPostToDraft ? () => onSendPostToDraft(post) : undefined}
        onSendToChannel={onSendPostToChannel ? () => onSendPostToChannel(post) : undefined}
        onPolishPost={onPolishPost ? () => onPolishPost(post) : undefined}
        onPolishAndSendPost={onPolishAndSendPost ? () => onPolishAndSendPost(post) : undefined}
        onToggleOriginal={handleCycleLanguage}
      />
    </article>
  );
}
