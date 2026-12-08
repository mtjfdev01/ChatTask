import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { ActiveTab } from '../types';
import { MessageSquare, CheckSquare, User, Sun, Moon } from 'lucide-react';

export const BottomTabBar: React.FC = () => {
  const {
    activeMobileTab,
    setActiveMobileTab,
    chats,
    tasks,
    currentUser,
    activeChatId,
    deviceView,
    isDark,
    toggleTheme,
  } = useAppStore();

  // In WhatsApp and mobile chat apps: when inside a chat, the bottom tab bar is HIDDEN so composer has full focus!
  if (activeMobileTab === 'chats' && activeChatId !== null) {
    return null;
  }

  // Calculate total unread chat messages for current user across all conversations (safe numeric/string extraction)
  const totalUnreadChats = chats.reduce(
    (acc, chat) => {
      const count = Number(
        chat.unreadCounts?.[currentUser.id] ??
        chat.unreadCounts?.[String(currentUser.id)] ??
        chat.unreadCounts?.[Number(currentUser.id)] ??
        0
      );
      return acc + count;
    },
    0
  );

  // Calculate total tasks count for Tasking module badge (matches Tasking Board total count)
  const totalTasksCount = tasks.length;

  const tabs: { id: ActiveTab; label: string; icon: React.FC<{ className?: string }>; badge?: number }[] = [
    {
      id: 'chats',
      label: 'Chats',
      icon: MessageSquare,
      badge: totalUnreadChats > 0 ? totalUnreadChats : undefined,
    },
    {
      id: 'tasks',
      label: 'Tasks',
      icon: CheckSquare,
      badge: totalTasksCount,
    },
    {
      id: 'profile',
      label: 'Profile',
      icon: User,
    },
  ];

  // If in desktop view mode, don't show mobile tab bar
  const hideOnDesktopClass = deviceView === 'mobile' ? 'flex' : 'flex lg:hidden';

  return (
    <nav
      className={`${hideOnDesktopClass} w-full shrink-0 grid grid-cols-3 items-center bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-2 pt-1 select-none z-30 shadow-[0_-6px_20px_rgba(15,23,42,0.06)]`}
      style={{
        height: 'calc(4rem + env(safe-area-inset-bottom))',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = activeMobileTab === tab.id;
        const isProfile = tab.id === 'profile';

        return (
          <div key={tab.id} className="relative flex h-full w-full min-w-0 items-center justify-center">
            {isProfile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTheme();
                }}
                className="absolute right-1 top-1 z-10 rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {isDark ? (
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Moon className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            <button
              onClick={() => setActiveMobileTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex h-full w-full min-w-0 flex-col items-center justify-center gap-0.5 transition-colors ${
                isActive
                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute top-0 h-0.5 w-8 rounded-full transition-colors ${
                  isActive ? 'bg-emerald-500' : 'bg-transparent'
                }`}
              />
              <span
                className={`relative flex h-8 w-12 items-center justify-center rounded-full transition-colors ${
                  isActive ? 'bg-emerald-50 dark:bg-emerald-950/60' : ''
                }`}
              >
                <Icon className="w-5 h-5" />
                {tab.badge !== undefined && (
                  <span className="absolute -top-1.5 -right-2 bg-emerald-600 dark:bg-emerald-500 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center tabular-nums shadow-sm">
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </span>
              <span className="text-xs leading-none tracking-tight">{tab.label}</span>
            </button>
          </div>
        );
      })}
    </nav>
  );
};
