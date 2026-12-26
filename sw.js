/* Lưu toàn bộ phần mềm vào máy để chạy không cần mạng.
   Khi sửa bất kỳ file nào, PHẢI đổi VERSION thì iPhone mới nhận bản mới. */
var VERSION = 'd2900a35b9de';
var CACHE = 'cqcx-' + VERSION;
var FILES = [
    'assets/css/all.min.css',
    'assets/css/app.css',
    'assets/css/bootstrap.min.css',
    'assets/css/responsive.css',
    'assets/js/app.js',
    'assets/js/crypto.js',
    'assets/js/form.js',
    'assets/js/panzoom.min.js',
    'headerbg-mobile.webp',
    'icons/icon-180.png',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'index.html',
    'manifest.webmanifest',
    'map-default.svg'
];
self.addEventListener('install', function (e) {
    e.waitUntil(caches.open(CACHE).then(function (c) {
        return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
    }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
    e.waitUntil(caches.keys().then(function (ks) {
        return Promise.all(ks.filter(function (k) { return k.indexOf('cqcx-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
    var u = new URL(e.request.url);
    if (e.request.method !== 'GET' || u.origin !== location.origin) return; // ảnh bản đồ: luôn lấy trực tiếp từ mạng
    var key = e.request.mode === 'navigate' ? 'index.html' : e.request;
    e.respondWith(caches.open(CACHE).then(function (c) { return c.match(key, { ignoreSearch: true }); }).then(function (r) { return r || fetch(e.request); }));
});
