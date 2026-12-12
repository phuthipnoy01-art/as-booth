// POST   /api/upload   รับไฟล์ภาพ (.jpg / .webp) + Metadata จากตู้ถ่ายรูป แล้วบันทึกลง R2
// DELETE /api/upload   ยกเลิกภาพของตัวเอง (กด "ถ่ายใหม่") ด้วย discard token ภายใน 60 นาที
import {
  checkAdmin,
  checkRateLimit,
  cleanNickname,
  detectImageType,
  fail,
  isValidEventId,
  isValidId,
  json,
  photoKey,
  purgeGalleryCache,
  readRawConfig,
  requireBucket,
  safeEqual,
  sha256Hex,
  thumbKey,
} from '../../lib/api.js';

const DISCARD_WINDOW_MS = 60 * 60 * 1000;

async function checkUploadKey(request, env) {
  const expected = String(env.UPLOAD_KEY || '').trim();
  if (!expected) return null; // ไม่ได้ตั้งคีย์ = อนุญาตทุกตู้
  const given = String(request.headers.get('X-Upload-Key') || '').trim();
  if (given && (await safeEqual(given, expected))) return null;
  // ผู้ดูแล (มี Admin PIN) อัปโหลดได้เสมอ
  if (request.headers.get('X-Admin-Pin') && !(await checkAdmin(request, env))) return null;
  return fail(401, 'Upload key ไม่ถูกต้อง (ตั้งค่าที่หน้า Admin > ทั่วไป > Upload Key)');
}

export async function onRequestPost({ request, env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const denied = await checkUploadKey(request, env);
  if (denied) return denied;

  const rl = await checkRateLimit(request, { bucket: 'upload', limit: 40, windowSec: 300, increment: true });
  if (rl.limited) {
    return fail(429, `อัปโหลดถี่เกินไป กรุณารอ ${rl.retryAfter} วินาที`, { retryAfter: rl.retryAfter });
  }

  const maxBytes = (Number(env.MAX_UPLOAD_MB) || 8) * 1024 * 1024;
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > maxBytes * 1.5) return fail(413, 'ไฟล์ใหญ่เกินไป');

  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.includes('multipart/form-data')) return fail(415, 'ต้องส่งแบบ multipart/form-data');

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail(400, 'อ่านข้อมูลฟอร์มไม่สำเร็จ');
  }

  const id = String(form.get('id') || '');
  if (!isValidId(id)) return fail(400, 'รูปแบบ ID ไม่ถูกต้อง');

  const photo = form.get('photo');
  if (!photo || typeof photo === 'string') return fail(400, 'ไม่พบไฟล์ภาพ (photo)');
  if (photo.size > maxBytes) return fail(413, `ไฟล์ภาพใหญ่เกิน ${maxBytes / 1024 / 1024} MB`);
  const photoBytes = await photo.arrayBuffer();
  const photoType = detectImageType(photoBytes);
  if (!photoType) return fail(415, 'รองรับเฉพาะไฟล์ภาพ JPEG หรือ WebP');

  const key = photoKey(id);
  if (await env.BUCKET.head(key)) {
    // อัปโหลดซ้ำ (เช่น retry หลังเน็ตหลุด) — ถือว่าสำเร็จแล้ว
    return json({ ok: true, id, duplicate: true, url: `/api/image/${id}`, viewUrl: `/view.html?id=${id}` });
  }

  const nickname = cleanNickname(form.get('nickname'));
  const show = String(form.get('show') ?? '1') === '0' ? '0' : '1';
  const createdRaw = Date.parse(String(form.get('createdAt') || ''));
  const createdAt = Number.isFinite(createdRaw) ? new Date(createdRaw).toISOString() : new Date().toISOString();
  const layout = String(form.get('layout') || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
  const filter = String(form.get('filter') || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 24);
  const formEvent = String(form.get('eventId') || '').trim();
  const rawCfg = isValidEventId(formEvent) ? null : await readRawConfig(env.BUCKET);
  const eventId = isValidEventId(formEvent) ? formEvent : isValidEventId(rawCfg?.activeEventId) ? rawCfg.activeEventId : 'default';
  const token = String(form.get('token') || '');

  const customMetadata = {
    nickname: encodeURIComponent(nickname),
    showOnDisplay: show,
    createdAt,
    layout,
    filter,
    eventId,
  };
  if (token.length >= 16) customMetadata.dt = await sha256Hex(token);

  await env.BUCKET.put(key, photoBytes, {
    httpMetadata: { contentType: photoType },
    customMetadata,
  });

  // ภาพย่อสำหรับจอประชาสัมพันธ์/หน้า Admin (ไม่บังคับ)
  const thumb = form.get('thumb');
  if (thumb && typeof thumb !== 'string' && thumb.size > 0 && thumb.size < 2 * 1024 * 1024) {
    const thumbBytes = await thumb.arrayBuffer();
    const thumbType = detectImageType(thumbBytes);
    if (thumbType) {
      await env.BUCKET.put(thumbKey(id), thumbBytes, { httpMetadata: { contentType: thumbType } });
    }
  }

  await purgeGalleryCache(request);
  return json(
    { ok: true, id, url: `/api/image/${id}`, viewUrl: `/view.html?id=${id}`, createdAt },
    201,
  );
}

export async function onRequestDelete({ request, env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'ต้องส่ง JSON { id, token }');
  }
  const id = String(body?.id || '');
  const token = String(body?.token || '');
  if (!isValidId(id) || token.length < 16) return fail(400, 'ข้อมูลไม่ครบ');

  const head = await env.BUCKET.head(photoKey(id));
  if (!head) return json({ ok: true, deleted: false }); // ไม่มีอยู่แล้ว
  const stored = head.customMetadata?.dt;
  if (!stored || !(await safeEqual(await sha256Hex(token), stored))) return fail(403, 'token ไม่ถูกต้อง');
  if (Date.now() - new Date(head.uploaded).getTime() > DISCARD_WINDOW_MS) {
    return fail(403, 'หมดเวลายกเลิกภาพแล้ว (ให้ผู้ดูแลลบผ่านหน้า Admin)');
  }

  await env.BUCKET.delete([photoKey(id), thumbKey(id)]);
  await purgeGalleryCache(request);
  return json({ ok: true, deleted: true });
}
