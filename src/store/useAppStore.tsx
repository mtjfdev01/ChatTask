import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import {
  User,
  UserStatus,
  Chat,
  ChatMessage,
  Task,
  AppNotification,
  ActiveTab,
  TaskStatus,
  TaskPriority,
  Department,
  QuotedMessage,
  TaskAttachment,
  TaskActivityLog,
  ProofSubmission,
  DeviceView,
} from '../types';
// SEED data completely removed - ERP-Task APIs and PostgreSQL database are the single source of truth.
import { dmsApi, getDepartmentMeta, DepartmentMeta } from '../services/dmsApi';
import { chatSocket } from '../services/chatSocket';
import { useInactivityTimeout, LAST_ACTIVITY_KEY } from '../hooks/useInactivityTimeout';
import {
  onPwaPushMessage,
  showSystemNotification,
} from '../services/serviceWorkerRegistration';
import {
  disablePushNotifications,
  supportsPushNotifications,
  syncPushNotificationSubscription,
} from '../services/pushNotifications';

interface Toast {
  id: string;
  message: string;
  type: 'success' | 'info' | 'warning' | 'error';
}

const MESSAGE_CACHE_KEY = 'dmstask_persisted_messages_by_chat';
const LEGACY_MESSAGES_CACHE_KEY = 'dmstask_persisted_messages';
const TASK_CACHE_KEY = 'dmstask_persisted_tasks';
const USER_AVATAR_CACHE_KEY = 'dmstask_persisted_user_avatars';
const MAX_CACHED_CHATS = 40;
const MAX_CACHED_MESSAGES_PER_CHAT = 25;
const MAX_CACHED_MESSAGE_CHARS = 24_000;
const MAX_MESSAGE_CACHE_CHARS = 350_000;
const MAX_USER_AVATAR_CACHE_CHARS = 1_000_000;
let hasWarnedAboutMessageCache = false;

function taskCacheKey(userId: string): string {
  return `${TASK_CACHE_KEY}_${userId}`;
}

function readPersistedTasks(userId: string): Task[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const stored = localStorage.getItem(taskCacheKey(userId));
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((task): task is Task =>
          typeof task === 'object' &&
          task !== null &&
          'id' in task &&
          'title' in task &&
          'status' in task
        )
      : [];
  } catch (error) {
    console.warn('[ChatTask] Could not read the offline task cache.', error);
    return [];
  }
}

function persistTasks(userId: string, tasks: Task[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    localStorage.setItem(taskCacheKey(userId), JSON.stringify(tasks));
  } catch (error) {
    try {
      const compactTasks = tasks.map((task) => ({
        ...task,
        rawTask: undefined,
        attachments: task.attachments.map((attachment) => ({
          ...attachment,
          url: /^(data:|blob:)/i.test(attachment.url) ? '' : attachment.url,
        })),
        proof: task.proof?.photoUrl && /^(data:|blob:)/i.test(task.proof.photoUrl)
          ? { ...task.proof, photoUrl: undefined }
          : task.proof,
      }));
      localStorage.setItem(taskCacheKey(userId), JSON.stringify(compactTasks));
      console.warn('[ChatTask] Saved a compact offline task cache after the full cache exceeded browser storage.', error);
    } catch (retryError) {
      console.warn('[ChatTask] Could not save the offline task cache.', retryError);
    }
  }
}

function isLegacyEncryptedMessageText(text?: string): boolean {
  return Boolean(
    text &&
      (text.startsWith('e2ee:v1:') ||
        text.includes('🔒 [End-to-End Encrypted Message'))
  );
}

function isMessageCache(value: unknown): value is Record<string, ChatMessage[]> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(Array.isArray)
  );
}

function compactMessageCache(
  messagesByChatId: Record<string, ChatMessage[]>,
): Record<string, ChatMessage[]> {
  const chats = Object.entries(messagesByChatId)
    .filter((entry): entry is [string, ChatMessage[]] => Array.isArray(entry[1]) && entry[1].length > 0)
    .map(([chatId, messages]) => {
      const recentMessages = messages.slice(-MAX_CACHED_MESSAGES_PER_CHAT);
      const latestTimestamp = Date.parse(recentMessages[recentMessages.length - 1]?.timestamp || '');
      return {
        chatId,
        messages: recentMessages,
        latestTimestamp: Number.isFinite(latestTimestamp) ? latestTimestamp : 0,
      };
    })
    .sort((a, b) => b.latestTimestamp - a.latestTimestamp);

  const compacted: Record<string, ChatMessage[]> = {};
  let approximateSize = 2;

  for (const { chatId, messages } of chats) {
    if (!compacted[chatId] && Object.keys(compacted).length >= MAX_CACHED_CHATS) continue;

    for (const message of [...messages].reverse()) {
      if (!message || typeof message.text !== 'string' || message.text.length > MAX_CACHED_MESSAGE_CHARS) {
        continue;
      }

      const attachmentUrl = message.attachment?.url;
      if (attachmentUrl && (/^(data:|blob:)/i.test(attachmentUrl) || attachmentUrl.length > 4096)) {
        continue;
      }

      let serializedMessage: string;
      try {
        serializedMessage = JSON.stringify(message);
      } catch (error) {
        if (!hasWarnedAboutMessageCache) {
          hasWarnedAboutMessageCache = true;
          console.warn('[ChatTask] A message could not be included in the offline cache.', error);
        }
        continue;
      }

      if (approximateSize + serializedMessage.length + chatId.length + 8 > MAX_MESSAGE_CACHE_CHARS) {
        continue;
      }

      if (!compacted[chatId]) compacted[chatId] = [];
      compacted[chatId].push(message);
      approximateSize += serializedMessage.length + chatId.length + 8;
    }

    if (compacted[chatId]) compacted[chatId].reverse();
  }

  return compacted;
}

function isStorageQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false;
  return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function persistMessageCache(messagesByChatId: Record<string, ChatMessage[]>): void {
  try {
    const serialized = JSON.stringify(compactMessageCache(messagesByChatId));
    localStorage.removeItem(LEGACY_MESSAGES_CACHE_KEY);
    localStorage.setItem(MESSAGE_CACHE_KEY, serialized);
  } catch (error) {
    if (!isStorageQuotaError(error)) {
      if (!hasWarnedAboutMessageCache) {
        hasWarnedAboutMessageCache = true;
        console.error('[ChatTask] Could not persist the offline message cache.', error);
      }
      return;
    }

    try {
      localStorage.removeItem(MESSAGE_CACHE_KEY);
      localStorage.removeItem(LEGACY_MESSAGES_CACHE_KEY);
      localStorage.setItem(MESSAGE_CACHE_KEY, JSON.stringify(compactMessageCache(messagesByChatId)));
      if (!hasWarnedAboutMessageCache) {
        hasWarnedAboutMessageCache = true;
        console.warn('[ChatTask] Cleared oversized cached messages and saved a smaller offline cache.');
      }
    } catch (retryError) {
      if (!hasWarnedAboutMessageCache) {
        hasWarnedAboutMessageCache = true;
        console.warn(
          '[ChatTask] Offline message caching is unavailable because browser storage is full. Messages will continue to load from the server.',
          retryError,
        );
      }
    }
  }
}

interface PersistedUserAvatar {
  url: string;
  updatedAt?: string;
}

function readPersistedUserAvatars(): Record<string, PersistedUserAvatar> {
  try {
    const stored = localStorage.getItem(USER_AVATAR_CACHE_KEY);
    if (!stored) return {};
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const avatars: Record<string, PersistedUserAvatar> = {};
    Object.entries(parsed).forEach(([id, value]) => {
      if (typeof value === 'string' && value.length > 0) {
        avatars[id] = { url: value };
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        if (typeof entry.url === 'string' && entry.url.length > 0) {
          avatars[id] = {
            url: entry.url,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : undefined,
          };
        }
      }
    });
    return avatars;
  } catch {
    return {};
  }
}

function persistUserAvatars(
  users: Array<Pick<User, 'id' | 'avatarUrl' | 'avatarUpdatedAt'>>,
  forceClearIds: string[] = [],
): void {
  try {
    const cachedAvatars = readPersistedUserAvatars();
    users.forEach((user) => {
      const id = String(user.id);
      if (user.avatarUrl === undefined) return;
      if (user.avatarUrl === null || user.avatarUrl === '') {
        const cached = cachedAvatars[id];
        const serverTimestamp = user.avatarUpdatedAt ? Date.parse(user.avatarUpdatedAt) : NaN;
        const cachedTimestamp = cached?.updatedAt ? Date.parse(cached.updatedAt) : NaN;
        if (
          forceClearIds.includes(id) ||
          (Number.isFinite(serverTimestamp) &&
            (!Number.isFinite(cachedTimestamp) || serverTimestamp > cachedTimestamp))
        ) {
          delete cachedAvatars[id];
        }
      } else {
        const cached = cachedAvatars[id];
        cachedAvatars[id] = {
          url: user.avatarUrl,
          updatedAt:
            user.avatarUpdatedAt ||
            (cached?.url === user.avatarUrl ? cached.updatedAt : undefined),
        };
      }
    });

    let entries = Object.entries(cachedAvatars);
    while (entries.length > 0) {
      const serialized = JSON.stringify(Object.fromEntries(entries));
      if (serialized.length <= MAX_USER_AVATAR_CACHE_CHARS) {
        localStorage.setItem(USER_AVATAR_CACHE_KEY, serialized);
        return;
      }
      entries = entries.slice(1);
    }
    localStorage.setItem(USER_AVATAR_CACHE_KEY, '{}');
  } catch (error) {
    console.warn('[ChatTask] Could not update the cached user pictures.', error);
  }
}

function persistUserAvatar(
  userId: string,
  avatarUrl?: string | null,
  updatedAt?: string | null,
): void {
  persistUserAvatars(
    [{ id: userId, avatarUrl, avatarUpdatedAt: updatedAt }],
    avatarUrl === null ? [String(userId)] : [],
  );
  try {
    const storedUser = localStorage.getItem('dmstask_persisted_user');
    if (!storedUser) return;
    const user = JSON.parse(storedUser) as User;
    if (String(user.id) !== String(userId)) return;
    localStorage.setItem(
      'dmstask_persisted_user',
      JSON.stringify({ ...user, avatarUrl, avatarUpdatedAt: updatedAt }),
    );
  } catch (error) {
    console.warn('[ChatTask] Could not update the cached profile picture.', error);
  }
}

function mergeCachedUserAvatars(users: User[], cachedUsers: User[]): User[] {
  const cachedById = new Map(cachedUsers.map((user) => [String(user.id), user]));
  const persistedAvatars = readPersistedUserAvatars();
  return users.map((user) => {
    const id = String(user.id);
    const memoryUser = cachedById.get(id);
    const persisted = persistedAvatars[id];
    const memoryTimestamp = memoryUser?.avatarUpdatedAt
      ? Date.parse(memoryUser.avatarUpdatedAt)
      : NaN;
    const persistedTimestamp = persisted?.updatedAt ? Date.parse(persisted.updatedAt) : NaN;
    const cached =
      memoryUser?.avatarUrl && (
        !persisted?.url ||
        !Number.isFinite(persistedTimestamp) ||
        (Number.isFinite(memoryTimestamp) && memoryTimestamp >= persistedTimestamp)
      )
        ? { url: memoryUser.avatarUrl, updatedAt: memoryUser.avatarUpdatedAt || undefined }
        : persisted;
    const serverTimestamp = user.avatarUpdatedAt ? Date.parse(user.avatarUpdatedAt) : NaN;
    const cachedTimestamp = cached?.updatedAt ? Date.parse(cached.updatedAt) : NaN;

    if (user.avatarUrl) {
      if (
        cached?.url &&
        Number.isFinite(cachedTimestamp) &&
        (!Number.isFinite(serverTimestamp) || cachedTimestamp > serverTimestamp)
      ) {
        return { ...user, avatarUrl: cached.url, avatarUpdatedAt: cached.updatedAt };
      }
      return user;
    }

    if (
      user.avatarUrl === null &&
      Number.isFinite(serverTimestamp) &&
      (!Number.isFinite(cachedTimestamp) || serverTimestamp > cachedTimestamp)
    ) {
      return user;
    }

    return cached?.url
      ? { ...user, avatarUrl: cached.url, avatarUpdatedAt: cached.updatedAt || user.avatarUpdatedAt }
      : user;
  });
}

interface AppStoreContextType {
  // Current user & Users (Fetched from DMS)
  currentUser: User;
  users: User[];
  onlineUserIds: Set<string>;
  lastSeenMap: Record<string, string>;
  isUserOnline: (userId: string) => boolean;
  departments: DepartmentMeta[];
  fetchDepartments: () => Promise<DepartmentMeta[]>;
  setCurrentUserId: (userId: string) => void;
  getUserById: (userId: string) => User | undefined;
  getUserAvatarUrlById: (userId: string) => string | undefined;
  isLoadingDms: boolean;
  isDmsConnected: boolean;
  isLiveSyncing: boolean;
  isInitialSyncDone: boolean;
  lastSyncTimestamp: number | null;
  refreshDmsData: (userId?: string) => Promise<void>;

  // Chats
  chats: Chat[];
  activeChatId: string | null;
  activeChat: Chat | null;
  setActiveChatId: (chatId: string | null) => void;
  /** Mark read only while the chat is actually visible & focused (not on notification dismiss). */
  markChatReadIfViewing: (chatId: string | null | undefined, userId?: string) => void;
  createChat: (data: { name: string; type: 'direct' | 'group' | 'channel'; participantIds: string[]; department?: Department }) => string;
  deleteChat: (chatId: string) => Promise<boolean>;
  // ADDED: Group member management actions
  addGroupMembers: (chatId: string, userIds: string[]) => Promise<boolean>;
  removeGroupMember: (chatId: string, memberId: string) => Promise<boolean>;
  openTaskChat: (taskId: string) => void;

  // Messages
  messages: ChatMessage[];
  chatMessages: ChatMessage[];
  messagesByChatId: Record<string, ChatMessage[]>;
  hasMoreOlderMessages: Record<string, boolean>;
  isLoadingOlderMessages: boolean;
  loadOlderMessages: (chatId: string) => Promise<void>;
  sendTypingIndicator: (
    chatId: string,
    isTyping: boolean,
    status?: 'typing' | 'recording' | 'idle',
    participantIds?: string[]
  ) => void;
  sendMessage: (
    chatId: string,
    text: string,
    options?: {
      replyTo?: QuotedMessage;
      attachment?: TaskAttachment;
      voiceDuration?: number;
      taskId?: string;
      forwardedFrom?: string;
    }
  ) => void;
  reactToMessage: (messageId: string, emoji: string) => void;
  // ADDED: Edit message & update profile picture actions
  editMessage: (chatId: string, messageId: string, newText: string) => Promise<boolean>;
  updateProfileAvatar: (avatarUrl: string | null) => Promise<boolean>;
  deleteMessage: (chatId: string, messageId: string, mode: 'for_me' | 'for_everyone') => Promise<void>;
  archiveMessage: (chatId: string, messageId: string) => void;
  highlightedMessageId: string | null;
  setHighlightedMessageId: (id: string | null) => void;
  replyMessage: QuotedMessage | null;
  setReplyMessage: (msg: QuotedMessage | null) => void;
  taskQuoteForComposer: Task | null;
  setTaskQuoteForComposer: (task: Task | null) => void;

  // Typing simulator
  typingStatus: Record<string, { name: string; status: 'typing' | 'recording' } | string>; // chatId -> userName who is typing

  // Tasks (Fetched from DMS)
  tasks: Task[];
  activeTaskId: string | null;
  activeTask: Task | null;
  isTaskDrawerOpen: boolean;
  openTaskDrawer: (taskId: string) => void;
  closeTaskDrawer: () => void;
  createTask: (data: {
    title: string;
    description: string;
    department: Department | string;
    priority: TaskPriority | string;
    dueDate: string;
    startDate?: string;
    assigneeIds: string[];
    checklistTitles: string[];
    requiresApproval: boolean;
    proofRequired: boolean;
    sourceChatId?: string;
    sourceMessageId?: string;
    attachments?: TaskAttachment[];
    taskType?: string;
    workflowType?: string;
    projectName?: string;
    recurrenceRule?: string;
    recurrenceNextDate?: string;
    recurrenceEndType?: string;
    recurrenceEndDate?: string;
    recurrenceEndOccurrences?: number;
    approvalDueDate?: string;
    approvalRequiredUserIds?: number[];
    movChecklist?: Array<{ text: string; checked?: boolean; checked_by_id?: number | null; checked_at?: string | null }>;
    movAssignments?: Array<{ mov_index: number; user_id: number | null }>;
    assignedUsersMeta?: Array<{ user_id: number; department: string }>;
  }) => Promise<Task>;
  updateTaskStatus: (
    taskId: string,
    newStatus: TaskStatus,
    reason?: string,
    adminOverride?: boolean
  ) => Promise<void>;
  submitProof: (
    taskId: string,
    photoUrl: string,
    note: string,
    fileMeta?: {
      file?: File;
      fileName?: string;
      fileType?: string;
      fileSize?: string;
    }
  ) => Promise<void>;
  approveTask: (taskId: string) => void;
  rejectTask: (taskId: string, reason: string) => void;
  toggleChecklistItem: (taskId: string, itemId: string) => Promise<boolean>;
  addCommentToTask: (taskId: string, text: string) => Promise<void>;
  getTaskById: (taskId: string) => Task | undefined;
  getTasksForChat: (chatId: string) => Task[];

  // Modals & Panels
  isCreateTaskModalOpen: boolean;
  taskModalInitialData: Partial<Task> | null;
  openCreateTaskModal: (initialData?: Partial<Task>) => void;
  closeCreateTaskModal: () => void;

  isProofModalOpen: boolean;
  proofModalTaskId: string | null;
  openProofModal: (taskId: string) => void;
  closeProofModal: () => void;

  isNewChatModalOpen: boolean;
  setIsNewChatModalOpen: (open: boolean) => void;
  isGroupInfoOpen: boolean;
  setIsGroupInfoOpen: (open: boolean) => void;
  isTasksInChatOpen: boolean;
  setIsTasksInChatOpen: (open: boolean) => void;

  // Navigation & Tabs
  activeMobileTab: ActiveTab;
  setActiveMobileTab: (tab: ActiveTab) => void;

  // Notifications
  notifications: AppNotification[];
  userNotifications: AppNotification[];
  unreadNotificationCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;

  // Theme
  isDark: boolean;
  toggleTheme: () => void;

  // Toasts
  toasts: Toast[];
  addToast: (message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
  removeToast: (id: string) => void;

  // Device View & Layout Mode
  deviceView: DeviceView;
  setDeviceView: (view: DeviceView) => void;

  // Helper actions
  navigateToMessage: (chatId: string, messageId: string) => void;
  navigateToTask: (taskId: string) => void;

  // Authentication & Session
  isAuthenticated: boolean;
  login: (email: string, password?: string, rememberMe?: boolean) => Promise<boolean>;
  logout: () => Promise<void>;
}

const AppStoreContext = createContext<AppStoreContextType | null>(null);

// Fallback empty user while data is loading
const FALLBACK_EMPTY_USER: User = {
  id: '',
  name: 'User',
  designation: 'Staff',
  department: 'admin',
  avatar: 'US',
  avatarBg: 'bg-slate-700',
  status: 'online',
  email: '',
};

export const AppStoreProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // Theme state
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const savedTheme = localStorage.getItem('theme');
      if (savedTheme) {
        return savedTheme === 'dark';
      }
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDark]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => !prev);
  }, []);

  // DMS Users & Connection state
  const [users, setUsers] = useState<User[]>(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('dmstask_persisted_user');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.id) return [parsed];
        } catch {}
      }
    }
    return [];
  });
  const [departments, setDepartments] = useState<DepartmentMeta[]>(() => dmsApi.getDepartments());
  const [currentUserId, setLocalCurrentUserId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dmstask_persisted_user_id') || '';
    }
    return '';
  });
  const taskCacheUserIdRef = useRef(currentUserId);
  const hasBootCache = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      const authenticated = localStorage.getItem('dmstask_is_authenticated') === 'true';
      if (!authenticated) return false;
      const cachedChats = localStorage.getItem('dmstask_persisted_chats');
      const cachedMsgs = localStorage.getItem(MESSAGE_CACHE_KEY);
      const hasCachedTasks = readPersistedTasks(currentUserId).length > 0;
      return (
        Boolean(cachedChats && cachedChats !== '[]') ||
        Boolean(cachedMsgs && cachedMsgs !== '{}') ||
        hasCachedTasks
      );
    } catch {
      return false;
    }
  }, []);

  // Authenticated + cached open: skip splash/skeleton immediately
  const [isLoadingDms, setIsLoadingDms] = useState<boolean>(() => !hasBootCache);
  const [isDmsConnected, setIsDmsConnected] = useState<boolean>(
    () => hasBootCache && (typeof navigator === 'undefined' || navigator.onLine)
  );
  const [isLiveSyncing, setIsLiveSyncing] = useState<boolean>(true);
  const [lastSyncTimestamp, setLastSyncTimestamp] = useState<number | null>(null);
  const dmsRefreshRequestIdRef = useRef(0);
  const bootstrappedRef = useRef(false);

  // Authentication & session state — stay logged in until manual logout
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dmstask_is_authenticated') === 'true';
    }
    return false;
  });

  // Online presence state (strictly backed by active authenticated WebSocket sessions)
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('dmstask_last_seen_cache');
        if (stored) return JSON.parse(stored);
      } catch {}
    }
    return {};
  });

  const isUserOnline = useCallback(
    (userId: string) => {
      return onlineUserIds.has(String(userId)) || (Boolean(currentUserId) && String(userId) === String(currentUserId));
    },
    [onlineUserIds, currentUserId]
  );

  // Dynamic user presence resolver
  const usersWithPresence = useMemo(() => {
    return users.map((u) => {
      const isOnline = onlineUserIds.has(String(u.id)) || (Boolean(currentUserId) && String(u.id) === String(currentUserId));
      const lastSeen = lastSeenMap[String(u.id)] || u.lastSeen;
      return {
        ...u,
        status: (isOnline ? 'online' : 'offline') as UserStatus,
        lastSeen,
      };
    });
  }, [users, onlineUserIds, lastSeenMap, currentUserId]);

  const getUserById = useCallback(
    (userId: string) => {
      const u = users.find((user) => String(user.id) === String(userId));
      if (!u) return undefined;
      const isOnline = onlineUserIds.has(String(u.id)) || (Boolean(currentUserId) && String(u.id) === String(currentUserId));
      const lastSeen = lastSeenMap[String(u.id)] || u.lastSeen;
      return {
        ...u,
        status: (isOnline ? 'online' : 'offline') as UserStatus,
        lastSeen,
      };
    },
    [users, onlineUserIds, lastSeenMap, currentUserId]
  );

  const getUserAvatarUrlById = useCallback(
    (userId: string) => {
      const user = users.find((item) => String(item.id) === String(userId));
      if (user?.avatarUrl) return user.avatarUrl;

      const cached = readPersistedUserAvatars()[String(userId)];
      const serverTimestamp = user?.avatarUpdatedAt ? Date.parse(user.avatarUpdatedAt) : NaN;
      const cachedTimestamp = cached?.updatedAt ? Date.parse(cached.updatedAt) : NaN;
      if (
        user?.avatarUrl === null &&
        Number.isFinite(serverTimestamp) &&
        (!Number.isFinite(cachedTimestamp) || serverTimestamp > cachedTimestamp)
      ) {
        return undefined;
      }

      return cached?.url;
    },
    [users]
  );

  // Active user resolver
  const currentUser = getUserById(currentUserId) || usersWithPresence[0] || FALLBACK_EMPTY_USER;

  // Tasks state (Fetched from DMS)
  const [tasks, setTasks] = useState<Task[]>(() => readPersistedTasks(currentUserId));
  useEffect(() => {
    if (taskCacheUserIdRef.current !== currentUserId) return;
    persistTasks(currentUserId, tasks);
  }, [tasks, currentUserId]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState<boolean>(false);
  const activeTask = tasks.find((t) => t.id === activeTaskId) || null;
  const getTaskById = useCallback((taskId: string) => tasks.find((t) => t.id === String(taskId)), [tasks]);

  // Track authoritative initial sync state from PostgreSQL
  const [isInitialSyncDone, setIsInitialSyncDone] = useState<boolean>(() => hasBootCache);

  // Chats state - Persistent from ERP-Task database + local storage cache
  const [chats, setChats] = useState<Chat[]>(() => {
    if (typeof window !== 'undefined') {
      const cached = localStorage.getItem('dmstask_persisted_chats');
      const cachedUid = localStorage.getItem('dmstask_persisted_user_id');
      if (cached && cachedUid === currentUserId) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((c) => {
              if (isLegacyEncryptedMessageText(c.lastMessage?.text)) {
                return {
                  ...c,
                  lastMessage: {
                    ...c.lastMessage,
                    text: 'Unavailable message',
                  },
                };
              }
              return c;
            });
          }
        } catch {}
      }
    }
    return [];
  });

  const [activeChatId, setActiveChatIdState] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('dmstask_persisted_active_chat_id');
    }
  }, []);

  /**
   * Ref mirror for activeChatId:
   * Keeps the latest activeChatId value readily accessible inside long-lived
   * Socket.IO event listeners without needing to re-register listeners on every chat click.
   */
  const activeChatIdRef = useRef<string | null>(activeChatId);
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  // Ref is synced from activeMobileTab state declared later in this provider.
  const activeMobileTabRef = useRef<ActiveTab>('chats');

  /** Blue ticks only when this chat is open on screen (not list / other chat / other tab / background). */
  const isActivelyViewingChat = useCallback((chatId: string | null | undefined) => {
    if (!chatId) return false;
    if (String(activeChatIdRef.current) !== String(chatId)) return false;
    if (activeMobileTabRef.current !== 'chats') return false;
    if (typeof document === 'undefined') return false;
    if (document.visibilityState !== 'visible') return false;
    // Notification shade / transient focus must not count as "reading"
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    return true;
  }, []);

  const markChatReadIfViewing = useCallback(
    (chatId: string | null | undefined, userId?: string) => {
      const uid = userId || currentUserId;
      if (!chatId || !uid) return;
      if (!isActivelyViewingChat(chatId)) return;

      // Clear local unread only when the user is truly viewing the chat
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                unreadCounts: {
                  ...(c.unreadCounts || {}),
                  [uid]: 0,
                  [String(uid)]: 0,
                },
              }
            : c
        )
      );
      dmsApi.markConversationRead(chatId, uid).catch(() => {});
    },
    [currentUserId, isActivelyViewingChat]
  );

  const mergeFetchedMessages = useCallback(
    async (chatId: string, userId?: string) => {
      const uid = userId || currentUserId;
      if (!chatId || !uid) return;
      try {
        const fetched = await dmsApi.fetchMessages(chatId, 50, uid);
        if (!fetched || fetched.length === 0) return;
        setMessagesByChatId((prev) => {
          const existing = prev[chatId] || [];
          const byId = new Map(existing.map((m) => [m.id, m]));
          for (const m of fetched) {
            byId.set(m.id, m);
          }
          const merged = Array.from(byId.values()).sort(
            (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
          );
          return { ...prev, [chatId]: merged };
        });
        setHasMoreOlderMessages((prev) => ({
          ...prev,
          [chatId]: fetched.length >= 50,
        }));
      } catch {
        // keep cached messages
      }
    },
    [currentUserId]
  );

  const setActiveChatId = useCallback(
    (chatId: string | null) => {
      setActiveChatIdState((prevChatId) => {
        if (prevChatId && prevChatId !== chatId) {
          chatSocket.leaveConversation(prevChatId);
        }
        return chatId;
      });
      // Keep ref in sync immediately so read-receipt guards see the opened chat
      activeChatIdRef.current = chatId;
      dmsApi.setActiveChatId(chatId);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('dmstask_persisted_active_chat_id');
      }
      if (chatId) {
        chatSocket.joinConversation(chatId);

        // Always merge latest messages — cached history alone misses pushes received while backgrounded
        mergeFetchedMessages(chatId, currentUserId);
        // Do NOT clear unread / mark read here — dismissing a system notification or
        // briefly focusing the app must not wipe badges. ChatWindow marks read when viewed.
      }
    },
    [currentUserId, mergeFetchedMessages]
  );

  /**
   * Active Chat Resolver:
   * Returns null when no chat is explicitly selected.
   * NEVER fallback to `chats[0]` to ensure incoming messages do not automatically open chats.
   */
  const activeChat = activeChatId ? (chats.find((c) => c.id === activeChatId) || null) : null;

  // Messages state - Per-chat indexed store for fast retrieval and memory efficiency
  const [messagesByChatId, setMessagesByChatId] = useState<Record<string, ChatMessage[]>>(() => {
    if (typeof window !== 'undefined') {
      const cached = localStorage.getItem(MESSAGE_CACHE_KEY);
      if (cached) {
        try {
          const parsed: unknown = JSON.parse(cached);
          if (isMessageCache(parsed)) return compactMessageCache(parsed);
        } catch {}
      }
      // Migrate legacy flat messages array if present
      const legacy = localStorage.getItem(LEGACY_MESSAGES_CACHE_KEY);
      if (legacy) {
        try {
          const parsed = JSON.parse(legacy);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const map: Record<string, ChatMessage[]> = {};
            for (const m of parsed) {
              if (!map[m.chatId]) map[m.chatId] = [];
              map[m.chatId].push(m);
            }
            return compactMessageCache(map);
          }
        } catch {}
      }
    }
    return {};
  });
  const [archivedMessagesByUser, setArchivedMessagesByUser] = useState<Record<string, string[]>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('dmstask_archived_messages_by_user');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        }
      } catch {
        // Ignore invalid local archive data and start with an empty archive.
      }
    }
    return {};
  });

  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState<Record<string, boolean>>({});
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState<boolean>(false);

  // Backward compatibility: chatMessages for currently active chat
  const chatMessages = useMemo(() => {
    if (!activeChatId) return [];
    const archivedIds = new Set(archivedMessagesByUser[String(currentUserId)] || []);
    return (messagesByChatId[activeChatId] || []).filter(
      (message) => !archivedIds.has(`${activeChatId}:${message.id}`)
    );
  }, [activeChatId, messagesByChatId, archivedMessagesByUser, currentUserId]);

  // Backward compatibility: flat messages array across all loaded chats
  const messages = useMemo(() => {
    return Object.values(messagesByChatId).flat();
  }, [messagesByChatId]);

  // Backward compatibility: setMessages adapter that preserves per-chat grouping
  const setMessages = useCallback(
    (updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
      setMessagesByChatId((prevMap) => {
        const currentFlat = Object.values(prevMap).flat();
        const updatedList = typeof updater === 'function' ? updater(currentFlat) : updater;
        const newMap: Record<string, ChatMessage[]> = {};
        for (const m of updatedList) {
          if (!newMap[m.chatId]) newMap[m.chatId] = [];
          newMap[m.chatId].push(m);
        }
        return newMap;
      });
    },
    []
  );

  // Pagination: Load older message history for active conversation
  const loadOlderMessages = useCallback(
    async (chatId: string) => {
      if (!chatId || isLoadingOlderMessages) return;
      const currentList = messagesByChatId[chatId] || [];
      if (currentList.length === 0) return;

      const oldestMessage = currentList[0];
      const oldestTimestamp = oldestMessage?.timestamp;
      if (!oldestTimestamp) return;

      setIsLoadingOlderMessages(true);
      try {
        const older = await dmsApi.fetchMessages(chatId, 30, currentUserId, oldestTimestamp);
        if (!older || older.length === 0) {
          setHasMoreOlderMessages((prev) => ({ ...prev, [chatId]: false }));
        } else {
          setMessagesByChatId((prev) => {
            const existing = prev[chatId] || [];
            const existingIds = new Set(existing.map((m) => m.id));
            const newUnique = older.filter((m) => !existingIds.has(m.id));
            return {
              ...prev,
              [chatId]: [...newUnique, ...existing],
            };
          });
          if (older.length < 30) {
            setHasMoreOlderMessages((prev) => ({ ...prev, [chatId]: false }));
          }
        }
      } catch (err: any) {
        console.warn('Failed to load older messages:', err?.message);
      } finally {
        setIsLoadingOlderMessages(false);
      }
    },
    [messagesByChatId, isLoadingOlderMessages, currentUserId]
  );

  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [replyMessage, setReplyMessage] = useState<QuotedMessage | null>(null);
  const [taskQuoteForComposer, setTaskQuoteForComposer] = useState<Task | null>(null);

  // Comprehensive tasks resolver for a chat conversation:
  // Accurately resolves tasks created in this chat, shared/referenced in messages, or belonging to this department channel/direct conversation
  const getTasksForChat = useCallback(
    (chatId: string): Task[] => {
      const chat = chats.find((c) => c.id === chatId);
      if (!chat) return [];

      const msgs = messagesByChatId[chatId] || [];
      const mentionedTaskIds = new Set<string>();
      msgs.forEach((m) => {
        if (m.taskId) mentionedTaskIds.add(String(m.taskId));
        if (m.linkedTaskId) mentionedTaskIds.add(String(m.linkedTaskId));
      });

      return tasks.filter((t) => {
        const tid = String(t.id);

        // 1. Specifically linked task or spawned from this chat
        if (
          chat.linkedTaskId === tid ||
          chat.id === `task_chat_${tid}` ||
          t.sourceChatId === chat.id ||
          (t.rawTask?.source === 'chat' && String(t.rawTask?.source_id) === chat.id)
        ) {
          return true;
        }

        // 2. Referenced in chat messages (task cards, quotes, system links)
        if (mentionedTaskIds.has(tid)) {
          return true;
        }

        // Check if message text specifically references this task (e.g., TASK-348)
        if (tid) {
          const codeMatch = msgs.some(
            (m) =>
              m.text &&
              (m.text.includes(`TASK-${tid}`) ||
                (Boolean(t.code) && t.code.trim() !== '' && m.text.includes(t.code)))
          );
          if (codeMatch) {
            return true;
          }
        }

        // 3. In a department channel or department team group, show tasks for that department
        if (chat.department && (chat.type === 'channel' || chat.type === 'group')) {
          return chat.department.toLowerCase() === t.department?.toLowerCase();
        }

        // 4. In a direct chat, show tasks directly shared between these two users (created by one, assigned to the other)
        if (chat.type === 'direct' && Array.isArray(chat.participantIds) && chat.participantIds.length >= 2) {
          const p0 = String(chat.participantIds[0]);
          const p1 = String(chat.participantIds[1]);
          const creatorStr = String(t.creatorId);
          const isAssigned = (uid: string) => t.assigneeIds?.map(String).includes(uid);
          if ((creatorStr === p0 && isAssigned(p1)) || (creatorStr === p1 && isAssigned(p0))) {
            return true;
          }
        }

        return false;
      });
    },
    [chats, messagesByChatId, tasks]
  );

  // Typing indicator state
  const [typingStatus, setTypingStatus] = useState<Record<string, { name: string; status: 'typing' | 'recording' } | string>>({});
  const typingTimeoutsRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const sendTypingIndicator = useCallback(
    (
      chatId: string,
      isTyping: boolean,
      status: 'typing' | 'recording' | 'idle' = isTyping ? 'typing' : 'idle',
      participantIds?: string[]
    ) => {
      chatSocket.sendTyping(chatId, isTyping, currentUserId, status, participantIds);
    },
    [currentUserId]
  );

  // Modals state
  const [isCreateTaskModalOpen, setIsCreateTaskModalOpen] = useState(false);
  const [taskModalInitialData, setTaskModalInitialData] = useState<Partial<Task> | null>(null);
  const [isProofModalOpen, setIsProofModalOpen] = useState(false);
  const [proofModalTaskId, setProofModalTaskId] = useState<string | null>(null);
  const [isNewChatModalOpen, setIsNewChatModalOpen] = useState(false);
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);
  const [isTasksInChatOpen, setIsTasksInChatOpen] = useState(false);

  // Navigation & View Mode
  const [activeMobileTab, setActiveMobileTab] = useState<ActiveTab>('chats');
  useEffect(() => {
    activeMobileTabRef.current = activeMobileTab;
  }, [activeMobileTab]);
  const [deviceView, setDeviceView] = useState<DeviceView>('responsive');

  // Notifications - persistent
  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    if (typeof window !== 'undefined') {
      const cached = localStorage.getItem('dmstask_persisted_notifications');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) return parsed;
        } catch {}
      }
    }
    return [];
  });

  // Local storage synchronization effects for persistent offline-first cache
  // Never wipe an existing cache just because React state is briefly empty.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isInitialSyncDone) return;
    if (chats.length > 0) {
      localStorage.setItem('dmstask_persisted_chats', JSON.stringify(chats));
    }
  }, [chats, isInitialSyncDone]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isInitialSyncDone) return;
    if (Object.keys(messagesByChatId).length > 0) {
      persistMessageCache(messagesByChatId);
    }
  }, [messagesByChatId, isInitialSyncDone]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('dmstask_persisted_notifications', JSON.stringify(notifications));
    }
  }, [notifications]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('dmstask_persisted_user_id', currentUserId);
    }
  }, [currentUserId]);

  // Toasts
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((message: string, type: 'success' | 'info' | 'warning' | 'error' = 'info') => {
    const id = 'toast_' + Date.now() + Math.random().toString(36).substring(2, 5);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  // ADDED: Edit own message with optimistic update & Socket.IO persistence
  const editMessage = useCallback(
    async (chatId: string, messageId: string, newText: string): Promise<boolean> => {
      const userId = String(currentUserId || currentUser?.id || '');
      const trimmed = String(newText || '').trim();
      if (!userId || !trimmed) return false;

      const previousList = messagesByChatId[chatId] || [];
      const targetMsg = previousList.find((m) => m.id === messageId);
      const nowIso = new Date().toISOString();

      setMessagesByChatId((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          m.id === messageId
            ? { ...m, text: trimmed, isEdited: true, editedAt: nowIso }
            : m
        ),
      }));

      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId || !c.lastMessage) return c;
          if (
            targetMsg &&
            c.lastMessage.senderId === targetMsg.senderId &&
            c.lastMessage.timestamp === targetMsg.timestamp
          ) {
            return {
              ...c,
              lastMessage: { ...c.lastMessage, text: trimmed },
            };
          }
          return c;
        })
      );

      try {
        await dmsApi.editChatMessage(messageId, trimmed, userId);
        addToast('Message updated.', 'success');
        return true;
      } catch (err: any) {
        setMessagesByChatId((prev) => ({
          ...prev,
          [chatId]: previousList,
        }));
        addToast(err?.message || 'Failed to edit message.', 'error');
        return false;
      }
    },
    [currentUserId, currentUser?.id, messagesByChatId, addToast]
  );

  // ADDED: Upload/update current user's profile picture and sync across chats
  const updateProfileAvatar = useCallback(
    async (avatarUrl: string | null): Promise<boolean> => {
      const userId = String(currentUserId || currentUser?.id || '');
      if (!userId) return false;

      try {
        const res = await dmsApi.updateProfileAvatar(avatarUrl, userId);
        const updatedUserId = String(res?.userId || userId);
        const nextUrl = res?.avatarUrl ?? null;
        const updatedAt = res?.updatedAt || undefined;
        setUsers((prev) =>
          prev.map((u) =>
            String(u.id) === updatedUserId
              ? { ...u, avatarUrl: nextUrl, avatarUpdatedAt: updatedAt }
              : u
          )
        );
        persistUserAvatar(updatedUserId, nextUrl, updatedAt);
        addToast(nextUrl ? 'Profile picture updated.' : 'Profile picture removed.', 'success');
        return true;
      } catch (err: any) {
        addToast(err?.message || 'Failed to update profile picture.', 'error');
        return false;
      }
    },
    [currentUserId, currentUser?.id, addToast]
  );

  const deleteMessage = useCallback(
    async (chatId: string, messageId: string, mode: 'for_me' | 'for_everyone') => {
      const userId = String(currentUserId || currentUser?.id || '');
      if (!userId) {
        addToast('Sign in before deleting messages.', 'warning');
        return;
      }

      if (mode === 'for_me') {
        // Optimistically remove from current user's view and record local archive fallback
        const currentIds = archivedMessagesByUser[userId] || [];
        const archiveId = `${chatId}:${messageId}`;
        if (!currentIds.includes(archiveId)) {
          const next = {
            ...archivedMessagesByUser,
            [userId]: [...currentIds, archiveId],
          };
          try {
            if (typeof window !== 'undefined') {
              localStorage.setItem('dmstask_archived_messages_by_user', JSON.stringify(next));
            }
            setArchivedMessagesByUser(next);
          } catch {
            // Ignore localStorage quota errors; PostgreSQL persists deleted_for
          }
        }

        setMessagesByChatId((prev) => ({
          ...prev,
          [chatId]: (prev[chatId] || []).filter((m) => m.id !== messageId),
        }));

        try {
          await dmsApi.deleteChatMessage(messageId, 'for_me', userId);
          addToast('Message deleted for you.', 'success');
        } catch (err: any) {
          console.error('Failed to delete message for me:', err?.message);
          addToast(err?.message || 'Could not delete message.', 'error');
        }
        return;
      }

      // mode === 'for_everyone'
      const previousList = messagesByChatId[chatId] || [];
      const targetMsg = previousList.find((m) => m.id === messageId);
      const nowIso = new Date().toISOString();

      setMessagesByChatId((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          m.id === messageId
            ? {
                ...m,
                text: 'This message was deleted',
                type: 'text',
                attachment: undefined,
                voiceDuration: undefined,
                reactions: [],
                replyTo: undefined,
                deletedForEveryone: true,
                isDeleted: true,
                deletedAt: nowIso,
                deletedBy: userId,
              }
            : m
        ),
      }));

      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId || !c.lastMessage) return c;
          if (
            targetMsg &&
            c.lastMessage.senderId === targetMsg.senderId &&
            c.lastMessage.timestamp === targetMsg.timestamp
          ) {
            return {
              ...c,
              lastMessage: {
                ...c.lastMessage,
                text: 'This message was deleted',
                type: 'text',
              },
            };
          }
          return c;
        })
      );

      try {
        await dmsApi.deleteChatMessage(messageId, 'for_everyone', userId);
        addToast('Message deleted for everyone.', 'success');
      } catch (err: any) {
        console.error('Failed to delete message for everyone:', err?.message);
        // Rollback optimistic update on failure (e.g. >48h window)
        setMessagesByChatId((prev) => ({
          ...prev,
          [chatId]: previousList,
        }));
        addToast(err?.message || 'Could not delete message for everyone.', 'error');
      }
    },
    [currentUserId, currentUser?.id, archivedMessagesByUser, messagesByChatId, addToast]
  );

  const archiveMessage = useCallback(
    (chatId: string, messageId: string) => {
      void deleteMessage(chatId, messageId, 'for_me');
    },
    [deleteMessage]
  );

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);


  // Notifications filtered for current user
  const userNotifications = notifications.filter((n) => n.recipientId === currentUserId);
  const unreadNotificationCount = userNotifications.filter((n) => !n.read).length;

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    dmsApi.markNotificationRead(id).catch(() => {});
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) =>
      prev.map((n) => (n.recipientId === currentUserId ? { ...n, read: true } : n))
    );
    dmsApi.markAllNotificationsRead(currentUserId).catch(() => {});
    addToast('All notifications marked as read', 'info');
  }, [currentUserId, addToast]);

  // ========================================================
  // ERP-TASK & DMS SYNCHRONIZATION: USERS, TASKS, CHATS, MESSAGES, NOTIFICATIONS
  // ========================================================
  const refreshDmsData = useCallback(async (userId?: string) => {
    const requestId = ++dmsRefreshRequestIdRef.current;
    const syncUserId = userId || currentUserId;
    try {
      setIsLoadingDms(true);

      // Check if user has an active session token
      if (!dmsApi.isLoggedIn()) {
        if (requestId === dmsRefreshRequestIdRef.current) {
          setIsDmsConnected(false);
          setIsAuthenticated(false);
        }
        return;
      }

      // Ensure authenticated with DMS
      await dmsApi.ensureAuthenticated();
      setIsAuthenticated(true);

      // Fetch Departments, Users, Tasks, Conversations, Active Chat Messages, and Notifications concurrently from ERP-Task backend
      const [fetchedDepts, fetchedUsers, fetchedTasks, fetchedConversations, fetchedMessages, fetchedNotifications] = await Promise.all([
        dmsApi.fetchDepartments().catch(() => []),
        dmsApi.fetchUsers(),
        dmsApi.fetchTasks(),
        dmsApi.fetchConversations(syncUserId),
        activeChatId ? dmsApi.fetchMessages(activeChatId, 50, syncUserId).catch(() => []) : Promise.resolve([]),
        dmsApi.fetchNotifications(syncUserId),
      ]);

      // Discard results from a login/persona refresh that has since been superseded.
      if (requestId !== dmsRefreshRequestIdRef.current) return;

      if (fetchedDepts && fetchedDepts.length > 0) {
        setDepartments(fetchedDepts);
      }

      if (fetchedUsers.length > 0) {
        const resolvedUsers = mergeCachedUserAvatars(fetchedUsers, []);
        persistUserAvatars(resolvedUsers);
        setUsers((previous) => mergeCachedUserAvatars(resolvedUsers, previous));
        const signedInUser = resolvedUsers.find((user) => String(user.id) === String(syncUserId));
        if (signedInUser?.avatarUrl) persistUserAvatar(signedInUser.id, signedInUser.avatarUrl);
        // Ensure currentUserId points to the actual logged-in user if email is matched
        if (dmsApi.currentEmail) {
          const matched = fetchedUsers.find(
            (u) => u.email.toLowerCase() === dmsApi.currentEmail?.toLowerCase()
          );
          if (matched && matched.id !== currentUserId) {
            taskCacheUserIdRef.current = matched.id;
            setLocalCurrentUserId(matched.id);
            if (typeof window !== 'undefined') {
              localStorage.setItem('dmstask_persisted_user_id', matched.id);
            }
          }
        }
      }

      if (fetchedTasks) {
        setTasks(fetchedTasks);
      }

      if (fetchedConversations !== null) {
        const uid = String(syncUserId);
        const authorizedConvs = fetchedConversations.filter((c) => {
          if (c.type === 'direct') {
            return c.participantIds?.map(String).includes(uid);
          }
          if (c.type === 'group') {
            return c.participantIds?.map(String).includes(uid) || c.adminIds?.map(String).includes(uid);
          }
          if (c.type === 'channel' || c.type === 'announcement') {
            if (!c.participantIds || c.participantIds.length === 0) return true;
            return c.participantIds.map(String).includes(uid);
          }
          return c.participantIds?.map(String).includes(uid);
        });

        // PostgreSQL is single source of truth: replace cached chats atomically
        setChats(authorizedConvs);
        if (typeof window !== 'undefined') {
          if (authorizedConvs.length > 0) {
            localStorage.setItem('dmstask_persisted_chats', JSON.stringify(authorizedConvs));
          } else {
            localStorage.removeItem('dmstask_persisted_chats');
          }
        }

        // Prune cached messages for non-existent conversations
        const validChatIds = new Set(authorizedConvs.map((c) => c.id));
        setMessagesByChatId((prev) => {
          const pruned: Record<string, ChatMessage[]> = {};
          Object.keys(prev).forEach((cid) => {
            if (validChatIds.has(cid)) {
              pruned[cid] = prev[cid];
            }
          });
          if (typeof window !== 'undefined') {
            if (Object.keys(pruned).length > 0) {
              persistMessageCache(pruned);
            } else {
              localStorage.removeItem(MESSAGE_CACHE_KEY);
            }
          }
          return pruned;
        });

        /**
         * Preserve Active Conversation:
         * Keep the user's currently selected chat if it is still valid.
         * If no chat was previously selected (null), KEEP IT NULL.
         * Never auto-select or auto-open `authorizedConvs[0]`.
         */
        setActiveChatIdState((prev) => {
          if (prev && validChatIds.has(prev)) {
            return prev;
          }
          if (typeof window !== 'undefined') {
            localStorage.removeItem('dmstask_persisted_active_chat_id');
          }
          return null;
        });
      }

      if (fetchedMessages && fetchedMessages.length > 0 && activeChatId) {
        if (syncUserId) {
          const hasUndelivered = fetchedMessages.some(
            (m) => String(m.senderId) !== String(syncUserId) && (!m.deliveredTo || !m.deliveredTo[syncUserId])
          );
          if (hasUndelivered) {
            dmsApi.markConversationDelivered(activeChatId, syncUserId).catch(() => {});
          }
        }

        setMessagesByChatId((prev) => ({
          ...prev,
          [activeChatId]: fetchedMessages,
        }));
        setHasMoreOlderMessages((prev) => ({
          ...prev,
          [activeChatId]: fetchedMessages.length >= 50,
        }));
      }

      if (fetchedNotifications && fetchedNotifications.length > 0) {
        setNotifications(fetchedNotifications);
      }

      setIsDmsConnected(true);
    } catch (err: any) {
      if (requestId !== dmsRefreshRequestIdRef.current) return;
      console.warn('DMS API sync warning:', err?.message);
      setIsDmsConnected(false);
      if (
        err?.message?.includes('401') ||
        err?.message?.includes('403') ||
        err?.message?.includes('Unauthorized')
      ) {
        setIsAuthenticated(false);
      }
      if (
        !err?.message?.includes('permissions') &&
        !err?.message?.includes('Forbidden')
      ) {
        addToast(`System Notice: ${err?.message || 'Connecting to backend...'}`, 'warning');
      }
    } finally {
      if (requestId === dmsRefreshRequestIdRef.current) {
        setIsLoadingDms(false);
        setIsInitialSyncDone(true);
      }
    }
  }, [currentUserId, addToast]);

  /**
   * Light sync used when local cache already hydrated the UI.
   * Relies on Socket.IO / push for live updates; does not wipe message cache.
   */
  const softSyncDmsData = useCallback(async () => {
    const syncUserId = currentUserId;
    if (!dmsApi.isLoggedIn() || !syncUserId) return;

    try {
      await dmsApi.ensureAuthenticated();
      setIsAuthenticated(true);
      setIsDmsConnected(true);

      const [fetchedUsers, fetchedConversations, fetchedTasks] = await Promise.all([
        dmsApi.fetchUsers().catch(() => []),
        dmsApi.fetchConversations(syncUserId, false).catch(() => null),
        dmsApi.fetchTasks().catch(() => null),
      ]);

      if (fetchedUsers && fetchedUsers.length > 0) {
        const resolvedUsers = mergeCachedUserAvatars(fetchedUsers, []);
        persistUserAvatars(resolvedUsers);
        setUsers((previous) => mergeCachedUserAvatars(resolvedUsers, previous));
        const signedInUser = resolvedUsers.find((user) => String(user.id) === String(syncUserId));
        if (signedInUser?.avatarUrl) persistUserAvatar(signedInUser.id, signedInUser.avatarUrl);
      }

      // Soft open used to skip tasks → board/counts reset to 0 until a later poll tick.
      if (fetchedTasks) {
        setTasks(fetchedTasks);
      }

      if (fetchedConversations) {
        const uid = String(syncUserId);
        const authorizedConvs = fetchedConversations.filter((c) => {
          if (c.type === 'direct') {
            return c.participantIds?.map(String).includes(uid);
          }
          if (c.type === 'group') {
            return (
              c.participantIds?.map(String).includes(uid) ||
              c.adminIds?.map(String).includes(uid)
            );
          }
          if (c.type === 'channel' || c.type === 'announcement') {
            if (!c.participantIds || c.participantIds.length === 0) return true;
            return c.participantIds.map(String).includes(uid);
          }
          return c.participantIds?.map(String).includes(uid);
        });

        const chatsNeedingMessagePull: string[] = [];
        setChats((prev) => {
          const byId = new Map(prev.map((c) => [c.id, c]));
          for (const c of authorizedConvs) {
            const existing = byId.get(c.id);
            const prevTs = existing?.lastMessage?.timestamp
              ? new Date(existing.lastMessage.timestamp).getTime()
              : 0;
            const nextTs = c.lastMessage?.timestamp
              ? new Date(c.lastMessage.timestamp).getTime()
              : 0;
            if (!existing || nextTs > prevTs) {
              chatsNeedingMessagePull.push(c.id);
            }
            byId.set(c.id, existing ? { ...existing, ...c } : c);
          }
          return Array.from(byId.values());
        });

        const activeId = activeChatIdRef.current;
        const pullIds = new Set(chatsNeedingMessagePull);
        if (activeId) pullIds.add(activeId);

        await Promise.all(
          Array.from(pullIds)
            .slice(0, 8)
            .map((cid) => mergeFetchedMessages(cid, syncUserId))
        );
      }
    } catch (err: any) {
      console.warn('Soft sync warning:', err?.message);
      if (
        err?.message?.includes('401') ||
        err?.message?.includes('403') ||
        err?.message?.includes('Unauthorized')
      ) {
        setIsAuthenticated(false);
      }
    }
  }, [currentUserId, mergeFetchedMessages]);

  // Dynamic Real-Time Live Sync with ERP-Task & DMS without page refresh/reload
  useEffect(() => {
    // Prefer cached chats/messages on open; only full-refresh when cache is empty.
    // Run once per mount session to avoid splash flicker on userId remaps.
    if (!bootstrappedRef.current) {
      bootstrappedRef.current = true;
      let hasCachedUi = hasBootCache;
      if (typeof window !== 'undefined' && !hasCachedUi) {
        try {
          const cachedChats = localStorage.getItem('dmstask_persisted_chats');
          const cachedMsgs = localStorage.getItem(MESSAGE_CACHE_KEY);
          hasCachedUi =
            Boolean(cachedChats && cachedChats !== '[]') ||
            Boolean(cachedMsgs && cachedMsgs !== '{}');
        } catch {
          hasCachedUi = false;
        }
      }

      if (hasCachedUi && dmsApi.isLoggedIn()) {
        setIsLoadingDms(false);
        setIsInitialSyncDone(true);
        setIsDmsConnected(true);
        softSyncDmsData();
      } else {
        refreshDmsData();
      }
    }

    // Inform dmsApi of active user and chat
    dmsApi.setCurrentUserId(currentUserId);
    if (activeChatId) {
      dmsApi.setActiveChatId(activeChatId);
    }

    // Subscribe to real-time delta updates from dmsApi
    const unsubscribe = dmsApi.startLiveSync((delta) => {
      if (typeof delta.connected === 'boolean') {
        setIsDmsConnected(delta.connected);
      }
      setIsLiveSyncing(true);
      setLastSyncTimestamp(delta.timestamp);

      // 1. Dynamic Users & Directory update
      const updatedUsers = delta.users;
      if (delta.changed.users && updatedUsers && updatedUsers.length > 0) {
        const resolvedUsers = mergeCachedUserAvatars(updatedUsers, []);
        persistUserAvatars(resolvedUsers);
        setUsers((previous) => mergeCachedUserAvatars(resolvedUsers, previous));
        const signedInUser = resolvedUsers.find((user) => String(user.id) === String(currentUserId));
        if (signedInUser?.avatarUrl) persistUserAvatar(signedInUser.id, signedInUser.avatarUrl);
      }

      // 2. Dynamic Tasks & Kanban Board update (status, comments, checklists)
      if (delta.changed.tasks && delta.tasks) {
        setTasks(delta.tasks);
      }

      // 3. Dynamic Conversations & Channels update
      if (delta.changed.conversations && delta.conversations) {
        const uid = String(currentUserId);
        const authorizedDelta = delta.conversations.filter((c) => {
          if (c.type === 'direct') {
            return c.participantIds?.map(String).includes(uid);
          }
          if (c.type === 'group') {
            return c.participantIds?.map(String).includes(uid) || c.adminIds?.map(String).includes(uid);
          }
          if (c.type === 'channel' || c.type === 'announcement') {
            if (!c.participantIds || c.participantIds.length === 0) return true;
            return c.participantIds.map(String).includes(uid);
          }
          return c.participantIds?.map(String).includes(uid);
        });
        setChats(authorizedDelta);
      }

      // 4. Dynamic Messages update (Real-time live messaging without reload)
      if (delta.changed.messages && delta.messages) {
        // If incoming messages from other participants arrived, mark delivered
        if (currentUserId) {
          const undeliveredChatIds = new Set<string>();
          for (const m of delta.messages) {
            if (
              String(m.senderId) !== String(currentUserId) &&
              (!m.deliveredTo || !m.deliveredTo[currentUserId])
            ) {
              undeliveredChatIds.add(m.chatId);
            }
          }
          undeliveredChatIds.forEach((cid) => {
            dmsApi.markConversationDelivered(cid, currentUserId).catch(() => {});
          });
        }

        // Mark read only if that chat is actually open on the chats screen
        if (currentUserId) {
          const viewingChatId = activeChatIdRef.current;
          if (isActivelyViewingChat(viewingChatId)) {
            const hasUnreadIncoming = delta.messages.some(
              (m) =>
                m.chatId === viewingChatId &&
                String(m.senderId) !== String(currentUserId) &&
                (!m.readBy || !m.readBy[currentUserId])
            );
            if (hasUnreadIncoming) {
              markChatReadIfViewing(viewingChatId, currentUserId);
            }
          }
        }

        setMessagesByChatId((prev) => {
          const next = { ...prev };
          for (const message of delta.messages || []) {
            const list = next[message.chatId] ? [...next[message.chatId]] : [];
            const idx = list.findIndex((m) => m.id === message.id);
            if (idx >= 0) {
              list[idx] = message;
            } else {
              list.push(message);
            }
            next[message.chatId] = list;
          }
          return next;
        });
      }

      // 5. Dynamic Notifications update (Bell counter & alerts)
      if (delta.changed.notifications && delta.notifications) {
        setNotifications((prev) => {
          const prevIds = new Set(prev.map((p) => p.id));
          const newNotifs = (delta.notifications || []).filter(
            (n) => !prevIds.has(n.id) && !n.read && String(n.recipientId) === String(currentUserId)
          );
          for (const n of newNotifs) {
            showSystemNotification(n.title || 'ChatTask Notification', {
              body: n.body,
              tag: `notif-${n.id}`,
              taskId: n.taskId ? String(n.taskId) : undefined,
              tab: n.taskId ? 'tasks' : 'notifications',
            }).catch(() => {});
          }
          return delta.notifications || prev;
        });
      }
    }, 30000);

    return () => {
      unsubscribe();
    };
  }, [refreshDmsData, softSyncDmsData, currentUserId, hasBootCache, isActivelyViewingChat, markChatReadIfViewing]);

  // App foreground/background visibility — drives delivery ticks vs VAPID push
  useEffect(() => {
    if (!isAuthenticated) return;

    let lastVisibility: 'foreground' | 'background' | null = null;

    const toBackground = () => {
      lastVisibility = 'background';
      chatSocket.setAppVisibility('background');
    };

    const toForeground = () => {
      const wasBackground = lastVisibility === 'background';
      lastVisibility = 'foreground';
      chatSocket.setAppVisibility('foreground');
      // Resume from other apps: soft sync only (no splash / cache wipe)
      if (wasBackground) {
        softSyncDmsData();
      }
    };

    const emitVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        toForeground();
      } else {
        toBackground();
      }
    };

    const onBlur = () => {
      if (document.visibilityState !== 'visible') {
        toBackground();
      }
    };

    emitVisibility();
    window.addEventListener('focus', emitVisibility);
    window.addEventListener('pageshow', emitVisibility);
    document.addEventListener('visibilitychange', emitVisibility);
    window.addEventListener('pagehide', toBackground);
    window.addEventListener('blur', onBlur);
    // Page Lifecycle API (Chromium) — fires before JS is frozen
    document.addEventListener('freeze', toBackground);
    document.addEventListener('resume', toForeground);

    // Keep push subscription alive for backgrounded message alerts
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      syncPushNotificationSubscription().catch(() => {});
    }

    return () => {
      window.removeEventListener('focus', emitVisibility);
      window.removeEventListener('pageshow', emitVisibility);
      document.removeEventListener('visibilitychange', emitVisibility);
      window.removeEventListener('pagehide', toBackground);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('freeze', toBackground);
      document.removeEventListener('resume', toForeground);
    };
  }, [isAuthenticated, softSyncDmsData]);

  // Background push → pull latest chats/messages into the open (or frozen) client
  useEffect(() => {
    if (!isAuthenticated) return;
    return onPwaPushMessage((push) => {
      if (typeof push.badgeCount === 'number' && 'setAppBadge' in navigator) {
        try {
          if (push.badgeCount > 0) {
            (navigator as any).setAppBadge(push.badgeCount);
          } else {
            (navigator as any).clearAppBadge?.();
          }
        } catch {}
      }
      softSyncDmsData();
      if (push.chatId) {
        mergeFetchedMessages(String(push.chatId));
      }
    });
  }, [isAuthenticated, softSyncDmsData, mergeFetchedMessages]);

  // Keep installed-PWA app icon badge in sync with unread chat counts
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('setAppBadge' in navigator)) return;
    const uid = String(currentUserId || '');
    if (!uid) return;
    const total = chats.reduce((acc, chat) => {
      const count = Number(
        chat.unreadCounts?.[uid] ??
          chat.unreadCounts?.[currentUserId] ??
          0
      );
      return acc + (Number.isFinite(count) ? count : 0);
    }, 0);
    try {
      if (total > 0) {
        (navigator as any).setAppBadge(total);
      } else {
        (navigator as any).clearAppBadge?.();
      }
    } catch {}
  }, [chats, currentUserId]);

  // Synchronize socket conversation room membership with activeChatId
  useEffect(() => {
    if (activeChatId) {
      chatSocket.joinConversation(activeChatId);
    }
  }, [activeChatId]);

  // Real-Time WebSocket Communication (Instant Messages, Delivery/Read Receipts, Typing, Online Presence)
  useEffect(() => {
    if (!isAuthenticated || !currentUserId) return;

    chatSocket.connect(currentUserId);

    if (activeChatIdRef.current) {
      chatSocket.joinConversation(activeChatIdRef.current);
    }

    const unsubs: Array<() => void> = [];

    // 1. New Message received in real-time via Socket.IO
    unsubs.push(
      chatSocket.on('new_message', (rawMsg: any) => {
        if (!rawMsg || !rawMsg.chatId) return;
        const msgChatId = rawMsg.chatId;

        const incomingMsg = rawMsg;
        const messagePreview = isLegacyEncryptedMessageText(incomingMsg.text)
          ? 'Unavailable message'
          : incomingMsg.text || (incomingMsg.voiceDuration ? 'Voice message' : 'Shared an attachment');

        // Append to messagesByChatId
        setMessagesByChatId((prev) => {
          const list = prev[msgChatId] || [];
          if (list.some((message) => message.id === incomingMsg.id)) {
            return prev;
          }
          return {
            ...prev,
            [msgChatId]: [...list, incomingMsg],
          };
        });

        const isOtherSender = String(incomingMsg.senderId) !== String(currentUserId);
        const isCurrentChat = isActivelyViewingChat(msgChatId);

        /**
         * Real-time Conversation Preview & Unread Count Update:
         * 1. Do NOT auto-open the chat or change activeChatIdState; the user remains on their current screen.
         * 2. If the user is currently viewing this chat, unread count remains 0.
         * 3. If the user has a different conversation open (or Chat List), increment unread count for currentUserId.
         * 4. Messages sent by the current user never increment their own unread count.
         * 5. If this is the first message received for this conversation, immediately add it to the recipient's Chat List.
         */
        setChats((prev) => {
          const exists = prev.some((c) => c.id === msgChatId);
          if (!exists) {
            // New conversation dynamically arriving for recipient in real-time
            const newChatFromMessage: Chat = {
              id: msgChatId,
              name: rawMsg.conversationName || `Chat`,
              type: rawMsg.conversationType || (rawMsg.participantIds?.length > 2 ? 'group' : 'direct'),
              avatarBg: 'bg-indigo-600',
              participantIds: rawMsg.participantIds || [String(currentUserId), String(incomingMsg.senderId)],
              adminIds: [String(incomingMsg.senderId)],
              unreadCounts: {
                [currentUserId]: isOtherSender && !isCurrentChat ? 1 : 0,
                [String(currentUserId)]: isOtherSender && !isCurrentChat ? 1 : 0,
              },
              isDraft: false,
              lastMessage: {
                text: messagePreview,
                timestamp: incomingMsg.timestamp,
                senderId: incomingMsg.senderId,
                type: incomingMsg.type,
                status: incomingMsg.status,
              },
            };
            return [newChatFromMessage, ...prev];
          }

          return prev.map((c) => {
            if (c.id === msgChatId) {
              const currentUnread = c.unreadCounts || {};
              const prevCount = Number(
                currentUnread[currentUserId] ??
                currentUnread[String(currentUserId)] ??
                0
              );
              const nextCount = isOtherSender && !isCurrentChat ? prevCount + 1 : isOtherSender ? 0 : prevCount;
              const newUnread = {
                ...currentUnread,
                [currentUserId]: nextCount,
                [String(currentUserId)]: nextCount,
              };
              return {
                ...c,
                isDraft: false,
                lastMessage: {
                  text: messagePreview,
                  timestamp: incomingMsg.timestamp,
                  senderId: incomingMsg.senderId,
                  type: incomingMsg.type,
                  status: incomingMsg.status,
                },
                unreadCounts: newUnread,
              };
            }
            return c;
          });
        });

        // Delivered while on list / other chat; blue ticks only when this chat is open
        if (isOtherSender) {
          if (isActivelyViewingChat(msgChatId)) {
            markChatReadIfViewing(msgChatId, currentUserId);
          } else {
            dmsApi.markConversationDelivered(msgChatId, currentUserId).catch(() => {});
          }

          const sender = users.find((u) => String(u.id) === String(incomingMsg.senderId));
          const senderName = sender ? sender.name : (rawMsg.senderName || 'New message');
          const previewText = messagePreview.length > 80
            ? messagePreview.slice(0, 80) + '...'
            : messagePreview;

          if (typeof document !== 'undefined' && !isCurrentChat && !document.hidden) {
            addToast(`${senderName}: ${previewText}`, 'info');
          }

          // Use system notifications only when the app is in the background.
          if (typeof document !== 'undefined' && document.hidden) {
            showSystemNotification(senderName, {
              body: previewText,
              tag: `chat-${msgChatId}-${incomingMsg.id}`,
              renotify: true,
              chatId: msgChatId,
              tab: 'chats',
            }).catch((error) => {
              console.warn('[ChatTask] Could not display the incoming message notification:', error);
            });
          }
        }
      })
    );

    unsubs.push(
      chatSocket.on('message_reaction_updated', (updatedMessage: ChatMessage) => {
        if (!updatedMessage?.chatId || !updatedMessage.id) return;
        setMessagesByChatId((prev) => {
          const list = prev[updatedMessage.chatId];
          if (!list) return prev;
          const messageIndex = list.findIndex((message) => message.id === updatedMessage.id);
          if (messageIndex === -1) return prev;
          const updatedList = [...list];
          updatedList[messageIndex] = {
            ...updatedList[messageIndex],
            reactions: updatedMessage.reactions || [],
          };
          return { ...prev, [updatedMessage.chatId]: updatedList };
        });
      })
    );

    // 2. Receipt Updates (delivered / read)
    unsubs.push(
      chatSocket.on('receipt_update', (payload: any) => {
        if (!payload) return;
        const { conversationId, chatId, messageId, messageIds, status, userId, timestamp } = payload;
        const targetCid = conversationId || chatId;
        const idSet =
          Array.isArray(messageIds) && messageIds.length > 0
            ? new Set(messageIds.map(String))
            : messageId
              ? new Set([String(messageId)])
              : null;

        setMessagesByChatId((prev) => {
          let hasChange = false;
          const nextMap = { ...prev };
          for (const cid of Object.keys(nextMap)) {
            if (targetCid && cid !== targetCid) continue;
            const list = nextMap[cid];
            const convObj = chats.find((c) => c.id === cid);
            const isGroupChat = convObj?.type === 'group';
            const groupParticipants = (convObj?.participantIds || []).map(String);
            let listChanged = false;
            const updatedList: ChatMessage[] = list.map((m) => {
              if (idSet && !idSet.has(String(m.id))) return m;
              // Without explicit ids, only upgrade own outbound messages awaiting receipt
              if (!idSet && String(m.senderId) === String(userId)) return m;
              if (status === 'read') {
                const readBy: Record<string, string> = { ...(m.readBy || {}), [userId]: timestamp };
                const deliveredTo: Record<string, string> = { ...(m.deliveredTo || {}), [userId]: timestamp };
                listChanged = true;
                // UPDATED: For group chats, only mark status='read' when ALL other participants have read
                let nextStatus: 'sent' | 'delivered' | 'read' = 'read';
                if (isGroupChat && groupParticipants.length > 1) {
                  const others = groupParticipants.filter((p) => p !== String(m.senderId));
                  const allRead = others.length === 0 || others.every((p) => Boolean(readBy[p]));
                  const allDelivered = others.length === 0 || others.every((p) => Boolean(deliveredTo[p]));
                  nextStatus = allRead ? 'read' : allDelivered ? 'delivered' : (m.status === 'read' ? 'read' : 'sent');
                }
                return { ...m, status: nextStatus, readBy, deliveredTo };
              } else if (status === 'delivered') {
                const deliveredTo: Record<string, string> = { ...(m.deliveredTo || {}), [userId]: timestamp };
                listChanged = true;
                let nextStatus: 'sent' | 'delivered' | 'read' = m.status === 'read' ? 'read' : 'delivered';
                if (isGroupChat && groupParticipants.length > 1 && m.status !== 'read') {
                  const others = groupParticipants.filter((p) => p !== String(m.senderId));
                  const allDelivered = others.length === 0 || others.every((p) => Boolean(deliveredTo[p]));
                  nextStatus = allDelivered ? 'delivered' : 'sent';
                }
                return { ...m, status: nextStatus, deliveredTo };
              }
              return m;
            });
            if (listChanged) {
              nextMap[cid] = updatedList;
              hasChange = true;
            }
          }
          return hasChange ? nextMap : prev;
        });

        // Update chats last message status & read receipts
        setChats((prev) =>
          prev.map((c) => {
            if (targetCid && c.id !== targetCid) return c;
            if (c.lastMessage && (status === 'read' || status === 'delivered')) {
              const updatedReadBy: Record<string, string> | undefined = status === 'read'
                ? { ...(c.lastMessage.readBy || {}), [userId]: timestamp }
                : c.lastMessage.readBy;
              const updatedDeliveredTo: Record<string, string> = { ...(c.lastMessage.deliveredTo || {}), [userId]: timestamp };
              // UPDATED: Group lastMessage only becomes 'read' when all other group participants read it
              let nextLastStatus = status === 'read' ? 'read' : (c.lastMessage.status === 'read' ? 'read' : 'delivered');
              if (c.type === 'group' && (c.participantIds || []).length > 1) {
                const others = (c.participantIds || []).map(String).filter((p) => p !== String(c.lastMessage?.senderId));
                const allRead = others.length === 0 || others.every((p) => Boolean(updatedReadBy?.[p]));
                const allDelivered = others.length === 0 || others.every((p) => Boolean(updatedDeliveredTo?.[p]));
                nextLastStatus = allRead ? 'read' : allDelivered ? 'delivered' : 'sent';
              }
              return {
                ...c,
                lastMessage: {
                  ...c.lastMessage,
                  status: nextLastStatus as 'sent' | 'delivered' | 'read',
                  readBy: updatedReadBy,
                  deliveredTo: updatedDeliveredTo,
                },
              };
            }
            return c;
          })
        );
      })
    );

    // 3. Authoritative Unread Count Updates from Socket.IO (multi-session & multi-device sync)
    unsubs.push(
      chatSocket.on('unread_count_updated', (payload: any) => {
        if (!payload?.conversationId) return;
        const targetChatId = payload.conversationId;
        const targetUserId = String(payload.userId || currentUserId);
        const count = Number(payload.unreadCount ?? 0);

        setChats((prev) =>
          prev.map((c) => {
            if (c.id === targetChatId) {
              const isCurrentChat = isActivelyViewingChat(targetChatId);
              // If the user has this chat actively open on this screen, keep unread at 0
              const effectiveCount = isCurrentChat ? 0 : count;
              const updatedUnread = {
                ...(c.unreadCounts || {}),
                ...(payload.unreadCounts || {}),
                [targetUserId]: effectiveCount,
                [String(targetUserId)]: effectiveCount,
              };

              // Do not infer blue ticks from unread==0 — wait for receipt_update status:'read'
              return {
                ...c,
                unreadCounts: updatedUnread,
              };
            }
            return c;
          })
        );
      })
    );

    unsubs.push(
      chatSocket.on('conversation_updated', (payload: any) => {
        if (!payload?.conversationId) return;
        setChats((prev) =>
          prev.map((c) => {
            if (c.id === payload.conversationId) {
              const isCurrentChat = isActivelyViewingChat(payload.conversationId);
              let updatedUnread = c.unreadCounts || {};
              if (payload.unreadCounts) {
                updatedUnread = { ...updatedUnread, ...payload.unreadCounts };
                if (isCurrentChat && currentUserId) {
                  updatedUnread[currentUserId] = 0;
                  updatedUnread[String(currentUserId)] = 0;
                }
              }

              const incomingLastMsg = payload.lastMessage;
              let preservedLastMessage = incomingLastMsg || c.lastMessage;
              if (isLegacyEncryptedMessageText(incomingLastMsg?.text)) {
                preservedLastMessage = {
                  ...incomingLastMsg,
                  text: 'Unavailable message',
                };
              }

              return {
                ...c,
                lastMessage: preservedLastMessage,
                unreadCounts: updatedUnread,
              };
            }
            return c;
          })
        );
      })
    );

    unsubs.push(
      chatSocket.on('conversation_saved', (conv: any) => {
        if (!conv?.id) return;

        // UPDATED: Channels, announcements, groups, and task-linked chats are permanent even without messages
        const isChannelGroupOrTask =
          conv.type === 'channel' ||
          conv.type === 'announcement' ||
          conv.type === 'group' ||
          Boolean(conv.linkedTaskId);
        const hasMessages = Boolean(conv.lastMessage && (conv.lastMessage.text || conv.lastMessage.type));
        if (!isChannelGroupOrTask && !hasMessages) return;

        // Current user must be a participant
        const uid = String(currentUserId);
        const isParticipant =
          !conv.participantIds ||
          conv.participantIds.length === 0 ||
          conv.participantIds.map(String).includes(uid);
        if (!isParticipant) return;

        setChats((prev) => {
          const exists = prev.some((c) => c.id === conv.id);
          if (exists) {
            return prev.map((c) =>
              c.id === conv.id
                ? {
                    ...c,
                    ...conv,
                    isDraft: false,
                    lastMessage: conv.lastMessage || c.lastMessage,
                    unreadCounts: conv.unreadCounts || c.unreadCounts,
                  }
                : c
            );
          }
          return [{ ...conv, isDraft: false }, ...prev];
        });
      })
    );

    // 4. Conversation Deleted (Real-time synchronization across all tabs and devices)
    unsubs.push(
      chatSocket.on('conversation_deleted', (payload: any) => {
        const delId = payload?.conversationId || (typeof payload === 'string' ? payload : null);
        if (!delId) return;

        setChats((prev) => {
          const filtered = prev.filter((c) => c.id !== delId);
          if (typeof window !== 'undefined') {
            if (filtered.length > 0) {
              localStorage.setItem('dmstask_persisted_chats', JSON.stringify(filtered));
            } else {
              localStorage.removeItem('dmstask_persisted_chats');
            }
          }
          return filtered;
        });

        setMessagesByChatId((prev) => {
          if (!prev[delId]) return prev;
          const next = { ...prev };
          delete next[delId];
          if (typeof window !== 'undefined') {
            if (Object.keys(next).length > 0) {
              persistMessageCache(next);
            } else {
              localStorage.removeItem(MESSAGE_CACHE_KEY);
            }
          }
          return next;
        });

        setActiveChatIdState((prev) => {
          if (prev === delId) {
            if (typeof window !== 'undefined') {
              localStorage.removeItem('dmstask_persisted_active_chat_id');
            }
            return null;
          }
          return prev;
        });
      })
    );

    // 4. Typing & Recording Indicator
    unsubs.push(
      chatSocket.on('typing_indicator', (payload: any) => {
        if (!payload?.conversationId || !payload?.userId) return;
        if (String(payload.userId) === String(currentUserId)) return;

        const convId = String(payload.conversationId);

        // Clear existing auto-clear timer for this conversation
        if (typingTimeoutsRef.current.has(convId)) {
          clearTimeout(typingTimeoutsRef.current.get(convId)!);
          typingTimeoutsRef.current.delete(convId);
        }

        const isTyping = Boolean(payload.isTyping);
        const status: 'typing' | 'recording' | 'idle' = payload.status || (isTyping ? 'typing' : 'idle');

        if (isTyping && status !== 'idle') {
          const typingUser = users.find((u) => String(u.id) === String(payload.userId));
          const displayName = typingUser?.name || 'Someone';

          setTypingStatus((prev) => ({
            ...prev,
            [convId]: {
              name: displayName,
              status: status === 'recording' ? 'recording' : 'typing',
            },
          }));

          // Set 4-second safety auto-clear timeout in case idle event is missed
          const timer = setTimeout(() => {
            setTypingStatus((prev) => {
              const next = { ...prev };
              delete next[convId];
              return next;
            });
            typingTimeoutsRef.current.delete(convId);
          }, 4000);

          typingTimeoutsRef.current.set(convId, timer);
        } else {
          setTypingStatus((prev) => {
            const next = { ...prev };
            delete next[convId];
            return next;
          });
        }
      })
    );

    // 5. Authoritative Presence Sync (Initial snapshot & Reconnects)
    unsubs.push(
      chatSocket.on('presence_sync', (payload: any) => {
        if (Array.isArray(payload?.onlineUsers)) {
          setOnlineUserIds(new Set(payload.onlineUsers.map(String)));
        }
        if (payload?.lastSeen && typeof payload.lastSeen === 'object') {
          setLastSeenMap((prev) => {
            const updated = { ...prev, ...payload.lastSeen };
            if (typeof localStorage !== 'undefined') {
              try {
                localStorage.setItem('dmstask_last_seen_cache', JSON.stringify(updated));
              } catch {}
            }
            return updated;
          });
        }
      })
    );

    // 6. Real-Time User Presence Event (Live user connected or disconnected)
    unsubs.push(
      chatSocket.on('user_presence', (payload: any) => {
        if (!payload?.userId) return;
        const uid = String(payload.userId);
        const status = payload.status;
        const lastSeen = payload.lastSeen || payload.timestamp;

        if (status === 'online') {
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            next.add(uid);
            return next;
          });
        } else if (status === 'offline') {
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            next.delete(uid);
            return next;
          });
          if (lastSeen) {
            setLastSeenMap((prev) => {
              const updated = { ...prev, [uid]: String(lastSeen) };
              if (typeof localStorage !== 'undefined') {
                try {
                  localStorage.setItem('dmstask_last_seen_cache', JSON.stringify(updated));
                } catch {}
              }
              return updated;
            });
          }
        }
      })
    );

    // Request presence snapshot upon socket listener attachment
    chatSocket.requestPresenceSync();

    // ADDED: 6. Group Member Management (Real-time sync for adding/removing members)
    unsubs.push(
      chatSocket.on('group_members_updated', (payload: any) => {
        const updatedConv = payload?.conversation;
        const convId = payload?.conversationId || updatedConv?.id;
        if (!convId || !updatedConv) return;

        const uid = String(currentUserId);
        const removedIds = Array.isArray(payload?.removedUserIds)
          ? payload.removedUserIds.map(String)
          : [];

        if (removedIds.includes(uid)) {
          setChats((prev) => prev.filter((c) => c.id !== convId));
          setActiveChatIdState((prev) => (prev === convId ? null : prev));
          addToast(`You are no longer a member of "${updatedConv.name || 'this group'}".`, 'info');
          return;
        }

        setChats((prev) => {
          const exists = prev.some((c) => c.id === convId);
          if (exists) {
            return prev.map((c) =>
              c.id === convId
                ? {
                    ...c,
                    ...updatedConv,
                    isDraft: false,
                    lastMessage: updatedConv.lastMessage || c.lastMessage,
                    unreadCounts: updatedConv.unreadCounts || c.unreadCounts,
                  }
                : c
            );
          }
          return [{ ...updatedConv, isDraft: false }, ...prev];
        });
      })
    );

    // ADDED: 7. Real-time Message Edited & Profile Picture Updated listeners
    unsubs.push(
      chatSocket.on('message_edited', (editedMsg: any) => {
        if (!editedMsg?.id || !editedMsg?.chatId) return;
        const targetChatId = editedMsg.chatId;
        setMessagesByChatId((prev) => {
          const list = prev[targetChatId];
          if (!list) return prev;
          return {
            ...prev,
            [targetChatId]: list.map((m) =>
              m.id === editedMsg.id
                ? {
                    ...m,
                    text: editedMsg.text,
                    isEdited: true,
                    editedAt: editedMsg.editedAt || new Date().toISOString(),
                  }
                : m
            ),
          };
        });
        setChats((prev) =>
          prev.map((c) => {
            if (c.id !== targetChatId || !c.lastMessage) return c;
            if (
              c.lastMessage.senderId === String(editedMsg.senderId) &&
              c.lastMessage.timestamp === editedMsg.timestamp
            ) {
              return {
                ...c,
                lastMessage: { ...c.lastMessage, text: editedMsg.text },
              };
            }
            return c;
          })
        );
      })
    );

    unsubs.push(
      chatSocket.on('user_avatar_updated', (payload: any) => {
        if (!payload?.userId) return;
        const uid = String(payload.userId);
        const nextUrl = typeof payload.avatarUrl === 'string' && payload.avatarUrl ? payload.avatarUrl : null;
        const updatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined;
        setUsers((prev) =>
          prev.map((u) =>
            String(u.id) === uid
              ? { ...u, avatarUrl: nextUrl, avatarUpdatedAt: updatedAt }
              : u
          )
        );
        persistUserAvatar(uid, nextUrl, updatedAt);
      })
    );

    // 5. Message Deleted (Real-time sync for "Delete for Me" & "Delete for Everyone")
    unsubs.push(
      chatSocket.on('message_deleted', (payload: any) => {
        if (!payload?.messageId || !payload?.chatId) return;
        const { messageId, chatId: targetChatId, mode, userId: actorId, deletedAt, deletedBy } = payload;

        if (mode === 'for_me') {
          if (String(actorId) !== String(currentUserId)) return;
          setMessagesByChatId((prev) => ({
            ...prev,
            [targetChatId]: (prev[targetChatId] || []).filter((m) => m.id !== messageId),
          }));
          return;
        }

        if (mode === 'for_everyone') {
          let deletedTarget: ChatMessage | undefined;
          setMessagesByChatId((prev) => {
            const list = prev[targetChatId] || [];
            deletedTarget = list.find((m) => m.id === messageId);
            return {
              ...prev,
              [targetChatId]: list.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      text: 'This message was deleted',
                      type: 'text',
                      attachment: undefined,
                      voiceDuration: undefined,
                      reactions: [],
                      replyTo: undefined,
                      deletedForEveryone: true,
                      isDeleted: true,
                      deletedAt: deletedAt || new Date().toISOString(),
                      deletedBy: deletedBy ? String(deletedBy) : undefined,
                    }
                  : m
              ),
            };
          });

          setChats((prev) =>
            prev.map((c) => {
              if (c.id !== targetChatId || !c.lastMessage) return c;
              if (
                deletedTarget &&
                c.lastMessage.senderId === deletedTarget.senderId &&
                c.lastMessage.timestamp === deletedTarget.timestamp
              ) {
                return {
                  ...c,
                  lastMessage: {
                    ...c.lastMessage,
                    text: 'This message was deleted',
                    type: 'text',
                  },
                };
              }
              return c;
            })
          );
        }
      })
    );

    return () => {
      unsubs.forEach((fn) => fn());
      typingTimeoutsRef.current.forEach((t) => clearTimeout(t));
      typingTimeoutsRef.current.clear();
    };
  }, [isAuthenticated, currentUserId, users, addToast, isActivelyViewingChat, markChatReadIfViewing]);



  // Explicit Login action
  const login = useCallback(
    async (email: string, password?: string, rememberMe = true): Promise<boolean> => {
      try {
        setIsLoadingDms(true);
        const { user: loggedUser } = await dmsApi.login(email, password, rememberMe);
        setIsAuthenticated(true);
        setActiveChatId(null);
        const uid = String(loggedUser.id || '5');
        if (taskCacheUserIdRef.current !== uid) {
          taskCacheUserIdRef.current = uid;
          setTasks(readPersistedTasks(uid));
        }
        setLocalCurrentUserId(uid);
        if (typeof window !== 'undefined') {
          localStorage.setItem('dmstask_persisted_user_id', uid);
          localStorage.setItem('dmstask_is_authenticated', 'true');
          localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
        }
        await refreshDmsData(uid);
        // Re-register push on login when the user has already granted browser permission.
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          syncPushNotificationSubscription().catch((error) => {
            console.warn('[ChatTask] Could not sync message push notifications:', error);
          });
        }
        addToast(`Logged in, ${loggedUser.name || 'User'}!`, 'success');
        return true;
      } catch (err: any) {
        addToast(err?.message || 'Login failed. Please check your credentials.', 'warning');
        throw err;
      } finally {
        setIsLoadingDms(false);
      }
    },
    [refreshDmsData, addToast, setActiveChatId]
  );

  // Explicit Logout action
  const logout = useCallback(async () => {
    try {
      if (supportsPushNotifications()) {
        try {
          await disablePushNotifications();
        } catch (error) {
          console.warn('[ChatTask] Could not unregister this device for push notifications:', error);
        }
      }
      chatSocket.disconnect();
      await dmsApi.logout();
    } finally {
      setIsAuthenticated(false);
      taskCacheUserIdRef.current = '';
      setLocalCurrentUserId('');
      setTasks([]);
      setActiveChatId(null);
      setMessages([]);
      setChats([]);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('dmstask_persisted_user_id');
        localStorage.removeItem(USER_AVATAR_CACHE_KEY);
        localStorage.removeItem('dmstask_persisted_messages');
        localStorage.removeItem('dmstask_persisted_chats');
        localStorage.removeItem('dmstask_is_authenticated');
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      }
      addToast('Signed out of account.', 'info');
    }
  }, [addToast, setActiveChatId]);

  // Cross-tab logout only (no inactivity auto-logout)
  const handleInactivityTimeout = useCallback(async () => {
    try {
      chatSocket.disconnect();
      await dmsApi.logout().catch(() => {});
    } finally {
      setIsAuthenticated(false);
      taskCacheUserIdRef.current = '';
      setLocalCurrentUserId('');
      setTasks([]);
      setActiveChatId(null);
      setMessages([]);
      setChats([]);

      if (typeof window !== 'undefined') {
        localStorage.removeItem('dms_token');
        localStorage.removeItem('dms_user_email');
        localStorage.removeItem('dmstask_persisted_user_id');
        localStorage.removeItem(USER_AVATAR_CACHE_KEY);
        localStorage.removeItem('dmstask_persisted_messages');
        localStorage.removeItem('dmstask_persisted_chats');
        localStorage.removeItem('dmstask_is_authenticated');
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      }
    }
  }, [addToast, setActiveChatId]);

  useInactivityTimeout({
    isAuthenticated,
    onTimeout: handleInactivityTimeout,
  });

  // Switch persona & authenticate as selected DMS user
  const setCurrentUserId = useCallback(
    async (userId: string) => {
      const uid = String(userId);
      if (taskCacheUserIdRef.current !== uid) {
        taskCacheUserIdRef.current = uid;
        setTasks(readPersistedTasks(uid));
      }
      setLocalCurrentUserId(uid);
      dmsApi.setCurrentUserId(uid);

      if (typeof window !== 'undefined') {
        localStorage.setItem('dmstask_persisted_user_id', uid);
        localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
      }

      const targetUser = users.find((u) => String(u.id) === uid);
      if (targetUser?.email) {
        dmsApi.currentEmail = targetUser.email;
        if (typeof window !== 'undefined') {
          localStorage.setItem('dms_user_email', targetUser.email);
        }
      }

      // Reset previous in-memory session before loading the selected persona.
      setChats([]);
      setMessages([]);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('dmstask_persisted_chats');
        localStorage.removeItem('dmstask_persisted_messages');
        localStorage.removeItem('dmstask_persisted_active_chat_id');
      }
      setActiveChatIdState(null);
      // Re-fetch conversations and messages for this persona.
      await refreshDmsData(uid);

      const displayName = targetUser?.name || targetUser?.email?.split('@')[0] || `User #${uid}`;
      addToast(`Active persona: ${displayName}`, 'info');
    },
    [users, refreshDmsData, addToast]
  );

  const fetchDepartments = useCallback(async () => {
    const depts = await dmsApi.fetchDepartments();
    setDepartments(depts);
    return depts;
  }, []);

  // Task Drawer open/close
  const openTaskDrawer = useCallback((taskId: string) => {
    setActiveTaskId(String(taskId));
    setIsTaskDrawerOpen(true);
  }, []);

  const closeTaskDrawer = useCallback(() => {
    setIsTaskDrawerOpen(false);
  }, []);

  const openCreateTaskModal = useCallback((initialData?: Partial<Task>) => {
    setTaskModalInitialData(initialData || null);
    setIsCreateTaskModalOpen(true);
  }, []);

  const closeCreateTaskModal = useCallback(() => {
    setIsCreateTaskModalOpen(false);
    setTaskModalInitialData(null);
  }, []);

  const openProofModal = useCallback((taskId: string) => {
    setProofModalTaskId(String(taskId));
    setIsProofModalOpen(true);
  }, []);

  const closeProofModal = useCallback(() => {
    setIsProofModalOpen(false);
    setProofModalTaskId(null);
  }, []);

  // Send message action (normal user messaging without automated replies)
  const sendMessage = useCallback(
    (
      chatId: string,
      text: string,
      options?: {
        replyTo?: QuotedMessage;
        attachment?: TaskAttachment;
        voiceDuration?: number;
        taskId?: string;
        forwardedFrom?: string;
      }
    ) => {
      const now = new Date().toISOString();
      const newMsgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let type: ChatMessage['type'] = 'text';

      if (options?.taskId) {
        type = 'task_card';
      } else if (options?.voiceDuration) {
        type = 'voice';
      } else if (options?.attachment) {
        type = options.attachment.type === 'image' ? 'image' : 'document';
      }

      // Check for mentions like @Raza or @Admin
      const mentionedUserIds: string[] = [];
      if (!options?.forwardedFrom) {
        users.forEach((u) => {
          if (text.includes(`@${u.name}`) || text.includes(`@${u.name.split(' ')[0]}`)) {
            mentionedUserIds.push(u.id);
          }
        });
      }

      const targetChat = chats.find((c) => c.id === chatId);
      const derivedDmParticipants = chatId.startsWith('dm_')
        ? chatId.slice(3).split('_').filter(Boolean)
        : [];
      const isDraftChat = Boolean(
        targetChat?.isDraft ||
          (!targetChat?.lastMessage && targetChat?.type !== 'channel' && !targetChat?.linkedTaskId)
      );
      const participantIds = targetChat?.participantIds && targetChat.participantIds.length > 0
        ? targetChat.participantIds
        : derivedDmParticipants.length > 0
        ? derivedDmParticipants
        : [currentUser.id];

      const newMsg: ChatMessage = {
        id: newMsgId,
        chatId,
        senderId: currentUser.id,
        text,
        type,
        timestamp: now,
        status: 'sent' as const,
        replyTo: options?.replyTo,
        attachment: options?.attachment,
        voiceDuration: options?.voiceDuration,
        taskId: options?.taskId ? String(options.taskId) : undefined,
        forwardedFrom: options?.forwardedFrom,
        mentions: mentionedUserIds.length > 0 ? mentionedUserIds : undefined,
      };

      // Optimistic state update (Sender sees cleartext immediately with 1 grey tick)
      setMessagesByChatId((prev) => ({
        ...prev,
        [chatId]: [...(prev[chatId] || []).filter((m) => m.id !== newMsgId), newMsg],
      }));

      // Update chat's lastMessage and transition from draft to active visible conversation
      const lastMsgSummary = {
        text: text || (options?.voiceDuration ? 'Voice message' : 'Shared an attachment'),
        timestamp: now,
        senderId: currentUser.id,
        type,
        status: 'sent' as const,
      };

      setChats((prev) => {
        const exists = prev.some((c) => c.id === chatId);
        if (exists) {
          return prev.map((c) => {
            if (c.id !== chatId) return c;
            const nextUnread: Record<string, number> = { ...(c.unreadCounts || {}) };
            for (const pid of c.participantIds || participantIds) {
              if (String(pid) !== String(currentUser.id)) {
                nextUnread[String(pid)] = Number(nextUnread[String(pid)] ?? 0) + 1;
              }
            }
            return {
              ...c,
              isDraft: false,
              lastMessage: lastMsgSummary,
              unreadCounts: nextUnread,
            };
          });
        }
        if (derivedDmParticipants.length >= 2) {
          const otherId = derivedDmParticipants.find((id) => String(id) !== String(currentUser.id)) || derivedDmParticipants[0];
          const otherUser = users.find((u) => String(u.id) === String(otherId));
          const initialUnread: Record<string, number> = {};
          for (const pid of derivedDmParticipants) {
            if (String(pid) !== String(currentUser.id)) {
              initialUnread[String(pid)] = 1;
            }
          }
          const createdDirectChat: Chat = {
            id: chatId,
            name: otherUser?.name || 'Direct Chat',
            type: 'direct',
            avatarBg: otherUser?.avatarBg || 'bg-indigo-600',
            participantIds: derivedDmParticipants,
            adminIds: [String(currentUser.id)],
            department: otherUser?.department || currentUser.department,
            unreadCounts: initialUnread,
            isDraft: false,
            lastMessage: lastMsgSummary,
          };
          return [createdDirectChat, ...prev];
        }
        return prev;
      });

      // Create mention notifications
      mentionedUserIds.forEach((mentionedId) => {
        if (mentionedId !== currentUser.id) {
          const notif: AppNotification = {
            id: 'notif_' + Date.now() + Math.random(),
            recipientId: mentionedId,
            senderId: currentUser.id,
            type: 'mention',
            title: `${currentUser.name} mentioned you`,
            body: text,
            timestamp: now,
            read: false,
            chatId,
            messageId: newMsgId,
          };
          setNotifications((prev) => [notif, ...prev]);
          dmsApi.createNotification(notif).catch(() => {});
        }
      });

      // Clear composer quotes
      setReplyMessage(null);
      setTaskQuoteForComposer(null);

      const wireMessage = {
        id: newMsgId,
        chatId,
        senderId: currentUser.id,
        text,
        type,
        timestamp: now,
        status: 'sent' as const,
        mentions: mentionedUserIds.length > 0 ? mentionedUserIds : undefined,
        replyTo: options?.replyTo,
        attachment: options?.attachment,
        voiceDuration: options?.voiceDuration,
        forwardedFrom: options?.forwardedFrom,
        taskId: options?.taskId ? String(options.taskId) : undefined,
        participantIds,
        conversationName: targetChat?.name || 'Chat',
        conversationType: targetChat?.type || 'direct',
      };
      dmsApi.sendChatMessage(wireMessage)
        .then((savedMsg) => {
          if (!savedMsg) return;
          setMessagesByChatId((prev) => ({
            ...prev,
            [chatId]: (prev[chatId] || []).map((m) =>
              m.id === newMsgId
                ? {
                    ...m,
                    id: savedMsg.id || m.id,
                    status: savedMsg.status || 'sent',
                    readAt: savedMsg.readAt,
                    readBy: savedMsg.readBy,
                    deliveredTo: savedMsg.deliveredTo,
                  }
                : m
            ),
          }));
        })
        .catch((err) => {
          console.error('Failed to persist message to ERP-Task database:', err?.message);
          setMessagesByChatId((prev) => ({
            ...prev,
            [chatId]: (prev[chatId] || []).filter((m) => m.id !== newMsgId),
          }));
          if (isDraftChat) {
            setChats((prev) =>
              prev.map((c) =>
                c.id === chatId ? { ...c, isDraft: true, lastMessage: undefined } : c
              )
            );
          } else {
            setChats((prev) =>
              prev.map((c) =>
                c.id === chatId && c.lastMessage?.timestamp === now
                  ? { ...c, lastMessage: targetChat?.lastMessage }
                  : c
              )
            );
          }
          addToast(
            'Message could not be sent. Check your connection and try again.',
            'error'
          );
        });

      // If this conversation is associated with a specific DMS task, synchronize message as a task comment in DMS
      const linkedTaskId = options?.taskId || targetChat?.linkedTaskId;
      if (linkedTaskId && (type === 'text' || type === 'task_card')) {
        dmsApi
          .addTaskComment(linkedTaskId, `[Chat by ${currentUser.name}]: ${text}`)
          .catch((err) => {
            console.warn('Failed to sync chat message to DMS task comments:', err?.message);
          });
      }
    },
    [currentUser, users, chats]
  );

  // React to message
  const reactToMessage = useCallback(
    (messageId: string, emoji: string) => {
      dmsApi
        .reactToChatMessage(messageId, emoji)
        .then((updatedMessage) => {
          setMessagesByChatId((prev) => ({
            ...prev,
            [updatedMessage.chatId]: (prev[updatedMessage.chatId] || []).map((message) =>
              message.id === updatedMessage.id
                ? { ...message, reactions: updatedMessage.reactions || [] }
                : message
            ),
          }));
        })
        .catch((err) => {
          console.error('Failed to persist reaction to DMS backend:', err);
          addToast(err?.message || 'Could not update message reaction.', 'error');
        });
    },
    [addToast]
  );

  // ========================================================
  // DMS TASK INTEGRATION: CREATE TASK IN DMS API
  // ========================================================
  const createTask = useCallback(
    async (data: {
      title: string;
      description: string;
      department: Department | string;
      priority: TaskPriority | string;
      dueDate: string;
      startDate?: string;
      assigneeIds: string[];
      checklistTitles: string[];
      requiresApproval: boolean;
      proofRequired: boolean;
      sourceChatId?: string;
      sourceMessageId?: string;
      attachments?: TaskAttachment[];
      taskType?: string;
      workflowType?: string;
      projectName?: string;
      recurrenceRule?: string;
      recurrenceNextDate?: string;
      recurrenceEndType?: string;
      recurrenceEndDate?: string;
      recurrenceEndOccurrences?: number;
      approvalDueDate?: string;
      approvalRequiredUserIds?: number[];
      movChecklist?: Array<{ text: string; checked?: boolean; checked_by_id?: number | null; checked_at?: string | null }>;
      movAssignments?: Array<{ mov_index: number; user_id: number | null }>;
      assignedUsersMeta?: Array<{ user_id: number; department: string }>;
    }): Promise<Task> => {
      const now = new Date().toISOString();

      try {
        // Create in DMS backend via API
        const createdDmsTask = await dmsApi.createTask({
          title: data.title,
          description: data.description,
          department: data.department,
          priority: data.priority,
          startDate: data.startDate,
          dueDate: data.dueDate,
          assigneeIds: data.assigneeIds,
          requiresApproval: data.requiresApproval,
          checklistTitles: data.checklistTitles,
          taskType: data.taskType,
          workflowType: data.workflowType,
          projectName: data.projectName,
          recurrenceRule: data.recurrenceRule,
          recurrenceNextDate: data.recurrenceNextDate,
          recurrenceEndType: data.recurrenceEndType,
          recurrenceEndDate: data.recurrenceEndDate,
          recurrenceEndOccurrences: data.recurrenceEndOccurrences,
          approvalDueDate: data.approvalDueDate,
          approvalRequiredUserIds: data.approvalRequiredUserIds,
          movChecklist: data.movChecklist,
          movAssignments: data.movAssignments,
          assignedUsersMeta: data.assignedUsersMeta,
          source: 'chattask',
          sourceChatId: data.sourceChatId,
          sourceMessageId: data.sourceMessageId,
        });

        // Attach local client metadata (sourceChatId, sourceMessageId)
        const newTask: Task = {
          ...createdDmsTask,
          sourceChatId: data.sourceChatId,
          sourceMessageId: data.sourceMessageId,
          attachments: data.attachments || createdDmsTask.attachments || [],
        };

        setTasks((prev) => [newTask, ...prev.filter((t) => t.id !== newTask.id)]);

        // If created from chat, post task card & link message
        if (data.sourceChatId) {
          if (data.sourceMessageId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === data.sourceMessageId ? { ...m, linkedTaskId: newTask.id } : m))
            );
            dmsApi.linkMessageToTask(data.sourceMessageId, newTask.id).catch((err) => {
              console.warn('Failed to persist task link on source message:', err?.message);
            });
          }

          const cardMsg: ChatMessage = {
            id: 'msg_card_' + Date.now(),
            chatId: data.sourceChatId,
            senderId: 'system',
            text: `${currentUser.name} created ${newTask.code}: ${newTask.title}`,
            type: 'task_card',
            timestamp: now,
            status: 'read',
            taskId: newTask.id,
          };

          const sysMsg: ChatMessage = {
            id: 'msg_sys_' + (Date.now() + 1),
            chatId: data.sourceChatId,
            senderId: 'system',
            text: `Task ${newTask.code} created by ${currentUser.name}`,
            type: 'system',
            timestamp: now,
            status: 'read',
          };

          setMessages((prev) => [...prev, cardMsg, sysMsg]);
          dmsApi.sendChatMessage(cardMsg).catch(() => {});
          dmsApi.sendChatMessage(sysMsg).catch(() => {});

          setChats((prev) =>
            prev.map((c) =>
              c.id === data.sourceChatId
                ? {
                    ...c,
                    lastMessage: {
                      text: `📋 ${newTask.code}: ${data.title}`,
                      timestamp: now,
                      senderId: currentUser.id,
                      type: 'task_card',
                    },
                  }
                : c
            )
          );
        }

        // Notify assignees
        newTask.assigneeIds.forEach((assigneeId) => {
          if (assigneeId !== currentUser.id) {
            const notif: AppNotification = {
              id: 'notif_' + Date.now() + Math.random(),
              recipientId: assigneeId,
              senderId: currentUser.id,
              type: 'new_task',
              title: `Task Assigned: ${newTask.code}`,
              body: `${currentUser.name} assigned you to "${newTask.title}"`,
              timestamp: now,
              read: false,
              taskId: newTask.id,
              chatId: data.sourceChatId,
            };
            setNotifications((prev) => [notif, ...prev]);
            dmsApi.createNotification(notif).catch(() => {});
          }
        });

        addToast(`Task ${newTask.code} created successfully`, 'success');
        return newTask;
      } catch (err: any) {
        addToast(`Failed to create task: ${err?.message}`, 'warning');
        throw err;
      }
    },
    [currentUser, addToast]
  );

  // ========================================================
  // DMS TASK INTEGRATION: UPDATE TASK STATUS
  // ========================================================
  const updateTaskStatus = useCallback(
    async (
      taskId: string,
      newStatus: TaskStatus,
      reason?: string,
      adminOverride?: boolean
    ) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      const now = new Date().toISOString();
      const targetStatus = newStatus;

      const statusLabels: Record<TaskStatus, string> = {
        todo: 'To Do',
        in_progress: 'In Progress',
        under_review: 'Pending Approval',
        approved: 'Approved',
        rejected: 'Rejected',
        completed: 'Completed',
        closed: 'Closed',
        blocked: 'Blocked',
        cancelled: 'Cancelled',
      };

      try {
        // Transition status directly via centralized state machine
        await dmsApi.updateTaskStatus(taskId, targetStatus, reason, adminOverride);

        const activityAction = reason
          ? `Changed status to ${statusLabels[targetStatus]}: "${reason}"`
          : `Changed status to ${statusLabels[targetStatus]}`;

        const activityLogItem = {
          id: 'act_' + Date.now(),
          userId: currentUser.id,
          action: activityAction,
          timestamp: now,
        };

        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: targetStatus,
                  updatedAt: now,
                  activityLog: [activityLogItem, ...t.activityLog],
                }
              : t
          )
        );

        if (task.sourceChatId) {
          const sysMsg: ChatMessage = {
            id: 'msg_sys_' + Date.now(),
            chatId: task.sourceChatId,
            senderId: 'system',
            text: `Task ${task.code} status changed to ${statusLabels[targetStatus]} by ${currentUser.name}${reason ? ` (${reason})` : ''}`,
            type: 'system',
            timestamp: now,
            status: 'read',
          };
          setMessages((prev) => [...prev, sysMsg]);
          dmsApi.sendChatMessage(sysMsg).catch(() => {});
        }

        addToast(`Task status updated to ${statusLabels[targetStatus]}`, 'success');
      } catch (err: any) {
        addToast(err?.message || 'Failed to update task status', 'warning');
        throw err;
      }
    },
    [tasks, currentUser, getUserById, addToast]
  );

  // ========================================================
  // TASK INTEGRATION: SUBMIT PROOF WITH LOCAL FILE PERSISTENCE
  // ========================================================
  const submitProof = useCallback(
    async (
      taskId: string,
      photoUrl: string,
      note: string,
      fileMeta?: {
        file?: File;
        fileName?: string;
        fileType?: string;
        fileSize?: string;
      }
    ) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      const now = new Date().toISOString();
      const targetStatus: TaskStatus = task.requiresApproval ? 'under_review' : 'completed';

      const proofItem: ProofSubmission = {
        photoUrl: photoUrl || '',
        note,
        submittedAt: now,
        submittedBy: currentUser.id,
        fileName: fileMeta?.fileName,
        fileSize: fileMeta?.fileSize,
        fileType: fileMeta?.fileType,
      };

      const activityLogItem: TaskActivityLog = {
        id: 'act_' + Date.now(),
        userId: currentUser.id,
        action: `Submitted completion proof & marked ${task.requiresApproval ? 'Under Review' : 'Completed'}`,
        timestamp: now,
      };

      // Create new attachment item if a file was provided
      let newAttachments = [...task.attachments];
      if (photoUrl || fileMeta?.fileName) {
        const attId = 'att_' + Date.now();
        const isImg = fileMeta?.fileType ? fileMeta.fileType.startsWith('image/') : (photoUrl.startsWith('data:image') || photoUrl.includes('images.unsplash'));
        const attItem: TaskAttachment = {
          id: attId,
          name: fileMeta?.fileName || 'Completion Proof Photo',
          type: isImg ? 'image' : 'doc',
          url: photoUrl,
          size: fileMeta?.fileSize || 'Image',
        };
        newAttachments = [attItem, ...newAttachments];
      }

      // Optimistically update local state
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: targetStatus,
                proof: proofItem,
                attachments: newAttachments,
                updatedAt: now,
                activityLog: [activityLogItem, ...t.activityLog],
              }
            : t
        )
      );

      // Persist attachment to ERP backend
      if (fileMeta?.file) {
        try {
          await dmsApi.uploadTaskAttachment(taskId, fileMeta.file, fileMeta.fileName || 'Completion Proof', false);
        } catch (uploadErr) {
          console.warn('Could not upload file directly, attempting direct attachment:', uploadErr);
          if (photoUrl) {
            dmsApi.addTaskAttachment(taskId, {
              file_name: fileMeta.fileName || 'Completion Proof',
              file_url: photoUrl,
              file_type: fileMeta.fileType || 'image/jpeg',
              description: `Proof: ${note}`,
              is_initial: false,
            }).catch(() => {});
          }
        }
      } else if (photoUrl) {
        dmsApi.addTaskAttachment(taskId, {
          file_name: fileMeta?.fileName || 'Proof Image',
          file_url: photoUrl,
          file_type: fileMeta?.fileType || 'image/jpeg',
          description: `Proof: ${note}`,
          is_initial: false,
        }).catch(() => {});
      }

      // Persist status and comment
      dmsApi.addTaskComment(taskId, `[Completion Proof Submitted]: ${note}`).catch(() => {});
      dmsApi.updateTaskStatus(taskId, targetStatus).catch(() => {});

      if (task.sourceChatId) {
        const sysMsg: ChatMessage = {
          id: 'msg_sys_' + Date.now(),
          chatId: task.sourceChatId,
          senderId: 'system',
          text: `${currentUser.name} submitted completion proof for ${task.code} (${task.title})`,
          type: 'system',
          timestamp: now,
          status: 'read',
        };
        setMessages((prev) => [...prev, sysMsg]);
        dmsApi.sendChatMessage(sysMsg).catch(() => {});
      }

      addToast('Proof submitted and recorded successfully', 'success');
      setIsProofModalOpen(false);
    },
    [tasks, currentUser, addToast]
  );

  // Approve Task
  const approveTask = useCallback(
    async (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      const now = new Date().toISOString();
      const activityLogItem = {
        id: 'act_' + Date.now(),
        userId: currentUser.id,
        action: `Approved task deliverables`,
        timestamp: now,
      };

      try {
        await dmsApi.approveTask(taskId, true);
      } catch (err: any) {
        addToast(err?.message || 'Failed to approve task', 'warning');
        return;
      }

      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'approved',
                approval: {
                  status: 'approved',
                  reviewedBy: currentUser.id,
                  reviewedAt: now,
                },
                updatedAt: now,
                activityLog: [activityLogItem, ...t.activityLog],
              }
            : t
        )
      );

      if (task.sourceChatId) {
        const sysMsg: ChatMessage = {
          id: 'msg_sys_' + Date.now(),
          chatId: task.sourceChatId,
          senderId: 'system',
          text: `Task ${task.code} approved by ${currentUser.name}`,
          type: 'system',
          timestamp: now,
          status: 'read',
        };
        setMessages((prev) => [...prev, sysMsg]);
        dmsApi.sendChatMessage(sysMsg).catch(() => {});
      }

      addToast(`Task ${task.code} approved!`, 'success');
    },
    [tasks, currentUser, addToast]
  );

  // Reject Task
  const rejectTask = useCallback(
    async (taskId: string, reason: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      const now = new Date().toISOString();
      const activityLogItem = {
        id: 'act_' + Date.now(),
        userId: currentUser.id,
        action: `Rejected approval: "${reason}"`,
        timestamp: now,
      };

      const newComment = {
        id: 'comm_' + Date.now(),
        userId: currentUser.id,
        text: `[Approval Rejected]: ${reason}`,
        createdAt: now,
      };

      try {
        await dmsApi.approveTask(taskId, false, reason);
      } catch (err: any) {
        addToast(err?.message || 'Failed to reject task', 'warning');
        return;
      }

      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'in_progress',
                approval: {
                  status: 'rejected',
                  reviewedBy: currentUser.id,
                  reason,
                  reviewedAt: now,
                },
                comments: [...t.comments, newComment],
                updatedAt: now,
                activityLog: [activityLogItem, ...t.activityLog],
              }
            : t
        )
      );

      if (task.sourceChatId) {
        const sysMsg: ChatMessage = {
          id: 'msg_sys_' + Date.now(),
          chatId: task.sourceChatId,
          senderId: 'system',
          text: `Task ${task.code} rejected by ${currentUser.name}: ${reason}. Returned to In Progress for corrections.`,
          type: 'system',
          timestamp: now,
          status: 'read',
        };
        setMessages((prev) => [...prev, sysMsg]);
        dmsApi.sendChatMessage(sysMsg).catch(() => {});
      }

      addToast(`Task ${task.code} rejected and returned to In Progress for revisions.`, 'info');
    },
    [tasks, currentUser, addToast]
  );

  // ========================================================
  // TASK INTEGRATION: TOGGLE CHECKLIST ITEM (MOV) WITH ERP BACKEND PERSISTENCE
  // ========================================================
  const toggleChecklistItem = useCallback(
    async (taskId: string, itemId: string): Promise<boolean> => {
      const currentTask = tasks.find((t) => String(t.id) === String(taskId));
      if (!currentTask) {
        addToast('Task not found', 'warning');
        return false;
      }

      const itemIndex = currentTask.checklist.findIndex((i) => i.id === itemId);
      if (itemIndex === -1) {
        addToast('Checklist item not found', 'warning');
        return false;
      }

      const item = currentTask.checklist[itemIndex];
      const isTerminal = ['completed', 'closed', 'cancelled', 'rejected', 'pending_approval', 'approved'].includes(
        (currentTask.status || '').toLowerCase()
      );
      if (isTerminal) {
        addToast(`Cannot modify checklist for task with status '${currentTask.status}'`, 'warning');
        return false;
      }

      const currentUid = Number(currentUser.id);
      const isCurrentUserCreator = Number(currentTask.creatorId) === currentUid;
      const isCurrentUserAssignee = currentTask.assigneeIds.some((id) => Number(id) === currentUid);
      const isSuperAdmin =
        currentUser.role?.toLowerCase() === 'admin' || currentUser.role?.toLowerCase() === 'super_admin';

      // Check per-item assignment
      const isAssignedToThisItem = item.assignedUserId != null && Number(item.assignedUserId) === currentUid;

      // Creator cannot edit an item that is specifically assigned to another user
      const isCreatorOnAnotherUsersMov =
        isCurrentUserCreator && item.assignedUserId != null && Number(item.assignedUserId) !== currentUid;

      if (isCreatorOnAnotherUsersMov) {
        addToast('This checklist item is specifically assigned to another team member', 'warning');
        return false;
      }

      // Check ownership locking: another user's checked item cannot be modified
      const isChecked = Boolean(item.completed);
      const isCheckedByOther =
        isChecked && item.completedById != null && Number(item.completedById) !== currentUid;

      if (isCheckedByOther) {
        addToast('This checklist item was checked by another user and cannot be modified', 'warning');
        return false;
      }

      // General checklist edit permission check (matches ERP-Task index.jsx)
      const canEditMovChecklist =
        !isTerminal &&
        (isCurrentUserAssignee ||
          isSuperAdmin ||
          (isCurrentUserCreator && (!currentTask.movAssignments || currentTask.movAssignments.length === 0)));

      if (!canEditMovChecklist && !isAssignedToThisItem) {
        addToast('You do not have permission to modify this checklist item', 'warning');
        return false;
      }

      const newCompleted = !isChecked;
      const nowIso = new Date().toISOString();

      // Construct next checklist optimistically
      const nextChecklist = currentTask.checklist.map((it, idx) => {
        if (idx !== itemIndex) return it;
        return {
          ...it,
          completed: newCompleted,
          completedBy: newCompleted ? currentUser.name : undefined,
          completedById: newCompleted ? currentUid : null,
          completedAt: newCompleted ? nowIso : undefined,
        };
      });

      const completedCount = nextChecklist.filter((it) => it.completed).length;
      const totalCount = nextChecklist.length;
      const nextProgress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

      // Construct notes payload matching ERP-Task backend expectations:
      // "Complete: X of Y checklist items completed. [indices:0,1][ownership:0=1,1=2]"
      const checkedIndices: number[] = [];
      const ownershipParts: string[] = [];
      nextChecklist.forEach((it, idx) => {
        const mIdx = it.movIndex !== undefined ? it.movIndex : idx;
        if (it.completed) {
          checkedIndices.push(mIdx);
          const ownerId = it.completedById != null ? it.completedById : currentUid;
          ownershipParts.push(`${mIdx}=${ownerId}`);
        }
      });

      const notes =
        `Complete: ${completedCount} of ${totalCount} checklist items completed.` +
        (checkedIndices.length > 0
          ? ` [indices:${checkedIndices.join(',')}][ownership:${ownershipParts.join(',')}]`
          : ' [indices:][ownership:]');

      // Optimistic update
      const previousTasks = [...tasks];
      setTasks((prev) =>
        prev.map((t) => {
          if (String(t.id) !== String(taskId)) return t;
          return {
            ...t,
            checklist: nextChecklist,
            progress: nextProgress,
            updatedAt: nowIso,
          };
        })
      );

      try {
        const updatedTask = await dmsApi.updateTaskProgress(taskId, nextProgress, notes);
        setTasks((prev) =>
          prev.map((t) => (String(t.id) === String(taskId) ? updatedTask : t))
        );
        addToast(
          newCompleted
            ? `Checked MoV (${completedCount}/${totalCount})`
            : `Unchecked MoV (${completedCount}/${totalCount})`,
          'success'
        );
        return true;
      } catch (err: any) {
        console.error('Failed to persist task progress:', err);
        // Rollback on error
        setTasks(previousTasks);
        addToast(err?.message || 'Failed to update checklist progress on backend', 'warning');
        return false;
      }
    },
    [tasks, currentUser, addToast]
  );

  // ========================================================
  // TASK INTEGRATION: ADD COMMENT TO TASK
  // ========================================================
  const addCommentToTask = useCallback(
    async (taskId: string, text: string) => {
      if (!text.trim()) return;
      const now = new Date().toISOString();

      try {
        const createdComment = await dmsApi.addTaskComment(taskId, text.trim());
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  comments: [...t.comments, createdComment],
                  updatedAt: now,
                }
              : t
          )
        );
        addToast('Comment added successfully', 'info');
      } catch (err: any) {
        // Fallback local update if network issue
        const newComment = {
          id: 'comm_' + Date.now(),
          userId: currentUser.id,
          text: text.trim(),
          createdAt: now,
        };
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  comments: [...t.comments, newComment],
                  updatedAt: now,
                }
              : t
          )
        );
        addToast(`Comment added (local): ${err?.message}`, 'info');
      }
    },
    [currentUser.id, addToast]
  );

  // Create new chat
  // Create new chat
  // Rule: Selecting a colleague creates a local draft chat. It must NOT appear in either user's Chat List
  // and must NOT be saved to the backend until the first message is sent and successfully persisted.
  // UPDATED: Channels and Groups persist immediately in PostgreSQL even before the first message is sent.
  // Direct 1:1 chats still start as local drafts until the first message is sent.
  const createChat = useCallback(
    (data: { name: string; type: 'direct' | 'group' | 'channel'; participantIds: string[]; department?: Department }) => {
      const isChannel = data.type === 'channel';
      const isPersistent = isChannel || data.type === 'group';

      // Deterministic conversation ID for direct chats (dm_min_max)
      let chatId = 'chat_' + Date.now();
      if (data.type === 'direct' && data.participantIds.length === 1) {
        const uids = [String(currentUser.id), String(data.participantIds[0])].sort();
        chatId = `dm_${uids[0]}_${uids[1]}`;
      }

      const newChat: Chat = {
        id: chatId,
        name: data.name,
        type: data.type,
        avatarBg: data.type === 'direct' ? 'bg-indigo-600' : 'bg-emerald-600',
        participantIds: [...new Set([currentUser.id, ...data.participantIds])],
        adminIds: [currentUser.id],
        department: data.department || currentUser.department,
        unreadCounts: {},
        isDraft: !isPersistent, // Channels & groups are permanent immediately; direct chats start as drafts
      };

      setChats((prev) => {
        const existingIdx = prev.findIndex((c) => c.id === chatId);
        if (existingIdx >= 0) {
          // If already in list, retain it without creating duplicates
          return prev;
        }
        return [newChat, ...prev];
      });

      setActiveChatId(chatId);
      setActiveMobileTab('chats');
      setIsNewChatModalOpen(false);

      // Persist channels and groups immediately in PostgreSQL so they remain visible on reload
      if (isPersistent) {
        dmsApi.saveConversation(newChat).catch((err) => {
          console.warn('Failed to persist conversation to DMS backend:', err?.message);
          addToast('Could not save group to server. Please try again.', 'error');
        });
      }

      return chatId;
    },
    [currentUser, addToast]
  );

  // ADDED: Add members to a group conversation with real-time state & backend persistence
  const addGroupMembers = useCallback(
    async (chatId: string, userIds: string[]): Promise<boolean> => {
      if (!chatId || !Array.isArray(userIds) || userIds.length === 0) return false;
      try {
        const updatedConv = await dmsApi.addGroupMembers(chatId, userIds);
        if (updatedConv) {
          setChats((prev) =>
            prev.map((c) => (c.id === chatId ? { ...c, ...updatedConv, isDraft: false } : c))
          );
        }
        addToast(
          userIds.length === 1 ? 'Member added to group.' : `${userIds.length} members added to group.`,
          'success'
        );
        return true;
      } catch (err: any) {
        addToast(err?.message || 'Failed to add members.', 'error');
        return false;
      }
    },
    [addToast]
  );

  // ADDED: Remove a member (or leave group) with real-time state & backend persistence
  const removeGroupMember = useCallback(
    async (chatId: string, memberId: string): Promise<boolean> => {
      if (!chatId || !memberId) return false;
      try {
        const updatedConv = await dmsApi.removeGroupMember(chatId, memberId);
        const isSelf = String(memberId) === String(currentUser.id);
        if (isSelf) {
          setChats((prev) => prev.filter((c) => c.id !== chatId));
          setActiveChatIdState((prev) => (prev === chatId ? null : prev));
          addToast('You left the group.', 'info');
        } else if (updatedConv) {
          setChats((prev) =>
            prev.map((c) => (c.id === chatId ? { ...c, ...updatedConv, isDraft: false } : c))
          );
          addToast('Member removed from group.', 'success');
        }
        return true;
      } catch (err: any) {
        addToast(err?.message || 'Failed to remove member.', 'error');
        return false;
      }
    },
    [currentUser.id, addToast]
  );

  // Delete chat conversation
  const deleteChat = useCallback(
    async (chatId: string): Promise<boolean> => {
      // Optimistically remove from state and LocalStorage
      setChats((prev) => {
        const next = prev.filter((c) => c.id !== chatId);
        if (typeof window !== 'undefined') {
          if (next.length > 0) {
            localStorage.setItem('dmstask_persisted_chats', JSON.stringify(next));
          } else {
            localStorage.removeItem('dmstask_persisted_chats');
          }
        }
        return next;
      });

      setMessagesByChatId((prev) => {
        const next = { ...prev };
        delete next[chatId];
        if (typeof window !== 'undefined') {
          if (Object.keys(next).length > 0) {
            persistMessageCache(next);
          } else {
            localStorage.removeItem(MESSAGE_CACHE_KEY);
          }
        }
        return next;
      });

      setActiveChatIdState((prev) => {
        if (prev === chatId) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('dmstask_persisted_active_chat_id');
          }
          return null;
        }
        return prev;
      });

      const success = await dmsApi.deleteConversation(chatId);
      if (success) {
        addToast('Conversation deleted', 'info');
      }
      return success;
    },
    [addToast]
  );

  // Open or create a discussion chat dedicated to a specific DMS task
  const openTaskChat = useCallback(
    (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      // Check if a dedicated chat already exists for this task
      const existingChat = chats.find(
        (c) => c.linkedTaskId === taskId || c.id === task.sourceChatId || c.id === `task_chat_${taskId}`
      );

      if (existingChat) {
        setActiveChatId(existingChat.id);
        setTaskQuoteForComposer(task);
        setActiveMobileTab('chats');
        closeTaskDrawer();
        return;
      }

      // Create a dedicated task discussion conversation
      const newChatId = `task_chat_${taskId}`;
      const participants = [
        ...new Set([
          currentUser.id,
          task.creatorId,
          ...task.assigneeIds,
          ...(task.reporterIds || []),
        ]),
      ];
      const newTaskChat: Chat = {
        id: newChatId,
        name: `${task.code}: ${task.title.slice(0, 32)}`,
        type: 'group',
        avatarBg: 'bg-indigo-700',
        participantIds: participants,
        adminIds: [currentUser.id, task.creatorId],
        department: task.department,
        linkedTaskId: taskId,
        unreadCounts: {},
        description: `Dedicated discussion channel for Task ${task.code} (${task.title})`,
      };

      setChats((prev) => [newTaskChat, ...prev]);
      setActiveChatId(newChatId);
      setTaskQuoteForComposer(task);
      setActiveMobileTab('chats');
      closeTaskDrawer();

      // Persist task discussion conversation to ERP-Task backend
      dmsApi.saveConversation(newTaskChat).catch((err) => {
        console.warn('Failed to persist task chat to DMS backend:', err?.message);
      });

      addToast(`Opened discussion channel for ${task.code}`, 'info');
    },
    [tasks, chats, currentUser.id, closeTaskDrawer, addToast]
  );

  // Navigation helpers
  const navigateToMessage = useCallback(
    (chatId: string, messageId: string) => {
      setActiveChatId(chatId);
      setActiveMobileTab('chats');
      setHighlightedMessageId(messageId);
      setTimeout(() => {
        setHighlightedMessageId(null);
      }, 3500);
    },
    []
  );

  const navigateToTask = useCallback(
    (taskId: string) => {
      openTaskDrawer(String(taskId));
      setActiveMobileTab('tasks');
    },
    [openTaskDrawer]
  );

  return (
    <AppStoreContext.Provider
      value={{
        currentUser,
        users: usersWithPresence,
        onlineUserIds,
        lastSeenMap,
        isUserOnline,
        departments,
        fetchDepartments,
        setCurrentUserId,
        getUserById,
        getUserAvatarUrlById,
        isLoadingDms,
        isDmsConnected,
        isLiveSyncing,
        isInitialSyncDone,
        lastSyncTimestamp,
        refreshDmsData,
        chats,
        activeChatId,
        activeChat,
        setActiveChatId,
        markChatReadIfViewing,
        createChat,
        deleteChat,
        openTaskChat,
        messages,
        chatMessages,
        messagesByChatId,
        hasMoreOlderMessages,
        isLoadingOlderMessages,
        loadOlderMessages,
        sendTypingIndicator,
        sendMessage,
        reactToMessage,
        editMessage,
        updateProfileAvatar,
        deleteMessage,
        archiveMessage,
        addGroupMembers,
        removeGroupMember,
        highlightedMessageId,
        setHighlightedMessageId,
        replyMessage,
        setReplyMessage,
        taskQuoteForComposer,
        setTaskQuoteForComposer,
        typingStatus,
        tasks,
        activeTaskId,
        activeTask,
        isTaskDrawerOpen,
        openTaskDrawer,
        closeTaskDrawer,
        createTask,
        updateTaskStatus,
        submitProof,
        approveTask,
        rejectTask,
        toggleChecklistItem,
        addCommentToTask,
        getTaskById,
        getTasksForChat,
        isCreateTaskModalOpen,
        taskModalInitialData,
        openCreateTaskModal,
        closeCreateTaskModal,
        isProofModalOpen,
        proofModalTaskId,
        openProofModal,
        closeProofModal,
        isNewChatModalOpen,
        setIsNewChatModalOpen,
        isGroupInfoOpen,
        setIsGroupInfoOpen,
        isTasksInChatOpen,
        setIsTasksInChatOpen,
        activeMobileTab,
        setActiveMobileTab,
        notifications,
        userNotifications,
        unreadNotificationCount,
        markNotificationRead,
        markAllNotificationsRead,
        isDark,
        toggleTheme,
        toasts,
        addToast,
        removeToast,
        deviceView,
        setDeviceView,
        navigateToMessage,
        navigateToTask,
        isAuthenticated,
        login,
        logout,
      }}
    >
      {children}
    </AppStoreContext.Provider>
  );
};

export const useAppStore = () => {
  const context = useContext(AppStoreContext);
  if (!context) {
    throw new Error('useAppStore must be used within an AppStoreProvider');
  }
  return context;
};
