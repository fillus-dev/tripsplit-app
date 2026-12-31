// Opens the notifications, which the relay cannot read, and shows the page without a connection.
importScripts('/core.js');
const SHELL = 'shell-2', KEEP = [SHELL, 'reader-1'], FILES = ['/', '/style.css', '/core.js', '/receipt.js', '/scan.js', '/app.js', '/icon.svg', '/fonts/anuphan-latin-700-normal.woff2', '/fonts/anuphan-thai-700-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/reader/')) return e.respondWith(caches.match(e.request, { ignoreVary: true }).then(kept => kept || fetch(e.request)));   // checked and kept by scan.js
  // The newest one, and the kept one without a connection.
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => await caches.match(e.request) || (e.request.mode === 'navigate' ? caches.match('/') : undefined) || Response.error()));
});
self.addEventListener('push', e => e.waitUntil((async () => {
  let title = 'FillSplit', body = 'FillSplit', room;
  try {
    const d = e.data.json();
    await Core.speak();
    body = Core.t('Something new in the group');
    room = await Core.store.room(d.r);
    if (room) {
      const note = await Core.openJSON(await Core.keys(room.secret), 'note', d.m);
      title = note.group; body = Core.noteText(note, room.me);
    }
  } catch { /* the plain text above */ }
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('news');
  await self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/badge.png', data: room?.id });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const to = e.notification.data ? `/#/g/${e.notification.data}` : '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async all => {
    if (!all.length) return self.clients.openWindow(to);
    await all[0].focus();
    all[0].postMessage({ go: to });
  }));
});
