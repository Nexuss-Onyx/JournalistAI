import React from 'react';
import { Home, Search, ListOrdered, FilePenLine, Send, Plus, User } from 'lucide-react';
import type { NavTab, TelegramUserProfile } from '../types';
import { BrandMark, ProfileAvatar } from './BrandMark';

interface DesktopNavRailProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenCompose: () => void;
  queueCount: number;
  draftCount: number;
  channelCount: number;
  adminCount: number;
  ownerProfile: TelegramUserProfile;
  readOnly?: boolean;
}

export function DesktopNavRail({
  activeTab,
  onSelectTab,
  onOpenCompose,
  queueCount,
  draftCount,
  channelCount,
  adminCount,
  ownerProfile,
  readOnly = false,
}: DesktopNavRailProps) {
  const navItems: {
    id: NavTab;
    label: string;
    Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    count?: number;
  }[] = [
    { id: 'feed', label: 'Feed', Icon: Home },
    { id: 'explore', label: 'Explore', Icon: Search },
    { id: 'queue', label: 'Queue', Icon: ListOrdered, count: queueCount },
    { id: 'drafts', label: 'Drafts', Icon: FilePenLine, count: draftCount },
    { id: 'sources', label: 'Telegram', Icon: Send, count: channelCount },
    { id: 'profile', label: 'Profile', Icon: User, count: adminCount },
  ];

  const ownerLabel = ownerProfile.username || ownerProfile.phone || ownerProfile.name || 'Profile';

  return (
    <aside
      aria-label="Sidebar"
      className="hidden md:flex flex-col items-center justify-between w-[72px] shrink-0 sticky top-0 h-screen py-3 px-2 border-r border-neutral-200 dark:border-neutral-800/80 bg-white dark:bg-black"
    >
      <div className="flex flex-col items-center gap-2 w-full">
        <button
          type="button"
          onClick={() => onSelectTab('feed')}
          aria-label="Journalist AI Home"
          title="Journalist AI"
          className="w-12 h-12 rounded-full flex items-center justify-center text-neutral-950 dark:text-white hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <BrandMark className="w-7 h-7" />
        </button>

        <nav aria-label="Primary navigation" className="flex flex-col items-center gap-1.5 w-full mt-1">
          {navItems.map(({ id, label, Icon, count }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={label}
                title={label}
                data-testid={`rail-nav-${id}`}
                className={`relative w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-neutral-950 text-white dark:bg-white/15 dark:text-white'
                    : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Icon className="w-[22px] h-[22px]" strokeWidth={isActive ? 2.35 : 1.75} />
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono tabular-nums font-bold flex items-center justify-center ${
                      isActive
                        ? 'bg-white text-black dark:bg-white dark:text-black'
                        : 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {!readOnly && (
          <button
            type="button"
            onClick={onOpenCompose}
            aria-label="Translate new post"
            title="Translate"
            data-testid="rail-compose-btn"
            className="mt-2 w-12 h-12 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center hover:opacity-90 active:scale-95 transition-all cursor-pointer"
          >
            <Plus className="w-5 h-5" strokeWidth={2.25} />
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => onSelectTab('profile')}
        aria-label={`Account (${ownerLabel})`}
        title={ownerLabel}
        className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
      >
        <ProfileAvatar
          name={ownerProfile.name}
          username={ownerProfile.username || ownerProfile.phone || ownerProfile.name}
          avatarUrl={ownerProfile.avatarUrl}
          className="w-8 h-8"
          textSizeClass="text-[10px]"
        />
      </button>
    </aside>
  );
}
