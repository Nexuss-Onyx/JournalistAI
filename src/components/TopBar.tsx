import React from 'react';
import { Compass, Moon, Pause, Play, RefreshCw, Sun } from 'lucide-react';
import type { NavTab } from '../types';
import { BrandMark } from './BrandMark';

interface TopBarProps {
  activeTab: NavTab;
  darkMode: boolean;
  onToggleTheme: () => void;
  onScrollTop: () => void;
  exploreActive: boolean;
  onOpenExplore: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  operationsPaused?: boolean;
  pauseTogglePending?: boolean;
  canControlOperations?: boolean;
  onTogglePauseOperations?: () => void;
}

const TAB_TITLES: Record<NavTab, string> = {
  feed: 'Home',
  explore: 'Explore',
  queue: 'Queue',
  drafts: 'Drafts',
  sources: 'Telegram',
  profile: 'Profile',
};

export function TopBar({
  activeTab,
  darkMode,
  onToggleTheme,
  onScrollTop,
  exploreActive,
  onOpenExplore,
  refreshing,
  onRefresh,
  operationsPaused = false,
  pauseTogglePending = false,
  canControlOperations = true,
  onTogglePauseOperations,
}: TopBarProps) {
  const title = TAB_TITLES[activeTab] ?? 'Home';

  return (
    <header className="sticky top-0 z-30 h-[53px] px-4 sm:px-6 flex items-center justify-between bg-white/80 dark:bg-black/75 backdrop-blur-xl border-b border-neutral-200 dark:border-neutral-800/80">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onScrollTop}
          aria-label="Scroll to top"
          className="md:hidden w-9 h-9 -ml-1.5 rounded-full flex items-center justify-center text-neutral-950 dark:text-white hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <BrandMark className="w-6 h-6" />
        </button>

        <button
          type="button"
          onClick={onScrollTop}
          aria-label={`${title}, scroll to top`}
          className="text-[17px] font-bold tracking-tight text-neutral-950 dark:text-white hover:opacity-80 transition-opacity truncate cursor-pointer"
        >
          {title}
        </button>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenExplore}
          aria-label="Explore"
          aria-pressed={exploreActive}
          title="Explore"
          className={`md:hidden w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            exploreActive
              ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
              : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white'
          }`}
        >
          <Compass className="w-[18px] h-[18px]" strokeWidth={exploreActive ? 2.25 : 1.75} />
        </button>

        {canControlOperations && onTogglePauseOperations && (
          <button
            type="button"
            onClick={onTogglePauseOperations}
            disabled={pauseTogglePending}
            aria-label={
              operationsPaused
                ? 'Resume translation and channel polling'
                : 'Pause translation and channel polling'
            }
            aria-pressed={operationsPaused}
            data-testid="topbar-pause-toggle-btn"
            title={
              operationsPaused
                ? 'Paused — click to resume operations'
                : 'Pause translations & polling'
            }
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
              operationsPaused
                ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white'
            }`}
          >
            {operationsPaused ? (
              <Play className="w-[16px] h-[16px] ml-0.5" strokeWidth={2} />
            ) : (
              <Pause className="w-[16px] h-[16px]" strokeWidth={1.85} />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing || operationsPaused}
          aria-label={
            operationsPaused
              ? 'Operations paused — resume to refresh Telegram channels'
              : refreshing
                ? 'Refreshing Telegram channels'
                : 'Refresh Telegram channels'
          }
          aria-busy={refreshing}
          data-testid="topbar-refresh-btn"
          title={operationsPaused ? 'Paused — resume first to refresh' : 'Refresh messages'}
          className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white disabled:opacity-40 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-[17px] h-[17px] ${refreshing ? 'animate-spin' : ''}`} strokeWidth={1.85} />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to light monochrome' : 'Switch to dark monochrome'}
          title={darkMode ? 'Light mode' : 'Dark mode'}
          className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
        >
          {darkMode ? <Moon className="w-[17px] h-[17px]" strokeWidth={1.85} /> : <Sun className="w-[17px] h-[17px]" strokeWidth={1.85} />}
        </button>
      </div>
    </header>
  );
}
