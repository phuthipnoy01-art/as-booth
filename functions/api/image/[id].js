// GET /api/image/:id               เสิร์ฟไฟล์ภาพเต็ม (1200x1800 .jpg) จาก R2
// GET /api/image/:id?size=thumb    ภาพย่อ (ถ้าไม่มีจะใช้ภาพเต็มแทน)
// GET /api/image/:id?dl=1          บังคับดาวน์โหลด (Content-Disposition: attachment)
// GET /api/image/:id?meta=1        ข้อมูลภาพแบบ JSON (ชื่อผู้ถ่าย / เวลา)
import { decodeMeta, fail, isValidId, json, photoKey, requireBucket, thumbKey } from '../../../lib/api.js';

// ภาพแต่ละ ID ไม่มีวันเปลี่ยนเนื้อหา → cache ได้นาน (เท่าอายุไฟล์ 7 วัน)
const CACHE_CONTROL = 'public, max-age=604800';

async function serve({ request, env, params }, headOnly = false) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const id = String(params.id || '').replace(/\.(?:jpg|jpeg|webp)$/i, '');
  if (!isValidId(id)) return fail(400, 'ID ไม่ถูกต้อง');

  const url = new URL(request.url);

  if (url.searchParams.get('meta') === '1') {
    const head = await env.BUCKET.head(photoKey(id));
    if (!head) return fail(404, 'ไม่พบภาพ (อาจถูกลบหรือหมดอายุแล้ว)');
    const meta = decodeMeta(head.customMetadata);
    const contentType = head.httpMetadata?.contentType || 'image/jpeg';
    return json({ ok: true, id, ...meta, size: head.size, contentType, url: `/api/image/${id}` });
  }

  const wantThumb = url.searchParams.get('size') === 'thumb';
  const getOrHead = (key) =>
    headOnly ? env.BUCKET.head(key) : env.BUCKET.get(key, { onlyIf: request.headers });

  let obj = wantThumb ? await getOrHead(thumbKey(id)) : null;
  if (!obj) obj = await getOrHead(photoKey(id));
  if (!obj) return fail(404, 'ไม่พบภาพ (อาจถูกลบหรือหมดอายุแล้ว)');

  const contentType = obj.httpMetadata?.contentType || 'image/jpeg';
  const ext = contentType === 'image/webp' ? 'webp' : 'jpg';
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', CACHE_CONTROL);
  headers.set('ETag', obj.httpEtag);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  if (url.searchParams.get('dl') === '1') {
    headers.set('Content-Disposition', `attachment; filename="AS-Booth-${id}.${ext}"`);
  }

  // onlyIf ไม่ผ่าน (If-None-Match ตรงกัน) → R2 คืน object ที่ไม่มี body
  if (!headOnly && !('body' in obj)) return new Response(null, { status: 304, headers });

  headers.set('Content-Length', String(obj.size));
  return new Response(headOnly ? null : obj.body, { status: 200, headers });
}

export const onRequestGet = (ctx) => serve(ctx, false);
export const onRequestHead = (ctx) => serve(ctx, true);
