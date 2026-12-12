// ─────────────────────────────────────────────────────────────
//  AS-Booth — Shared helpers สำหรับ Cloudflare Pages Functions
//  (อยู่นอกโฟลเดอร์ /functions เพื่อไม่ให้ถูกสร้างเป็น route)
// ─────────────────────────────────────────────────────────────

export const PHOTO_PREFIX = 'photos/';
export const THUMB_PREFIX = 'thumbs/';
export const FRAMES_PREFIX = 'frames/';
export const FRAMES_INDEX_KEY = 'frames/index.json';
export const CONFIG_KEY = 'config/public.json';

// ID = (เวลาแบบนับถอยหลัง 13 หลัก) + "-" + สุ่ม  →  เรียงตามตัวอักษรแล้ว "ภาพใหม่สุดอยู่บนสุด"
// ทำให้ R2 list() คืนภาพล่าสุดก่อนเสมอ โดยไม่ต้องมีฐานข้อมูล
export const ID_RE = /^\d{13}-[a-z0-9]{6,12}$/;
export const FRAME_ID_RE = /^[a-z0-9][a-z0-9_-]{2,40}$/i;
export const EVENT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/i;

export const DEFAULT_PUBLIC_CONFIG = {
  brandName: 'AS-Booth',
  eventName: 'AS-Booth Live Gallery',
  subtitle: 'มาถ่ายรูปที่บูธกันเถอะ!',
  publicGalleryEnabled: true,
  activeEventId: 'default',
  events: [],
  displayAnnouncement: '',
  displayShowGalleryQr: false,
  luckyDrawNonce: '',
};

export const isValidId = (id) => typeof id === 'string' && ID_RE.test(id);
export const isValidFrameId = (id) => typeof id === 'string' && FRAME_ID_RE.test(id);
export const isValidEventId = (id) => typeof id === 'string' && EVENT_ID_RE.test(id);
export const photoKey = (id) => `${PHOTO_PREFIX}${id}.jpg`;
export const thumbKey = (id) => `${THUMB_PREFIX}${id}.jpg`;
export const frameKey = (id) => `${FRAMES_PREFIX}${id}.png`;
export const idFromKey = (key) => key.slice(key.lastIndexOf('/') + 1).replace(/\.jpg$/, '');

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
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

function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'local'
  );
}

async function rateKey(request, bucket, ip) {
  const ipHash = (await sha256Hex(`${bucket}:${ip}`)).slice(0, 24);
  return new Request(new URL(`/__rl/${bucket}/${ipHash}`, request.url).toString());
}

/**
 * อ่าน/เพิ่มตัวนับ Rate Limit ต่อ IP ด้วย Edge Cache API (ใช้ได้ฟรีบน Cloudflare Pages)
 * คืนค่า { limited, count, retryAfter }
 */
export async function checkRateLimit(request, { bucket, limit, windowSec, increment = true }) {
  try {
    const ip = clientIp(request);
    if (ip === 'local' || ip === '127.0.0.1' || ip === '::1') return { limited: false, count: 0, retryAfter: 0 };
    const key = await rateKey(request, bucket, ip);
    const hit = await caches.default.match(key);
    const now = Date.now();
    let rec = hit ? await hit.json().catch(() => null) : null;
    if (!rec || !rec.resetAt || rec.resetAt <= now) {
      rec = { count: 0, resetAt: now + windowSec * 1000 };
    }
    const retryAfter = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
    if (rec.count >= limit) return { limited: true, count: rec.count, retryAfter };
    if (increment) {
      rec.count += 1;
      const ttl = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
      await caches.default.put(
        key,
        new Response(JSON.stringify(rec), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` },
        }),
      );
    }
    return { limited: false, count: rec.count, retryAfter };
  } catch {
    return { limited: false, count: 0, retryAfter: 0 };
  }
}

/**
 * ตรวจ Admin PIN จาก header `X-Admin-Pin` เทียบกับ Secret `ADMIN_PIN`
 * มี Rate Limit ป้องกันการเดา PIN รัว ๆ (ผิดเกิน 5 ครั้งใน 5 นาที → 429)
 * คืนค่า null ถ้าผ่าน หรือ Response (401/429/503) ถ้าไม่ผ่าน
 */
export async function checkAdmin(request, env) {
  const expected = String(env.ADMIN_PIN || '').trim();
  if (!expected) {
    return fail(503, 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า ADMIN_PIN (Settings > Variables and Secrets)');
  }
  const rl = await checkRateLimit(request, { bucket: 'admin-fail', limit: 5, windowSec: 300, increment: false });
  if (rl.limited) {
    return fail(429, `ลองรหัสผ่านผิดหลายครั้งเกินไป กรุณารอ ${rl.retryAfter} วินาทีแล้วลองใหม่`, { retryAfter: rl.retryAfter });
  }
  const given = String(request.headers.get('X-Admin-Pin') || '').trim();
  if (!given || !(await safeEqual(given, expected))) {
    await checkRateLimit(request, { bucket: 'admin-fail', limit: 5, windowSec: 300, increment: true });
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
    filter: meta.filter || '',
    eventId: isValidEventId(meta.eventId) ? meta.eventId : 'default',
  };
}

/** ดึงรายการ key ทั้งหมดภายใต้ prefix (ใช้สำหรับล้างภาพทั้งหมดใน R2) */
export async function listAllKeys(bucket, prefix, max = 50000) {
  const keys = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, limit: 1000, cursor });
    for (const obj of page.objects) keys.push(obj.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && keys.length < max);
  return keys;
}

/** ลบคีย์ใน R2 เป็นชุด (R2 รองรับสูงสุด 1,000 คีย์ต่อครั้ง) */
export async function deleteInBatches(bucket, keys, batchSize = 500) {
  if (!keys?.length) return 0;
  let removed = 0;
  for (let i = 0; i < keys.length; i += batchSize) {
    const chunk = keys.slice(i, i + batchSize);
    await bucket.delete(chunk);
    removed += chunk.length;
  }
  return removed;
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

/** อ่าน config ดิบรวมถึงค่าภายใน (เช่น publicGalleryPassHash) — ห้ามส่งออกโดยตรง */
export async function readRawConfig(bucket) {
  try {
    const obj = await bucket.get(CONFIG_KEY);
    if (!obj) return { ...DEFAULT_PUBLIC_CONFIG, publicGalleryPassHash: '' };
    return { ...DEFAULT_PUBLIC_CONFIG, publicGalleryPassHash: '', ...(await obj.json()) };
  } catch {
    return { ...DEFAULT_PUBLIC_CONFIG, publicGalleryPassHash: '' };
  }
}

/** จัดระเบียบรายการอัลบั้ม/อีเวนต์ ให้มีอัลบั้ม default เสมอและ activeEventId ถูกต้อง */
export function normalizeEvents(raw = {}) {
  const seen = new Set();
  const list = [];
  const rawList = Array.isArray(raw.events) ? raw.events : [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!isValidEventId(id) || seen.has(id)) continue;
    seen.add(id);
    list.push({
      id,
      name: cleanNickname(item.name, 80) || (id === 'default' ? raw.eventName || DEFAULT_PUBLIC_CONFIG.eventName : id),
      subtitle: cleanNickname(item.subtitle ?? '', 120),
      createdAt: item.createdAt || raw.updatedAt || new Date().toISOString(),
    });
    if (list.length >= 30) break;
  }
  if (!seen.has('default')) {
    list.unshift({
      id: 'default',
      name: cleanNickname(raw.eventName, 80) || DEFAULT_PUBLIC_CONFIG.eventName,
      subtitle: cleanNickname(raw.subtitle ?? '', 120),
      createdAt: raw.updatedAt || new Date().toISOString(),
    });
  }
  const activeEventId = isValidEventId(raw.activeEventId) && list.some((e) => e.id === raw.activeEventId) ? raw.activeEventId : 'default';
  return { events: list, activeEventId };
}

/** คืนค่า config ที่ปลอดภัยสำหรับฝั่ง client (ตัด hash รหัสผ่านออกเสมอ) */
export function toPublicConfig(raw = {}) {
  const { publicGalleryPassHash, ...rest } = raw;
  const { events, activeEventId } = normalizeEvents(raw);
  return {
    ...DEFAULT_PUBLIC_CONFIG,
    ...rest,
    activeEventId,
    events,
    displayAnnouncement: cleanNickname(raw.displayAnnouncement ?? '', 160),
    displayShowGalleryQr: Boolean(raw.displayShowGalleryQr),
    luckyDrawNonce: String(raw.luckyDrawNonce || ''),
    publicGalleryEnabled: raw.publicGalleryEnabled !== false,
    publicGalleryLocked: Boolean(publicGalleryPassHash),
  };
}

export async function readPublicConfig(bucket) {
  return toPublicConfig(await readRawConfig(bucket));
}

export async function readFramesIndex(bucket) {
  try {
    const obj = await bucket.get(FRAMES_INDEX_KEY);
    if (!obj) return [];
    const data = await obj.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function writeFramesIndex(bucket, list) {
  await bucket.put(FRAMES_INDEX_KEY, JSON.stringify(list), {
    httpMetadata: { contentType: 'application/json' },
  });
}

/** ตรวจสอบและทำความสะอาดพิกัดช่องรูปสำหรับกรอบ Cloud Frame (รองรับมุมโค้ง r และองศาเอียง rot) */
export function sanitizeFrameSlots(raw, kind = 'full') {
  if (!Array.isArray(raw) || !raw.length || raw.length > 12) return null;
  const maxW = kind === 'strip' ? 600 : 1200;
  const maxH = 1800;
  const out = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') return null;
    const x = Math.max(-200, Math.min(maxW - 10, Math.round(Number(s.x) || 0)));
    const y = Math.max(-200, Math.min(maxH - 10, Math.round(Number(s.y) || 0)));
    const w = Math.max(10, Math.min(maxW + 200, Math.round(Number(s.w) || 0)));
    const h = Math.max(10, Math.min(maxH + 200, Math.round(Number(s.h) || 0)));
    const r = Math.max(0, Math.min(Math.floor(Math.min(w, h) / 2), Math.round(Number(s.r) || 0)));
    const rotRaw = Number(s.rot) || 0;
    const rot = Math.max(-45, Math.min(45, Math.round(rotRaw * 2) / 2));
    out.push({ x, y, w, h, r, ...(rot ? { rot } : {}) });
  }
  return out;
}

// ───── Edge cache (ลดจำนวนครั้งที่ list R2 เมื่อมีจอหลายจอ) ─────
export const galleryCacheKey = (request) => new Request(new URL('/__cache/gallery-v2', request.url).toString());
export const framesCacheKey = (request) => new Request(new URL('/__cache/frames-v1', request.url).toString());

export async function purgeGalleryCache(request) {
  try {
    await caches.default.delete(galleryCacheKey(request));
  } catch {
    /* Cache API อาจไม่พร้อมใช้งานในบางสภาพแวดล้อม — ไม่เป็นไร */
  }
}

export async function purgeFramesCache(request) {
  try {
    await caches.default.delete(framesCacheKey(request));
  } catch {
    /* ignore */
  }
}

/** ตรวจ PNG magic bytes (89 50 4E 47 0D 0A 1A 0A) */
export function isPng(bytes) {
  const u = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
  return (
    u.length === 8 &&
    u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47 &&
    u[4] === 0x0d && u[5] === 0x0a && u[6] === 0x1a && u[7] === 0x0a
  );
}

/** ตรวจชนิดไฟล์ภาพจาก magic bytes: JPEG (FF D8 FF) หรือ WebP (RIFF....WEBP) */
export function detectImageType(bytes) {
  const u = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
  if (u.length >= 3 && u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return 'image/jpeg';
  if (
    u.length >= 12 &&
    u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && // RIFF
    u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50 // WEBP
  ) {
    return 'image/webp';
  }
  return null;
}

/** เริ่มต้นด้วย FF D8 FF = ไฟล์ JPEG จริง */
export function isJpeg(bytes) {
  return detectImageType(bytes) === 'image/jpeg';
}
