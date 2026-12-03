import React from 'react';
import {
  BadgeCheck,
  Bookmark,
  Compass,
  Search,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import type { ExploreFilter, NewsPost, TelegramChannel } from '../types';
import { ChannelAvatar } from './BrandMark';
import { PostCard } from './PostCard';

interface ExploreViewProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  exploreFilter: ExploreFilter;
  onChangeFilter: (filter: ExploreFilter) => void;
  counts: {
    liked: number;
    disliked: number;
    bookmarked: number;
  };
  posts: NewsPost[];
  channels: TelegramChannel[];
  selectedChannelId: string | null;
  sendingPostIds?: Set<string>;
  polishingPostIds?: Set<string>;
  targetChannelLabel?: string;
  readOnly?: boolean;
  onSelectChannel: (channelId: string | null) => void;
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

const FILTER_BUTTONS: {
  id: Exclude<ExploreFilter, null>;
  label: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'liked', label: 'Liked', Icon: ThumbsUp },
  { id: 'disliked', label: 'Disliked', Icon: ThumbsDown },
  { id: 'bookmarked', label: 'Bookmark', Icon: Bookmark },
];

export function ExploreView({
  searchQuery,
  onSearchChange,
  exploreFilter,
  onChangeFilter,
  counts,
  posts,
  channels,
  selectedChannelId,
  sendingPostIds,
  polishingPostIds,
  targetChannelLabel = '@united_editor',
  readOnly = false,
  onSelectChannel,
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
}: ExploreViewProps) {
  const showDiscoveryModules =
    exploreFilter === null && !searchQuery.trim() && selectedChannelId === null;

  const mediaHighlights = posts.filter((p) => (p.mediaItems?.length ?? 0) > 0).slice(0, 4);

  const emptyMessage =
    exploreFilter === 'liked'
      ? 'No liked posts yet'
      : exploreFilter === 'disliked'
      ? 'No disliked posts yet'
      : exploreFilter === 'bookmarked'
      ? 'No bookmarked posts yet'
      : channels.length === 0 && posts.length === 0
      ? 'No channel messages yet'
      : 'No matching posts';

  const emptyHint =
    exploreFilter === 'liked'
      ? 'Tap thumbs up on any post to collect it here.'
      : exploreFilter === 'disliked'
      ? 'Posts you flag with thumbs down will appear here.'
      : exploreFilter === 'bookmarked'
      ? 'Save posts with the bookmark icon to revisit them anytime.'
      : channels.length === 0 && posts.length === 0
      ? 'Add a Telegram channel to fetch original messages and explore them here.'
      : 'Try a different keyword or clear an active filter.';

  return (
    <section aria-label="Explore" data-testid="explore-view">
      {/* Top Search Bar + 3 Filter Buttons (Liked, Disliked, Bookmark) */}
      <div className="sticky top-[53px] z-20 px-4 sm:px-6 pt-3 pb-3 bg-white/90 dark:bg-black/85 backdrop-blur-xl border-b border-neutral-200 dark:border-neutral-800/80 space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search Amharic posts, channels, or source..."
            aria-label="Search explore"
            className="w-full h-10 pl-10 pr-9 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-transparent focus:border-neutral-300 dark:focus:border-neutral-700 text-sm text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear explore search"
              className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Explore filters">
          {FILTER_BUTTONS.map(({ id, label, Icon }) => {
            const active = exploreFilter === id;
            const count = counts[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeFilter(active ? null : id)}
                aria-pressed={active}
                data-testid={`explore-filter-${id}`}
                className={`h-9 px-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-neutral-950 text-white border-neutral-950 dark:bg-white dark:text-black dark:border-white font-semibold'
                    : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                }`}
              >
                <Icon
                  className="w-3.5 h-3.5 shrink-0"
                  strokeWidth={active ? 2.25 : 1.75}
                />
                <span className="truncate">{label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    active ? 'opacity-80' : 'text-neutral-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Discovery Modules when browsing Explore Overview */}
      {showDiscoveryModules && (
        <>
          {/* Channels Quick Strip */}
          {channels.length > 0 && (
            <div className="px-3 sm:px-4 py-3 border-b border-neutral-200 dark:border-neutral-900">
              <div className="flex items-center gap-2 overflow-x-auto">
                {channels.map((channel) => (
                  <button
                    key={channel.id}
                    type="button"
                    onClick={() => onSelectChannel(channel.id)}
                    className="shrink-0 h-10 pl-1.5 pr-3 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <ChannelAvatar
                      name={channel.name}
                      handle={channel.handle}
                      className="w-7 h-7"
                    />
                    <span className="text-xs font-medium text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                      {channel.name}
                    </span>
                    {channel.verified && (
                      <BadgeCheck className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                    )}
                    <span className="text-[11px] font-mono tabular-nums text-neutral-500">
                      {channel.postCount}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Visual Media Highlights Strip */}
          {mediaHighlights.length > 0 && (
            <div className="px-3 sm:px-4 py-3 border-b border-neutral-200 dark:border-neutral-900">
              <div className="flex items-center gap-2.5 overflow-x-auto">
                {mediaHighlights.map((post) => {
                  const thumb = post.mediaItems?.[0];
                  if (!thumb) return null;
                  return (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => onOpenComments(post.id)}
                      aria-label={`Inspect ${post.sourceName} media dispatch`}
                      className="group relative w-40 sm:w-44 aspect-[16/10] shrink-0 rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-950 text-left cursor-pointer"
                    >
                      {thumb.type === 'image' ? (
                        <img
                          src={thumb.url}
                          alt={thumb.alt || post.sourceName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover grayscale contrast-110 group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      ) : (
                        <video
                          src={thumb.url}
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-cover"
                        />
                      )}
                      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent">
                        <p className="text-[11px] font-medium text-white truncate">
                          {post.sourceName}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Active Channel Pill inside Explore if selected */}
      {selectedChannelId && (
        <div className="px-4 py-2.5 bg-neutral-50 dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-900 flex items-center justify-between text-xs">
          <span className="text-neutral-600 dark:text-neutral-400">
            Channel filter active
          </span>
          <button
            type="button"
            onClick={() => onSelectChannel(null)}
            className="text-neutral-500 hover:text-neutral-950 dark:hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>
      )}

      {/* Results List */}
      {posts.length === 0 ? (
        <div className="px-6 py-20 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-400 mb-3">
            <Compass className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {emptyMessage}
          </p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs">{emptyHint}</p>
          {(exploreFilter || searchQuery || selectedChannelId) && (
            <button
              type="button"
              onClick={() => {
                onChangeFilter(null);
                onSearchChange('');
                onSelectChannel(null);
              }}
              className="mt-4 h-9 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium cursor-pointer"
            >
              Reset explore
            </button>
          )}
        </div>
      ) : (
        <div>
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              readOnly={readOnly}
              sendingToChannel={sendingPostIds?.has(post.id)}
              polishingPost={polishingPostIds?.has(post.id)}
              targetChannelLabel={targetChannelLabel}
              onVote={onVote}
              onOpenComments={onOpenComments}
              onToggleBookmark={onToggleBookmark}
              onMarkViewed={onMarkViewed}
              onReactPost={onReactPost}
              onCopyPost={onCopyPost}
              onDeletePost={onDeletePost}
              onSendPostToDraft={onSendPostToDraft}
              onSendPostToChannel={onSendPostToChannel}
              onPolishPost={onPolishPost}
              onPolishAndSendPost={onPolishAndSendPost}
            />
          ))}
        </div>
      )}
    </section>
  );
}
