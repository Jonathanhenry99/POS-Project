// Notifikasi aplikasi untuk owner (dimuat ke service worker lewat workbox importScripts).
// Isi notifikasi dikirim server; menekan notifikasi membuka halaman yang dituju (mis. bagian persetujuan opname).
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Mourden POS';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icon-192.png',
      tag: data.tag || undefined,
      renotify: !!data.tag,
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const app = windows.find((c) => new URL(c.url).origin === self.location.origin);
      if (app) {
        // Aplikasi sudah terbuka: pindah halaman di dalam aplikasi (tanpa memuat ulang) lalu tampilkan.
        app.postMessage({ type: 'mourden:open', url });
        try {
          await app.focus();
        } catch {
          /* sebagian browser hanya mengizinkan fokus dari klik; abaikan */
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
