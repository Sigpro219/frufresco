// Service Worker PWA para notificaciones operativas (Recogida + Torre Andon 583)
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Alerta operativa FruFresco',
    body: 'Revisa el tablero de operaciones.',
    dispatchId: '',
    url: '/ops',
    tag: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const targetUrl = payload.dispatchId
    ? `/ops/recogida?dispatch=${encodeURIComponent(payload.dispatchId)}`
    : payload.url || '/ops';

  const notifTag =
    payload.tag ||
    (payload.dispatchId ? `pickup-dispatch-${payload.dispatchId}` : 'ops-andon-alert');

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/logosimbolo.png',
      badge: '/logosimbolo.png',
      tag: notifTag,
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 150, 300, 150, 300],
      data: { url: targetUrl, dispatchId: payload.dispatchId || null },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/ops';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
