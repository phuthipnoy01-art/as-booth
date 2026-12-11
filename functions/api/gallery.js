// GET /api/gallery?limit=40         รายการภาพล่าสุดที่อนุญาตให้แสดงบนจอ + จำนวนรวมทั้งหมด
// GET /api/gallery?all=1&limit=200  (Admin, ต้องส่ง X-Admin-Pin) รวมภาพที่ถูกซ่อนด้วย
//
// โครงสร้างผลลัพธ์:
// { ok, total, visible, items:[{ id, seq, nickname, createdAt, show, url, thumb }], config, serverTime }
import { checkAdmin, galleryCacheKey, json, listAllPhotos, readPublicConfig, requireBucket } from '../../lib/api.js';

const EDGE_CACHE_SECONDS = 8;

async function buildSnapshot(env) {
  const [photos, config] = await Promise.all([listAllPhotos(env.BUCKET), readPublicConfig(env.BUCKET)]);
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
  return { total, totalBytes, items, config };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const url = new URL(request.url);
  const all = url.searchParams.get('all') === '1';
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 40, 1), 500);

  if (all) {
    const denied = await checkAdmin(request, env);
    if (denied) return denied;
  }

  let snapshot = null;
  const cacheKey = galleryCacheKey(request);

  // จอประชาสัมพันธ์หลายจอ poll พร้อมกัน → ใช้ edge cache สั้น ๆ ลดการเรียก R2 list (Class A)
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

  const visibleItems = snapshot.items.filter((it) => it.show);
  const items = (all ? snapshot.items : visibleItems).slice(0, limit);

  return json({
    ok: true,
    total: snapshot.total,
    totalBytes: snapshot.totalBytes || 0,
    visible: visibleItems.length,
    hidden: snapshot.total - visibleItems.length,
    items,
    config: snapshot.config,
    serverTime: new Date().toISOString(),
  });
}
