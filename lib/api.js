// ─────────────────────────────────────────────────────────────
//  AS-Booth — Shared helpers สำหรับ Cloudflare Pages Functions
//  (อยู่นอกโฟลเดอร์ /functions เพื่อไม่ให้ถูกสร้างเป็น route)
// ─────────────────────────────────────────────────────────────

export const PHOTO_PREFIX = 'photos/';
export const THUMB_PREFIX = 'thumbs/';
export const CONFIG_KEY = 'config/public.json';

// ID = (เวลาแบบนับถอยหลัง 13 หลัก) + "-" + สุ่ม  →  เรียงตามตัวอักษรแล้ว "ภาพใหม่สุดอยู่บนสุด"
// ทำให้ R2 list() คืนภาพล่าสุดก่อนเสมอ โดยไม่ต้องมีฐานข้อมูล
export const ID_RE = /^\d{13}-[a-z0-9]{6,12}$/;

export const DEFAULT_PUBLIC_CONFIG = {
  brandName: 'AS-Booth',
  eventName: 'AS-Booth Live Gallery',
  subtitle: 'มาถ่ายรูปที่บูธกันเถอะ!',
};

export const isValidId = (id) => typeof id === 'string' && ID_RE.test(id);
export const photoKey = (id) => `${PHOTO_PREFIX}${id}.jpg`;
export const thumbKey = (id) => `${THUMB_PREFIX}${id}.jpg`;
export const idFromKey = (key) => key.slice(key.lastIndexOf('/') + 1).replace(/\.jpg$/, '');

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

export const fail = (status, message, extra = {}) => json({ ok: false, error: message, ...extra }, status);

export function requireBucket(env) {
  if (!env.BUCKET) {
    return fail(500, 'ยังไม่ได้ผูก R2 bucket (binding ชื่อ BUCKET) — ตรวจสอบ wrangler.toml หรือ Settings > Bindings');
  }
  return null;
}

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** เปรียบเทียบสตริงแบบ constant-time (hash ก่อนเพื่อให้ความยาวเท่ากัน) */
export async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b ?? ''))),
  ]);
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(ha, hb);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * ตรวจ Admin PIN จาก header `X-Admin-Pin` เทียบกับ Secret `ADMIN_PIN`
 * คืนค่า null ถ้าผ่าน หรือ Response (401/503) ถ้าไม่ผ่าน
 */
export async function checkAdmin(request, env) {
  const expected = env.ADMIN_PIN;
  if (!expected) {
    return fail(503, 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า ADMIN_PIN (Settings > Variables and Secrets)');
  }
  const given = request.headers.get('X-Admin-Pin') || '';
  if (!given || !(await safeEqual(given, expected))) {
    await sleep(800); // หน่วงเวลาเล็กน้อย ลดการเดา PIN แบบรัว ๆ
    return fail(401, 'Admin PIN ไม่ถูกต้อง');
  }
  return null;
}

/** ทำความสะอาดชื่อผู้ถ่าย: ตัดอักขระควบคุม/ช่องว่างซ้ำ จำกัดความยาว */
export function cleanNickname(value, max = 40) {
  return Array.from(
    String(value ?? '')
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
}

/** แปลง customMetadata ของ R2 → object ที่ใช้งานได้ (ชื่อถูกเก็บแบบ URI-encoded) */
export function decodeMeta(meta = {}) {
  let nickname = '';
  try {
    nickname = decodeURIComponent(meta.nickname || '');
  } catch {
    nickname = '';
  }
  return {
    nickname,
    show: meta.showOnDisplay !== '0',
    createdAt: meta.createdAt || null,
    layout: meta.layout || '',
  };
}

/** ดึงรายการภาพทั้งหมดใน prefix photos/ (ใหม่ → เก่า) */
export async function listAllPhotos(bucket, max = 20000) {
  const out = [];
  let cursor;
  do {
    const page = await bucket.list({
      prefix: PHOTO_PREFIX,
      limit: 1000,
      cursor,
      include: ['customMetadata'],
    });
    for (const obj of page.objects) {
      const id = idFromKey(obj.key);
      if (!isValidId(id)) continue;
      out.push({ id, size: obj.size, uploaded: obj.uploaded, ...decodeMeta(obj.customMetadata) });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}

export async function readPublicConfig(bucket) {
  try {
    const obj = await bucket.get(CONFIG_KEY);
    if (!obj) return { ...DEFAULT_PUBLIC_CONFIG };
    return { ...DEFAULT_PUBLIC_CONFIG, ...(await obj.json()) };
  } catch {
    return { ...DEFAULT_PUBLIC_CONFIG };
  }
}

// ───── Edge cache (ลดจำนวนครั้งที่ list R2 เมื่อมีจอหลายจอ) ─────
export const galleryCacheKey = (request) => new Request(new URL('/__cache/gallery-v1', request.url).toString());

export async function purgeGalleryCache(request) {
  try {
    await caches.default.delete(galleryCacheKey(request));
  } catch {
    /* Cache API อาจไม่พร้อมใช้งานในบางสภาพแวดล้อม — ไม่เป็นไร */
  }
}

/** เริ่มต้นด้วย FF D8 FF = ไฟล์ JPEG จริง */
export function isJpeg(bytes) {
  const u = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  return u.length === 3 && u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff;
}
