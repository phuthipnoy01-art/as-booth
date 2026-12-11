// GET    /api/frames/:id   เสิร์ฟไฟล์กรอบรูป .png จาก R2 (cache นานผ่าน ?v=updatedAt)
// DELETE /api/frames/:id   (Admin) ลบกรอบรูปออกจาก R2 ถาวร
import {
  checkAdmin,
  fail,
  frameKey,
  isValidFrameId,
  json,
  purgeFramesCache,
  readFramesIndex,
  requireBucket,
  writeFramesIndex,
} from '../../../lib/api.js';

export async function onRequestGet({ request, env, params }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const id = String(params.id || '').replace(/\.png$/i, '');
  if (!isValidFrameId(id)) return fail(400, 'ID กรอบไม่ถูกต้อง');

  const obj = await env.BUCKET.get(frameKey(id), { onlyIf: request.headers });
  if (!obj) return fail(404, 'ไม่พบกรอบรูปนี้');

  const url = new URL(request.url);
  const immutable = url.searchParams.has('v');
  const headers = new Headers();
  headers.set('Content-Type', 'image/png');
  headers.set('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
  headers.set('ETag', obj.httpEtag);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");

  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { status: 200, headers });
}

export async function onRequestDelete({ request, env, params }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const denied = await checkAdmin(request, env);
  if (denied) return denied;

  const id = String(params.id || '').replace(/\.png$/i, '');
  if (!isValidFrameId(id)) return fail(400, 'ID กรอบไม่ถูกต้อง');

  await env.BUCKET.delete(frameKey(id));
  const list = await readFramesIndex(env.BUCKET);
  const next = list.filter((x) => x.id !== id);
  if (next.length !== list.length) {
    await writeFramesIndex(env.BUCKET, next);
  }
  await purgeFramesCache(request);
  return json({ ok: true, id, deleted: true });
}

