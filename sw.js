// Lưu sẵn app trên máy để mở được cả khi mạng yếu. Luôn ưu tiên bản mới khi có mạng.
const CACHE = 'antam-multicam-v2';
const FILES = ['./', 'index.html', 'app.js', 'ble.js', 'voice.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png',
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const same = new URL(e.request.url).origin === location.origin;
  // File của app: bỏ qua bộ nhớ đệm trình duyệt để luôn lấy bản mới nhất.
  e.respondWith(fetch(same ? e.request.url : e.request, same ? { cache: 'no-cache' } : undefined).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
