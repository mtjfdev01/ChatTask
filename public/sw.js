/**
 * ChatTask Progressive Web App (PWA) Service Worker
 * Version: 1.3.2
 * 
 * SECURITY MANDATE:
 * - NEVER cache authenticated API responses, tokens, or private payloads.
 * - Cache ONLY static app shell assets (HTML, CSS, JS, Fonts, Icons) and offline fallback.
 */

const BUILD_VERSION = '__CHAT_TASK_BUILD_VERSION__';
const CACHE_VERSION = `chattask-v1.3.2-${BUILD_VERSION}`;
const STATIC_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const BRAND_ICON = '/icons/mtjf-logo-192.png';

// Core static assets required for the app shell and offline experience
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/offline.html',
  '/favicon.png',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-192-maskable.png',
  '/icons/icon-512-maskable.png',
  '/icons/mtjf-logo.webp',
  '/icons/mtjf-logo.png',
  BRAND_ICON,
];

// Patterns that MUST NEVER be cached under any circumstances
const SENSITIVE_URL_PATTERNS = [
  /\/api\//i,
  /\/dms-api\//i,
  /\/socket\.io\//i,
  /\/auth\//i,
  /\/messages\//i,
  /\/keys\//i,
  /\/encryption\//i,
  /\/tasks\/proof\//i
];

/* ==========================================================================
   1. INSTALL EVENT — Precache Application Shell
   ========================================================================== */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      // Precache assets with individual error catch so one failure doesn't abort install
      return Promise.allSettled(
        PRECACHE_ASSETS.map((asset) =>
          cache.add(asset).catch((err) => {
            console.warn(`[ChatTask SW] Failed to precache ${asset}:`, err);
          })
        )
      );
    })
    // Do NOT skipWaiting here — wait for the in-app "Update" button so
    // registration.waiting exists and the user-controlled reload can finish.
  );
});

/* ==========================================================================
   2. ACTIVATE EVENT — Clean Up Obsolete Caches
   ========================================================================== */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== STATIC_CACHE && cacheName !== RUNTIME_CACHE) {
            console.log(`[ChatTask SW] Purging obsolete cache: ${cacheName}`);
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => {
      // Take control of all open pages immediately
      return self.clients.claim();
    })
  );
});

/* ==========================================================================
   3. FETCH EVENT — Security-First Routing
   ========================================================================== */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // 1. Non-GET requests (POST, PUT, DELETE, PATCH): ALWAYS Network Only
  if (req.method !== 'GET') {
    return;
  }

  // 2. Sensitive APIs, Authentication, and Sockets: STRICTLY Network Only
  const isSensitive = SENSITIVE_URL_PATTERNS.some((pattern) => pattern.test(url.pathname));
  if (isSensitive) {
    return;
  }

  // 3. Navigation — cache-first shell so reopen is instant; refresh shell in background
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cachedPage =
          (await caches.match(req)) ||
          (await caches.match('/index.html'));

        const networkPromise = fetch(req)
          .then((networkRes) => {
            if (networkRes && networkRes.status === 200) {
              const requestResponse = networkRes.clone();
              const shellResponse = networkRes.clone();
              caches.open(STATIC_CACHE)
                .then((cache) =>
                  Promise.all([
                    cache.put(req, requestResponse),
                    cache.put('/index.html', shellResponse),
                  ])
                )
                .catch((err) => {
                  console.warn('[ChatTask SW] Failed to cache navigation response:', err);
                });
            }
            return networkRes;
          })
          .catch(async () => {
            if (cachedPage) return cachedPage;
            const offlineFallback = await caches.match('/offline.html');
            if (offlineFallback) return offlineFallback;
            return new Response('Offline - No connection available', {
              status: 503,
              headers: { 'Content-Type': 'text/plain' },
            });
          });

        // Prefer cached shell for fast open; fall back to network
        return cachedPage || networkPromise;
      })()
    );
    return;
  }

  // 4. Static Assets (Scripts, Styles, Images, Fonts) — Stale-While-Revalidate
  const isStaticAsset =
    url.origin === self.location.origin &&
    (/\.(js|css|png|jpg|jpeg|svg|webp|ico|woff|woff2|ttf|eot)$/i.test(url.pathname) ||
     url.pathname.startsWith('/assets/') ||
     url.pathname.startsWith('/icons/'));

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cachedRes) => {
        const fetchPromise = fetch(req).then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const resClone = networkRes.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(req, resClone);
            });
          }
          return networkRes;
        }).catch(() => cachedRes || new Response('Resource unavailable while offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        }));

        // Return cached resource immediately if available, otherwise wait for network
        return cachedRes || fetchPromise;
      })
    );
    return;
  }

  // 5. Default fallback for other GET requests: Network with Cache Fallback
  event.respondWith(
    fetch(req).catch(async () => {
      const cachedResponse = await caches.match(req);
      return cachedResponse || new Response('Resource unavailable while offline', {
        status: 503,
        headers: { 'Content-Type': 'text/plain' },
      });
    })
  );
});

/* ==========================================================================
   4. PUSH EVENT — Web Push Notifications Handler
   ========================================================================== */
self.addEventListener('push', (event) => {
  if (!event.data) return;

  try {
    let payload = {};
    try {
      payload = event.data.json();
    } catch {
      payload = { title: 'ChatTask', body: event.data.text() };
    }

    const title = payload.title || 'ChatTask';
    const messageId = payload.messageId || null;
    // One notification per message (never collapse an entire chat into a single tile)
    const tag =
      payload.tag ||
      (messageId && payload.chatId
        ? `chat-${payload.chatId}-msg-${messageId}`
        : `chattask-notif-${Date.now()}`);
    const options = {
      body: payload.body || 'New update in ChatTask',
      icon: payload.icon || BRAND_ICON,
      badge: payload.badge || BRAND_ICON,
      vibrate: [100, 50, 100],
      tag,
      renotify: true,
      requireInteraction: Boolean(payload.requireInteraction),
      data: {
        url: payload.url || '/',
        chatId: payload.chatId || null,
        messageId,
        taskId: payload.taskId || null,
        tab: payload.tab || 'chats',
        timestamp: Date.now()
      },
      // Only an explicit Open action — swipe/clear must not look like a click-with-dismiss
      actions: [{ action: 'open', title: 'Open' }],
    };

    event.waitUntil(
      (async () => {
        // Update installed-PWA home screen badge when the OS supports it
        if (
          typeof payload.badgeCount === 'number' &&
          self.registration &&
          typeof self.registration.setAppBadge === 'function'
        ) {
          try {
            await self.registration.setAppBadge(payload.badgeCount);
          } catch (_) {}
        }

        // Wake any open (possibly backgrounded) clients so chat list/messages catch up
        // (sync only — must NOT mark chats read)
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clients) {
          client.postMessage({
            type: 'PUSH_MESSAGE',
            chatId: payload.chatId || null,
            messageId,
            title,
            body: options.body,
            badgeCount: payload.badgeCount,
          });
        }

        await self.registration.showNotification(title, options);
      })()
    );
  } catch (err) {
    console.error('[ChatTask SW] Error handling push event:', err);
  }
});

/* ==========================================================================
   5. NOTIFICATION CLICK / CLOSE
   Swipe-away / Clear in the shade must NOT open the chat or clear unread.
   Only an intentional tap/Open navigates into the app.
   ========================================================================== */
self.addEventListener('notificationclick', (event) => {
  const action = event.action || '';
  // Ignore anything that isn't an explicit open / default body tap
  if (action && action !== 'open') {
    event.notification.close();
    return;
  }

  event.notification.close();

  const notifData = event.notification.data || {};
  let targetUrl = notifData.url || '/';

  // Build target deep-link query if specific chat or task is targeted
  if (notifData.chatId) {
    targetUrl = `/?tab=chats&chatId=${encodeURIComponent(notifData.chatId)}`;
  } else if (notifData.taskId) {
    targetUrl = `/?tab=tasks&taskId=${encodeURIComponent(notifData.taskId)}`;
  } else if (notifData.tab) {
    targetUrl = `/?tab=${encodeURIComponent(notifData.tab)}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'NAVIGATE_TO',
            chatId: notifData.chatId,
            taskId: notifData.taskId,
            tab: notifData.tab,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Clearing / swiping away a notification — leave in-app unread untouched
self.addEventListener('notificationclose', () => {
  // Intentionally no-op: do not post NAVIGATE_TO or mark-read messages.
});

/* ==========================================================================
   6. CLIENT MESSAGE LISTENER (Skip Waiting & Foreground Notifications)
   ========================================================================== */
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  // Allow web client to dispatch a background system notification via SW
  if (event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options } = event.data;
    if (self.registration && self.registration.showNotification) {
      self.registration.showNotification(title || 'ChatTask', {
        icon: BRAND_ICON,
        badge: BRAND_ICON,
        ...options
      });
    }
  }
});
