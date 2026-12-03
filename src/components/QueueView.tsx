import React from 'react';
import {
  BadgeCheck,
  Clock,
  ListOrdered,
  Loader2,
  Pause,
  Play,
  Repeat2,
  Trash2,
} from 'lucide-react';
import type { QueuedRawPost } from '../types';
import { ChannelAvatar } from './BrandMark';
import { MediaAlbumGrid } from './MediaAlbumGrid';

interface QueueViewProps {
  items: QueuedRawPost[];
  processingPostId: string | null;
  drainingAll: boolean;
  operationsPaused?: boolean;
  readOnly?: boolean;
  onProcessItem: (postId: string) => void;
  onProcessAll: () => void;
  onRemoveItem: (postId: string) => void;
}

export function QueueView({
  items,
  processingPostId,
  drainingAll,
  operationsPaused = false,
  readOnly = false,
  onProcessItem,
  onProcessAll,
  onRemoveItem,
}: QueueViewProps) {
  return (
    <section aria-label="Raw Queue" data-testid="queue-view">
      {/* Sticky Subheader */}
      <div className="sticky top-[53px] z-20 px-4 sm:px-6 py-3 bg-white/90 dark:bg-black/85 backdrop-blur-xl border-b border-neutral-200 dark:border-neutral-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ListOrdered className="w-4 h-4 text-neutral-900 dark:text-white shrink-0" />
          <h1 className="text-sm font-semibold shrink-0">Queue</h1>
          <span
            data-testid="queue-count"
            className="text-xs font-mono tabular-nums text-neutral-500 whitespace-nowrap shrink-0"
          >
            · {items.length} waiting
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {readOnly ? (
            <span
              data-testid="queue-readonly-label"
              className="text-[11px] font-mono text-neutral-500"
            >
              Read-only
            </span>
          ) : (
            items.length > 0 && (
              <button
                type="button"
                disabled={drainingAll || Boolean(processingPostId) || operationsPaused}
                onClick={onProcessAll}
                data-testid="queue-process-all-btn"
                aria-label="Process all queued raw posts"
                className="h-8 px-3.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 hover:opacity-85 disabled:opacity-40 transition-opacity cursor-pointer"
              >
                {drainingAll || Boolean(processingPostId) ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Play className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{drainingAll ? 'Processing...' : 'Process All'}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Explainer Strip */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50/70 dark:bg-neutral-950/60 text-xs text-neutral-600 dark:text-neutral-400">
        Raw incoming Telegram posts accumulate here before the 4-agent pipeline runs. Once processed, accepted stories move to Journalist AI Feed and clear from this queue.
      </div>

      {items.length === 0 ? (
        <div
          data-testid="queue-empty-state"
          className="px-6 py-20 flex flex-col items-center justify-center text-center"
        >
          <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-400 mb-3">
            <ListOrdered className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            Queue is empty
          </p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
            New original Telegram messages land here first and disappear automatically as soon as they finish processing.
          </p>
        </div>
      ) : (
        <div data-testid="queue-list">
          {items.map((item, idx) => {
            const isProcessing =
              processingPostId === item.id || item.status === 'processing';
            const isPaused = item.status === 'paused' || operationsPaused;

            return (
              <article
                key={item.id}
                data-testid={`queue-item-${item.id}`}
                className="px-4 sm:px-6 py-4 border-b border-neutral-200 dark:border-neutral-800/80 hover:bg-neutral-50/60 dark:hover:bg-white/[0.02] transition-colors"
              >
                <div className="flex gap-3">
                  <ChannelAvatar
                    name={item.channelName}
                    handle={item.channelHandle}
                    className="w-9 h-9 sm:w-10 sm:h-10"
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 sm:gap-1.5 text-sm min-w-0">
                          <span className="font-mono text-xs tabular-nums text-neutral-400 dark:text-neutral-500 shrink-0">
                            #{idx + 1}
                          </span>
                          <span className="font-semibold text-neutral-950 dark:text-neutral-50 truncate">
                            {item.channelName}
                          </span>
                          {item.verified && (
                            <BadgeCheck
                              className="w-4 h-4 shrink-0 text-neutral-900 dark:text-neutral-100"
                              aria-label="Verified channel"
                            />
                          )}
                          <span className="text-neutral-500 dark:text-neutral-500 truncate max-w-[92px] sm:max-w-none">
                            {item.channelHandle}
                          </span>
                          <span aria-hidden="true" className="text-neutral-400 dark:text-neutral-600 shrink-0">
                            ·
                          </span>
                          <time className="text-neutral-500 dark:text-neutral-500 font-mono text-xs tabular-nums shrink-0">
                            {item.timestamp}
                          </time>
                        </div>

                        <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                          {isProcessing ? (
                            <span className="inline-flex items-center gap-1 text-neutral-950 dark:text-white font-semibold">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>Processing through AI pipeline...</span>
                            </span>
                          ) : isPaused ? (
                            <span className="inline-flex items-center gap-1">
                              <Pause className="w-3 h-3" />
                              <span>{item.lastError || 'Paused'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{item.lastError || 'Queued (original raw post)'}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {!readOnly && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isProcessing || drainingAll || operationsPaused}
                            onClick={() => onProcessItem(item.id)}
                            aria-label={`Process raw post from ${item.channelName}`}
                            data-testid={`queue-process-${item.id}`}
                            className="h-8 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 hover:opacity-85 disabled:opacity-40 transition-opacity cursor-pointer"
                          >
                            {isProcessing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            <span>{isProcessing ? 'Running' : 'Process'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => onRemoveItem(item.id)}
                            aria-label={`Discard queued post from ${item.channelName}`}
                            data-testid={`queue-remove-${item.id}`}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    {item.forwardedFrom && (
                      <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 mt-1.5">
                        <Repeat2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Forwarded from {item.forwardedFrom}</span>
                      </div>
                    )}

                    {item.originalText && (
                      <p
                        data-testid={`queue-body-${item.id}`}
                        className="mt-2 text-[14px] leading-[1.6] text-neutral-900 dark:text-neutral-100 whitespace-pre-line break-words max-w-[76ch]"
                      >
                        {item.originalText}
                      </p>
                    )}

                    {item.mediaItems.length > 0 && (
                      <MediaAlbumGrid items={item.mediaItems} />
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
