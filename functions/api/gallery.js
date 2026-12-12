// GET /api/gallery?limit=40                 รายการภาพล่าสุดของอีเวนต์ปัจจุบัน (สำหรับ /display, /)
// GET /api/gallery?public=1&limit=100       สำหรับหน้าแกลเลอรีสาธารณะ (/gallery) — ตรวจสิทธิ์เปิดปิดและรหัสอัลบั้ม
// GET /api/gallery?all=1&event=<id|all>     (Admin, ต้องส่ง X-Admin-Pin) รวมภาพที่ถูกซ่อน และดูข้ามอัลบั้มได้
import {
  checkAdmin,
  checkRateLimit,
  fail,
  galleryCacheKey,
  isValidEventId,
  json,
  listAllPhotos,
  readRawConfig,
  requireBucket,
  safeEqual,
  sha256Hex,
  toPublicConfig,
} from '../../lib/api.js';

const EDGE_CACHE_SECONDS = 8;

async function buildSnapshot(env) {
  const [photos, rawConfig] = await Promise.all([listAllPhotos(env.BUCKET), readRawConfig(env.BUCKET)]);
  const config = toPublicConfig(rawConfig);
  const eventCounts = {};
  let allBytes = 0;
  const items = photos.map((p) => {
    const size = Number(p.size) || 0;
    allBytes += size;
    const evId = p.eventId || 'default';
    eventCounts[evId] = (eventCounts[evId] || 0) + 1;
    return {
      id: p.id,
      nickname: p.nickname,
      createdAt: p.createdAt || new Date(p.uploaded).toISOString(),
      show: p.show,
      layout: p.layout || '',
      filter: p.filter || '',
      eventId: evId,
      size,
      url: `/api/image/${p.id}`,
      thumb: `/api/image/${p.id}?size=thumb`,
    };
  });
  return {
    allTotal: photos.length,
    allBytes,
    eventCounts,
    items,
    config,
    passHash: rawConfig.publicGalleryPassHash || '',
  };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const url = new URL(request.url);
  const all = url.searchParams.get('all') === '1';
  const isPublicGallery = url.searchParams.get('public') === '1';
  const reqEvent = String(url.searchParams.get('event') || '').trim();
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 40, 1), 1000);
  const offset = Math.max(parseInt(url.searchParams.get('offset'), 10) || 0, 0);

  if (all) {
    const denied = await checkAdmin(request, env);
    if (denied) return denied;
  }

  let snapshot = null;
  const cacheKey = galleryCacheKey(request);

  if (!all) {
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) snapshot = await hit.json();
    } catch {
      /* ignore */
    }
  }

  if (!snapshot) {
    snapshot = await buildSnapshot(env);
    try {
      const res = new Response(JSON.stringify(snapshot), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${EDGE_CACHE_SECONDS}` },
      });
      ctx.waitUntil(caches.default.put(cacheKey, res));
    } catch {
      /* ignore */
    }
  }

  // ตรวจสิทธิ์เข้าชมหน้าแกลเลอรีสาธารณะ (/gallery)
  if (isPublicGallery) {
    if (snapshot.config?.publicGalleryEnabled === false) {
      return fail(403, 'แกลเลอรีรวมภาพยังไม่เปิดให้เข้าชมในขณะนี้', { disabled: true, config: snapshot.config });
    }
    if (snapshot.passHash) {
      const rl = await checkRateLimit(request, { bucket: 'gallery-pass', limit: 10, windowSec: 300, increment: false });
      if (rl.limited) {
        return fail(429, `ลองรหัสผ่านผิดหลายครั้งเกินไป กรุณารอ ${rl.retryAfter} วินาที`, {
          locked: true,
          retryAfter: rl.retryAfter,
          config: snapshot.config,
        });
      }
      const given = String(request.headers.get('X-Gallery-Pass') || '').trim();
      const givenHash = given ? await sha256Hex(`gallery:${given}`) : '';
      if (!given || !(await safeEqual(givenHash, snapshot.passHash))) {
        if (given) await checkRateLimit(request, { bucket: 'gallery-pass', limit: 10, windowSec: 300, increment: true });
        return fail(401, given ? 'รหัสเข้าชมอัลบั้มไม่ถูกต้อง' : 'กรุณาใส่รหัสเข้าชมอัลบั้มงาน', {
          locked: true,
          config: snapshot.config,
        });
      }
    }
  }

  // กรองตามอีเวนต์/อัลบั้ม (ค่าเริ่มต้นคือ activeEventId; Admin ส่ง ?event=all เพื่อดูทุกงานรวมกันได้)
  const activeEventId = snapshot.config?.activeEventId || 'default';
  const selectedEvent =
    all && reqEvent === 'all'
      ? 'all'
      : isValidEventId(reqEvent)
        ? reqEvent
        : activeEventId;

  const eventFiltered =
    selectedEvent === 'all'
      ? snapshot.items
      : snapshot.items.filter((it) => (it.eventId || 'default') === selectedEvent);

  const total = eventFiltered.length;
  let totalBytes = 0;
  const numbered = eventFiltered.map((it, i) => {
    totalBytes += it.size || 0;
    return { ...it, seq: total - i };
  });

  const visibleItems = numbered.filter((it) => it.show);
  const source = all ? numbered : visibleItems;
  const items = source.slice(offset, offset + limit);

  return json({
    ok: true,
    eventId: selectedEvent,
    total,
    totalBytes,
    allTotal: snapshot.allTotal ?? total,
    allBytes: snapshot.allBytes ?? totalBytes,
    eventCounts: snapshot.eventCounts || {},
    visible: visibleItems.length,
    hidden: total - visibleItems.length,
    offset,
    hasMore: offset + items.length < source.length,
    items,
    config: snapshot.config,
    serverTime: new Date().toISOString(),
  });
}
