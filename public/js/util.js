// ───── ฟังก์ชันช่วยทั่วไป ─────

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** escape ข้อความก่อนใส่ใน innerHTML ทุกครั้ง (กัน XSS จากชื่อผู้ถ่าย) */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function randomString(len = 8, alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789') {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * ID ภาพ = เวลาแบบนับถอยหลัง (13 หลัก) + สุ่ม 8 ตัว
 * → เรียงตามตัวอักษรแล้วภาพใหม่อยู่บนสุด (R2 list คืนภาพล่าสุดก่อน)
 */
export function newPhotoId(date = new Date()) {
  const rev = String(9999999999999 - date.getTime()).padStart(13, '0');
  return `${rev}-${randomString(8)}`;
}

export const fmtTime = (iso) =>
  iso ? `${new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.` : '';

export const fmtDateThai = (d = new Date()) =>
  d.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });

export function fileStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 1 : 2)} MB`;
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.9) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality),
  );
}

/**
 * บีบอัดภาพจาก Canvas แบบอัจฉริยะ: คงความละเอียดเต็ม (ไม่ย่อภาพ) แต่ลดขนาดไฟล์โดยรักษาความคมชัด
 * - เข้ารหัสครั้งแรกที่ startQuality หากเล็กกว่า targetBytes แล้วจบในรอบเดียว
 * - หากใหญ่กว่า targetBytes จะหาค่า quality สูงสุดในช่วง [minQuality, startQuality] ที่ได้ขนาดตามเป้า
 *   (ไม่ลดต่ำกว่า minQuality เพื่อไม่ให้ภาพแตกหรือเบลอ)
 * - หากขอ image/webp แล้วเบราว์เซอร์ไม่รองรับ จะสลับเป็น image/jpeg ให้อัตโนมัติ
 */
export async function compressCanvas(
  canvas,
  { type = 'image/jpeg', startQuality = 0.84, minQuality = 0.75, targetBytes = 0, steps = 3 } = {},
) {
  let mime = type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  let first = await canvasToBlob(canvas, mime, startQuality);
  if (mime === 'image/webp' && first.type !== 'image/webp') {
    mime = 'image/jpeg';
    first = await canvasToBlob(canvas, mime, startQuality);
  }
  if (!targetBytes || first.size <= targetBytes || startQuality <= minQuality) return first;

  let lo = minQuality;
  let hi = startQuality;
  let best = null;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    const candidate = await canvasToBlob(canvas, mime, mid);
    if (candidate.size <= targetBytes) {
      best = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  if (best) return best;
  const floor = await canvasToBlob(canvas, mime, minQuality);
  return floor.size < first.size ? floor : first;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`โหลดภาพไม่สำเร็จ: ${src}`));
    img.src = src;
  });
}

/** ต่อ URL สาธารณะ (ใช้ทำ QR) — ใช้ค่าที่ตั้งไว้ หรือโดเมนปัจจุบัน */
export function publicUrl(path, base = '') {
  const origin = (base || location.origin).replace(/\/+$/, '');
  return `${origin}${path}`;
}

// ───── Toast ─────
export function toast(message, type = 'info', ms = 2800) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[200] flex flex-col items-center gap-2 pointer-events-none';
    document.body.appendChild(host);
  }
  const colors = {
    info: 'bg-ink-900/95 text-white ring-1 ring-white/10',
    success: 'bg-emerald-600/95 text-white ring-1 ring-white/15',
    warn: 'bg-amber-500/95 text-white ring-1 ring-white/15',
    error: 'bg-rose-600/95 text-white ring-1 ring-white/15',
  };
  const el = document.createElement('div');
  el.className = `animate-slide-up rounded-full px-5 py-2.5 text-sm font-semibold shadow-2xl backdrop-blur-xl sm:text-base ${colors[type] || colors.info}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    setTimeout(() => el.remove(), 320);
  }, ms);
}

// ───── Confirm dialog (ใช้แทน window.confirm ให้เหมาะกับจอสัมผัส) ─────
export function confirmDialog({ title = 'ยืนยัน', message = '', okText = 'ตกลง', cancelText = 'ยกเลิก', danger = false } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'fixed inset-0 z-[300] grid place-items-center bg-ink-950/60 backdrop-blur-sm p-6 animate-fade-in';
    wrap.innerHTML = `
      <div class="card w-full max-w-md p-8 animate-pop-in">
        <h3 class="text-2xl font-bold text-ink-900">${esc(title)}</h3>
        <p class="mt-3 text-ink-600 text-lg">${esc(message)}</p>
        <div class="mt-8 grid grid-cols-2 gap-3">
          <button class="btn btn-secondary btn-md" data-v="0">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-md" data-v="1">${esc(okText)}</button>
        </div>
      </div>`;
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b && e.target !== wrap) return;
      wrap.remove();
      resolve(b?.dataset.v === '1');
    });
    document.body.appendChild(wrap);
  });
}

/** ขอให้หน้าจอไม่ดับ (Screen Wake Lock) */
export async function keepScreenAwake() {
  if (!('wakeLock' in navigator)) return;
  let lock = null;
  const request = async () => {
    try {
      lock = await navigator.wakeLock.request('screen');
    } catch {
      /* ignore */
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!lock || lock.released)) request();
  });
  await request();
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('SW register failed', err));
  });
}
