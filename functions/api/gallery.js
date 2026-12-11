// GET /api/gallery?limit=40                 รายการภาพล่าสุดสำหรับจอประชาสัมพันธ์ / หน้าแรก
// GET /api/gallery?public=1&limit=100       สำหรับหน้าแกลเลอรีสาธารณะ (/gallery) — ตรวจสิทธิ์เปิดปิดและรหัสอัลบั้ม
// GET /api/gallery?all=1&limit=500          (Admin, ต้องส่ง X-Admin-Pin) รวมภาพที่ถูกซ่อนด้วย
//
// โครงสร้างผลลัพธ์:
// { ok, total, totalBytes, visible, hidden, hasMore, items:[{ id, seq, nickname, createdAt, show, size, url, thumb }], config, serverTime }
import {
  checkAdmin,
  checkRateLimit,
  fail,
  galleryCacheKey,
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
  const total = photos.length;
  let totalBytes = 0;
  const items = photos.map((p, i) => {
    totalBytes += Number(p.size) || 0;
    return {
      id: p.id,
      seq: total - i, // ลำดับที่ (ภาพแรกของงาน = 1)
      nickname: p.nickname,
      createdAt: p.createdAt || new Date(p.uploaded).toISOString(),
      show: p.show,
      layout: p.layout,
      size: Number(p.size) || 0,
      url: `/api/image/${p.id}`,
      thumb: `/api/image/${p.id}?size=thumb`,
    };
  });
  return { total, totalBytes, items, config: toPublicConfig(rawConfig), passHash: rawConfig.publicGalleryPassHash || '' };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const url = new URL(request.url);
  const all = url.searchParams.get('all') === '1';
  const isPublicGallery = url.searchParams.get('public') === '1';
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 40, 1), 500);
  const offset = Math.max(parseInt(url.searchParams.get('offset'), 10) || 0, 0);

  if (all) {
    const denied = await checkAdmin(request, env);
    if (denied) return denied;
  }

  let snapshot = null;
  const cacheKey = galleryCacheKey(request);

  // จอประชาสัมพันธ์หลายจอ/ผู้ใช้หลายคนเข้าพร้อมกัน → ใช้ edge cache สั้น ๆ ลดการเรียก R2 list (Class A)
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

  const visibleItems = snapshot.items.filter((it) => it.show);
  const source = all ? snapshot.items : visibleItems;
  const items = source.slice(offset, offset + limit);

  return json({
    ok: true,
    total: snapshot.total,
    totalBytes: snapshot.totalBytes || 0,
    visible: visibleItems.length,
    hidden: snapshot.total - visibleItems.length,
    offset,
    hasMore: offset + items.length < source.length,
    items,
    config: snapshot.config,
    serverTime: new Date().toISOString(),
  });
}
