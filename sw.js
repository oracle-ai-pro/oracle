
/* Core Node PWA Service Worker v2.6.3
   Cache + Calendar Notifications
*/

const CACHE = 'core-node-pwa-v26-3';

const PRECACHE = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

const reminderTimers = new Map();
const reminderMeta = new Map();

/* ========== INSTALL ========== */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);

      // Each resource is cached independently.
      // A missing optional file will not break installation.
      await Promise.all(
        PRECACHE.map(async (url) => {
          try {
            await cache.add(
              new Request(url, { cache: 'reload' })
            );
          } catch (error) {
            console.warn('[Core Node] Cache skipped:', url);
          }
        })
      );

      await self.skipWaiting();
    })()
  );
});

/* ========== ACTIVATE ========== */

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();

      await Promise.all(
        keys
          .filter(
            (key) =>
              key.startsWith('core-node-pwa-') &&
              key !== CACHE
          )
          .map((key) => caches.delete(key))
      );

      await self.clients.claim();
    })()
  );
});

/* ========== FETCH ========== */

function isNavigate(req) {
  return (
    req.mode === 'navigate' ||
    (
      req.method === 'GET' &&
      req.headers.get('accept')?.includes('text/html')
    )
  );
}

function isStaticAsset(path) {
  return (
    /\.(css|js|svg|webmanifest|woff2?|png|jpg|jpeg|webp)$/i.test(path) ||
    /\/manifest\.json$/i.test(path)
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;

  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (url.origin !== self.location.origin) return;

  // Navigation: network first, cache fallback.
  if (
    isNavigate(req) ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('/')
  ) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(req);

          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(req, response.clone());
          }

          return response;
        } catch (error) {
          return (
            await caches.match(req) ||
            await caches.match('./index.html') ||
            Response.error()
          );
        }
      })()
    );

    return;
  }

  // Static resources: cache first, then network.
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req);

        const networkUpdate = fetch(req)
          .then(async (response) => {
            if (response && response.ok) {
              await cache.put(req, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkUpdate.then(() => undefined));
          return cached;
        }

        return (await networkUpdate) || Response.error();
      })()
    );
  }
});

/* ========== CALENDAR / REMINDERS ========== */

function clearReminderTimer(id) {
  const timer = reminderTimers.get(id);

  if (timer != null) {
    clearTimeout(timer);
    reminderTimers.delete(id);
  }

  reminderMeta.delete(id);
}

function clearAllReminderTimers() {
  reminderTimers.forEach((timer) => clearTimeout(timer));

  reminderTimers.clear();
  reminderMeta.clear();
}

/* Schedule reminder */

function scheduleReminder(payload) {
  if (!payload || !payload.id) return;

  const id = String(payload.id);

  clearReminderTimer(id);

  const fireAt = Number(payload.fireAt) || 0;
  const delay = fireAt - Date.now();

  if (!fireAt || delay < -60000) return;

  const meta = {
    id,
    title: payload.title || 'Напоминание Core Node',
    body: payload.body || payload.title || 'Событие из календаря',
    eventAt: payload.eventAt || fireAt,
    tag: payload.tag || ('cn-reminder-' + id)
  };

  reminderMeta.set(id, meta);

  const MAX = 24 * 60 * 60 * 1000;

  if (delay > MAX) {
    const handle = setTimeout(() => {
      reminderTimers.delete(id);
      scheduleReminder(payload);
    }, MAX);

    reminderTimers.set(id, handle);
    return;
  }

  const handle = setTimeout(() => {
    reminderTimers.delete(id);
    showReminderNotification(meta);
  }, Math.max(0, delay));

  reminderTimers.set(id, handle);
}

/* Show reminder notification */

function showReminderNotification(meta) {
  const title = meta.title || 'Планы и календарь';

  const when = meta.eventAt
    ? new Date(meta.eventAt)
    : null;

  const timeStr = when
    ? when.toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      })
    : '';

  const body =
    meta.body ||
    (timeStr ? 'Событие: ' + timeStr : 'Напоминание Core Node');

  const opts = {
    body,
    icon: './icon.svg',
    badge: './icon.svg',
    tag: meta.tag || ('cn-reminder-' + meta.id),
    renotify: true,
    requireInteraction: false,

    data: {
      type: 'calendar-reminder',
      reminderId: meta.id,
      eventAt: meta.eventAt || null,
      url:
        './index.html?screen=calendar&reminder=' +
        encodeURIComponent(meta.id)
    },

    actions: [
      { action: 'open', title: 'Открыть календарь' },
      { action: 'dismiss', title: 'Скрыть' }
    ],

    vibrate: [120, 60, 120]
  };

  return self.registration
    .showNotification(title, opts)
    .catch(() => {});
}

/* Sync reminders */

function syncReminders(list) {
  const nextIds = new Set();

  (list || []).forEach((item) => {
    if (!item || !item.id) return;

    nextIds.add(String(item.id));
    scheduleReminder(item);
  });

  [...reminderTimers.keys()].forEach((id) => {
    if (!nextIds.has(id)) {
      clearReminderTimer(id);
    }
  });
}

/* ========== MESSAGES ========== */

self.addEventListener('message', (event) => {
  const data = event.data;

  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (data.type === 'SCHEDULE_REMINDER') {
    scheduleReminder(data.reminder || data);
    return;
  }

  if (data.type === 'CANCEL_REMINDER') {
    clearReminderTimer(String(data.id || ''));
    return;
  }

  if (data.type === 'SYNC_REMINDERS') {
    syncReminders(data.reminders || []);
    return;
  }

  if (data.type === 'CLEAR_REMINDERS') {
    clearAllReminderTimers();
    return;
  }

  if (data.type === 'SHOW_NOTIFICATION') {
    const title = data.title || 'Core Node';

    const opts = Object.assign(
      {
        icon: './icon.svg',
        badge: './icon.svg',
        data: data.data || { url: './index.html' }
      },
      data.options || {}
    );

    if (data.body) opts.body = data.body;

    event.waitUntil(
      self.registration
        .showNotification(title, opts)
        .catch(() => {})
    );
  }
});

/* ========== NOTIFICATION CLICK ========== */

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const data = event.notification.data || {};

  const targetUrl = new URL(
    data.url || './index.html?screen=calendar',
    self.registration.scope
  ).href;

  event.waitUntil(
    clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    }).then(async (list) => {
      for (const client of list) {
        if (
          client.url.startsWith(self.registration.scope) ||
          client.url.includes('index.html')
        ) {
          client.postMessage({
            type: 'NOTIFICATION_CLICK',
            reminderId: data.reminderId || null,
            open: 'calendar'
          });

          return client.focus();
        }
      }

      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('notificationclose', () => {
  // No operation.
});

/* ========== PUSH ========== */

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Core Node',
    body: 'Уведомление',
    data: { url: './index.html' }
  };

  try {
    if (event.data) {
      payload = Object.assign(payload, event.data.json());
    }
  } catch (error) {
    try {
      payload.body = event.data
        ? event.data.text()
        : payload.body;
    } catch (error2) {}
  }

  event.waitUntil(
    self.registration
      .showNotification(payload.title, {
        body: payload.body,
        icon: './icon.svg',
        badge: './icon.svg',
        data: payload.data || { url: './index.html' },
        vibrate: [100, 50, 100]
      })
      .catch(() => {})
  );
});
