/**
 * DMS (Donor & Task Management System) API Integration Client
 * Single Source of Truth for Users, Departments, and Tasks.
 */

import {
  User,
  Task,
  TaskStatus,
  TaskPriority,
  Department,
  TaskComment,
  TaskActivityLog,
  TaskAttachment,
  ChecklistItem,
  Chat,
  ChatMessage,
  AppNotification,
} from '../types';
import { chatSocket } from './chatSocket';

class DmsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'DmsApiError';
  }
}

function isEndpointUnavailable(error: unknown): error is DmsApiError {
  return error instanceof DmsApiError && (error.status === 403 || error.status === 404);
}

/**
 * Dynamically resolves the DMS/ERP backend URL.
 * Supports production Railway deployment (https://mtjf-erp-backend.up.railway.app),
 * build-time environment variables, or local development fallback.
 */
export const getDmsBaseUrl = (): string => {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.vercel.app')
  ) {
    return '/dms-api';
  }

  // 1. Explicit window-injected override (if runtime injection is provided by host)
  if (typeof window !== 'undefined' && (window as any).__DMS_API_URL__) {
    return (window as any).__DMS_API_URL__.replace(/\/$/, '');
  }

  // 2. Vite build-time environment variables (VITE_DMS_API_URL or VITE_API_URL)
  const envUrl = (import.meta as any).env?.VITE_DMS_API_URL || (import.meta as any).env?.VITE_API_URL;

  // 3. Browser runtime environment inspection
  if (typeof window !== 'undefined' && window.location) {
    const hostname = window.location.hostname;
    const protocol = window.location.protocol || 'http:';

    // Production Railway check: if hosted on chattask.up.railway.app or any Railway domain
    if (hostname.includes('railway.app') || hostname.includes('chattask')) {
      return 'https://mtjf-erp-backend.up.railway.app';
    }

    // Local / LAN development:
    // When running under the Vite dev server (port 3002), route via the same-origin '/dms-api' proxy
    // to preserve session cookies, CSRF context, and avoid cross-origin cookie restrictions.
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
    if (isLocalhost) {
      if (window.location.port === '3002') {
        return '/dms-api';
      }
      if (envUrl && typeof envUrl === 'string' && envUrl.trim() !== '' && !envUrl.includes('railway.app')) {
        return envUrl.trim().replace(/\/$/, '');
      }
      return `${protocol}//localhost:3000`;
    }

    // Local network device (e.g. testing from mobile or another PC on LAN IP 192.168.x.x)
    const isLocalSubnet = /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(hostname);
    if (isLocalSubnet) {
      if (window.location.port === '3002') {
        return '/dms-api';
      }
      if (envUrl && typeof envUrl === 'string' && envUrl.trim() !== '' && !envUrl.includes('railway.app')) {
        return envUrl.trim().replace(/\/$/, '');
      }
      return `${protocol}//${hostname}:3000`;
    }
  }

  if (envUrl && typeof envUrl === 'string' && envUrl.trim() !== '') {
    return envUrl.trim().replace(/\/$/, '');
  }

  // Fallback production backend URL
  return 'https://mtjf-erp-backend.up.railway.app';
};

export const getDmsSocketUrl = (): string => {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.vercel.app')
  ) {
    const runtimeUrl = (window as any).__DMS_API_URL__;
    const envUrl =
      (import.meta as any).env?.VITE_DMS_API_URL ||
      (import.meta as any).env?.VITE_API_URL;
    return String(runtimeUrl || envUrl || 'https://mtjf-erp-backend.up.railway.app')
      .trim()
      .replace(/\/$/, '');
  }

  return getDmsBaseUrl();
};

export const DMS_BASE_URL = getDmsBaseUrl();

// Department metadata & friendly labels for all official DMS departments
export interface DepartmentMeta {
  id: Department;
  label: string;
  description: string;
  color: string;
  bgColor: string;
  borderColor: string;
}

const KNOWN_DEPARTMENT_LABELS: Record<string, string> = {
  admin: 'Administration',
  store: 'Store',
  procurements: 'Procurements',
  accounts_and_finance: 'Accounts & Finance',
  program: 'Program',
  it: 'Information Technology',
  hr: 'Human Resources',
  marketing: 'Marketing',
  audio_video: 'Audio / Video',
  fund_raising: 'Fund Raising',
  meal: 'Meal',
  health: 'Health & Medical',
  executive_office: 'Executive Office',
  ceo: 'CEO Office',
  internal_audit: 'Internal Audit',
  crd: 'CRD',
  aas_lab: 'AAS Lab',
};

const KNOWN_DEPARTMENT_DESCRIPTIONS: Record<string, string> = {
  admin: 'Executive administration, policy, and compliance',
  store: 'Inventory management, stock tracking, and warehousing',
  procurements: 'Vendor procurement, requisition tracking, and purchase orders',
  accounts_and_finance: 'Financial accounting, audits, disbursements, and budgeting',
  program: 'Field execution, aid delivery, and welfare programs',
  it: 'Software systems, network infrastructure, and DevOps',
  hr: 'Staff recruitment, performance, payroll, and benefits',
  marketing: 'Public relations, social media, and digital campaigns',
  audio_video: 'Media production, recording, and digital broadcasting',
  fund_raising: 'Campaigns, donor outreach, and recurring pledges',
  meal: 'Ration distributions, food drives, and nutrition support',
  health: 'Medical camps, clinics, and health initiatives',
  executive_office: 'Executive planning, governance, and secretarial office',
  ceo: 'Office of the Chief Executive Officer',
  internal_audit: 'Compliance audit, process inspection, and risk assessment',
  crd: 'Corporate partnerships, CSR grants, and institutional funding',
  aas_lab: 'AAS Diagnostic Laboratory, pathology, and research',
};

const KNOWN_DEPARTMENT_STYLES: Record<string, { color: string; bgColor: string; borderColor: string }> = {
  admin: {
    color: 'text-slate-700 dark:text-slate-300',
    bgColor: 'bg-slate-100 dark:bg-slate-800/80',
    borderColor: 'border-slate-200 dark:border-slate-700',
  },
  program: {
    color: 'text-emerald-700 dark:text-emerald-400',
    bgColor: 'bg-emerald-50 dark:bg-emerald-950/40',
    borderColor: 'border-emerald-200 dark:border-emerald-800/50',
  },
  accounts_and_finance: {
    color: 'text-amber-600 dark:text-amber-400',
    bgColor: 'bg-amber-50 dark:bg-amber-950/40',
    borderColor: 'border-amber-200 dark:border-amber-800/50',
  },
  store: {
    color: 'text-cyan-700 dark:text-cyan-400',
    bgColor: 'bg-cyan-50 dark:bg-cyan-950/40',
    borderColor: 'border-cyan-200 dark:border-cyan-800/50',
  },
  procurements: {
    color: 'text-blue-600 dark:text-blue-400',
    bgColor: 'bg-blue-50 dark:bg-blue-950/40',
    borderColor: 'border-blue-200 dark:border-blue-800/50',
  },
  fund_raising: {
    color: 'text-rose-600 dark:text-rose-400',
    bgColor: 'bg-rose-50 dark:bg-rose-950/40',
    borderColor: 'border-rose-200 dark:border-rose-800/50',
  },
  it: {
    color: 'text-indigo-600 dark:text-indigo-400',
    bgColor: 'bg-indigo-50 dark:bg-indigo-950/40',
    borderColor: 'border-indigo-200 dark:border-indigo-800/50',
  },
  hr: {
    color: 'text-purple-600 dark:text-purple-400',
    bgColor: 'bg-purple-50 dark:bg-purple-950/40',
    borderColor: 'border-purple-200 dark:border-purple-800/50',
  },
  marketing: {
    color: 'text-fuchsia-600 dark:text-fuchsia-400',
    bgColor: 'bg-fuchsia-50 dark:bg-fuchsia-950/40',
    borderColor: 'border-fuchsia-200 dark:border-fuchsia-800/50',
  },
  audio_video: {
    color: 'text-violet-600 dark:text-violet-400',
    bgColor: 'bg-violet-50 dark:bg-violet-950/40',
    borderColor: 'border-violet-200 dark:border-violet-800/50',
  },
  meal: {
    color: 'text-orange-600 dark:text-orange-400',
    bgColor: 'bg-orange-50 dark:bg-orange-950/40',
    borderColor: 'border-orange-200 dark:border-orange-800/50',
  },
  health: {
    color: 'text-red-600 dark:text-red-400',
    bgColor: 'bg-red-50 dark:bg-red-950/40',
    borderColor: 'border-red-200 dark:border-red-800/50',
  },
  executive_office: {
    color: 'text-sky-700 dark:text-sky-400',
    bgColor: 'bg-sky-50 dark:bg-sky-950/40',
    borderColor: 'border-sky-200 dark:border-sky-800/50',
  },
  ceo: {
    color: 'text-emerald-800 dark:text-emerald-300',
    bgColor: 'bg-emerald-100 dark:bg-emerald-950/60',
    borderColor: 'border-emerald-300 dark:border-emerald-700',
  },
  internal_audit: {
    color: 'text-zinc-700 dark:text-zinc-300',
    bgColor: 'bg-zinc-100 dark:bg-zinc-800/80',
    borderColor: 'border-zinc-200 dark:border-zinc-700',
  },
  crd: {
    color: 'text-teal-600 dark:text-teal-400',
    bgColor: 'bg-teal-50 dark:bg-teal-950/40',
    borderColor: 'border-teal-200 dark:border-teal-800/50',
  },
  aas_lab: {
    color: 'text-cyan-800 dark:text-cyan-300',
    bgColor: 'bg-cyan-100 dark:bg-cyan-950/60',
    borderColor: 'border-cyan-300 dark:border-cyan-700',
  },
};

export const createDepartmentMeta = (dept: string): DepartmentMeta => {
  const normalized = (dept || 'admin').toLowerCase().trim();
  const label =
    KNOWN_DEPARTMENT_LABELS[normalized] ||
    normalized
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

  const description =
    KNOWN_DEPARTMENT_DESCRIPTIONS[normalized] ||
    `${label} department`;

  const styles =
    KNOWN_DEPARTMENT_STYLES[normalized] || {
      color: 'text-slate-700 dark:text-slate-300',
      bgColor: 'bg-slate-100 dark:bg-slate-800/80',
      borderColor: 'border-slate-200 dark:border-slate-700',
    };

  return {
    id: normalized as Department,
    label,
    description,
    color: styles.color,
    bgColor: styles.bgColor,
    borderColor: styles.borderColor,
  };
};

// Dynamic departments list synchronized with ERP-Task backend API
export const DMS_DEPARTMENTS: DepartmentMeta[] = [];

export const getDepartmentMeta = (dept: string): DepartmentMeta => {
  const normalized = (dept || 'admin').toLowerCase().trim();
  const found = DMS_DEPARTMENTS.find((d) => d.id === normalized);
  if (found) return found;

  const generated = createDepartmentMeta(normalized);
  DMS_DEPARTMENTS.push(generated);
  return generated;
};

export const formatDepartmentName = (dept: string): string => {
  return getDepartmentMeta(dept).label;
};

// Deterministic Tailwind avatar background generator
const AVATAR_BG_COLORS = [
  'bg-emerald-700',
  'bg-blue-600',
  'bg-indigo-600',
  'bg-purple-700',
  'bg-amber-700',
  'bg-teal-700',
  'bg-rose-700',
  'bg-cyan-700',
];

export const getAvatarBg = (id: string | number): string => {
  const num = typeof id === 'number' ? id : parseInt(id, 10) || id.charCodeAt(0) || 0;
  return AVATAR_BG_COLORS[Math.abs(num) % AVATAR_BG_COLORS.length];
};

export const capitalizeWords = (str: string): string => {
  if (!str) return '';
  return str
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};

function getUserAvatarUrl(user: any): string | null | undefined {
  if (Object.prototype.hasOwnProperty.call(user, 'avatar_url')) {
    return typeof user.avatar_url === 'string' && user.avatar_url ? user.avatar_url : null;
  }
  if (Object.prototype.hasOwnProperty.call(user, 'avatarUrl')) {
    return typeof user.avatarUrl === 'string' && user.avatarUrl ? user.avatarUrl : null;
  }
  return undefined;
}

function getUserAvatarUpdatedAt(user: any): string | null | undefined {
  const updatedAt = Object.prototype.hasOwnProperty.call(user, 'avatar_updated_at')
    ? user.avatar_updated_at
    : user.avatarUpdatedAt;
  if (updatedAt === undefined) return undefined;
  if (updatedAt === null) return null;
  return updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt);
}

export const getInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return (name.slice(0, 2) || 'DM').toUpperCase();
};

export const formatUserDesignation = (role: string, department: string): string => {
  const deptMeta = getDepartmentMeta(department);
  switch (role?.toLowerCase()) {
    case 'super_admin':
      return 'Super Administrator';
    case 'admin':
      return 'System Administrator';
    case 'manager':
      return `${deptMeta.label} Manager`;
    case 'dept_head':
      return `${deptMeta.label} Head`;
    case 'user':
    default:
      return `${deptMeta.label} User`;
  }
};

/**
 * WhatsApp-style human-friendly Last Seen formatter.
 * Returns:
 * - "online" (if online)
 * - "last seen just now" (< 60s)
 * - "last seen today at 2:45 PM"
 * - "last seen yesterday at 10:15 AM"
 * - "last seen Monday at 3:30 PM" (within 6 days)
 * - "last seen 14 Nov at 1:15 PM" (older)
 * - "offline" (if no timestamp available)
 */
export const formatLastSeen = (lastSeenDate?: string | Date | null): string => {
  if (!lastSeenDate) return 'offline';
  const date = typeof lastSeenDate === 'string' ? new Date(lastSeenDate) : lastSeenDate;
  if (!date || isNaN(date.getTime())) return 'offline';

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();

  // Within the last 60 seconds
  if (diffMs < 60 * 1000 && diffMs >= 0) {
    return 'last seen just now';
  }

  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return `last seen today at ${timeStr}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return `last seen yesterday at ${timeStr}`;
  }

  // Within past 6 days: show day of the week
  if (diffMs < 6 * 24 * 60 * 60 * 1000 && diffMs > 0) {
    const dayName = date.toLocaleDateString([], { weekday: 'long' });
    return `last seen ${dayName} at ${timeStr}`;
  }

  // Older: show date and time
  const dateStr = date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `last seen ${dateStr} at ${timeStr}`;
};

// ==========================================
// REAL-TIME DYNAMIC SYNCHRONIZATION TYPES
// ==========================================

export interface DmsSyncChangedFlags {
  users: boolean;
  tasks: boolean;
  conversations: boolean;
  messages: boolean;
  notifications: boolean;
}

export interface DmsSyncPayload {
  users?: User[];
  tasks?: Task[];
  conversations?: Chat[];
  messages?: ChatMessage[];
  notifications?: AppNotification[];
  connected?: boolean;
  changed: DmsSyncChangedFlags;
  timestamp: number;
}

export type DmsSyncListener = (payload: DmsSyncPayload) => void;

export interface LiveSyncOptions {
  intervalMs?: number;
  onDelta?: DmsSyncListener;
}

/**
 * Fast change-detection fingerprinting utilities
 */
function computeUsersFingerprint(users: User[]): string {
  return `${users.length}_` + users
    .map((u) => `${u.id}:${u.name}:${u.department}:${u.role}:${u.status}:${u.avatarUrl || ''}:${u.avatarUpdatedAt || ''}`)
    .join('|');
}

function computeTasksFingerprint(tasks: Task[]): string {
  return (
    `${tasks.length}_` +
    tasks
      .map(
        (t) =>
          `${t.id}:${t.status}:${t.priority}:${t.updatedAt || ''}:${t.comments?.length || 0}:${t.activityLog?.length || 0}:${t.progress || 0}`
      )
      .join('|')
  );
}

function computeConversationsFingerprint(convs: Chat[]): string {
  return (
    `${convs.length}_` +
    convs
      .map(
        (c) =>
          `${c.id}:${c.lastMessage?.timestamp || ''}:${c.lastMessage?.text || ''}:${Object.entries(c.unreadCounts || {})
            .map(([k, v]) => `${k}=${v}`)
            .join(',')}`
      )
      .join('|')
  );
}

function computeMessagesFingerprint(msgs: ChatMessage[]): string {
  if (msgs.length === 0) return '0_empty';
  const latest = msgs[msgs.length - 1];
  const first = msgs[0];
  const reactionsFingerprint = JSON.stringify(
    msgs.map((message) => ({
      id: message.id,
      reactions: (message.reactions || [])
        .map((reaction) => ({
          emoji: reaction.emoji,
          userIds: [...reaction.userIds].sort(),
        }))
        .sort((a, b) => a.emoji.localeCompare(b.emoji)),
    }))
  );
  return `${msgs.length}_${first?.id || ''}_${latest?.id || ''}_${latest?.timestamp || ''}_${reactionsFingerprint}`;
}

function computeNotificationsFingerprint(notifs: AppNotification[]): string {
  if (notifs.length === 0) return '0_empty';
  const unreadCount = notifs.filter((n) => !n.read).length;
  return `${notifs.length}_${unreadCount}_${notifs[0]?.id || ''}_${notifs[0]?.read}`;
}

class DmsApiService {
  private authenticated = false;
  public currentEmail: string | null = null;
  private currentUserId: string = '';
  private activeChatId: string | null = null;

  // Real-time Dynamic Live Sync infrastructure
  private syncListeners = new Set<DmsSyncListener>();
  private syncTimer: any = null;
  private isLiveSyncActive = false;
  private isSyncing = false;
  private lastSyncTimestamp: number = 0;
  private lastReportedConnected: boolean | null = null;
  private broadcastChannel: BroadcastChannel | null = null;
  private tickCount: number = 0;

  // Change detection fingerprints
  private lastUsersHash = '';
  private lastTasksHash = '';
  private lastConversationsHash = '';
  private lastMessagesHash = '';
  private lastNotificationsHash = '';

  // Cached data snapshots
  private cachedUsers: User[] = [];
  private cachedDepartments: DepartmentMeta[] = [];
  private cachedTasks: Task[] = [];
  private cachedConversations: Chat[] = [];
  private cachedMessages: ChatMessage[] = [];
  private cachedNotifications: AppNotification[] = [];

  public getCurrentEmail(): string | null {
    return this.currentEmail;
  }

  constructor() {
    if (typeof window !== 'undefined') {
      this.authenticated = localStorage.getItem('dmstask_is_authenticated') === 'true';
      localStorage.removeItem('dms_token');
      this.currentEmail = localStorage.getItem('dms_user_email');
      this.currentUserId = localStorage.getItem('dmstask_persisted_user_id') || '';

      // Setup Cross-Tab Dynamic Synchronization via BroadcastChannel
      try {
        if ('BroadcastChannel' in window) {
          this.broadcastChannel = new BroadcastChannel('dms_realtime_sync_channel');
          this.broadcastChannel.onmessage = (event) => {
            if (event.data?.type === 'DMS_SYNC_TRIGGER') {
              this.triggerSync(event.data.scope).catch(() => {});
            }
          };
        }
      } catch {
        // BroadcastChannel optional fallback
      }

      // Ensure WebSocket reconnects when returning online without trigger-spamming REST endpoints
      window.addEventListener('online', () => {
        if (!chatSocket.isConnected()) {
          chatSocket.connect();
        }
      });
    }
  }

  public isLoggedIn(): boolean {
    return this.authenticated;
  }

  private setAuthenticated(authenticated: boolean, email?: string) {
    const wasAuthenticated = this.authenticated;
    this.authenticated = authenticated;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('dms_token');
      if (email) {
        this.currentEmail = email;
        localStorage.setItem('dms_user_email', email);
      } else if (!authenticated) {
        this.currentEmail = null;
        localStorage.removeItem('dms_user_email');
      }
      if (authenticated) {
        localStorage.setItem('dmstask_is_authenticated', 'true');
      } else {
        localStorage.removeItem('dmstask_is_authenticated');
      }
    }
    // Invalidate cached hashes to ensure fresh state upon login
    this.lastUsersHash = '';
    this.lastTasksHash = '';
    this.lastConversationsHash = '';
    this.lastMessagesHash = '';
    this.lastNotificationsHash = '';
    if (authenticated && !wasAuthenticated) {
      this.triggerSync('all').catch(() => {});
    }
  }

  public async establishShellHandoffSession(token: string): Promise<void> {
    const response = await fetch(`${getDmsBaseUrl()}/chat/session/handoff`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ token }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.user?.id) {
      throw new Error(data?.message || 'Could not establish the signed-in session.');
    }

    await this.ensureAuthenticated();
    this.currentUserId = String(data.user.id);
    this.setAuthenticated(true, data.user.email);
    localStorage.setItem('dmstask_persisted_user_id', this.currentUserId);
    localStorage.setItem('dmstask_persisted_user', JSON.stringify(data.user));
  }

  /**
   * Broadcast local mutation across all browser tabs without trigger-spamming REST endpoints
   */
  public broadcastMutation(scope: 'all' | 'messages' | 'tasks' | 'users' | 'conversations' | 'notifications' = 'all') {
    try {
      this.broadcastChannel?.postMessage({ type: 'DMS_SYNC_TRIGGER', scope });
    } catch {}
  }

  /**
   * Start dynamic real-time live synchronization.
   * Returns an unsubscribe function to stop syncing.
   */
  public startLiveSync(listener?: DmsSyncListener, intervalMs: number = 30000): () => void {
    if (listener) {
      this.syncListeners.add(listener);
    }

    if (this.isLiveSyncActive) {
      // Already running, return unsubscribe for this listener
      return () => {
        if (listener) this.syncListeners.delete(listener);
      };
    }

    this.isLiveSyncActive = true;
    this.tickCount = 0;

    // Prime task/user caches immediately so a soft reopen isn't stuck at empty tasks.
    this.triggerSync('tasks_and_users').catch(() => {});

    // Real-time chat messaging, previews, unread counts, receipts, and typing are 100% handled by Socket.IO
    this.syncTimer = setInterval(() => {
      if (!this.isLiveSyncActive) return;

      // Pause background sync when page is hidden / backgrounded
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }

      this.tickCount++;
      const isEvery4Ticks = this.tickCount % 4 === 0;
      const isEvery2Ticks = this.tickCount % 2 === 0;

      if (isEvery4Ticks) {
        this.triggerSync('tasks_and_users').catch(() => {});
      } else if (isEvery2Ticks) {
        this.triggerSync('tasks').catch(() => {});
      }
    }, intervalMs);

    return () => {
      if (listener) {
        this.syncListeners.delete(listener);
      }
      if (this.syncListeners.size === 0) {
        this.stopLiveSync();
      }
    };
  }

  public stopLiveSync(): void {
    this.isLiveSyncActive = false;
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  public subscribe(listener: DmsSyncListener): () => void {
    this.syncListeners.add(listener);
    return () => {
      this.syncListeners.delete(listener);
    };
  }

  public setActiveChatId(chatId: string | null): void {
    this.activeChatId = chatId;
  }

  public setCurrentUserId(userId: string): void {
    this.currentUserId = userId;
  }

  public getSyncStatus(): { isLiveSyncing: boolean; lastSyncTime: number; isConnected: boolean } {
    return {
      isLiveSyncing: this.isLiveSyncActive,
      lastSyncTime: this.lastSyncTimestamp,
      isConnected: this.authenticated,
    };
  }

  public getCachedData() {
    return {
      users: this.cachedUsers,
      tasks: this.cachedTasks,
      conversations: this.cachedConversations,
      messages: this.cachedMessages,
      notifications: this.cachedNotifications,
      lastSyncTimestamp: this.lastSyncTimestamp,
    };
  }

  /**
   * Execute an immediate sync cycle for specified scope or all entities
   */
  public async triggerSync(
    scope: 'all' | 'messages' | 'tasks' | 'users' | 'tasks_and_users' | 'conversations' | 'notifications' = 'all'
  ): Promise<DmsSyncPayload | null> {
    if (this.isSyncing) return null;
    if (!this.authenticated) return null;

    this.isSyncing = true;
    try {
      const isSocketActive = chatSocket.isConnected();
      const shouldFetchAll = scope === 'all';
      // When Socket.IO is connected, real-time messages and conversations are pushed over WebSocket
      const shouldFetchMessages = (scope === 'messages') || (shouldFetchAll && !isSocketActive);
      const shouldFetchTasks = shouldFetchAll || scope === 'tasks' || scope === 'tasks_and_users';
      const shouldFetchConvs = (scope === 'conversations') || (shouldFetchAll && !isSocketActive);
      const shouldFetchUsers = shouldFetchAll || scope === 'users' || scope === 'tasks_and_users';
      const shouldFetchNotifs = shouldFetchAll || scope === 'notifications';

      const promises: [
        Promise<User[] | null>,
        Promise<Task[] | null>,
        Promise<Chat[] | null>,
        Promise<ChatMessage[] | null>,
        Promise<AppNotification[] | null>,
      ] = [
        shouldFetchUsers
          ? (async () => {
              const [users] = await Promise.all([
                this.fetchUsers().catch(() => null),
                this.fetchDepartments().catch(() => null),
              ]);
              return users;
            })()
          : Promise.resolve(null),
        shouldFetchTasks ? this.fetchTasks().catch(() => null) : Promise.resolve(null),
        shouldFetchConvs ? this.fetchConversations(this.currentUserId).catch(() => null) : Promise.resolve(null),
        shouldFetchMessages
          ? (this.activeChatId
              ? this.fetchMessages(this.activeChatId, 50, this.currentUserId).catch(() => null)
              : Promise.resolve(null))
          : Promise.resolve(null),
        shouldFetchNotifs ? this.fetchNotifications(this.currentUserId).catch(() => null) : Promise.resolve(null),
      ];

      const [newUsers, newTasks, newConvs, newMsgs, newNotifs] = await Promise.all(promises);
      const hasConnectionCheck =
        shouldFetchUsers ||
        shouldFetchTasks ||
        shouldFetchConvs ||
        (shouldFetchMessages && Boolean(this.activeChatId)) ||
        shouldFetchNotifs;
      const connected = hasConnectionCheck
        ? (shouldFetchUsers && newUsers !== null) ||
          (shouldFetchTasks && newTasks !== null) ||
          (shouldFetchConvs && newConvs !== null) ||
          (shouldFetchMessages && Boolean(this.activeChatId) && newMsgs !== null) ||
          (shouldFetchNotifs && newNotifs !== null)
        : this.lastReportedConnected ?? false;
      const connectionChanged = hasConnectionCheck && this.lastReportedConnected !== connected;
      if (hasConnectionCheck) {
        this.lastReportedConnected = connected;
      }

      let usersChanged = false;
      let tasksChanged = false;
      let convsChanged = false;
      let msgsChanged = false;
      let notifsChanged = false;

      if (newUsers && newUsers.length > 0) {
        const hash = computeUsersFingerprint(newUsers);
        if (hash !== this.lastUsersHash) {
          this.lastUsersHash = hash;
          this.cachedUsers = newUsers;
          usersChanged = true;
        }
      }

      if (newTasks) {
        const hash = computeTasksFingerprint(newTasks);
        if (hash !== this.lastTasksHash) {
          this.lastTasksHash = hash;
          this.cachedTasks = newTasks;
          tasksChanged = true;
        }
      }

      if (newConvs) {
        const hash = computeConversationsFingerprint(newConvs);
        if (hash !== this.lastConversationsHash) {
          this.lastConversationsHash = hash;
          this.cachedConversations = newConvs;
          convsChanged = true;
        }
      }

      if (newMsgs) {
        const hash = computeMessagesFingerprint(newMsgs);
        if (hash !== this.lastMessagesHash) {
          this.lastMessagesHash = hash;
          this.cachedMessages = newMsgs;
          msgsChanged = true;
        }
      }

      if (newNotifs) {
        const hash = computeNotificationsFingerprint(newNotifs);
        if (hash !== this.lastNotificationsHash) {
          this.lastNotificationsHash = hash;
          this.cachedNotifications = newNotifs;
          notifsChanged = true;
        }
      }

      this.lastSyncTimestamp = Date.now();

      if (usersChanged || tasksChanged || convsChanged || msgsChanged || notifsChanged || connectionChanged) {
        const payload: DmsSyncPayload = {
          users: usersChanged ? this.cachedUsers : undefined,
          tasks: tasksChanged ? this.cachedTasks : undefined,
          conversations: convsChanged ? this.cachedConversations : undefined,
          messages: msgsChanged ? this.cachedMessages : undefined,
          notifications: notifsChanged ? this.cachedNotifications : undefined,
          connected,
          changed: {
            users: usersChanged,
            tasks: tasksChanged,
            conversations: convsChanged,
            messages: msgsChanged,
            notifications: notifsChanged,
          },
          timestamp: this.lastSyncTimestamp,
        };

        this.syncListeners.forEach((listener) => {
          try {
            listener(payload);
          } catch (e) {
            console.error('Error in DMS sync listener:', e);
          }
        });

        return payload;
      }

      return null;
    } catch (err: any) {
      console.warn('Background sync error:', err?.message);
      if (this.lastReportedConnected !== false) {
        this.lastReportedConnected = false;
        this.lastSyncTimestamp = Date.now();
        const payload: DmsSyncPayload = {
          connected: false,
          changed: {
            users: false,
            tasks: false,
            conversations: false,
            messages: false,
            notifications: false,
          },
          timestamp: this.lastSyncTimestamp,
        };
        this.syncListeners.forEach((listener) => {
          try {
            listener(payload);
          } catch (listenerError) {
            console.error('Error in DMS sync listener:', listenerError);
          }
        });
      }
      return null;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Logout from DMS and clear all session data
   */
  async logout(): Promise<void> {
    try {
      await fetch(`${getDmsBaseUrl()}/chat/session/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } finally {
      this.setAuthenticated(false);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('dms_token');
        localStorage.removeItem('dms_user_email');
        localStorage.removeItem('dmstask_persisted_user_id');
        localStorage.removeItem('dmstask_is_authenticated');
        localStorage.removeItem('dmstask_last_activity_timestamp');
      }
    }
  }

  /**
   * Login to DMS with credentials
   */
  async login(email: string, password?: string, rememberMe = true): Promise<{ user: any }> {
    if (!password) {
      throw new Error('Password is required');
    }
    const response = await fetch(`${getDmsBaseUrl()}/chat/session/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email: email.trim().toLowerCase(), password, rememberMe }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: 'Login failed' }));
      throw new Error(err.message || 'Authentication with DMS failed');
    }

    const data = await response.json();
    const user = data.user || {};
    if (!user.name) {
      user.name = user.first_name
        ? `${user.first_name} ${user.last_name || ''}`.trim()
        : (user.email ? user.email.split('@')[0] : 'User');
    }
    if (!user.id) {
      throw new Error('The server did not return a valid user for this session.');
    }

    await this.ensureAuthenticated();
    this.currentUserId = String(user.id || '');
    this.setAuthenticated(true, email);
    if (typeof window !== 'undefined' && user.id) {
      localStorage.setItem('dmstask_persisted_user_id', String(user.id));
      localStorage.setItem('dmstask_persisted_user', JSON.stringify(user));
    }
    return { user };
  }

  /**
   * Ensure the API client is authenticated with valid session token.
   */
  async ensureAuthenticated(): Promise<void> {
    const response = await fetch(`${getDmsBaseUrl()}/chat/session/me`, {
      headers: { Accept: 'application/json' },
      credentials: 'include',
    });
    if (response.status === 401 || response.status === 403) {
      this.setAuthenticated(false);
      throw new Error(`Authentication required (HTTP ${response.status}). Please sign in.`);
    }
    if (!response.ok) {
      throw new Error(`Could not verify the current session (HTTP ${response.status}).`);
    }
    const data = await response.json();
    this.currentUserId = String(data?.user?.id || this.currentUserId);
    this.setAuthenticated(true, data?.user?.email || this.currentEmail || undefined);
  }

  /**
   * Authenticated request helper. The JWT stays in the backend's HttpOnly cookie.
   */
  public async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    if (!this.authenticated) {
      await this.ensureAuthenticated();
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers as any),
    };

    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    // Route task operations through the chat module; it accepts the ERP session cookie.
    let targetEndpoint = endpoint;
    if (endpoint.startsWith('/tasks')) {
      targetEndpoint = `/chat${endpoint}`;
    }

    let url = targetEndpoint.startsWith('http') ? targetEndpoint : `${getDmsBaseUrl()}${targetEndpoint}`;
    let response = await fetch(url, { ...options, headers, credentials: 'include' });

    // Fallback to direct ERP endpoint if chat proxy returns 404
    if (response.status === 404 && targetEndpoint !== endpoint) {
      const directUrl = endpoint.startsWith('http') ? endpoint : `${getDmsBaseUrl()}${endpoint}`;
      response = await fetch(directUrl, { ...options, headers, credentials: 'include' });
    }

    // Confirm the session itself is invalid before clearing it. A single
    // endpoint can return 401 for a resource-specific reason.
    if (response.status === 401) {
      try {
        await this.ensureAuthenticated();
      } catch (error) {
        if (error instanceof Error && error.message.includes('Authentication required')) {
          this.logout().catch(() => {});
          throw new Error('Session expired (HTTP 401). Please sign in again.');
        }
        throw error;
      }
      throw new Error('This account is not authorized to access this resource.');
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: response.statusText }));
      throw new DmsApiError(err.message || `DMS API error: ${response.status}`, response.status);
    }

    return response.json();
  }

  // ==========================================
  // USERS & DEPARTMENTS API
  // ==========================================

  /**
   * Fetch departments dynamically through APIs using the existing department configuration in:
   * D:\TASK\ERP-Task\erp_backend\src\utils\admin\index.js and users module
   */
  async fetchDepartments(): Promise<DepartmentMeta[]> {
    const deptSet = new Set<string>();

    // 1. Query ERP-Task backend /chat/departments endpoint (configured from src/utils/admin/index.js)
    try {
      const res = await this.request<{ success?: boolean; data?: string[] }>('/chat/departments');
      if (res && Array.isArray(res.data) && res.data.length > 0) {
        res.data
          .map((s: string) => s.trim().toLowerCase())
          .filter(Boolean)
          .forEach((d: string) => deptSet.add(d));
      }
    } catch (e: any) {
      console.warn('Could not query departments from /chat/departments:', e?.message);
    }

    // 2. Also inspect departments from active ERP users
    try {
      const users = this.cachedUsers.length > 0 ? this.cachedUsers : await this.fetchUsers().catch(() => []);
      users.forEach((u) => {
        if (u.department) deptSet.add(u.department.toLowerCase());
      });
    } catch {}

    // 3. Fallback to standard ERP-Task departments (matching src/utils/admin/index.js) if set is empty
    if (deptSet.size === 0) {
      [
        'admin',
        'store',
        'procurements',
        'accounts_and_finance',
        'program',
        'it',
        'hr',
        'marketing',
        'audio_video',
        'fund_raising',
        'meal',
        'health',
        'executive_office',
        'ceo',
        'internal_audit',
        'crd',
        'aas_lab',
      ].forEach((d) => deptSet.add(d));
    }

    const list = Array.from(deptSet).map((d) => createDepartmentMeta(d));
    this.cachedDepartments = list;

    // Synchronize live exported DMS_DEPARTMENTS array
    DMS_DEPARTMENTS.length = 0;
    list.forEach((item) => DMS_DEPARTMENTS.push(item));

    return list;
  }

  public getDepartments(): DepartmentMeta[] {
    if (this.cachedDepartments.length === 0) {
      this.fetchDepartments().catch(() => {});
    }
    return this.cachedDepartments.length > 0 ? this.cachedDepartments : DMS_DEPARTMENTS;
  }

  /**
   * Fetch users dynamically through APIs from the backend chat and user module:
   * Prioritizes /chat/users (no strict admin permission required) with fallbacks to /users.
   */
  async fetchUsers(): Promise<User[]> {
    let dmsUsers: any[] | null = null;

    // 1. Primary: Fetch from backend chat module (/chat/users)
    try {
      const chatRes = await this.request<{ success?: boolean; data?: any[] }>('/chat/users');
      if (!chatRes || !Array.isArray(chatRes.data)) {
        throw new Error('The chat user directory returned an invalid response.');
      }
      dmsUsers = chatRes.data;
    } catch (err: unknown) {
      if (!(err instanceof DmsApiError) || err.status !== 404) {
        throw err;
      }
      console.warn('The /chat/users endpoint is unavailable; trying the legacy user directory.');
    }

    // Use legacy directory endpoints only when the avatar-aware chat endpoint is unavailable.
    if (dmsUsers === null) {
      try {
        const res = await this.request<{ data?: any[]; pagination?: any }>('/users?page=1&pageSize=200');
        if (res && Array.isArray(res.data)) {
          dmsUsers = res.data;
        }
      } catch (err: unknown) {
        if (!isEndpointUnavailable(err)) {
          throw err;
        }
        console.warn('The /users endpoint is unavailable:', err.message);
      }
    }

    if (dmsUsers === null) {
      try {
        const optionsRes = await this.request<any[]>('/users/options');
        if (Array.isArray(optionsRes)) {
          dmsUsers = optionsRes;
        }
      } catch (err: unknown) {
        if (!isEndpointUnavailable(err)) {
          throw err;
        }
        console.warn('The /users/options endpoint is unavailable:', err.message);
      }
    }

    if (dmsUsers === null) {
      return this.cachedUsers;
    }
    if (dmsUsers.length === 0) return [];

    const mappedUsers = dmsUsers.map((u: any): User => {
      const rawFullName =
        [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
        (u.name && u.name.trim()) ||
        (u.email ? u.email.split('@')[0] : `User #${u.id}`);
      const fullName = capitalizeWords(rawFullName);

      const dept = (u.department_id || u.department || 'admin').toLowerCase() as Department;

      // Find reporting manager details from DMS users
      const managerUser = u.manager_id ? dmsUsers.find((m: any) => Number(m.id) === Number(u.manager_id)) : null;
      const managerName = managerUser
        ? capitalizeWords(
            [managerUser.first_name, managerUser.last_name].filter(Boolean).join(' ').trim() ||
              managerUser.email.split('@')[0]
          )
        : undefined;

      // Find direct reports from both legacy manager_id and configured multi-manager relationships
      const directReports = dmsUsers
        .filter((d: any) => {
          const managerIds = Array.isArray(d.manager_ids) ? d.manager_ids.map(Number) : [];
          if (d.manager_id != null) managerIds.push(Number(d.manager_id));
          return managerIds.includes(Number(u.id));
        })
        .map((d: any) => String(d.id));

      return {
        id: String(u.id),
        name: fullName,
        designation: formatUserDesignation(u.role, dept),
        department: dept,
        avatar: getInitials(fullName),
        avatarUrl: getUserAvatarUrl(u),
        avatarUpdatedAt: getUserAvatarUpdatedAt(u),
        avatarBg: getAvatarBg(u.id),
        status: 'offline',
        email: u.email || '',
        phone: u.phone || undefined,
        role: u.role || 'user',
        managerId: u.manager_id ? String(u.manager_id) : undefined,
        managerName,
        directReportIds: directReports.length > 0 ? directReports : undefined,
      };
    });

    this.cachedUsers = mappedUsers;

    // Dynamically register any departments discovered on active users
    mappedUsers.forEach((u) => {
      if (u.department) {
        getDepartmentMeta(u.department);
      }
    });

    return mappedUsers;
  }

  /**
   * Fetch a single user by ID from DMS
   */
  async fetchUserById(id: string | number): Promise<User | null> {
    try {
      const u = await this.request<any>(`/users/${id}`);
      if (!u) return null;
      const rawFullName =
        [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
        (u.email ? u.email.split('@')[0] : `User #${u.id}`);
      const fullName = capitalizeWords(rawFullName);
      const dept = (u.department || 'admin').toLowerCase() as Department;

      return {
        id: String(u.id),
        name: fullName,
        designation: formatUserDesignation(u.role, dept),
        department: dept,
        avatar: getInitials(fullName),
        avatarUrl: getUserAvatarUrl(u),
        avatarUpdatedAt: getUserAvatarUpdatedAt(u),
        avatarBg: getAvatarBg(u.id),
        status: 'offline',
        email: u.email || '',
        phone: u.phone || undefined,
        role: u.role || 'user',
        managerId: u.manager_id ? String(u.manager_id) : undefined,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch current live online presence & last seen snapshot
   */
  async fetchPresence(): Promise<{ onlineUsers: string[]; lastSeen: Record<string, string> }> {
    try {
      const res = await this.request<{ success: boolean; data: { onlineUsers: string[]; lastSeen: Record<string, string> } }>('/chat/presence');
      return res?.data || { onlineUsers: [], lastSeen: {} };
    } catch {
      return { onlineUsers: [], lastSeen: {} };
    }
  }

  // ==========================================
  // TASKS API
  // ==========================================

  /**
   * Convert DMS task status string to ChatTask TaskStatus
   */
  mapDmsStatusToApp(status: string): TaskStatus {
    switch (status?.toLowerCase()) {
      case 'open':
      case 'draft':
        return 'todo';
      case 'in_progress':
        return 'in_progress';
      case 'pending_approval':
        return 'under_review';
      case 'approved':
        return 'approved';
      case 'rejected':
        return 'rejected';
      case 'completed':
        return 'completed';
      case 'closed':
        return 'closed';
      case 'blocked':
        return 'blocked';
      case 'cancelled':
        return 'cancelled';
      default:
        return 'todo';
    }
  }

  /**
   * Convert ChatTask TaskStatus to DMS task status string
   */
  mapAppStatusToDms(status: TaskStatus): string {
    switch (status) {
      case 'todo':
        return 'open';
      case 'in_progress':
        return 'in_progress';
      case 'under_review':
        return 'pending_approval';
      case 'approved':
        return 'approved';
      case 'rejected':
        return 'rejected';
      case 'completed':
        return 'completed';
      case 'closed':
        return 'closed';
      case 'blocked':
        return 'blocked';
      case 'cancelled':
        return 'cancelled';
      default:
        return 'open';
    }
  }

  /**
   * Convert DMS priority to ChatTask TaskPriority
   */
  mapDmsPriorityToApp(priority: string): TaskPriority {
    switch (priority?.toLowerCase()) {
      case 'low':
        return 'low';
      case 'medium':
        return 'medium';
      case 'high':
        return 'high';
      case 'critical':
      case 'urgent':
        return 'urgent';
      default:
        return 'medium';
    }
  }

  /**
   * Convert ChatTask TaskPriority to DMS priority
   */
  mapAppPriorityToDms(priority: TaskPriority | string): string {
    const p = String(priority || '').toLowerCase().trim();
    switch (p) {
      case 'urgent':
      case 'critical':
        return 'critical';
      case 'high':
        return 'high';
      case 'low':
        return 'low';
      case 'medium':
      case 'normal':
      default:
        return 'medium';
    }
  }

  mapAppDeptToDms(dept: string): string {
    const d = String(dept || 'admin').toLowerCase().trim();
    const map: Record<string, string> = {
      administration: 'admin',
      management: 'admin',
      procurement: 'procurements',
      procurements: 'procurements',
      accounts: 'accounts_and_finance',
      finance: 'accounts_and_finance',
      accounts_and_finance: 'accounts_and_finance',
      fundraising: 'fund_raising',
      fund_raising: 'fund_raising',
      executive: 'executive_office',
      executive_office: 'executive_office',
      audit: 'internal_audit',
      internal_audit: 'internal_audit',
      lab: 'aas_lab',
      aas_lab: 'aas_lab',
    };
    return map[d] || d;
  }

  /**
   * Helper to parse and map DMS backend task into standard ChatTask model with full MOV state
   */
  public mapDmsTaskToApp(t: any): Task {
    const code = `TASK-${t.id}`;
    const status = this.mapDmsStatusToApp(t.status);
    const priority = this.mapDmsPriorityToApp(t.priority);
    const dept = (t.department || 'admin').toLowerCase() as Department;

    // Map comments
    const comments: TaskComment[] = (t.comments || []).map((c: any) => ({
      id: String(c.id),
      userId: String(c.author?.id || c.created_by_id || c.user_id || '5'),
      text: c.content || c.comment || '',
      createdAt: c.created_at || new Date().toISOString(),
    }));

    // Map activities
    const activityLog: TaskActivityLog[] = (t.activities || []).map((a: any) => ({
      id: String(a.id),
      userId: String(a.performed_by?.id || a.user_id || '5'),
      action: a.action || 'Updated task',
      timestamp: a.created_at || new Date().toISOString(),
      details: typeof a.details === 'object' ? JSON.stringify(a.details) : String(a.details || ''),
    }));

    // Map attachments
    const attachments: TaskAttachment[] = (t.attachments || []).map((att: any) => ({
      id: String(att.id),
      name: att.file_name || 'attachment',
      type: (att.file_type?.includes('image') ? 'image' : 'doc') as any,
      url: att.file_url || '',
    }));

    // Extract raw MOV items from mov_items array or description
    let movItemsList: string[] = [];
    if (Array.isArray(t.mov_items) && t.mov_items.length > 0) {
      movItemsList = t.mov_items.map((i: any) => String(i || '').trim()).filter(Boolean);
    } else if (t.description && typeof t.description === 'string' && t.description.includes('[MOV CHECKLIST]')) {
      const parts = t.description.split('[MOV CHECKLIST]');
      if (parts[1]) {
        movItemsList = parts[1]
          .split('\n')
          .map((line: string) => line.trim())
          .filter((line: string) => line.startsWith('-'))
          .map((line: string) => line.substring(1).trim())
          .filter(Boolean);
      }
    }

    // Parse checked indices and ownership map from last_progress_notes
    // Format: Complete: X of Y checklist items completed. [indices:0,1][ownership:0=1,1=2]
    const notesStr = String(t.last_progress_notes || '');
    const indicesMatch = notesStr.match(/\[indices:([^\]]*)\]/);
    const checkedIndices: number[] | null = indicesMatch
      ? indicesMatch[1].split(',').filter(Boolean).map(Number)
      : null;

    const ownershipMap: Record<number, number> = {};
    const ownershipMatch = notesStr.match(/\[ownership:([^\]]+)\]/);
    if (ownershipMatch && ownershipMatch[1]) {
      ownershipMatch[1].split(',').forEach((pair: string) => {
        const [idxStr, uidStr] = pair.split('=');
        if (idxStr !== undefined && uidStr !== undefined) {
          ownershipMap[Number(idxStr)] = Number(uidStr);
        }
      });
    }

    const numericProgress = typeof t.progress === 'number' ? t.progress : 0;
    const totalMov = movItemsList.length;
    const fallbackCompletedCount = totalMov > 0 ? Math.round((numericProgress / 100) * totalMov) : 0;

    // Map checklist items
    const checklist: ChecklistItem[] = movItemsList.map((itemText: string, idx: number) => {
      let isCompleted = false;
      if (checkedIndices !== null) {
        isCompleted = checkedIndices.includes(idx);
      } else {
        isCompleted = idx < fallbackCompletedCount;
      }

      const completedById = isCompleted
        ? (ownershipMap[idx] ?? (t.updated_by_id ? Number(t.updated_by_id) : (t.created_by_id ? Number(t.created_by_id) : null)))
        : null;

      const assignmentObj = Array.isArray(t.mov_assignments)
        ? t.mov_assignments.find((a: any) => Number(a.mov_index) === idx)
        : null;
      const assignedUserId = assignmentObj ? (assignmentObj.user_id != null ? Number(assignmentObj.user_id) : null) : null;

      return {
        id: `chk_${t.id}_${idx}`,
        title: itemText,
        completed: isCompleted,
        completedById,
        completedBy: completedById ? String(completedById) : undefined,
        assignedUserId,
        movIndex: idx,
      };
    });

    const assigneeIds = (t.assigned_user_ids || []).map(String);
    const reporterIds = Array.isArray(t.reported_to_ids)
      ? t.reported_to_ids.map(String)
      : Array.isArray(t.reported_to)
      ? t.reported_to.map(String)
      : t.reported_to_id != null
      ? [String(t.reported_to_id)]
      : [];

    return {
      id: String(t.id),
      code,
      title: t.title || `Task #${t.id}`,
      description: t.description || '',
      department: dept,
      status,
      priority,
      dueDate: t.due_date ? String(t.due_date) : t.created_at || new Date().toISOString(),
      startDate: t.start_date ? String(t.start_date) : undefined,
      completedDate: t.completed_date ? String(t.completed_date) : undefined,
      assigneeIds: assigneeIds.length > 0 ? assigneeIds : ['1'],
      reporterIds: reporterIds.length > 0 ? reporterIds : undefined,
      sourceChatId: t.source_chat_id || undefined,
      sourceMessageId: t.source_message_id || undefined,
      progress: numericProgress,
      creatorId: String(t.created_by_id || '5'),
      createdAt: t.created_at || new Date().toISOString(),
      updatedAt: t.updated_at || new Date().toISOString(),
      checklist,
      requiresApproval: t.workflow_type === 'approval_required',
      approval: t.approved_by_id?.length
        ? {
            status: 'approved',
            reviewedBy: String(t.approved_by_id[0]),
            reviewedAt: t.updated_at,
          }
        : (t.rejected_by_id?.length || t.task_approval?.approval_status === 'rejected')
        ? {
            status: 'rejected',
            reviewedBy: String(t.rejected_by_id?.[0] || ''),
            reason: Array.isArray(t.task_approval?.rejected_note) && t.task_approval.rejected_note.length > 0
              ? t.task_approval.rejected_note[t.task_approval.rejected_note.length - 1]?.note
              : (typeof t.task_approval?.rejected_note === 'string' ? t.task_approval.rejected_note : undefined),
            reviewedAt: t.updated_at,
          }
        : undefined,
      proofRequired: Boolean(t.proof_required || (movItemsList.length > 0)),
      attachments,
      comments,
      activityLog,
      lastProgressNotes: t.last_progress_notes || undefined,
      movItems: movItemsList,
      movAssignments: t.mov_assignments || [],
      approvalDueDate: t.approval_due_date ? String(t.approval_due_date) : undefined,
      approvalRequiredUserIds: Array.isArray(t.approval_required_user_ids)
        ? t.approval_required_user_ids.map(String)
        : [],
      rawTask: t,
    };
  }

  /**
   * Fetch all tasks from DMS API
   */
  async fetchTasks(): Promise<Task[]> {
    type TaskListResponse = {
      success?: boolean;
      data?: any[];
      pagination?: { totalPages?: number };
    };

    const firstPage = await this.request<TaskListResponse>('/tasks/list?page=1&pageSize=100');
    const dmsTasks = firstPage.data || [];
    const totalPages = Math.max(1, Number(firstPage.pagination?.totalPages) || 1);

    for (let page = 2; page <= totalPages; page++) {
      const nextPage = await this.request<TaskListResponse>(`/tasks/list?page=${page}&pageSize=100`);
      dmsTasks.push(...(nextPage.data || []));
    }

    return dmsTasks.map((t: any) => this.mapDmsTaskToApp(t));
  }

  /**
   * Fetch a single task by ID from DMS
   */
  async fetchTaskById(id: string | number): Promise<Task | null> {
    try {
      const res = await this.request<{ success?: boolean; data: any }>(`/tasks/${id}`);
      const t = res.data;
      if (!t) return null;
      return this.mapDmsTaskToApp(t);
    } catch {
      return null;
    }
  }

  /**
   * Update task progress and MOV checklist state in ERP-Task backend
   */
  async updateTaskProgress(
    taskId: string | number,
    progress: number,
    notes?: string
  ): Promise<Task> {
    const res = await this.request<{ success?: boolean; data: any }>(`/tasks/${taskId}/progress`, {
      method: 'PATCH',
      body: JSON.stringify({
        progress: Math.max(0, Math.min(100, Math.round(progress))),
        notes: notes || '',
      }),
    });

    const updatedRaw = res.data;
    return this.mapDmsTaskToApp(updatedRaw);
  }

  /**
   * Create a new task in DMS through its API
   */
  async createTask(data: {
    title: string;
    description?: string;
    department: Department | string;
    priority: TaskPriority | string;
    dueDate: string;
    startDate?: string;
    assigneeIds: string[];
    requiresApproval?: boolean;
    checklistTitles?: string[];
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
    source?: string;
    sourceId?: number | string;
    sourceChatId?: string;
    sourceMessageId?: string;
  }): Promise<Task> {
    const assignedUsers = data.assigneeIds.map((id) => parseInt(String(id), 10)).filter((n) => !isNaN(n) && n > 0);
    const dmsPriority = this.mapAppPriorityToDms(data.priority);
    const dmsDept = this.mapAppDeptToDms(data.department);

    // Format due_date and start_date to YYYY-MM-DD
    let dueDateFormatted = data.dueDate;
    if (data.dueDate && data.dueDate.includes('T')) {
      dueDateFormatted = data.dueDate.split('T')[0];
    }
    let startDateFormatted = data.startDate;
    if (data.startDate && data.startDate.includes('T')) {
      startDateFormatted = data.startDate.split('T')[0];
    }

    const movChecklist = data.movChecklist || (data.checklistTitles || []).map((text) => ({
      text,
      checked: false,
      checked_by_id: null,
      checked_at: null,
    }));

    // Parse source_id as valid integer (int4 max 2147483647)
    let parsedSourceId: number | undefined;
    if (data.sourceId != null && !isNaN(Number(data.sourceId)) && Number(data.sourceId) > 0 && Number(data.sourceId) <= 2147483647) {
      parsedSourceId = Number(data.sourceId);
    } else if (data.sourceMessageId) {
      const num = Number(data.sourceMessageId);
      if (!isNaN(num) && num > 0 && num <= 2147483647) {
        parsedSourceId = num;
      }
    } else if (data.sourceChatId) {
      const num = Number(data.sourceChatId);
      if (!isNaN(num) && num > 0 && num <= 2147483647) {
        parsedSourceId = num;
      }
    }

    const payload: any = {
      title: data.title,
      description: data.description || '',
      department: dmsDept,
      priority: dmsPriority,
      source: data.source || 'chattask',
      source_id: parsedSourceId,
      source_chat_id: data.sourceChatId,
      source_message_id: data.sourceMessageId,
      start_date: startDateFormatted || undefined,
      due_date: dueDateFormatted,
      assigned_users: assignedUsers.length > 0 ? assignedUsers : [1],
      assigned_users_meta: data.assignedUsersMeta,
      workflow_type: data.workflowType || (data.requiresApproval ? 'approval_required' : 'standard'),
      task_type: data.taskType || 'one_time',
      project_name: data.projectName || undefined,
      recurrence_rule: data.recurrenceRule || undefined,
      recurrence_next_date: data.recurrenceNextDate || undefined,
      recurrence_end_type: data.recurrenceEndType || undefined,
      recurrence_end_date: data.recurrenceEndDate || undefined,
      recurrence_end_occurrences: data.recurrenceEndOccurrences ? Number(data.recurrenceEndOccurrences) : undefined,
      approval_required: data.workflowType === 'approval_required' || !!data.requiresApproval,
      approval_due_date:
        data.workflowType === 'approval_required' || data.requiresApproval
          ? data.approvalDueDate || undefined
          : undefined,
      approval_required_user_ids: data.approvalRequiredUserIds,
      mov_checklist: movChecklist,
      mov_assignments: data.movAssignments,
      mov_items: data.movChecklist ? data.movChecklist.map((m) => m.text) : (data.checklistTitles || []),
    };

    const res = await this.request<{ success?: boolean; data: any }>('/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const created = res.data;
    const task = await this.fetchTaskById(created.id);
    if (!task) {
      throw new Error('Failed to retrieve created task from DMS');
    }
    this.broadcastMutation('tasks');
    return task;
  }

  /**
   * Add attachment record directly to a task (supports data URLs, S3 URLs, or local preview URLs)
   */
  async addTaskAttachment(
    taskId: string | number,
    attachment: {
      file_name: string;
      file_url: string;
      file_type: string;
      description?: string;
      is_initial?: boolean;
    }
  ): Promise<any> {
    const id = parseInt(String(taskId), 10);
    return this.request(`/tasks/${id}/attachments`, {
      method: 'POST',
      body: JSON.stringify({
        file_name: attachment.file_name,
        file_url: attachment.file_url,
        file_type: attachment.file_type,
        description: attachment.description || attachment.file_name,
        is_initial: Boolean(attachment.is_initial),
      }),
    });
  }

  /**
   * Upload an attachment for a task.
   * If multipart upload (e.g. S3) fails or S3 is unconfigured, automatically falls back
   * to base64 direct attachment storage via /tasks/:id/attachments.
   */
  async uploadTaskAttachment(
    taskId: string | number,
    file: File,
    name?: string,
    isInitial = true
  ): Promise<any> {
    const id = parseInt(String(taskId), 10);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('is_initial', isInitial ? 'true' : 'false');
      if (name) {
        formData.append('description', name);
        formData.append('name', name);
      }
      return await this.request(`/tasks/${id}/attachments/upload`, {
        method: 'POST',
        body: formData,
      });
    } catch (uploadErr) {
      // Fallback: convert file to data URL and persist directly to task attachments
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const dataUrl = reader.result as string;
            const direct = await this.addTaskAttachment(id, {
              file_name: file.name,
              file_url: dataUrl,
              file_type: file.type || 'application/octet-stream',
              description: name || file.name,
              is_initial: isInitial,
            });
            resolve(direct);
          } catch (directErr) {
            reject(directErr);
          }
        };
        reader.onerror = () => reject(uploadErr);
        reader.readAsDataURL(file);
      });
    }
  }

  /**
   * Approve or reject a task in DMS approval workflow
   */
  async approveTask(taskId: string, approve: boolean, note?: string): Promise<Task> {
    const id = parseInt(taskId, 10);
    const reasonText = note || (approve ? 'Approved in Chat' : 'Rejected in Chat');
    await this.request(`/tasks/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({
        approve,
        note: reasonText,
        reason: reasonText,
      }),
    });
    const updated = await this.fetchTaskById(taskId);
    if (!updated) {
      throw new Error(`Failed to retrieve task #${taskId} after approval`);
    }
    this.broadcastMutation('tasks');
    return updated;
  }

  /**
   * Update task status in DMS with centralized state machine transitions
   */
  async updateTaskStatus(
    taskId: string,
    newStatus: TaskStatus,
    reason?: string,
    adminOverride?: boolean
  ): Promise<Task> {
    const id = parseInt(taskId, 10);
    if (isNaN(id)) {
      throw new Error(`Invalid task ID: ${taskId}`);
    }

    const currentTask = await this.fetchTaskById(taskId);
    const oldDmsStatus = currentTask ? this.mapAppStatusToDms(currentTask.status) : 'open';
    const targetDmsStatus = this.mapAppStatusToDms(newStatus);

    if (oldDmsStatus === targetDmsStatus && currentTask) {
      return currentTask;
    }

    // Direct status transition via centralized state machine
    try {
      await this.request(`/tasks/${id}/status-transition`, {
        method: 'POST',
        body: JSON.stringify({
          status: targetDmsStatus,
          force_complete: true,
          reason,
          notes: reason || `Status changed to ${newStatus} via ChatTask`,
          admin_override: adminOverride,
        }),
      });
    } catch (err: any) {
      console.warn(`DMS status update error on task #${taskId}:`, err?.message);
      throw err;
    }

    const updated = await this.fetchTaskById(taskId);
    this.broadcastMutation('tasks');
    return updated || currentTask!;
  }

  /**
   * Add comment to a DMS task
   */
  async addTaskComment(taskId: string, text: string): Promise<TaskComment> {
    const id = parseInt(taskId, 10);
    const res = await this.request<{ success?: boolean; data: any }>(`/tasks/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content: text }),
    });

    const c = res.data;
    this.broadcastMutation('tasks');
    return {
      id: String(c.id),
      userId: String(c.author?.id || '5'),
      text: c.content || text,
      createdAt: c.created_at || new Date().toISOString(),
    };
  }

  // ==========================================
  // CHAT & CONVERSATIONS API
  // ==========================================

  /**
   * Fetch all persistent chat conversations from ERP-Task backend.
   * PostgreSQL is the Single Source of Truth.
   */
  async fetchConversations(userId?: string, noCache: boolean = true): Promise<Chat[] | null> {
    try {
      const activeUid = userId || this.currentUserId;
      let endpoint = activeUid ? `/chat/conversations?userId=${activeUid}` : '/chat/conversations';
      if (noCache) {
        endpoint += `${endpoint.includes('?') ? '&' : '?'}nocache=true&_t=${Date.now()}`;
      }
      const res = await this.request<{ success?: boolean; data: any[] }>(endpoint);
      const convs = res.data || [];
      return convs
        .filter((c: any) => {
          // Channels, announcements, and task-linked chats are always visible
          const isChannelOrTask = c.type === 'channel' || c.type === 'announcement' || Boolean(c.linkedTaskId);
          if (isChannelOrTask) return true;
          // Direct and group chats must have at least one successfully sent message
          return Boolean(c.lastMessage && (c.lastMessage.text || c.lastMessage.type));
        })
        .map((c: any): Chat => {
          let lastMsg = c.lastMessage || undefined;
          if (lastMsg && lastMsg.text && (lastMsg.text.startsWith('e2ee:v1:') || lastMsg.text.includes('🔒 [End-to-End Encrypted Message'))) {
            lastMsg = {
              ...lastMsg,
              text: 'Unavailable message',
            };
          }
          return {
            id: c.id,
            name: c.name,
            type: c.type || 'group',
            avatarBg: c.avatarBg || 'bg-slate-700',
            participantIds: (c.participantIds || []).map(String),
            adminIds: (c.adminIds || []).map(String),
            department: c.department || undefined,
            linkedTaskId: c.linkedTaskId || undefined,
            isPinned: Boolean(c.isPinned),
            description: c.description || undefined,
            lastMessage: lastMsg,
            unreadCounts: c.unreadCounts || {},
          };
        });
    } catch (err: any) {
      console.warn('Failed to fetch conversations:', err?.message);
      return null;
    }
  }

  /**
   * Delete a conversation from ERP-Task backend (PostgreSQL)
   */
  async deleteConversation(chatId: string): Promise<boolean> {
    try {
      await this.request(`/chat/conversations/${chatId}`, {
        method: 'DELETE',
      });
      // Invalidate local in-memory cache
      this.cachedConversations = this.cachedConversations.filter((c) => c.id !== chatId);
      this.lastConversationsHash = '';
      this.broadcastMutation('conversations');
      return true;
    } catch (err: any) {
      console.warn('Failed to delete conversation:', err?.message);
      return false;
    }
  }

  /**
   * Create or update a conversation in ERP-Task backend
   */
  async saveConversation(chat: Partial<Chat>): Promise<Chat> {
    const res = await this.request<{ success?: boolean; data: any }>('/chat/conversations', {
      method: 'POST',
      body: JSON.stringify(chat),
    });
    this.broadcastMutation('conversations');
    return res.data;
  }

  /**
   * Fetch persistent chat messages from ERP-Task backend
   */
  async fetchMessages(
    chatId?: string,
    limit: number = 50,
    userId?: string,
    before?: string
  ): Promise<ChatMessage[]> {
    try {
      const activeUid = userId || this.currentUserId;
      let endpoint = chatId ? `/chat/messages/${chatId}?limit=${limit}` : `/chat/messages?limit=${limit}`;
      if (!chatId && activeUid) {
        endpoint += `&userId=${activeUid}`;
      }
      if (before) {
        endpoint += `${endpoint.includes('?') ? '&' : '?'}before=${encodeURIComponent(before)}`;
      }
      const res = await this.request<{ success?: boolean; data: any[] }>(endpoint);
      const msgs = res.data || [];
      return msgs.map((m: any): ChatMessage => ({
        id: m.id,
        chatId: m.chatId,
        senderId: String(m.senderId),
        text: m.text || '',
        type: m.type || 'text',
        timestamp: m.timestamp || new Date().toISOString(),
        status: m.status || 'sent',
        readAt: m.readAt || undefined,
        readBy: m.readBy || undefined,
        deliveredTo: m.deliveredTo || undefined,
        replyTo: m.replyTo || undefined,
        forwardedFrom: m.forwardedFrom || undefined,
        attachment: m.attachment || undefined,
        voiceDuration: m.voiceDuration ?? undefined,
        taskId: m.taskId ? String(m.taskId) : undefined,
        linkedTaskId: m.linkedTaskId ? String(m.linkedTaskId) : undefined,
        mentions: m.mentions || undefined,
        reactions: m.reactions || [],
        deletedFor: Array.isArray(m.deletedFor) ? m.deletedFor.map(String) : [],
        deletedForEveryone: Boolean(m.deletedForEveryone || m.isDeleted),
        isDeleted: Boolean(m.isDeleted || m.deletedForEveryone),
        deletedAt: m.deletedAt || undefined,
        deletedBy: m.deletedBy ? String(m.deletedBy) : undefined,
        isEdited: Boolean(m.isEdited || m.is_edited),
        editedAt: m.editedAt || undefined,
      }));
    } catch (err: any) {
      console.warn('Failed to fetch messages from DMS:', err?.message);
      return [];
    }
  }

  /**
   * Soft-delete / archive a chat message ("for_me" or "for_everyone") in PostgreSQL
   * UPDATED: Uses Socket.IO first with REST fallback when disconnected
   */
  async deleteChatMessage(
    messageId: string,
    mode: 'for_me' | 'for_everyone',
    userId?: string
  ): Promise<{ success: boolean; mode: 'for_me' | 'for_everyone'; message?: any }> {
    const uid = userId || this.currentUserId;
    if (chatSocket.isConnected()) {
      try {
        return await chatSocket.deleteMessage(messageId, mode, uid);
      } catch (err: any) {
        if (!String(err?.message || '').includes('Socket')) {
          throw err;
        }
      }
    }
    const res = await this.request<{ success?: boolean; data: any }>(
      `/chat/messages/${encodeURIComponent(messageId)}/delete`,
      {
        method: 'POST',
        body: JSON.stringify({
          mode,
          userId: uid,
        }),
      }
    );
    return res.data || { success: true, mode };
  }

  // ADDED: Edit message via Socket.IO with REST fallback
  async editChatMessage(messageId: string, text: string, userId?: string): Promise<ChatMessage> {
    const uid = userId || this.currentUserId;
    if (chatSocket.isConnected()) {
      try {
        return await chatSocket.editMessage(messageId, text, uid);
      } catch (err: any) {
        if (!String(err?.message || '').includes('Socket')) {
          throw err;
        }
      }
    }
    const res = await this.request<{ success?: boolean; data: any }>(
      `/chat/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ text, userId: uid }),
      }
    );
    return res.data;
  }

  // ADDED: Update user profile picture
  async updateProfileAvatar(
    avatarUrl: string | null,
    userId?: string,
  ): Promise<{ userId: string; avatarUrl: string | null; updatedAt: string }> {
    const res = await this.request<{ success?: boolean; data: any }>('/chat/profile/avatar', {
      method: 'POST',
      body: JSON.stringify({
        avatarUrl,
        userId: userId || this.currentUserId,
      }),
    });
    return res.data;
  }

  // ADDED: Group member management API helpers
  async addGroupMembers(chatId: string, userIds: string[]): Promise<Chat> {
    const res = await this.request<{ success?: boolean; data: any }>(
      `/chat/conversations/${encodeURIComponent(chatId)}/members`,
      {
        method: 'POST',
        body: JSON.stringify({ userIds }),
      }
    );
    return res.data;
  }

  async removeGroupMember(chatId: string, memberId: string): Promise<Chat> {
    const res = await this.request<{ success?: boolean; data: any }>(
      `/chat/conversations/${encodeURIComponent(chatId)}/members/${encodeURIComponent(memberId)}`,
      {
        method: 'DELETE',
      }
    );
    return res.data;
  }

  /**
   * Persist a new chat message to ERP-Task database
   * UPDATED: Sends via Socket.IO primary transport instead of REST API, with REST fallback only if socket is offline
   */
  async sendChatMessage(msg: Partial<ChatMessage>): Promise<ChatMessage> {
    const payload = {
      ...msg,
      status: msg.status || 'sent',
    };

    let m: any;
    if (chatSocket.isConnected()) {
      try {
        m = await chatSocket.sendMessage(payload);
      } catch (err: any) {
        console.warn('Socket send_message fallback to REST:', err?.message);
      }
    }

    if (!m) {
      const res = await this.request<{ success?: boolean; data: any }>('/chat/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      m = res.data;
    }

    return {
      id: m.id,
      chatId: m.chatId,
      senderId: String(m.senderId),
      text: m.text || '',
      type: m.type || 'text',
      timestamp: m.timestamp,
      status: m.status || 'sent',
      readAt: m.readAt || undefined,
      readBy: m.readBy || undefined,
      deliveredTo: m.deliveredTo || undefined,
      replyTo: m.replyTo,
      forwardedFrom: m.forwardedFrom || undefined,
      attachment: m.attachment,
      voiceDuration: m.voiceDuration,
      taskId: m.taskId,
      linkedTaskId: m.linkedTaskId,
      mentions: m.mentions,
      reactions: m.reactions || [],
    };
  }

  async linkMessageToTask(messageId: string, taskId: string): Promise<void> {
    await this.request(`/chat/messages/${messageId}/task-link`, {
      method: 'PATCH',
      body: JSON.stringify({ taskId }),
    });
  }

  /**
   * React to a message in ERP-Task database
   */
  async reactToChatMessage(messageId: string, emoji: string): Promise<ChatMessage> {
    const res = await this.request<{ success?: boolean; data: any }>(`/chat/messages/${messageId}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
    return res.data;
  }

  /**
   * Mark a message as read in ERP-Task database
   */
  async markChatMessageRead(messageId: string): Promise<ChatMessage | null> {
    const res = await this.request<{ success?: boolean; data: any }>(`/chat/messages/${messageId}/read`, {
      method: 'PATCH',
    });
    return res.data;
  }

  /**
   * Mark an entire conversation as read by the specified user
   * Resets unread counter in task_db and marks messages as read
   */
  async markConversationRead(conversationId: string, userId?: string): Promise<{ success: boolean; readCount?: number }> {
    try {
      const activeUid = userId || this.currentUserId;
      // Real-time via Socket.IO (0 HTTP requests)
      if (chatSocket.isConnected()) {
        chatSocket.markConversationRead(conversationId, activeUid);
        return { success: true };
      }
      // Fallback REST only when socket is disconnected
      const res = await this.request<{ success: boolean; readCount?: number }>(
        `/chat/conversations/${conversationId}/read`,
        {
          method: 'POST',
          body: JSON.stringify({ userId: activeUid }),
        }
      );
      return res;
    } catch (err: any) {
      console.warn('Failed to mark conversation read:', err?.message);
      return { success: false };
    }
  }

  /**
   * Mark conversation messages as delivered to the specified user
   */
  async markConversationDelivered(conversationId: string, userId?: string): Promise<{ success: boolean; deliveredCount?: number }> {
    try {
      const activeUid = userId || this.currentUserId;
      // Real-time via Socket.IO (0 HTTP requests)
      if (chatSocket.isConnected()) {
        chatSocket.markConversationDelivered(conversationId, activeUid);
        return { success: true };
      }
      // Fallback REST only when socket is disconnected
      const res = await this.request<{ success: boolean; deliveredCount?: number }>(
        `/chat/conversations/${conversationId}/delivered`,
        {
          method: 'POST',
          body: JSON.stringify({ userId: activeUid }),
        }
      );
      return res;
    } catch (err: any) {
      console.warn('Failed to mark conversation delivered:', err?.message);
      return { success: false };
    }
  }

  // ==========================================
  // NOTIFICATIONS API (PERSISTED IN task_db)
  // ==========================================

  /**
   * Fetch notifications for a user from task_db
   */
  async fetchNotifications(userId?: string): Promise<AppNotification[]> {
    try {
      const endpoint = userId ? `/chat/notifications?userId=${userId}` : '/chat/notifications';
      const res = await this.request<{ success?: boolean; data: any[] }>(endpoint);
      const notifs = res.data || [];
      return notifs.map((n: any): AppNotification => ({
        id: String(n.id),
        recipientId: String(n.recipientId || userId || '5'),
        senderId: String(n.senderId || 'system'),
        type: n.type || 'mention',
        title: n.title || 'Notification',
        body: n.body || '',
        timestamp: n.timestamp || new Date().toISOString(),
        read: Boolean(n.read),
        chatId: n.chatId || undefined,
        messageId: n.messageId || undefined,
        taskId: n.taskId ? String(n.taskId) : undefined,
      }));
    } catch (err: any) {
      console.warn('Failed to fetch notifications from task_db:', err?.message);
      return [];
    }
  }

  /**
   * Create and persist a notification in task_db
   */
  async createNotification(notif: Partial<AppNotification>): Promise<AppNotification> {
    const res = await this.request<{ success?: boolean; data: any }>('/chat/notifications', {
      method: 'POST',
      body: JSON.stringify(notif),
    });
    this.broadcastMutation('notifications');
    const n = res.data;
    return {
      id: String(n.id),
      recipientId: String(n.recipientId),
      senderId: String(n.senderId),
      type: n.type,
      title: n.title,
      body: n.body,
      timestamp: n.timestamp,
      read: Boolean(n.read),
      chatId: n.chatId,
      messageId: n.messageId,
      taskId: n.taskId,
    };
  }

  /**
   * Mark a notification as read in task_db
   */
  async markNotificationRead(notificationId: string): Promise<void> {
    try {
      await this.request(`/chat/notifications/${notificationId}/read`, {
        method: 'PATCH',
      });
      this.broadcastMutation('notifications');
    } catch (err: any) {
      console.warn('Failed to mark notification read in task_db:', err?.message);
    }
  }

  /**
   * Mark all notifications as read for a user in task_db
   */
  async markAllNotificationsRead(userId?: string): Promise<void> {
    try {
      await this.request('/chat/notifications/mark-all-read', {
        method: 'POST',
        body: JSON.stringify({ userId: userId || '5' }),
      });
      this.broadcastMutation('notifications');
    } catch (err: any) {
      console.warn('Failed to mark all notifications read in task_db:', err?.message);
    }
  }
}

export const dmsApi = new DmsApiService();
