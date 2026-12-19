/**
 * ChatTask Progressive Web App — Service Worker & Notification Manager
 */

export interface PwaNavigationEvent {
  chatId?: string | null;
  taskId?: string | null;
  tab?: 'chats' | 'tasks' | 'notifications' | 'profile';
}

export interface SystemNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  renotify?: boolean;
  badge?: string;
  data?: any;
  actions?: Array<{ action: string; title: string }>;
  chatId?: string | number | null;
  taskId?: string | number | null;
  tab?: 'chats' | 'tasks' | 'notifications' | 'profile';
}

export interface PwaPushEvent {
  chatId?: string | null;
  messageId?: string | null;
  title?: string;
  body?: string;
  badgeCount?: number;
}

type NavigationCallback = (nav: PwaNavigationEvent) => void;
type UpdateCallback = (registration: ServiceWorkerRegistration) => void;
type PushCallback = (push: PwaPushEvent) => void;

let navigationListeners: NavigationCallback[] = [];
let updateListeners: UpdateCallback[] = [];
let pushListeners: PushCallback[] = [];
let swRegistration: ServiceWorkerRegistration | null = null;
let updateCheckTimer: ReturnType<typeof setInterval> | null = null;
const watchedInstallingWorkers = new WeakSet<ServiceWorker>();

function notifyUpdateAvailable(registration: ServiceWorkerRegistration) {
  updateListeners.forEach((fn) => fn(registration));
}

function watchInstallingWorker(
  registration: ServiceWorkerRegistration,
  installingWorker: ServiceWorker
) {
  if (watchedInstallingWorkers.has(installingWorker)) return;
  watchedInstallingWorkers.add(installingWorker);
  installingWorker.addEventListener('statechange', () => {
    if (installingWorker.state === 'installed') {
      if (navigator.serviceWorker.controller) {
        console.log('[ChatTask PWA] New version ready for activation');
        notifyUpdateAvailable(registration);
      } else {
        console.log('[ChatTask PWA] Content is cached for offline use');
      }
    }
  });
}

/**
 * Register Service Worker in production / supported environments
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    swRegistration = registration;

    const watchCurrentInstall = () => {
      const installingWorker = registration.installing;
      if (installingWorker) watchInstallingWorker(registration, installingWorker);
    };

    registration.addEventListener('updatefound', () => {
      watchCurrentInstall();
    });
    watchCurrentInstall();

    // Already waiting from a previous visit / background update
    if (registration.waiting && navigator.serviceWorker.controller) {
      notifyUpdateAvailable(registration);
    }

    // Periodic update checks (PWA stays open a long time on phones)
    if (updateCheckTimer) clearInterval(updateCheckTimer);
    updateCheckTimer = setInterval(() => {
      registration.update().catch(() => {});
    }, 5 * 60 * 1000);

    // Check once shortly after load as well
    setTimeout(() => {
      registration.update().catch(() => {});
    }, 15_000);

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (!event.data) return;

      if (event.data.type === 'NAVIGATE_TO') {
        const navEvent: PwaNavigationEvent = {
          chatId: event.data.chatId,
          taskId: event.data.taskId,
          tab: event.data.tab,
        };
        navigationListeners.forEach((fn) => fn(navEvent));
      }

      if (event.data.type === 'PUSH_MESSAGE') {
        const pushEvent: PwaPushEvent = {
          chatId: event.data.chatId,
          messageId: event.data.messageId,
          title: event.data.title,
          body: event.data.body,
          badgeCount: event.data.badgeCount,
        };
        pushListeners.forEach((fn) => fn(pushEvent));
      }
    });

    return registration;
  } catch (err) {
    console.warn('[ChatTask PWA] Service Worker registration failed:', err);
    return null;
  }
}

/**
 * Listen for navigation triggers from notification clicks
 */
export function onPwaNavigate(callback: NavigationCallback): () => void {
  navigationListeners.push(callback);
  return () => {
    navigationListeners = navigationListeners.filter((fn) => fn !== callback);
  };
}

/** Listen for background push payloads so an open client can sync chat data. */
export function onPwaPushMessage(callback: PushCallback): () => void {
  pushListeners.push(callback);
  return () => {
    pushListeners = pushListeners.filter((fn) => fn !== callback);
  };
}

/**
 * Listen for new service worker version waiting to activate
 */
export function onPwaUpdateAvailable(callback: UpdateCallback): () => void {
  updateListeners.push(callback);
  // Late subscribers: if an update is already waiting, notify immediately
  if (swRegistration?.waiting && navigator.serviceWorker.controller) {
    try {
      callback(swRegistration);
    } catch {
      // ignore
    }
  }
  return () => {
    updateListeners = updateListeners.filter((fn) => fn !== callback);
  };
}

/**
 * Activate the waiting service worker, then reload once it controls the page.
 * Always falls back to a hard reload so the Update button never no-ops.
 */
export async function activateWaitingServiceWorker(): Promise<void> {
  if (typeof window === 'undefined') return;

  let reg = swRegistration;
  if (!reg && 'serviceWorker' in navigator) {
    try {
      reg = await navigator.serviceWorker.getRegistration();
      if (reg) swRegistration = reg;
    } catch {
      // ignore
    }
  }

  const waiting = reg?.waiting || reg?.installing || null;

  // Prefer waiting for the new worker to take control, then reload once
  const reloadOnce = (() => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      window.location.reload();
    };
  })();

  if (waiting) {
    const onControllerChange = () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      reloadOnce();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    waiting.postMessage({ type: 'SKIP_WAITING' });
    // Safety: if controllerchange never fires (already controlling / stuck), still reload
    window.setTimeout(reloadOnce, 1500);
    return;
  }

  // No waiting worker (e.g. already activated via older SW) — hard refresh assets
  try {
    await reg?.update();
  } catch {
    // ignore
  }
  reloadOnce();
}

/**
 * Check if Web Notifications are supported in the current environment
 */
export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/**
 * Get current notification permission state
 */
export function getNotificationPermission(): NotificationPermission {
  if (!isNotificationSupported()) return 'denied';
  return Notification.permission;
}

/**
 * Request system notification permission from user
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!isNotificationSupported()) return 'denied';

  try {
    const permission = await Notification.requestPermission();
    return permission;
  } catch (err) {
    console.warn('[ChatTask] Notification permission request error:', err);
    return 'denied';
  }
}

/**
 * Get current Service Worker registration instance
 */
export function getServiceWorkerRegistration(): ServiceWorkerRegistration | null {
  return swRegistration;
}

/**
 * Show a local system notification (used when the user is minimized or backgrounded)
 */
export async function showSystemNotification(
  title: string,
  options?: SystemNotificationOptions
): Promise<void> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return;
  }

  const notifData = {
    chatId: options?.chatId != null ? String(options.chatId) : null,
    taskId: options?.taskId != null ? String(options.taskId) : null,
    tab: options?.tab || 'chats',
    timestamp: Date.now(),
    ...(options?.data || {}),
  };

  const notifOptions: any = {
    icon: '/icons/mtjf-logo-192.png',
    badge: '/icons/mtjf-logo-192.png',
    vibrate: [100, 50, 100],
    ...options,
    data: notifData,
  };

  let reg = swRegistration;
  if (!reg && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      reg = await navigator.serviceWorker.ready;
      swRegistration = reg;
    } catch {
      // ignore
    }
  }

  if (reg && 'showNotification' in reg) {
    try {
      await reg.showNotification(title, notifOptions);
      return;
    } catch (swErr) {
      console.warn('[ChatTask] Service Worker showNotification failed, trying window Notification:', swErr);
    }
  }

  try {
    const n = new Notification(title, notifOptions);
    n.onclick = () => {
      window.focus();
      if (options?.chatId != null || options?.taskId != null || options?.tab) {
        navigationListeners.forEach((fn) =>
          fn({
            chatId: options.chatId != null ? String(options.chatId) : null,
            taskId: options.taskId != null ? String(options.taskId) : null,
            tab: options.tab,
          })
        );
      }
      n.close();
    };
  } catch (err) {
    console.warn('[ChatTask] Failed to display notification:', err);
  }
}
