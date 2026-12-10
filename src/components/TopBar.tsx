import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import onlyLogo from '../assets/only_logo.webp';
import { openDmsShell } from '../utils/shellLinks';
import {
  MessageSquare,
  CheckSquare,
  Bell,
  User,
  Menu,
  LayoutGrid,
} from 'lucide-react';

export const TopBar: React.FC = () => {
  const {
    activeMobileTab,
    setActiveMobileTab,
    unreadNotificationCount,
    chats,
    tasks,
    currentUser,
  } = useAppStore();

  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const shellMenuRef = useRef<HTMLDivElement>(null);

  // Calculate total unread chat messages for current user to display badge on desktop navbar
  const totalUnreadChats = chats.reduce((acc, chat) => {
    const count = Number(
      chat.unreadCounts?.[currentUser.id] ??
      chat.unreadCounts?.[String(currentUser.id)] ??
      chat.unreadCounts?.[Number(currentUser.id)] ??
      0
    );
    return acc + count;
  }, 0);

  // Calculate total tasks count for Tasking module badge (matches Tasking Board total count)
  const totalTasksCount = tasks.length;

  useEffect(() => {
    if (!shellMenuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (
        shellMenuRef.current &&
        !shellMenuRef.current.contains(event.target as Node)
      ) {
        setShellMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [shellMenuOpen]);

  return (
    <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 select-none">
      {/* Zone 1: Brand */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="w-8 h-8 shrink-0 rounded-lg bg-white flex items-center justify-center shadow-xs overflow-hidden">
            <img src={onlyLogo} alt="MTJF logo" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0 flex flex-col">
            <span className="truncate text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap leading-tight">
              MTJF
            </span>
          </div>
        </div>

        {/* Desktop Tabs */}
        <nav className="hidden lg:flex items-center gap-1 ml-4 bg-slate-100/80 dark:bg-slate-800/80 p-1 rounded-lg">
          <button
            onClick={() => setActiveMobileTab('chats')}
            className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMobileTab === 'chats'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chats</span>
            {totalUnreadChats > 0 && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#25d366] text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none">
                {totalUnreadChats}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveMobileTab('tasks')}
            className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMobileTab === 'tasks'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>Tasks</span>
            <span className="min-w-[16px] h-4 px-1 rounded-full bg-indigo-600 dark:bg-indigo-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none">
              {totalTasksCount}
            </span>
          </button>
          <button
            onClick={() => setActiveMobileTab('notifications')}
            className={`relative flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMobileTab === 'notifications'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Notifications</span>
            {unreadNotificationCount > 0 && (
              <span
                title={`${unreadNotificationCount} unread notifications`}
                className="min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none"
              >
                {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveMobileTab('profile')}
            className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMobileTab === 'profile'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Profile</span>
          </button>
        </nav>
      </div>

      {/* Zone 2: Shell launcher (future options live here; DMS first) */}
      <div className="relative shrink-0" ref={shellMenuRef}>
        <button
          type="button"
          onClick={() => setShellMenuOpen((open) => !open)}
          className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label="Open apps menu"
          aria-expanded={shellMenuOpen}
          aria-haspopup="menu"
          title="Apps"
        >
          <Menu className="w-5 h-5" />
        </button>

        {shellMenuOpen && (
          <div
            role="menu"
            className="absolute right-0 mt-2 w-52 origin-top-right rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 z-50"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setShellMenuOpen(false);
                openDmsShell();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>DMS</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
