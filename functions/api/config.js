// GET /api/config   ชื่องาน/ข้อความ/สถานะแกลเลอรีสาธารณะที่ใช้ร่วมกัน
// PUT /api/config   (Admin) บันทึกค่า { brandName, eventName, subtitle, publicGalleryEnabled, publicGalleryPasscode }
import {
  CONFIG_KEY,
  checkAdmin,
  cleanNickname,
  fail,
  json,
  purgeGalleryCache,
  readRawConfig,
  requireBucket,
  sha256Hex,
  toPublicConfig,
} from '../../lib/api.js';

export async function onRequestGet({ env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;
  const raw = await readRawConfig(env.BUCKET);
  return json({
    ok: true,
    config: toPublicConfig(raw),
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

  const current = await readRawConfig(env.BUCKET);
  let passHash = current.publicGalleryPassHash || '';
  if (body.clearGalleryPass === true) {
    passHash = '';
  } else if (typeof body.publicGalleryPasscode === 'string') {
    const trimmed = body.publicGalleryPasscode.trim().slice(0, 32);
    passHash = trimmed ? await sha256Hex(`gallery:${trimmed}`) : '';
  }

  const next = {
    brandName: cleanNickname(body.brandName ?? current.brandName, 40) || current.brandName,
    eventName: cleanNickname(body.eventName ?? current.eventName, 80) || current.eventName,
    subtitle: cleanNickname(body.subtitle ?? current.subtitle, 120),
    publicGalleryEnabled:
      typeof body.publicGalleryEnabled === 'boolean' ? body.publicGalleryEnabled : current.publicGalleryEnabled !== false,
    publicGalleryPassHash: passHash,
    updatedAt: new Date().toISOString(),
  };
  await env.BUCKET.put(CONFIG_KEY, JSON.stringify(next), {
    httpMetadata: { contentType: 'application/json' },
  });
  await purgeGalleryCache(request);
  return json({ ok: true, config: toPublicConfig(next) });
}
