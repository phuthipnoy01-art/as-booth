// ───── รวมเทมเพลตมาตรฐาน + กรอบที่อัปโหลดเอง (IndexedDB) ─────
import { BUILTIN_TEMPLATES, CANVAS_H, CANVAS_W, STRIP_W, fullText, stripText } from './layouts.js';
import { STORE_FRAMES, idb } from './db.js';
import { getSettings } from './settings.js';
import { loadImage } from './util.js';

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('asbooth-templates') : null;
const objectUrls = new Map(); // `${id}:${updatedAt}` → blob URL
const frameCache = new Map(); // frame URL → Promise<HTMLImageElement|null>

export const defaultTextFor = (kind) => (kind === 'strip' ? stripText(1500) : fullText(1490));

function normalizeCustom(rec) {
  const key = `${rec.id}:${rec.updatedAt || rec.createdAt}`;
  let url = objectUrls.get(key);
  if (!url && rec.blob) {
    url = URL.createObjectURL(rec.blob);
    objectUrls.set(key, url);
  }
  return {
    ...rec,
    builtin: false,
    frame: url || null,
    width: rec.kind === 'strip' ? STRIP_W : CANVAS_W,
    height: CANVAS_H,
    bg: rec.bg || '#ffffff',
    text: rec.drawText ? defaultTextFor(rec.kind) : null,
    description: rec.kind === 'strip' ? `แถบ 2x6 นิ้ว x 2 · ${rec.slots.length} ภาพ` : `กระดาษ 4x6 · ${rec.slots.length} ภาพ`,
  };
}

export async function loadAllTemplates() {
  let custom = [];
  try {
    custom = await idb.getAll(STORE_FRAMES);
  } catch (err) {
    console.warn('โหลดกรอบจาก IndexedDB ไม่สำเร็จ', err);
  }
  custom.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return [...BUILTIN_TEMPLATES.map((t) => ({ ...t, builtin: true })), ...custom.map(normalizeCustom)];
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

export async function saveCustomTemplate(rec) {
  const now = Date.now();
  await idb.put(STORE_FRAMES, { createdAt: now, ...rec, updatedAt: now });
  channel?.postMessage('changed');
}

export async function deleteCustomTemplate(id) {
  await idb.delete(STORE_FRAMES, id);
  channel?.postMessage('changed');
}

/** แจ้งเตือนเมื่อแท็บอื่น (เช่น /admin) เพิ่ม/ลบกรอบรูป */
export function onTemplatesChanged(fn) {
  channel?.addEventListener('message', () => fn());
}
