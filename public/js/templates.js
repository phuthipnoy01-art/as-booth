// ───── รวมเทมเพลตมาตรฐาน + กรอบบนโฮส R2 (Cloud Frames) + แคชออฟไลน์ใน IndexedDB ─────
import { BUILTIN_TEMPLATES, CANVAS_H, CANVAS_W, STRIP_W, fullText, stripText } from './layouts.js';
import { STORE_FRAMES, idb } from './db.js';
import { getSettings } from './settings.js';
import { loadImage } from './util.js';

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('asbooth-templates') : null;
const objectUrls = new Map(); // `${id}:${updatedAt}` → blob URL
const frameCache = new Map(); // frame URL → Promise<HTMLImageElement|null>

export const defaultTextFor = (kind) => (kind === 'strip' ? stripText(1500) : fullText(1490));

function normalizeCustom(rec) {
  const key = `${rec.id}:${rec.updatedAt || rec.createdAt || 0}`;
  let url = objectUrls.get(key);
  if (!url && rec.blob) {
    url = URL.createObjectURL(rec.blob);
    objectUrls.set(key, url);
  }
  const frameUrl = url || rec.imageUrl || null;
  return {
    ...rec,
    builtin: false,
    source: rec.source === 'cloud' ? 'cloud' : 'local',
    frame: frameUrl,
    width: rec.kind === 'strip' ? STRIP_W : CANVAS_W,
    height: CANVAS_H,
    bg: rec.bg || '#ffffff',
    text: rec.drawText ? defaultTextFor(rec.kind) : null,
    description: rec.kind === 'strip' ? `แถบ 2x6 นิ้ว x 2 · ${rec.slots.length} ภาพ` : `กระดาษ 4x6 · ${rec.slots.length} ภาพ`,
  };
}

/** ดึงรายการกรอบรูปบนโฮส R2 (มี timeout สั้น ๆ เพื่อไม่ให้ตู้ค้างตอนออฟไลน์) */
async function fetchCloudFrames(timeoutMs = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch('/api/frames', { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.frames) ? data.frames : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** แคชไฟล์ PNG ของกรอบบนโฮสลง IndexedDB เบื้องหลัง เพื่อให้เปิดใช้ได้แม้ออฟไลน์ */
function cacheCloudFrameBlob(cf) {
  if (!cf?.imageUrl) return;
  fetch(cf.imageUrl)
    .then((r) => (r.ok ? r.blob() : null))
    .then((blob) => {
      if (!blob) return;
      return idb.put(STORE_FRAMES, { ...cf, source: 'cloud', blob });
    })
    .catch(() => {});
}

export async function loadAllTemplates() {
  let local = [];
  try {
    local = await idb.getAll(STORE_FRAMES);
  } catch (err) {
    console.warn('โหลดกรอบจาก IndexedDB ไม่สำเร็จ', err);
  }

  const cloud = await fetchCloudFrames();
  let custom = [];

  if (cloud) {
    const localMap = new Map(local.map((r) => [r.id, r]));
    const cloudIds = new Set(cloud.map((c) => c.id));

    // ลบแคชกรอบ Cloud ที่ถูกลบออกจากโฮสแล้ว
    for (const r of local) {
      if (r.source === 'cloud' && !cloudIds.has(r.id)) {
        idb.delete(STORE_FRAMES, r.id).catch(() => {});
      }
    }

    // รวมกรอบจากโฮส (ใช้ blob ในแคชถ้าเวอร์ชันตรงกัน และแคชเบื้องหลังถ้ายังไม่มี)
    const mergedCloud = cloud.map((cf) => {
      const cached = localMap.get(cf.id);
      if (cached?.blob && cached.updatedAt === cf.updatedAt) {
        return { ...cf, source: 'cloud', blob: cached.blob };
      }
      cacheCloudFrameBlob(cf);
      return { ...cf, source: 'cloud', blob: null };
    });

    // คงกรอบเฉพาะเครื่องที่ยังไม่เคยอัปขึ้นโฮสไว้ เพื่อให้ผู้ดูแลกด "อัปขึ้นโฮส" ได้
    const localOnly = local.filter((r) => r.source !== 'cloud' && !cloudIds.has(r.id));
    custom = [...mergedCloud, ...localOnly];
  } else {
    // ออฟไลน์ → ใช้กรอบทั้งหมดที่แคชไว้ใน IndexedDB (ทั้ง Cloud ที่แคชไว้ + Local)
    custom = local;
  }

  custom.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return [...BUILTIN_TEMPLATES.map((t) => ({ ...t, builtin: true, source: 'builtin' })), ...custom.map(normalizeCustom)];
}

export function enabledTemplates(all) {
  const disabled = new Set(getSettings().templates.disabled || []);
  const list = all.filter((t) => !disabled.has(t.id) && t.slots?.length);
  return list.length ? list : all.slice(0, 1);
}

export function getFrameImage(tpl) {
  if (!tpl?.frame) return Promise.resolve(null);
  if (!frameCache.has(tpl.frame)) {
    frameCache.set(
      tpl.frame,
      loadImage(tpl.frame).catch((err) => {
        console.warn(err);
        frameCache.delete(tpl.frame);
        return null;
      }),
    );
  }
  return frameCache.get(tpl.frame);
}

/** บันทึกกรอบขึ้นโฮส Cloudflare R2 (ใช้ได้ทุกเครื่อง) + แคชลง IndexedDB */
export async function saveCloudTemplate(rec, adminPin) {
  const fd = new FormData();
  if (rec.id) fd.append('id', rec.id);
  fd.append('name', rec.name || 'กรอบของฉัน');
  fd.append('kind', rec.kind === 'strip' ? 'strip' : 'full');
  fd.append('slots', JSON.stringify(rec.slots || []));
  fd.append('drawText', rec.drawText ? '1' : '0');
  fd.append('bg', rec.bg || '#ffffff');
  if (rec.blob) fd.append('file', rec.blob, `${rec.id || 'frame'}.png`);

  const res = await fetch('/api/frames', {
    method: 'POST',
    headers: { 'X-Admin-Pin': adminPin || '' },
    body: fd,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const saved = data.frame;
  let blob = rec.blob || null;
  if (!blob && saved.imageUrl) {
    blob = await fetch(saved.imageUrl)
      .then((r) => (r.ok ? r.blob() : null))
      .catch(() => null);
  }
  try {
    await idb.put(STORE_FRAMES, { ...saved, source: 'cloud', blob });
  } catch {
    /* ignore */
  }
  frameCache.clear();
  channel?.postMessage('changed');
  return saved;
}

/** ลบกรอบออกจากโฮส R2 และแคชในเครื่อง */
export async function deleteCloudTemplate(id, adminPin) {
  const res = await fetch(`/api/frames/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Pin': adminPin || '' },
  });
  if (!res.ok && res.status !== 404) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  await idb.delete(STORE_FRAMES, id).catch(() => {});
  frameCache.clear();
  channel?.postMessage('changed');
}

export async function saveCustomTemplate(rec) {
  const now = Date.now();
  await idb.put(STORE_FRAMES, { createdAt: now, source: 'local', ...rec, updatedAt: now });
  frameCache.clear();
  channel?.postMessage('changed');
}

export async function deleteCustomTemplate(id) {
  await idb.delete(STORE_FRAMES, id);
  frameCache.clear();
  channel?.postMessage('changed');
}

/** แจ้งเตือนเมื่อแท็บอื่น (เช่น /admin) เพิ่ม/ลบกรอบรูป */
export function onTemplatesChanged(fn) {
  channel?.addEventListener('message', () => fn());
}
