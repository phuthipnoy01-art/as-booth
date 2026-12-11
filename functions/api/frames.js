// GET  /api/frames   ดึงรายการกรอบรูปที่อัปโหลดเก็บบนโฮส R2 (ใช้ได้ทุกเครื่อง)
// POST /api/frames   (Admin) อัปโหลดหรือแก้ไขกรอบรูป .png ขึ้น R2 (ไม่หมดอายุใน 7 วัน)
import {
  checkAdmin,
  cleanNickname,
  fail,
  frameKey,
  framesCacheKey,
  isPng,
  isValidFrameId,
  json,
  purgeFramesCache,
  readFramesIndex,
  requireBucket,
  sanitizeFrameSlots,
  writeFramesIndex,
} from '../../lib/api.js';

const EDGE_CACHE_SECONDS = 15;
const MAX_FRAME_BYTES = 10 * 1024 * 1024; // 10 MB ต่อไฟล์กรอบ PNG
const MAX_FRAMES = 40;
const HEX_RE = /^#[0-9a-f]{6}$/i;

function makeFrameId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const rand = [...bytes].map((b) => (b % 36).toString(36)).join('');
  return `custom-${rand}`;
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const cacheKey = framesCacheKey(request);
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return new Response(hit.body, hit);
  } catch {
    /* ignore */
  }

  const list = await readFramesIndex(env.BUCKET);
  const frames = list.map((f) => ({
    ...f,
    imageUrl: `/api/frames/${encodeURIComponent(f.id)}?v=${f.updatedAt || f.createdAt || 1}`,
  }));
  const payload = JSON.stringify({ ok: true, frames });
  try {
    ctx.waitUntil(
      caches.default.put(
        cacheKey,
        new Response(payload, {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${EDGE_CACHE_SECONDS}`,
            'X-Content-Type-Options': 'nosniff',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        }),
      ),
    );
  } catch {
    /* ignore */
  }
  return json({ ok: true, frames });
}

export async function onRequestPost({ request, env }) {
  const noBucket = requireBucket(env);
  if (noBucket) return noBucket;

  const denied = await checkAdmin(request, env);
  if (denied) return denied;

  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.includes('multipart/form-data')) return fail(415, 'ต้องส่งแบบ multipart/form-data');

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail(400, 'อ่านข้อมูลฟอร์มไม่สำเร็จ');
  }

  const rawId = String(form.get('id') || '').trim();
  const id = rawId || makeFrameId();
  if (!isValidFrameId(id)) return fail(400, 'รูปแบบ ID กรอบไม่ถูกต้อง');

  const kind = String(form.get('kind') || 'full') === 'strip' ? 'strip' : 'full';
  const name = cleanNickname(form.get('name'), 40) || 'กรอบของฉัน';
  const drawText = String(form.get('drawText') || '0') === '1';
  const bgRaw = String(form.get('bg') || '#ffffff').trim();
  const bg = HEX_RE.test(bgRaw) ? bgRaw : '#ffffff';

  let parsedSlots;
  try {
    parsedSlots = JSON.parse(String(form.get('slots') || '[]'));
  } catch {
    return fail(400, 'ข้อมูลพิกัดช่องรูป (slots) ไม่ถูกต้อง');
  }
  const slots = sanitizeFrameSlots(parsedSlots, kind);
  if (!slots) return fail(400, 'ต้องมีช่องรูปอย่างน้อย 1–12 ช่อง และพิกัดถูกต้อง');

  const list = await readFramesIndex(env.BUCKET);
  const existingIdx = list.findIndex((x) => x.id === id);
  if (existingIdx < 0 && list.length >= MAX_FRAMES) {
    return fail(400, `เก็บกรอบรูปบนโฮสได้สูงสุด ${MAX_FRAMES} กรอบ (ลบกรอบเก่าออกก่อน)`);
  }

  const file = form.get('file');
  let size = existingIdx >= 0 ? list[existingIdx].size || 0 : 0;

  if (file && typeof file !== 'string' && file.size > 0) {
    if (file.size > MAX_FRAME_BYTES) return fail(413, `ไฟล์กรอบใหญ่เกิน ${MAX_FRAME_BYTES / 1024 / 1024} MB`);
    const bytes = await file.arrayBuffer();
    if (!isPng(bytes)) return fail(415, 'รองรับเฉพาะไฟล์กรอบ .png จริงเท่านั้น');
    await env.BUCKET.put(frameKey(id), bytes, {
      httpMetadata: { contentType: 'image/png' },
    });
    size = bytes.byteLength;
  } else if (existingIdx < 0) {
    return fail(400, 'กรุณาแนบไฟล์กรอบ .png');
  }

  const now = Date.now();
  const entry = {
    id,
    name,
    kind,
    slots,
    drawText,
    bg,
    size,
    createdAt: existingIdx >= 0 ? list[existingIdx].createdAt || now : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) list[existingIdx] = entry;
  else list.push(entry);

  await writeFramesIndex(env.BUCKET, list);
  await purgeFramesCache(request);

  return json(
    {
      ok: true,
      frame: { ...entry, imageUrl: `/api/frames/${encodeURIComponent(entry.id)}?v=${entry.updatedAt}` },
    },
    existingIdx >= 0 ? 200 : 201,
  );
}

