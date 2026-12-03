import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, Play, X } from 'lucide-react';
import type { MediaItem } from '../types';

interface MediaAlbumGridProps {
  items?: MediaItem[];
  editable?: boolean;
  onRemoveItem?: (id: string) => void;
  compact?: boolean;
}

export function MediaAlbumGrid({
  items,
  editable = false,
  onRemoveItem,
  compact = false,
}: MediaAlbumGridProps) {
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const safeItems = items ?? [];
  const count = safeItems.length;

  useEffect(() => {
    if (lightboxIndex === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && safeItems.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % safeItems.length));
      } else if (e.key === 'ArrowLeft' && safeItems.length > 1) {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + safeItems.length) % safeItems.length
        );
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxIndex, safeItems.length]);

  if (count === 0) return null;

  function markFailed(id: string) {
    setFailedIds((prev) => ({ ...prev, [id]: true }));
  }

  function renderTile(
    item: MediaItem,
    index: number,
    className: string,
    extraOverlayCount = 0
  ) {
    const failed = Boolean(failedIds[item.id]);

    return (
      <div
        key={item.id}
        className={`relative overflow-hidden bg-neutral-100 dark:bg-neutral-950 ${className}`}
      >
        {item.type === 'video' ? (
          <div className="relative w-full h-full bg-black flex items-center justify-center">
            <video
              src={item.url}
              controls={!editable}
              muted={editable}
              playsInline
              preload="metadata"
              className="w-full h-full object-cover"
            />
            {editable && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                <Play className="w-6 h-6 fill-white/80" />
              </span>
            )}
          </div>
        ) : failed ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-neutral-400 dark:text-neutral-600 p-3">
            <ImageOff className="w-5 h-5" />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLightboxIndex(index)}
            aria-label={item.alt || `Open media ${index + 1} of ${count}`}
            className="block w-full h-full cursor-pointer focus:outline-none group"
          >
            <img
              src={item.url}
              alt={item.alt || `Media ${index + 1}`}
              referrerPolicy="no-referrer"
              onError={(e) => {
                const target = e.currentTarget;
                const currentSrc = target.getAttribute('src') || '';
                if (!currentSrc.includes('retry=1')) {
                  const sep = currentSrc.includes('?') ? '&' : '?';
                  target.setAttribute('src', `${currentSrc}${sep}retry=1&t=${Date.now()}`);
                } else if (!currentSrc.includes('retry=2')) {
                  const cleanBase = currentSrc.split('&retry=')[0].split('?retry=')[0];
                  const sep = cleanBase.includes('?') ? '&' : '?';
                  target.setAttribute('src', `${cleanBase}${sep}retry=2&t=${Date.now()}`);
                } else {
                  markFailed(item.id);
                }
              }}
              className="w-full h-full object-contain group-hover:scale-[1.01] transition-transform duration-200"
            />
          </button>
        )}

        {extraOverlayCount > 0 && (
          <button
            type="button"
            onClick={() => setLightboxIndex(index)}
            aria-label={`View ${extraOverlayCount} more media items`}
            className="absolute inset-0 bg-black/60 flex items-center justify-center text-white text-lg font-mono font-semibold cursor-pointer hover:bg-black/70 transition-colors"
          >
            +{extraOverlayCount}
          </button>
        )}

        {editable && onRemoveItem && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveItem(item.id);
            }}
            aria-label={`Remove media ${index + 1}`}
            className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/80 text-white hover:bg-black flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  let gridContent: React.ReactNode;

  if (count === 1) {
    gridContent = renderTile(
      safeItems[0],
      0,
      compact
        ? 'w-full aspect-[16/9]'
        : 'w-full max-w-xl mx-auto aspect-[16/10] max-h-[320px] sm:max-h-[360px] bg-neutral-900'
    );
  } else if (count === 2) {
    gridContent = (
      <div className="grid grid-cols-2 gap-[2px] max-w-2xl mx-auto">
        {safeItems.map((item, idx) =>
          renderTile(item, idx, compact ? 'aspect-[4/3]' : 'aspect-[4/3] max-h-[280px] bg-neutral-900')
        )}
      </div>
    );
  } else if (count === 3) {
    gridContent = (
      <div
        className={`grid grid-cols-2 grid-rows-2 gap-[2px] ${
          compact ? 'h-[210px]' : 'h-[270px] sm:h-[320px]'
        }`}
      >
        {renderTile(safeItems[0], 0, 'row-span-2 h-full')}
        {renderTile(safeItems[1], 1, 'h-full')}
        {renderTile(safeItems[2], 2, 'h-full')}
      </div>
    );
  } else if (count === 4) {
    gridContent = (
      <div
        className={`grid grid-cols-2 grid-rows-2 gap-[2px] ${
          compact ? 'h-[220px]' : 'h-[280px] sm:h-[330px]'
        }`}
      >
        {safeItems.slice(0, 4).map((item, idx) => renderTile(item, idx, 'h-full'))}
      </div>
    );
  } else {
    const visibleBottom = safeItems.slice(2, 5);
    const remaining = safeItems.length - 5;
    gridContent = (
      <div className="flex flex-col gap-[2px]">
        <div
          className={`grid grid-cols-2 gap-[2px] ${
            compact ? 'h-[120px]' : 'h-[155px] sm:h-[180px]'
          }`}
        >
          {renderTile(safeItems[0], 0, 'h-full')}
          {renderTile(safeItems[1], 1, 'h-full')}
        </div>
        <div
          className={`grid grid-cols-3 gap-[2px] ${
            compact ? 'h-[95px]' : 'h-[120px] sm:h-[140px]'
          }`}
        >
          {visibleBottom.map((item, offset) =>
            renderTile(
              item,
              offset + 2,
              'h-full',
              offset === 2 && remaining > 0 ? remaining : 0
            )
          )}
        </div>
      </div>
    );
  }

  const activeLightboxItem =
    lightboxIndex !== null ? safeItems[lightboxIndex] ?? null : null;

  return (
    <>
      <div
        data-testid="telegram-media-album"
        data-media-count={count}
        className="mt-3 rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-200 dark:bg-neutral-900"
      >
        {gridContent}
      </div>

      {activeLightboxItem && lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Media preview"
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-[70] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxIndex(null)}
            aria-label="Close media preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          {safeItems.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((lightboxIndex - 1 + safeItems.length) % safeItems.length);
                }}
                aria-label="Previous media"
                className="absolute left-3 sm:left-6 w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((lightboxIndex + 1) % safeItems.length);
                }}
                aria-label="Next media"
                className="absolute right-3 sm:right-6 w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-4xl max-h-[84dvh] flex flex-col items-center gap-3"
          >
            {activeLightboxItem.type === 'video' ? (
              <video
                src={activeLightboxItem.url}
                controls
                autoPlay
                playsInline
                className="max-h-[78dvh] max-w-full rounded-xl"
              />
            ) : (
              <img
                src={activeLightboxItem.url}
                alt={activeLightboxItem.alt || 'Media preview'}
                referrerPolicy="no-referrer"
                className="max-h-[78dvh] max-w-full object-contain rounded-xl grayscale contrast-110"
              />
            )}
            <span className="text-xs font-mono tabular-nums text-neutral-400">
              {lightboxIndex + 1} / {safeItems.length}
            </span>
          </div>
        </div>
      )}
    </>
  );
}
