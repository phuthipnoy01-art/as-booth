// ─────────────────────────────────────────────────────────────
//  AS-Booth Service Worker — แคชไฟล์หน้าเว็บไว้ในเครื่อง
//  ทำให้ตู้ถ่ายรูป/จอประชาสัมพันธ์ "รีโหลดหน้า" ได้แม้เน็ตหลุด
//  (ไม่แคช /api/* — ข้อมูลภาพจริงยังมาจากเซิร์ฟเวอร์เสมอ)
//  * แก้ไขไฟล์ในโปรเจกต์แล้ว ให้เปลี่ยน VERSION เพื่อบังคับอัปเดตแคช
// ─────────────────────────────────────────────────────────────
const VERSION = 'asbooth-v3.0.0';

const SHELL = [
  '/',
  '/booth',
  '/admin',
  '/display',
  '/gallery',
  '/view',
  '/css/app.css',
  '/favicon.ico',
  '/favicon.png',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/logo.svg',
  '/images/school-crest.png',
  '/images/booth-kiosk-3d.webp',
  '/images/display-tv-3d.webp',
  '/images/admin-console-3d.webp',
  '/manifest.webmanifest',
  '/js/admin.js',
  '/js/admin-page.js',
  '/js/hub.js',
  '/js/audio.js',
  '/js/booth.js',
  '/js/camera.js',
  '/js/compositor.js',
  '/js/db.js',
  '/js/display.js',
  '/js/emblem3d.js',
  '/js/gallery.js',
  '/js/globe3d.js',
  '/js/icons.js',
  '/js/keyboard.js',
  '/js/layouts.js',
  '/js/mosaic.js',
  '/js/print.js',
  '/js/settings.js',
  '/js/templates.js',
  '/js/uploader.js',
  '/js/util.js',
  '/js/view.js',
  '/js/zip.js',
  '/js/vendor/qrcode.mjs',
  '/frames/frame-4x6-grid4.png',
  '/frames/frame-4x6-hero4.png',
  '/frames/frame-4x6-hero3.png',
  '/frames/frame-4x6-stack3.png',
  '/frames/frame-2x6-strip3.png',
  '/frames/frame-2x6-strip4.png',
  '/fonts/prompt-thai-400-normal.woff2',
  '/fonts/prompt-thai-500-normal.woff2',
  '/fonts/prompt-thai-700-normal.woff2',
  '/fonts/prompt-thai-800-normal.woff2',
  '/fonts/prompt-latin-400-normal.woff2',
  '/fonts/prompt-latin-500-normal.woff2',
  '/fonts/prompt-latin-700-normal.woff2',
  '/fonts/prompt-latin-800-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null)))),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate' || /\.(?:js|mjs|css|html|webmanifest|svg|ico)$/.test(url.pathname) || /favicon|apple-touch-icon/.test(url.pathname)) {
    event.respondWith(networkFirst(req, url));
  } else {
    event.respondWith(cacheFirst(req));
  }
});

function fetchWithTimeout(req, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(req, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

async function networkFirst(req, url) {
  const cache = await caches.open(VERSION);
  const key = req.mode === 'navigate' ? url.pathname : req;
  try {
    const res = await fetchWithTimeout(req, 5000);
    if (res.ok && res.type === 'basic' && !res.redirected) cache.put(key, res.clone());
    return res;
  } catch {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const home = await cache.match('/');
      if (home) return home;
    }
    return Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') cache.put(req, res.clone());
  return res;
}
