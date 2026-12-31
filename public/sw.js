/* twin's service worker, and the only reason it exists: a match landing while the
   page is closed. The push it receives carries no payload, so nothing about anyone
   travels through a push service; the worker asks the app what happened and shows
   that instead. */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** The token this browser holds, written by the page when it subscribed. */
function heldToken() {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('twin', 1);
      open.onerror = () => resolve('');
      open.onblocked = () => resolve('');
      open.onsuccess = () => {
        const db = open.result;
        try {
          const req = db.transaction('identity', 'readonly').objectStore('identity').get('push-token');
          req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : '');
          req.onerror = () => resolve('');
        } catch {
          resolve('');
        }
      };
    } catch {
      resolve('');
    }
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // A tab that is open and in front already says it; do not say it twice.
      const showing = windows.some((client) => client.visibilityState === 'visible');

      let body = 'someone pasted the same code.';
      const token = await heldToken();
      if (token) {
        try {
          const res = await fetch('/api/status?token=' + encodeURIComponent(token), { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            const names = ((data && data.others) || []).map((o) => o.name).filter(Boolean);
            if (names.length === 1) body = names[0] + ' pasted the same code.';
            else if (names.length > 1) body = names.slice(0, 2).join(' and ') + ' pasted the same code.';
          }
        } catch {
          // The plain line above is still true.
        }
      }

      if (showing) return;
      await self.registration.showNotification('your twin is here', {
        body,
        tag: 'twin-match',
        data: { url: '/room' },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => client.url.indexOf('/room') >= 0) || windows[0];
      if (open) {
        await open.focus();
        if (open.navigate) await open.navigate('/room');
        return;
      }
      await self.clients.openWindow('/room');
    })(),
  );
});
