import { useCallback, useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import { ActiveTab } from '../types';

export type AppNavSnapshot = {
  chattask: true;
  tab: ActiveTab;
  chatId: string | null;
  taskId: string | null;
  taskDrawer: boolean;
  groupInfo: boolean;
  tasksInChat: boolean;
  newChat: boolean;
  createTask: boolean;
  proof: boolean;
};

const ROOT_SNAPSHOT: Omit<AppNavSnapshot, 'chattask'> = {
  tab: 'chats',
  chatId: null,
  taskId: null,
  taskDrawer: false,
  groupInfo: false,
  tasksInChat: false,
  newChat: false,
  createTask: false,
  proof: false,
};

function snapshotKey(snap: Omit<AppNavSnapshot, 'chattask'>): string {
  return JSON.stringify(snap);
}

function buildUrl(snap: Omit<AppNavSnapshot, 'chattask'>): string {
  const params = new URLSearchParams();
  params.set('tab', snap.tab);
  if (snap.chatId) params.set('chatId', snap.chatId);
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

function depthOf(snap: Omit<AppNavSnapshot, 'chattask'>): number {
  let depth = 0;
  if (snap.tab !== 'chats') depth += 1;
  if (snap.chatId) depth += 1;
  if (snap.taskDrawer) depth += 1;
  if (snap.groupInfo) depth += 1;
  if (snap.tasksInChat) depth += 1;
  if (snap.newChat) depth += 1;
  if (snap.createTask) depth += 1;
  if (snap.proof) depth += 1;
  return depth;
}

function isMobileNavLayout(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(max-width: 1023px)').matches;
}

/**
 * WhatsApp-style navigation:
 * - Keeps a browser history stack so Android/system back steps through screens
 * - Exposes goBack / goForward for UI swipe + header back
 */
export function useAppHistoryNavigation() {
  const {
    activeMobileTab,
    activeChatId,
    activeTaskId,
    isTaskDrawerOpen,
    isGroupInfoOpen,
    isTasksInChatOpen,
    isNewChatModalOpen,
    isCreateTaskModalOpen,
    isProofModalOpen,
    setActiveMobileTab,
    setActiveChatId,
    openTaskDrawer,
    closeTaskDrawer,
    setIsGroupInfoOpen,
    setIsTasksInChatOpen,
    setIsNewChatModalOpen,
    closeCreateTaskModal,
    closeProofModal,
  } = useAppStore();

  const applyingFromHistoryRef = useRef(false);
  const lastKeyRef = useRef('');
  const readyRef = useRef(false);

  const readSnapshot = useCallback(
    (): Omit<AppNavSnapshot, 'chattask'> => ({
      tab: activeMobileTab,
      chatId: activeChatId,
      taskId: activeTaskId,
      taskDrawer: isTaskDrawerOpen,
      groupInfo: isGroupInfoOpen,
      tasksInChat: isTasksInChatOpen,
      newChat: isNewChatModalOpen,
      createTask: isCreateTaskModalOpen,
      proof: isProofModalOpen,
    }),
    [
      activeMobileTab,
      activeChatId,
      activeTaskId,
      isTaskDrawerOpen,
      isGroupInfoOpen,
      isTasksInChatOpen,
      isNewChatModalOpen,
      isCreateTaskModalOpen,
      isProofModalOpen,
    ]
  );

  const applySnapshot = useCallback(
    (snap: Partial<Omit<AppNavSnapshot, 'chattask'>>) => {
      applyingFromHistoryRef.current = true;

      const tab = snap.tab || 'chats';
      const chatId = snap.chatId ?? null;
      const taskId = snap.taskId ?? null;
      setActiveMobileTab(tab);
      setActiveChatId(chatId);

      if (snap.taskDrawer && taskId) {
        openTaskDrawer(taskId);
      } else {
        closeTaskDrawer();
      }

      setIsGroupInfoOpen(Boolean(snap.groupInfo));
      setIsTasksInChatOpen(Boolean(snap.tasksInChat));
      setIsNewChatModalOpen(Boolean(snap.newChat));
      if (!snap.createTask) closeCreateTaskModal();
      if (!snap.proof) closeProofModal();

      // Allow React to commit before we resume history writes
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          applyingFromHistoryRef.current = false;
          lastKeyRef.current = snapshotKey({
            tab,
            chatId,
            taskId,
            taskDrawer: Boolean(snap.taskDrawer),
            groupInfo: Boolean(snap.groupInfo),
            tasksInChat: Boolean(snap.tasksInChat),
            newChat: Boolean(snap.newChat),
            createTask: Boolean(snap.createTask),
            proof: Boolean(snap.proof),
          });
        });
      });
    },
    [
      setActiveMobileTab,
      setActiveChatId,
      openTaskDrawer,
      closeTaskDrawer,
      setIsGroupInfoOpen,
      setIsTasksInChatOpen,
      setIsNewChatModalOpen,
      closeCreateTaskModal,
      closeProofModal,
    ]
  );

  /** Step back one screen without relying on history (fallback). */
  const performManualBack = useCallback((): boolean => {
    if (isProofModalOpen) {
      closeProofModal();
      return true;
    }
    if (isCreateTaskModalOpen) {
      closeCreateTaskModal();
      return true;
    }
    if (isNewChatModalOpen) {
      setIsNewChatModalOpen(false);
      return true;
    }
    if (isGroupInfoOpen) {
      setIsGroupInfoOpen(false);
      return true;
    }
    if (isTasksInChatOpen) {
      setIsTasksInChatOpen(false);
      return true;
    }
    if (isTaskDrawerOpen) {
      closeTaskDrawer();
      return true;
    }
    // On mobile / narrow layout, chat → list is a real back step
    if (activeChatId && isMobileNavLayout()) {
      setActiveChatId(null);
      return true;
    }
    if (activeMobileTab !== 'chats') {
      setActiveMobileTab('chats');
      return true;
    }
    return false;
  }, [
    isProofModalOpen,
    isCreateTaskModalOpen,
    isNewChatModalOpen,
    isGroupInfoOpen,
    isTasksInChatOpen,
    isTaskDrawerOpen,
    activeChatId,
    activeMobileTab,
    closeProofModal,
    closeCreateTaskModal,
    setIsNewChatModalOpen,
    setIsGroupInfoOpen,
    setIsTasksInChatOpen,
    closeTaskDrawer,
    setActiveChatId,
    setActiveMobileTab,
  ]);

  const stackDepthRef = useRef(0);

  const goBack = useCallback((): boolean => {
    const snap = readSnapshot();
    if (depthOf(snap) <= 0) return false;

    // Only consume browser history we created — avoids leaving the PWA from root
    if (typeof window !== 'undefined' && stackDepthRef.current > 0) {
      window.history.back();
      return true;
    }
    return performManualBack();
  }, [readSnapshot, performManualBack]);

  const goForward = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    window.history.forward();
    return true;
  }, []);

  // Seed / sync history whenever the in-app screen changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (applyingFromHistoryRef.current) return;

    const snap = readSnapshot();
    const key = snapshotKey(snap);
    if (key === lastKeyRef.current) return;

    const prevKey = lastKeyRef.current;
    const prevSnap = prevKey
      ? (JSON.parse(prevKey) as Omit<AppNavSnapshot, 'chattask'>)
      : null;
    const prevDepth = prevSnap ? depthOf(prevSnap) : 0;
    const nextDepth = depthOf(snap);

    lastKeyRef.current = key;
    const state: AppNavSnapshot = { chattask: true, ...snap };
    const url = buildUrl(snap);

    if (!readyRef.current || !prevKey) {
      readyRef.current = true;
      stackDepthRef.current = nextDepth;
      window.history.replaceState(state, '', url);
      return;
    }

    if (nextDepth > prevDepth) {
      stackDepthRef.current = nextDepth;
      window.history.pushState(state, '', url);
      return;
    }

    // Shallower or lateral UI change (header back, tab switch) — sync without stacking
    stackDepthRef.current = nextDepth;
    window.history.replaceState(state, '', url);
  }, [readSnapshot]);

  // Android / browser back & forward
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onPopState = (event: PopStateEvent) => {
      const state = event.state as AppNavSnapshot | null;
      if (state?.chattask) {
        stackDepthRef.current = depthOf(state);
        applySnapshot(state);
        return;
      }

      // Landed outside our stack — restore a safe root instead of closing mid-flow
      const snap = readSnapshot();
      if (depthOf(snap) > 0) {
        stackDepthRef.current = 0;
        applySnapshot(ROOT_SNAPSHOT);
        window.history.replaceState(
          { chattask: true, ...ROOT_SNAPSHOT },
          '',
          buildUrl(ROOT_SNAPSHOT)
        );
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applySnapshot, readSnapshot]);

  return { goBack, goForward, performManualBack, readSnapshot };
}
