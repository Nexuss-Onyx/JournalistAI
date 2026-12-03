import React from 'react';
import { Home, ListOrdered, FilePenLine, Send, User } from 'lucide-react';
import type { NavTab } from '../types';

interface MobileBottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  queueCount: number;
  draftCount: number;
  channelCount: number;
  adminCount: number;
}

export function MobileBottomNav({
  activeTab,
  onSelectTab,
  queueCount,
  draftCount,
  channelCount,
  adminCount,
}: MobileBottomNavProps) {
  const items: {
    id: NavTab;
    label: string;
    Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    badge?: number;
  }[] = [
    { id: 'feed', label: 'Mobile Feed', Icon: Home },
    { id: 'queue', label: 'Mobile Queue', Icon: ListOrdered, badge: queueCount },
    { id: 'drafts', label: 'Mobile Drafts', Icon: FilePenLine, badge: draftCount },
    { id: 'sources', label: 'Mobile Telegram Sources', Icon: Send, badge: channelCount },
    { id: 'profile', label: 'Mobile Profile', Icon: User, badge: adminCount },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      className="md:hidden fixed bottom-0 left-0 right-0 z-30 min-h-[52px] pb-[env(safe-area-inset-bottom)] bg-white/95 dark:bg-black/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-900 grid grid-cols-5"
    >
      {items.map(({ id, label, Icon, badge }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
            data-testid={`mobile-nav-${id}`}
            className={`relative flex items-center justify-center min-h-[44px] transition-colors cursor-pointer ${
              isActive
                ? 'text-neutral-950 dark:text-white'
                : 'text-neutral-400 dark:text-neutral-600 hover:text-neutral-700 dark:hover:text-neutral-300'
            }`}
          >
            <span className="relative flex items-center justify-center">
              <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.75} />
              {typeof badge === 'number' && badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-[10px] font-mono tabular-nums font-bold flex items-center justify-center">
                  {badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

