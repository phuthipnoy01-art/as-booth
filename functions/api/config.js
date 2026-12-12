// GET /api/config   ชื่องาน/ข้อความ/อัลบั้ม/สถานะจอประชาสัมพันธ์และแกลเลอรีสาธารณะ
// PUT /api/config   (Admin) บันทึกค่า config, จัดการอัลบั้มงาน (Multi-Event), แถบประกาศจอทีวี และสั่งสุ่มผู้โชคดี
import {
  CONFIG_KEY,
  checkAdmin,
  cleanNickname,
  fail,
  isValidEventId,
  json,
  normalizeEvents,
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
  let { events, activeEventId } = normalizeEvents(current);
  let eventName = cleanNickname(body.eventName ?? current.eventName, 80) || current.eventName;
  let subtitle = body.subtitle !== undefined ? cleanNickname(body.subtitle, 120) : cleanNickname(current.subtitle ?? '', 120);

  // 1) สร้างอัลบั้มงานใหม่และสลับไปใช้งานทันที
  if (body.createEvent && typeof body.createEvent === 'object') {
    const newName = cleanNickname(body.createEvent.name, 80);
    if (!newName) return fail(400, 'กรุณาระบุชื่ออีเวนต์/อัลบั้มใหม่');
    const newSub = cleanNickname(body.createEvent.subtitle ?? '', 120);
    const rand = Math.random().toString(36).slice(2, 6);
    const newId = `ev-${Date.now().toString(36)}-${rand}`;
    events = [...events.slice(0, 29), { id: newId, name: newName, subtitle: newSub, createdAt: new Date().toISOString() }];
    activeEventId = newId;
    eventName = newName;
    if (body.createEvent.subtitle !== undefined) subtitle = newSub;
  }

  // 2) เปลี่ยนชื่ออัลบั้ม
  if (body.renameEvent && typeof body.renameEvent === 'object') {
    const targetId = String(body.renameEvent.id || '');
    const newName = cleanNickname(body.renameEvent.name, 80);
    if (isValidEventId(targetId) && newName) {
      events = events.map((ev) => (ev.id === targetId ? { ...ev, name: newName } : ev));
      if (targetId === activeEventId) eventName = newName;
    }
  }

  // 3) ลบรายการอัลบั้ม (ไม่ลบ default; ไม่ลบรูปใน R2 เพื่อความปลอดภัย)
  if (typeof body.deleteEvent === 'string' && body.deleteEvent !== 'default') {
    events = events.filter((ev) => ev.id !== body.deleteEvent);
    if (activeEventId === body.deleteEvent) {
      activeEventId = 'default';
      const def = events.find((e) => e.id === 'default');
      if (def) {
        eventName = def.name;
        if (def.subtitle) subtitle = def.subtitle;
      }
    }
  }

  // 4) สลับอัลบั้มที่ใช้งานอยู่
  if (typeof body.activeEventId === 'string' && isValidEventId(body.activeEventId)) {
    const target = events.find((e) => e.id === body.activeEventId);
    if (target) {
      activeEventId = target.id;
      if (body.eventName === undefined) eventName = target.name;
      if (body.subtitle === undefined && target.subtitle) subtitle = target.subtitle;
    }
  }

  // ซิงก์ชื่องาน/คำโปรยเข้าอัลบั้มที่ active อยู่ด้วย
  events = events.map((ev) =>
    ev.id === activeEventId ? { ...ev, name: eventName, subtitle } : ev,
  );

  // รหัสผ่านแกลเลอรีสาธารณะ
  let passHash = current.publicGalleryPassHash || '';
  if (body.clearGalleryPass === true) {
    passHash = '';
  } else if (typeof body.publicGalleryPasscode === 'string') {
    const trimmed = body.publicGalleryPasscode.trim().slice(0, 32);
    passHash = trimmed ? await sha256Hex(`gallery:${trimmed}`) : '';
  }

  // แถบประกาศจอทีวี / QR แกลเลอรีรวม / สั่งสุ่มผู้โชคดีบน /display
  const displayAnnouncement =
    typeof body.displayAnnouncement === 'string'
      ? cleanNickname(body.displayAnnouncement, 160)
      : cleanNickname(current.displayAnnouncement ?? '', 160);
  const displayShowGalleryQr =
    typeof body.displayShowGalleryQr === 'boolean'
      ? body.displayShowGalleryQr
      : Boolean(current.displayShowGalleryQr);
  const luckyDrawNonce =
    body.triggerLuckyDraw === true
      ? `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      : String(current.luckyDrawNonce || '');

  const next = {
    brandName: cleanNickname(body.brandName ?? current.brandName, 40) || current.brandName,
    eventName,
    subtitle,
    activeEventId,
    events,
    displayAnnouncement,
    displayShowGalleryQr,
    luckyDrawNonce,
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
