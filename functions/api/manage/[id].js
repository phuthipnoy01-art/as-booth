// จัดการภาพ (ต้องส่ง header  X-Admin-Pin  ให้ตรงกับ Secret ADMIN_PIN)
//
//   GET    /api/manage/verify            ตรวจว่า PIN ถูกต้อง
//   POST   /api/manage/:id  {"show":false}  ซ่อนภาพจากจอประชาสัมพันธ์ ({"show":true} = แสดง)
//   DELETE /api/manage/:id                ลบภาพ (และภาพย่อ) ออกจาก R2 ถาวร
import { checkAdmin, fail, isValidId, json, photoKey, purgeGalleryCache, requireBucket, thumbKey } from '../../../lib/api.js';

export async function onRequest({ request, env, params }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const denied = await checkAdmin(request, env);
  if (denied) return denied;

  const id = String(params.id || '');
  const method = request.method.toUpperCase();

  if (id === 'verify' && method === 'GET') return json({ ok: true });
  if (!isValidId(id)) return fail(400, 'ID ไม่ถูกต้อง');

  const key = photoKey(id);

  if (method === 'DELETE') {
    await env.BUCKET.delete([key, thumbKey(id)]);
    await purgeGalleryCache(request);
    return json({ ok: true, id, deleted: true });
  }

  if (method === 'POST' || method === 'PATCH') {
    let body;
    try {
      body = await request.json();
    } catch {
      return fail(400, 'ต้องส่ง JSON เช่น {"show": false}');
    }
    let show;
    if (typeof body?.show === 'boolean') show = body.show;
    else if (body?.action === 'hide') show = false;
    else if (body?.action === 'show') show = true;
    else return fail(400, 'ระบุ show: true/false หรือ action: "hide" | "show"');

    const obj = await env.BUCKET.get(key);
    if (!obj) return fail(404, 'ไม่พบภาพ');

    // R2 แก้ metadata ตรง ๆ ไม่ได้ → เขียนไฟล์เดิมทับพร้อม metadata ใหม่
    const bytes = await obj.arrayBuffer();
    await env.BUCKET.put(key, bytes, {
      httpMetadata: obj.httpMetadata,
      customMetadata: { ...obj.customMetadata, showOnDisplay: show ? '1' : '0' },
    });
    await purgeGalleryCache(request);
    return json({ ok: true, id, show });
  }

  return fail(405, 'Method not allowed');
}
