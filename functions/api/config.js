// GET /api/config   ชื่องาน/ข้อความที่ใช้ร่วมกันระหว่างตู้ ↔ จอประชาสัมพันธ์ ↔ หน้าดาวน์โหลด
// PUT /api/config   (Admin) บันทึกค่า  { brandName, eventName, subtitle }
import { CONFIG_KEY, checkAdmin, cleanNickname, fail, json, purgeGalleryCache, readPublicConfig, requireBucket } from '../../lib/api.js';

export async function onRequestGet({ env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;
  return json({
    ok: true,
    config: await readPublicConfig(env.BUCKET),
    security: {
      adminPinConfigured: Boolean(String(env.ADMIN_PIN || '').trim()),
      uploadKeyConfigured: Boolean(String(env.UPLOAD_KEY || '').trim()),
    },
  });
}

export async function onRequestPut({ request, env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;
  const denied = await checkAdmin(request, env);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'ต้องส่งเป็น JSON');
  }

  const current = await readPublicConfig(env.BUCKET);
  const next = {
    brandName: cleanNickname(body.brandName ?? current.brandName, 40) || current.brandName,
    eventName: cleanNickname(body.eventName ?? current.eventName, 80) || current.eventName,
    subtitle: cleanNickname(body.subtitle ?? current.subtitle, 120),
    updatedAt: new Date().toISOString(),
  };
  await env.BUCKET.put(CONFIG_KEY, JSON.stringify(next), {
    httpMetadata: { contentType: 'application/json' },
  });
  await purgeGalleryCache(request);
  return json({ ok: true, config: next });
}
