// ─────────────────────────────────────────────────────────────
//  หน้าตั้งค่าและควบคุมสำหรับผู้จัดงาน (Hidden Admin Panel)
//  เข้าถึง: แตะมุมซ้ายบน 5 ครั้งติดกัน หรือ Ctrl + Shift + A  → ใส่ PIN (เริ่มต้น 1234)
// ─────────────────────────────────────────────────────────────
import { CANVAS_H, CANVAS_W, FILTERS, SLOT_PRESETS, STRIP_W } from './layouts.js';
import { DEFAULT_SETTINGS, getPath, getSettings, replaceSettings, resetSettings, setSetting } from './settings.js';
import { deleteCustomTemplate, saveCustomTemplate } from './templates.js';
import { composeSheet, makePlaceholder, renderTemplatePreview, roundRectPath } from './compositor.js';
import * as camera from './camera.js';
import { imageBoxMm, printImage, printTestBorder } from './print.js';
import { icon } from './icons.js';
import { $, $$, confirmDialog, downloadBlob, esc, fileStamp, fmtTime, loadImage, randomString, toast } from './util.js';

const S = () => getSettings();
let ctx = null;
let root = null;
let serverPin = '';
let activeTab = 'general';
let editor = null;
let galleryCache = null;
const queueUrls = [];

const TABS = [
  ['general', 'ทั่วไป', 'sliders'],
  ['camera', 'กล้อง', 'camera'],
  ['frames', 'กรอบรูป', 'grid'],
  ['print', 'การพิมพ์', 'printer'],
  ['gallery', 'จอประชาสัมพันธ์', 'monitor'],
  ['system', 'ระบบ', 'power'],
];

export function initAdmin(context) {
  ctx = context;
  root = document.getElementById('adminRoot');

  // หน้า /admin แยก: เปิด PIN ทันที
  if (ctx.standalone) {
    requestOpen();
    return;
  }

  // แตะมุมซ้ายบน 5 ครั้งภายใน 3 วินาที
  const taps = [];
  document.getElementById('adminHotspot')?.addEventListener('pointerdown', () => {
    const now = Date.now();
    taps.push(now);
    while (taps.length && now - taps[0] > 3000) taps.shift();
    if (taps.length >= 5) {
      taps.length = 0;
      requestOpen();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
      e.preventDefault();
      requestOpen();
    }
  });
}

function requestOpen() {
  if (root.childElementCount || document.getElementById('pinPad')) return;
  ctx.onOpenChange(true);
  showPinPad();
}

// ═════════ PIN Pad ═════════
function showPinPad() {
  let pin = '';
  const wrap = document.createElement('div');
  wrap.id = 'pinPad';
  wrap.className = `fixed inset-0 z-[250] grid place-items-center animate-fade-in ${ctx.standalone ? 'bg-aurora' : 'bg-ink-950/70 backdrop-blur-md'}`;
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'cancel', '0', 'del'];
  wrap.innerHTML = `
    <div class="card w-[22rem] bg-white/90 p-8 text-center animate-pop-in" data-box>
      <div class="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-brand-br text-white shadow-lg shadow-pink-500/30">${icon('lock', 'w-8 h-8')}</div>
      <h3 class="mt-4 text-2xl font-bold">สำหรับ<span class="text-gradient">ผู้ดูแลระบบ</span></h3>
      <p class="text-ink-500">ใส่ PIN เพื่อเข้าหน้าตั้งค่า</p>
      <div data-dots class="my-6 flex h-6 justify-center gap-3"></div>
      <div class="grid grid-cols-3 gap-3">
        ${keys
          .map((k) => {
            if (k === 'cancel') return `<button data-k="cancel" class="btn btn-ghost h-16 text-base text-ink-500">ยกเลิก</button>`;
            if (k === 'del') return `<button data-k="del" class="btn btn-ghost h-16">${icon('backspace', 'w-7 h-7')}</button>`;
            return `<button data-k="${k}" class="btn btn-secondary h-16 text-2xl">${k}</button>`;
          })
          .join('')}
      </div>
      <button data-k="ok" class="btn btn-primary btn-md mt-4 w-full">เข้าสู่ระบบ</button>
    </div>`;
  document.body.appendChild(wrap);
  const dots = wrap.querySelector('[data-dots]');
  const render = () => {
    dots.innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) =>
      `<span class="h-4 w-4 rounded-full ${i < pin.length ? 'bg-gradient-to-br from-pink-500 to-purple-600 scale-110' : 'bg-ink-200'} transition"></span>`,
    ).join('');
  };
  const close = (opened) => {
    wrap.remove();
    window.removeEventListener('keydown', onKey, true);
    if (!opened) ctx.onOpenChange(false);
  };
  const submit = () => {
    if (pin && pin === String(S().adminPin)) {
      serverPin = serverPin || pin;
      close(true);
      openPanel();
    } else {
      const box = wrap.querySelector('[data-box]');
      box.animate([{ transform: 'translateX(-10px)' }, { transform: 'translateX(10px)' }, { transform: 'none' }], { duration: 250, iterations: 2 });
      pin = '';
      render();
      toast('PIN ไม่ถูกต้อง', 'error');
    }
  };
  const press = (k) => {
    if (k === 'cancel') return close(false);
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 12) pin += k;
    render();
  };
  const onKey = (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
    else if (e.key === 'Enter') press('ok');
    else if (e.key === 'Escape') press('cancel');
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (b) press(b.dataset.k);
  });
  window.addEventListener('keydown', onKey, true);
  render();
}

// ═════════ Panel shell ═════════
function openPanel() {
  const standalone = !!ctx.standalone;
  root.innerHTML = `
    <div class="fixed inset-0 z-[200] animate-fade-in ${standalone ? 'bg-aurora p-0 lg:p-5' : 'bg-ink-950/60 p-3 backdrop-blur-md lg:p-6'}">
      <div class="mx-auto flex h-full max-w-[92rem] overflow-hidden bg-white/80 shadow-2xl shadow-purple-900/20 ring-1 ring-white/80 backdrop-blur-xl ${standalone ? 'lg:rounded-[2rem]' : 'rounded-[2rem]'}">
        <aside class="flex w-64 shrink-0 flex-col border-r border-white/70 bg-gradient-to-b from-pink-50/90 via-fuchsia-50/80 to-purple-100/80 p-4">
          <a href="/" class="mb-6 flex items-center gap-3 rounded-2xl px-2 py-1 transition hover:bg-white/60" title="กลับเมนูหลัก">
            <div class="grid h-11 w-11 place-items-center rounded-xl bg-brand-br text-white shadow-lg shadow-pink-500/30">${icon('sliders', 'w-5 h-5')}</div>
            <div><div class="font-bold leading-tight">${esc(S().brandName)}</div><div class="text-xs text-pink-600">Admin Panel</div></div>
          </a>
          <nav class="flex flex-col gap-1" data-tabs>
            ${TABS.map(([id, label, ic]) => `<button class="admin-tab" data-tab="${id}">${icon(ic, 'w-5 h-5')} ${label}</button>`).join('')}
          </nav>
          <div class="mt-auto flex flex-col gap-2">
            <p class="px-2 text-xs font-semibold uppercase tracking-wider text-ink-400">ไปที่</p>
            <a href="/" class="btn btn-secondary btn-sm justify-start">${icon('grid', 'w-4 h-4 text-pink-500')} เมนูหลัก</a>
            ${standalone ? `<a href="/booth" class="btn btn-secondary btn-sm justify-start">${icon('camera', 'w-4 h-4 text-pink-500')} ตู้ถ่ายรูป</a>` : ''}
            <a href="/display" target="_blank" rel="noopener" class="btn btn-secondary btn-sm justify-start">${icon('monitor', 'w-4 h-4 text-pink-500')} จอประชาสัมพันธ์ ${icon('external', 'w-3.5 h-3.5 ml-auto text-ink-400')}</a>
            <button class="btn btn-primary btn-md mt-2" data-close>${icon(standalone ? 'left' : 'check', 'w-5 h-5')} ${standalone ? 'กลับเมนูหลัก' : 'บันทึก & ปิด'}</button>
          </div>
        </aside>
        <main class="scrollbar-thin min-w-0 flex-1 overflow-y-auto p-6 lg:p-10" data-main></main>
      </div>
    </div>`;
  root.querySelector('[data-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) showTab(b.dataset.tab);
  });
  root.querySelector('[data-close]').addEventListener('click', closePanel);
  showTab(activeTab);
}

function closePanel() {
  const v = root.querySelector('video');
  if (v) camera.detachVideo(v);
  queueUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  ctx.releaseCamera?.();
  root.innerHTML = '';
  ctx.onOpenChange(false);
}

const main = () => root.querySelector('[data-main]');

function showTab(id) {
  if (activeTab === 'camera' && id !== 'camera') ctx.releaseCamera?.();
  activeTab = id;
  $$('[data-tab]', root).forEach((b) => b.classList.toggle('is-active', b.dataset.tab === id));
  const v = root.querySelector('video');
  if (v) camera.detachVideo(v);
  const m = main();
  m.scrollTop = 0;
  ({ general: tabGeneral, camera: tabCamera, frames: tabFrames, print: tabPrint, gallery: tabGallery, system: tabSystem })[id](m);
}

// ═════════ Form helpers (data-bind → settings) ═════════
const section = (title, body, desc = '') => `
  <section class="mb-8">
    <h3 class="text-lg font-bold text-ink-900">${title}</h3>
    ${desc ? `<p class="mb-2 text-sm text-ink-500">${desc}</p>` : ''}
    <div class="mt-2 rounded-2xl bg-white/90 px-5 shadow-sm shadow-purple-900/5 ring-1 ring-ink-100">${body}</div>
  </section>`;
const row = (label, control, hint = '') => `
  <div class="admin-row">
    <div class="min-w-0"><div class="font-medium text-ink-800">${label}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>
    <div class="shrink-0">${control}</div>
  </div>`;
const sw = (path) => `<input type="checkbox" class="switch" data-bind="${path}" data-type="bool" />`;
const txt = (path, attrs = '') => `<input class="input w-80 max-w-full" data-bind="${path}" data-type="text" ${attrs} />`;
const num = (path, min, max, step = 1) => `<input type="number" class="input w-28" data-bind="${path}" data-type="number" min="${min}" max="${max}" step="${step}" />`;
const sel = (path, opts, type = 'text') =>
  `<select class="input w-60" data-bind="${path}" data-type="${type}">${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`;
const range = (path, min, max, step, unit) => `
  <div class="flex w-80 items-center gap-3">
    <input type="range" class="range" data-bind="${path}" data-type="number" min="${min}" max="${max}" step="${step}" />
    <output data-out="${path}" class="w-14 text-right font-semibold tabular-nums"></output><span class="w-8 text-sm text-ink-500">${unit}</span>
  </div>`;

function bindForm(container, onChange) {
  $$('[data-bind]', container).forEach((el) => {
    const path = el.dataset.bind;
    const type = el.dataset.type;
    const v = getPath(path);
    if (type === 'bool') el.checked = !!v;
    else el.value = v ?? '';
    const out = container.querySelector(`[data-out="${path}"]`);
    if (out) out.textContent = v;
    const handler = () => {
      let val = el.value;
      if (type === 'bool') val = el.checked;
      if (type === 'number') {
        val = Number(el.value);
        if (!Number.isFinite(val)) return;
        if (el.min !== '') val = Math.max(Number(el.min), val);
        if (el.max !== '') val = Math.min(Number(el.max), val);
      }
      setSetting(path, val);
      if (out) out.textContent = val;
      onChange?.(path, val);
    };
    el.addEventListener(type === 'text' ? 'input' : 'change', handler);
    if (el.type === 'range') el.addEventListener('input', handler);
  });
}

async function adminApi(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'X-Admin-Pin': serverPin, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ═════════ Tab: ทั่วไป ═════════
function tabGeneral(m) {
  m.innerHTML = `
    <h2 class="mb-6 text-3xl font-bold">ตั้งค่าทั่วไป</h2>
    ${section(
      'ชื่องาน & ข้อความ',
      row('ชื่อระบบที่แสดง', txt('brandName', 'maxlength="40"'), 'แสดงบนหน้าแรก กรอบรูป และหน้าดาวน์โหลด') +
        row('ชื่องาน', txt('eventName', 'maxlength="80"')) +
        row('ข้อความต้อนรับ', txt('subtitle', 'maxlength="120"')) +
        row(
          'ซิงก์ชื่องานไปยังจอประชาสัมพันธ์',
          `<button class="btn btn-secondary btn-sm" data-sync>${icon('cloud', 'w-4 h-4')} ส่งขึ้นเซิร์ฟเวอร์</button>`,
          'ใช้ Admin PIN ของเซิร์ฟเวอร์ (ADMIN_PIN) — จอประชาสัมพันธ์และหน้าดาวน์โหลดจะแสดงชื่องานนี้',
        ),
    )}
    ${section(
      'ระบุตัวตน (Check-in)',
      row('เปิดช่องกรอก "ชื่อเล่น หรือ ห้อง/แผนก"', sw('checkin.enabled'), 'ไม่บังคับกรอก ผู้ใช้กดข้ามได้') +
        row('ค่าเริ่มต้น "แสดงภาพบนจอประชาสัมพันธ์"', sw('checkin.defaultShow')),
    )}
    ${section(
      'การถ่ายภาพ',
      row('เวลานับถอยหลัง', sel('capture.countdown', [['3', '3 วินาที'], ['5', '5 วินาที'], ['10', '10 วินาที']], 'number')) +
        row('พักระหว่างภาพ (วินาที)', num('capture.betweenShots', 0.3, 5, 0.1)) +
        row('ฟิลเตอร์เริ่มต้น', sel('defaultFilter', FILTERS.map((f) => [f.id, f.name]))) +
        row('เสียงบี๊บ/ชัตเตอร์', sw('capture.sound')) +
        row('ระดับเสียง', range('capture.volume', 0, 1, 0.1, '')) +
        row('Screen Flash (จอขาววาบเพิ่มแสง)', sw('capture.flash')) +
        row('เพิ่มความคมภาพจากกล้อง', sw('capture.sharpen'), 'เว็บแคมส่วนใหญ่ภาพนุ่ม ช่วยให้ภาพดูชัดขึ้น (ปิดถ้าเห็นนอยส์มาก)') +
        row('กลับหน้าแรกอัตโนมัติเมื่อไม่มีการใช้งาน', num('autoResetSec', 15, 600, 5), 'หน่วยวินาที (ค่าเริ่มต้น 45)'),
    )}
    ${section(
      'การส่งไฟล์',
      row('อัปโหลดขึ้น Cloudflare R2 + แสดง QR Code', sw('delivery.upload'), 'ปิด = โหมดออฟไลน์ล้วน (ถ่าย/ปริ้นต์/เซฟลงเครื่อง)') +
        row(
          'ความคมชัดของไฟล์ภาพ',
          sel('delivery.quality', [['high', 'คมชัดสูง · 2400x3600 (แนะนำ)'], ['standard', 'มาตรฐาน · 1200x1800 (ไฟล์เล็ก)']]),
          'คมชัดสูง: ไฟล์ละ ~2–4 MB · Photo Strip 2x6 = 1200x3600 · ใช้ทั้งไฟล์ดาวน์โหลดและงานปริ้นต์',
        ) +
        row('Photo Strip: ไฟล์ดิจิทัลเป็นแถบเดี่ยว 2x6', sw('delivery.stripSingle'), 'ปิด = ไฟล์ 4x6 ที่มี 2 แถบเหมือนตอนปริ้นต์') +
        row('Auto-Save ไฟล์ .jpg ลงเครื่อง', sw('delivery.autoSave'), 'บันทึกลงโฟลเดอร์ Downloads (ปิด "ถามตำแหน่งที่จะบันทึก" ใน Chrome)') +
        row('Upload Key', txt('delivery.uploadKey', 'type="password" autocomplete="off" placeholder="(ไม่บังคับ)"'), 'ต้องตรงกับ Secret UPLOAD_KEY บนเซิร์ฟเวอร์ (ถ้าตั้งไว้)') +
        row('Public URL สำหรับ QR', txt('delivery.publicBaseUrl', 'placeholder="เว้นว่าง = ใช้โดเมนปัจจุบัน"'), 'เช่น https://photo.example.com'),
    )}`;
  bindForm(m);
  m.querySelector('[data-sync]').addEventListener('click', async () => {
    try {
      const s = S();
      await adminApi('/api/config', { method: 'PUT', body: { brandName: s.brandName, eventName: s.eventName, subtitle: s.subtitle } });
      toast('ซิงก์ชื่องานแล้ว ✓', 'success');
    } catch (err) {
      toast(`ซิงก์ไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  });
}

// ═════════ Tab: กล้อง ═════════
async function tabCamera(m) {
  m.innerHTML = `
    <h2 class="mb-6 text-3xl font-bold">ตั้งค่ากล้อง</h2>
    <div class="grid gap-8 xl:grid-cols-[1fr_24rem]">
      <div>
        ${section(
          'อุปกรณ์',
          row('เว็บแคม', `<select class="input w-72" data-cam-select><option value="">อัตโนมัติ (ตัวแรกที่พบ)</option></select>`) +
            row(
              'ความละเอียด',
              sel('camera.resolution', [['2160p', '4K (3840x2160) ถ้ากล้องรองรับ'], ['1080p', '1080p (1920x1080) แนะนำ'], ['720p', '720p (1280x720)']]),
              'ยิ่งสูงภาพยิ่งคม — ดูค่าที่กล้องให้จริงใต้ภาพตัวอย่าง',
            ) +
            row('กล้องจำลอง (ทดสอบเมื่อไม่มีเว็บแคม)', sw('camera.demo')),
        )}
        ${section(
          'Mirror Mode',
          row('พรีวิวกลับด้านเหมือนกระจก', sw('camera.mirrorPreview'), 'ผู้ใช้เห็นตัวเองเหมือนส่องกระจก (แนะนำให้เปิด)') +
            row('กลับด้านรูปจริง', sw('camera.mirrorOutput'), 'ปิด = ตัวหนังสือในรูปอ่านได้ถูกต้อง (แนะนำให้ปิด)'),
        )}
      </div>
      <div>
        <div class="relative aspect-video overflow-hidden rounded-2xl bg-ink-900">
          <video class="mirrorable h-full w-full object-cover ${S().camera.mirrorPreview ? 'mirror' : ''}" muted playsinline autoplay data-cam-video></video>
        </div>
        <p class="mt-2 text-sm text-ink-500" data-cam-info></p>
        <button class="btn btn-secondary btn-sm mt-3" data-cam-restart>${icon('refresh', 'w-4 h-4')} เริ่มกล้องใหม่</button>
      </div>
    </div>`;

  const video = m.querySelector('[data-cam-video]');
  const info = m.querySelector('[data-cam-info]');
  const refresh = async () => {
    await camera.attachVideo(video);
    video.classList.toggle('mirror', !!S().camera.mirrorPreview);
    const track = camera.getStream()?.getVideoTracks()[0];
    const st = track?.getSettings?.() || {};
    const low = track && st.height && Math.min(st.width, st.height) < 1080;
    info.innerHTML = track
      ? `${esc(track.label || 'กล้อง')} · <b>${st.width || '?'}x${st.height || '?'}</b> @ ${Math.round(st.frameRate || 0)}fps` +
        (low ? `<span class="mt-1 block rounded-lg bg-amber-50 px-2 py-1 text-amber-800 ring-1 ring-amber-200">⚠ กล้องให้ภาพต่ำกว่า 1080p — ภาพที่ได้จะไม่คม ลองเลือก 1080p/4K หรือใช้เว็บแคม Full HD</span>` : '')
      : 'กล้องยังไม่ทำงาน';
  };
  let timer;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await ctx.restartCamera();
      refresh();
    }, 250);
  };
  bindForm(m, (path) => {
    if (path === 'camera.mirrorPreview') refresh();
    else if (path.startsWith('camera.') && path !== 'camera.mirrorOutput') restart();
  });

  const select = m.querySelector('[data-cam-select]');
  try {
    const cams = await camera.listCameras();
    cams.forEach((c, i) => select.insertAdjacentHTML('beforeend', `<option value="${esc(c.deviceId)}">${esc(c.label || `กล้อง ${i + 1}`)}</option>`));
  } catch {
    /* ignore */
  }
  select.value = S().camera.deviceId || '';
  select.addEventListener('change', () => {
    setSetting('camera.deviceId', select.value);
    restart();
  });
  m.querySelector('[data-cam-restart]').addEventListener('click', restart);
  if (!camera.getStream()) await ctx.restartCamera(); // หน้า /admin แยก: เปิดกล้องเฉพาะตอนอยู่แท็บนี้
  refresh();
}

// ═════════ Tab: กรอบรูป ═════════
async function tabFrames(m) {
  const all = ctx.getTemplates();
  const disabled = new Set(S().templates.disabled || []);
  m.innerHTML = `
    <h2 class="mb-6 text-3xl font-bold">จัดการกรอบรูป</h2>
    ${section('ตัวเลือก', row('เขียนชื่องาน + วันที่ลงบนกรอบมาตรฐานอัตโนมัติ', sw('templates.drawText')))}
    <section class="mb-10">
      <h3 class="text-lg font-bold">กรอบรูปทั้งหมด</h3>
      <p class="mb-3 text-sm text-ink-500">เปิด/ปิดกรอบที่ให้ผู้ใช้เลือก และกำหนดกรอบเริ่มต้น</p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4" data-tpl-grid>
        ${all
          .map(
            (t) => `
          <div class="rounded-2xl bg-white/90 p-3 shadow-sm ring-1 ring-ink-100 transition hover:shadow-lg hover:shadow-pink-500/10" data-id="${esc(t.id)}">
            <div class="relative aspect-[2/3] overflow-hidden rounded-xl bg-gradient-to-br from-pink-50 to-purple-50"><img data-prev class="absolute inset-0 h-full w-full object-contain p-1" alt="" /></div>
            <div class="mt-2 font-semibold leading-tight">${esc(t.name)}</div>
            <div class="text-xs text-ink-500">${t.builtin ? 'มาตรฐาน' : 'อัปโหลดเอง'} · ${t.kind === 'strip' ? 'Strip 2x6' : '4x6'} · ${t.slots.length} ช่อง</div>
            <div class="mt-3 flex items-center justify-between">
              <label class="flex items-center gap-2 text-sm"><input type="checkbox" class="switch" data-enable ${disabled.has(t.id) ? '' : 'checked'} /> ใช้งาน</label>
              <label class="flex items-center gap-1 text-sm"><input type="radio" name="defTpl" class="accent-purple-500" data-default ${S().templates.defaultId === t.id ? 'checked' : ''} /> ค่าเริ่มต้น</label>
            </div>
            <div class="mt-3 flex gap-2">
              ${
                t.builtin
                  ? `<a class="btn btn-secondary btn-sm flex-1" href="${esc(t.frame)}" download>${icon('download', 'w-4 h-4')} PNG ต้นแบบ</a>`
                  : `<button class="btn btn-secondary btn-sm flex-1" data-edit>แก้ไข</button><button class="btn btn-sm bg-rose-50 text-rose-600 hover:bg-rose-100" data-del>${icon('trash', 'w-4 h-4')}</button>`
              }
            </div>
          </div>`,
          )
          .join('')}
      </div>
    </section>
    <section class="rounded-3xl bg-gradient-to-br from-pink-50 to-purple-50 p-6 ring-1 ring-pink-100" data-editor></section>`;
  bindForm(m);

  const grid = m.querySelector('[data-tpl-grid]');
  all.forEach(async (t) => {
    const c = await renderTemplatePreview(t, { drawText: S().templates.drawText, eventName: S().eventName, brandName: S().brandName }, 260);
    const img = grid.querySelector(`[data-id="${CSS.escape(t.id)}"] [data-prev]`);
    if (img) img.src = c.toDataURL('image/jpeg', 0.8);
  });
  grid.addEventListener('change', (e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const id = card.dataset.id;
    if (e.target.matches('[data-enable]')) {
      const set = new Set(S().templates.disabled || []);
      e.target.checked ? set.delete(id) : set.add(id);
      setSetting('templates.disabled', [...set]);
    }
    if (e.target.matches('[data-default]')) setSetting('templates.defaultId', id);
  });
  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const tpl = all.find((t) => t.id === card.dataset.id);
    if (e.target.closest('[data-del]')) {
      if (!(await confirmDialog({ title: 'ลบกรอบรูปนี้?', message: tpl.name, okText: 'ลบ', danger: true }))) return;
      await deleteCustomTemplate(tpl.id);
      await ctx.reloadTemplates();
      tabFrames(m);
    }
    if (e.target.closest('[data-edit]')) {
      editor = { id: tpl.id, name: tpl.name, kind: tpl.kind, slots: structuredClone(tpl.slots), drawText: !!tpl.drawText, blob: tpl.blob, img: null, radius: medianRadius(tpl.slots) };
      editor.img = await loadImage(URL.createObjectURL(tpl.blob));
      renderEditor(m.querySelector('[data-editor]'));
      m.querySelector('[data-editor]').scrollIntoView({ behavior: 'smooth' });
    }
  });

  if (!editor) editor = { id: null, name: '', kind: 'full', slots: structuredClone(SLOT_PRESETS.full[0].slots), drawText: false, blob: null, img: null, radius: 0 };
  renderEditor(m.querySelector('[data-editor]'));
}

function renderEditor(box) {
  const ed = editor;
  const presets = SLOT_PRESETS[ed.kind];
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-lg font-bold">${ed.id ? 'แก้ไขกรอบรูป' : 'เพิ่มกรอบรูปของคุณเอง (.png โปร่งใส)'}</h3>
      ${ed.id ? `<button class="btn btn-ghost btn-sm" data-new>+ สร้างกรอบใหม่แทน</button>` : ''}
    </div>
    <p class="mt-1 text-sm text-ink-500">ออกแบบที่ <b>2400x3600 px</b> (4x6 นิ้ว @600DPI คมชัดสูง) หรือ 1200x1800 px · Photo Strip 2x6 ใช้ <b>1200x3600</b> หรือ 600x1800 — เจาะช่องรูปให้โปร่งใส</p>
    <div class="mt-5 grid gap-6 xl:grid-cols-[1fr_20rem]">
      <div class="space-y-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <div><label class="label">ไฟล์กรอบ (.png)</label><input type="file" accept="image/png" class="input pt-2" data-file /></div>
          <div><label class="label">ชื่อกรอบ</label><input class="input" data-name maxlength="40" value="${esc(ed.name)}" placeholder="เช่น กรอบงานปีใหม่" /></div>
          <div><label class="label">ประเภท</label>
            <select class="input" data-kind>
              <option value="full" ${ed.kind === 'full' ? 'selected' : ''}>4x6 นิ้ว เต็มใบ (1200x1800)</option>
              <option value="strip" ${ed.kind === 'strip' ? 'selected' : ''}>Photo Strip 2x6 (600x1800) → วางคู่ 2 แถบ</option>
            </select></div>
          <div><label class="label">Preset ช่องรูป</label>
            <div class="flex gap-2">
              <select class="input" data-preset><option value="">— เลือก Preset —</option>${presets.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
            </div></div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-secondary btn-sm" data-detect ${ed.img ? '' : 'disabled'}>${icon('scan', 'w-4 h-4')} ตรวจจับช่องจากพื้นที่โปร่งใสอัตโนมัติ</button>
          <button class="btn btn-secondary btn-sm" data-add>${icon('plus', 'w-4 h-4')} เพิ่มช่อง</button>
          <label class="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" class="switch" data-drawtext ${ed.drawText ? 'checked' : ''}/> เขียนชื่องาน/วันที่ทับ (ส่วนล่างของกรอบ)</label>
        </div>
        <div class="flex flex-wrap items-center gap-4 rounded-xl bg-white/90 px-4 py-3 ring-1 ring-ink-100">
          <div class="min-w-[11rem]">
            <div class="font-medium text-ink-800">มุมโค้งของช่องรูป</div>
            <div class="hint !mt-0">ให้ตรงกับความโค้งของรูในกรอบ (0 = มุมเหลี่ยม)</div>
          </div>
          <input type="range" class="range max-w-xs flex-1" min="0" max="200" step="1" value="${ed.radius || 0}" data-radius />
          <input type="number" class="input input-sm w-20" min="0" max="400" value="${ed.radius || 0}" data-radius-num />
          <span class="text-sm text-ink-500">px · ใช้กับทุกช่อง</span>
        </div>
        <div class="overflow-x-auto rounded-xl bg-white ring-1 ring-ink-200">
          <table class="w-full text-sm">
            <thead class="bg-ink-50 text-ink-500"><tr><th class="p-2">ช่อง</th><th>x</th><th>y</th><th>width</th><th>height</th><th>มุมโค้ง</th><th>สัดส่วน</th><th></th></tr></thead>
            <tbody data-slots>
              ${ed.slots
                .map(
                  (s, i) => `<tr class="border-t border-ink-100" data-i="${i}">
                    <td class="p-2 text-center font-bold text-purple-600">${i + 1}</td>
                    ${['x', 'y', 'w', 'h'].map((k) => `<td class="p-1"><input type="number" class="input input-sm w-24" data-k="${k}" value="${Math.round(s[k])}" /></td>`).join('')}
                    <td class="p-1"><input type="number" class="input input-sm w-20" min="0" data-k="r" value="${Math.round(s.r || 0)}" /></td>
                    <td class="p-1 text-center text-ink-500">${(s.w / s.h).toFixed(2)}</td>
                    <td class="p-1 text-right"><button class="btn btn-ghost btn-sm text-rose-500" data-rm>${icon('x', 'w-4 h-4')}</button></td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="flex gap-3">
          <button class="btn btn-primary btn-md" data-save>${icon('save', 'w-5 h-5')} บันทึกกรอบรูป</button>
        </div>
      </div>
      <div>
        <canvas data-canvas class="w-full rounded-xl bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:20px_20px] ring-1 ring-ink-200"></canvas>
        <p class="mt-2 text-xs text-ink-500">สีม่วง = ตำแหน่งช่องรูป (ตัดมุมโค้งตามค่าที่ตั้ง) · ถ้าเห็นลายตารางหมากรุกโผล่ที่มุมในรู แปลว่ามุมโค้งมากเกินไป</p>
      </div>
    </div>`;

  const canvas = box.querySelector('[data-canvas]');
  drawEditorPreview(canvas);

  box.querySelector('[data-new]')?.addEventListener('click', () => {
    editor = { id: null, name: '', kind: 'full', slots: structuredClone(SLOT_PRESETS.full[0].slots), drawText: false, blob: null, img: null, radius: 0 };
    renderEditor(box);
  });
  box.querySelector('[data-file]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png') return toast('รองรับเฉพาะไฟล์ .png', 'error');
    ed.blob = file;
    ed.img = await loadImage(URL.createObjectURL(file));
    const ratio = ed.img.naturalWidth / ed.img.naturalHeight;
    ed.kind = Math.abs(ratio - 1 / 3) < 0.05 ? 'strip' : 'full';
    if (!ed.name) ed.name = file.name.replace(/\.png$/i, '').slice(0, 40);
    const expect = ed.kind === 'strip' ? '600x1800' : '1200x1800';
    if (`${ed.img.naturalWidth}x${ed.img.naturalHeight}` !== expect && Math.abs(ratio - 2 / 3) > 0.02 && Math.abs(ratio - 1 / 3) > 0.02) {
      toast(`ขนาดไฟล์ ${ed.img.naturalWidth}x${ed.img.naturalHeight} ไม่ใช่สัดส่วน 2:3 หรือ 1:3 — ภาพอาจถูกยืด`, 'warn', 5000);
    }
    const found = detectSlots(ed.img, ed.kind);
    if (found.slots.length) {
      ed.slots = found.slots;
      ed.radius = found.radius;
      toast(`ตรวจพบช่องรูป ${found.slots.length} ช่อง${found.radius ? ` · มุมโค้ง ${found.radius}px` : ''}`, 'success');
    }
    renderEditor(box);
  });
  box.querySelector('[data-name]').addEventListener('input', (e) => {
    ed.name = e.target.value;
  });
  box.querySelector('[data-kind]').addEventListener('change', (e) => {
    ed.kind = e.target.value;
    ed.slots = withRadius(SLOT_PRESETS[ed.kind][0].slots, ed.radius);
    renderEditor(box);
  });
  box.querySelector('[data-preset]').addEventListener('change', (e) => {
    const p = SLOT_PRESETS[ed.kind].find((x) => x.id === e.target.value);
    if (p) ed.slots = withRadius(p.slots, ed.radius);
    renderEditor(box);
  });
  box.querySelector('[data-detect]').addEventListener('click', () => {
    const found = detectSlots(ed.img, ed.kind);
    if (!found.slots.length) return toast('ไม่พบพื้นที่โปร่งใส — กำหนดพิกัดเองหรือเลือก Preset', 'warn');
    ed.slots = found.slots;
    ed.radius = found.radius;
    toast(`ตรวจพบช่องรูป ${found.slots.length} ช่อง${found.radius ? ` · มุมโค้ง ${found.radius}px` : ''}`, 'success');
    renderEditor(box);
  });
  box.querySelector('[data-add]').addEventListener('click', () => {
    ed.slots.push({ x: 60, y: 60, w: ed.kind === 'strip' ? 480 : 500, h: 360, r: ed.radius || 0 });
    renderEditor(box);
  });
  box.querySelector('[data-drawtext]').addEventListener('change', (e) => {
    ed.drawText = e.target.checked;
  });
  const setAllRadius = (v) => {
    ed.radius = Math.max(0, Math.round(Number(v) || 0));
    ed.slots.forEach((sl) => (sl.r = ed.radius));
    box.querySelector('[data-radius]').value = ed.radius;
    box.querySelector('[data-radius-num]').value = ed.radius;
    box.querySelectorAll('[data-slots] [data-k="r"]').forEach((inp) => (inp.value = ed.radius));
    drawEditorPreview(canvas);
  };
  box.querySelector('[data-radius]').addEventListener('input', (e) => setAllRadius(e.target.value));
  box.querySelector('[data-radius-num]').addEventListener('input', (e) => setAllRadius(e.target.value));
  const tbody = box.querySelector('[data-slots]');
  tbody.addEventListener('input', (e) => {
    const tr = e.target.closest('[data-i]');
    if (!tr || !e.target.dataset.k) return;
    ed.slots[Number(tr.dataset.i)][e.target.dataset.k] = Math.max(0, Number(e.target.value) || 0);
    drawEditorPreview(canvas);
  });
  tbody.addEventListener('click', (e) => {
    const tr = e.target.closest('[data-i]');
    if (tr && e.target.closest('[data-rm]')) {
      ed.slots.splice(Number(tr.dataset.i), 1);
      renderEditor(box);
    }
  });
  box.querySelector('[data-save]').addEventListener('click', async () => {
    if (!ed.blob) return toast('กรุณาเลือกไฟล์กรอบ .png', 'warn');
    if (!ed.slots.length) return toast('ต้องมีช่องรูปอย่างน้อย 1 ช่อง', 'warn');
    const id = ed.id || `custom-${randomString(6)}`;
    await saveCustomTemplate({ id, name: ed.name || 'กรอบของฉัน', kind: ed.kind, slots: ed.slots, drawText: ed.drawText, blob: ed.blob, bg: '#ffffff' });
    await ctx.reloadTemplates();
    editor = null;
    toast('บันทึกกรอบรูปแล้ว ✓', 'success');
    tabFrames(main());
  });
}

function drawEditorPreview(canvas) {
  const ed = editor;
  const W = ed.kind === 'strip' ? STRIP_W : CANVAS_W;
  canvas.width = W / 3;
  canvas.height = CANVAS_H / 3;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.scale(1 / 3, 1 / 3);
  const rOf = (s) => Math.max(0, Math.min(Number(s.r) || 0, s.w / 2, s.h / 2));
  ed.slots.forEach((s) => {
    c.fillStyle = 'rgba(139, 92, 246, .45)';
    roundRectPath(c, s.x, s.y, s.w, s.h, rOf(s));
    c.fill();
  });
  if (ed.img) c.drawImage(ed.img, 0, 0, W, CANVAS_H);
  ed.slots.forEach((s, i) => {
    c.strokeStyle = '#7c3aed';
    c.lineWidth = 6;
    c.setLineDash([24, 14]);
    roundRectPath(c, s.x, s.y, s.w, s.h, rOf(s));
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = '#7c3aed';
    c.font = '800 90px Prompt, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(i + 1), s.x + s.w / 2, s.y + s.h / 2);
  });
  c.restore();
}

const withRadius = (slots, r) => structuredClone(slots).map((sl) => ({ ...sl, r: r || 0 }));

function medianRadius(slots) {
  const v = slots.map((sl) => Number(sl.r) || 0).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : 0;
}

/**
 * หาช่องรูปจากพื้นที่โปร่งใสของกรอบ PNG
 * 1) หาบริเวณโปร่งใส (Connected Components บนภาพย่อ 1/4)
 * 2) ขยับขอบให้แม่นที่ความละเอียดเต็ม + วัดความโค้งมุมจากแนวทแยงของแต่ละมุม
 * @returns {{slots: Array<{x,y,w,h,r}>, radius: number}}
 */
function detectSlots(img, kind) {
  if (!img) return { slots: [], radius: 0 };
  const W = kind === 'strip' ? STRIP_W : CANVAS_W;
  const H = CANVAS_H;
  const f = 4;
  const w = Math.ceil(W / f);
  const h = Math.ceil(H / f);
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0, w, h);
  const data = c.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] < 40 ? 1 : 0;
  const seen = new Uint8Array(w * h);
  const out = [];
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w;
      const y = (p - x) / w;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && mask[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (count < w * h * 0.008 || count / (bw * bh) < 0.6) continue; // เล็กเกินไป / ไม่ใช่สี่เหลี่ยม
    const x = Math.max(0, (minX - 1) * f);
    const y = Math.max(0, (minY - 1) * f);
    out.push({ x, y, w: Math.min(W - x, (bw + 2) * f), h: Math.min(H - y, (bh + 2) * f) });
  }
  out.sort((a, b) => (Math.abs(a.y - b.y) < 40 ? a.x - b.x : a.y - b.y)); // บน→ล่าง ซ้าย→ขวา

  // ── ความละเอียดเต็ม: ขอบจริง + มุมโค้ง ──
  const full = document.createElement('canvas');
  full.width = W;
  full.height = H;
  const fc = full.getContext('2d', { willReadFrequently: true });
  fc.drawImage(img, 0, 0, W, H);
  const A = fc.getImageData(0, 0, W, H).data;
  const clear = (x, y) => x >= 0 && y >= 0 && x < W && y < H && A[(y * W + x) * 4 + 3] < 40;
  const PAD = 4; // ขยายช่องเข้าไปใต้ขอบกรอบเล็กน้อย กันขอบขาว
  const hole = new Uint8Array(W * H); // ติดป้ายเฉพาะพิกเซลที่เป็น "รูเดียวกัน" กับจุดกลางช่อง
  const slots = out.map((b, idx) => {
    const tag = idx + 1;
    const x0 = Math.max(0, b.x - 8), y0 = Math.max(0, b.y - 8);
    const x1 = Math.min(W - 1, b.x + b.w + 8), y1 = Math.min(H - 1, b.y + b.h + 8);
    const cx = Math.round(b.x + b.w / 2);
    const cy = Math.round(b.y + b.h / 2);
    if (!clear(cx, cy)) return { ...b, r: 0 }; // กลางช่องมีลวดลายทับ → ใช้ค่าคร่าว ๆ
    // Flood fill ภายในกรอบสี่เหลี่ยมของช่อง (แยกรูออกจากพื้นที่โปร่งใสรอบนอก เช่น มุมนอกขอบโค้ง)
    let L = cx, R = cx, T = cy, B = cy;
    const st = [cy * W + cx];
    hole[cy * W + cx] = tag;
    while (st.length) {
      const q = st.pop();
      const qx = q % W;
      const qy = (q - qx) / W;
      if (qx < L) L = qx;
      if (qx > R) R = qx;
      if (qy < T) T = qy;
      if (qy > B) B = qy;
      if (qx > x0 && hole[q - 1] !== tag && clear(qx - 1, qy)) { hole[q - 1] = tag; st.push(q - 1); }
      if (qx < x1 && hole[q + 1] !== tag && clear(qx + 1, qy)) { hole[q + 1] = tag; st.push(q + 1); }
      if (qy > y0 && hole[q - W] !== tag && clear(qx, qy - 1)) { hole[q - W] = tag; st.push(q - W); }
      if (qy < y1 && hole[q + W] !== tag && clear(qx, qy + 1)) { hole[q + W] = tag; st.push(q + W); }
    }
    if (R - L < 20 || B - T < 20) return { ...b, r: 0 };
    // เดินตามแนวทแยงจากมุมกรอบสี่เหลี่ยมของรูเข้าไปจนเจอรู → t;  รัศมี r = t·(2+√2)
    const lim = Math.floor(Math.min(R - L, B - T) / 2);
    const inHole = (x, y) => hole[y * W + x] === tag;
    const diag = (sx, sy, dx, dy) => {
      let t = 0;
      while (t < lim && !inHole(sx + dx * t, sy + dy * t)) t++;
      return t * (2 + Math.SQRT2);
    };
    const rs = [diag(L, T, 1, 1), diag(R, T, -1, 1), diag(L, B, 1, -1), diag(R, B, -1, -1)].sort((a, b2) => a - b2);
    const rEst = (rs[1] + rs[2]) / 2; // ค่ากลางของ 4 มุม
    const r = rEst < 3 ? 0 : Math.round(rEst) + PAD;
    const x = Math.max(0, L - PAD);
    const y = Math.max(0, T - PAD);
    return { x, y, w: Math.min(W - x, R - L + 1 + PAD * 2), h: Math.min(H - y, B - T + 1 + PAD * 2), r };
  });
  return { slots, radius: medianRadius(slots) };
}

// ═════════ Tab: การพิมพ์ ═════════
function tabPrint(m) {
  m.innerHTML = `
    <h2 class="mb-2 text-3xl font-bold">Print Calibration</h2>
    <p class="mb-6 text-ink-500">ปรับให้เหมาะกับ Epson L3250 (พิมพ์แบบมีขอบ / Non-Borderless)</p>
    <div class="grid gap-8 xl:grid-cols-[1fr_22rem]">
      <div>
        ${section(
          'กระดาษ & ตำแหน่ง',
          row('โหมดกระดาษ', sel('print.paper', [['4x6', '4x6 นิ้ว (มีขอบปลอดภัย)'], ['a4', 'A4 (วาง 2 รูป 4x6 พร้อมเส้นตัด)']])) +
            row('Safe Margin', range('print.marginMm', 0, 10, 0.5, 'mm'), 'ขอบขาวรอบภาพ (เริ่มต้น 4 mm) กันโลโก้ริมกรอบถูกตัด') +
            row('Print Scale', range('print.scale', 85, 100, 1, '%')) +
            row('Offset X', range('print.offsetXmm', -5, 5, 0.5, 'mm'), 'ค่าบวก = เลื่อนไปทางขวา') +
            row('Offset Y', range('print.offsetYmm', -5, 5, 0.5, 'mm'), 'ค่าบวก = เลื่อนลง') +
            row('เส้นประตัดกลาง (Photo Strip 2x6)', sw('print.stripCutLine'), 'แสดงเฉพาะตอนปริ้นต์ ไม่อยู่ในไฟล์ดิจิทัล'),
        )}
        ${section(
          'การปริ้นต์',
          row('Auto-Print หลังถ่ายเสร็จ', sw('print.autoPrint'), 'ใช้ร่วมกับ Chrome --kiosk-printing เพื่อไม่ต้องกดยืนยัน') +
            row('หน่วงเวลาก่อน Auto-Print (วินาที)', num('print.autoPrintDelay', 0, 20, 1), 'เผื่อเวลาให้กด "ถ่ายใหม่" ก่อนเสียกระดาษ') +
            row('จำนวนใบเริ่มต้น', sel('print.copies', [['1', '1 ใบ'], ['2', '2 ใบ']], 'number')) +
            row('กดปริ้นต์ได้สูงสุดต่อรอบ', num('print.maxPrints', 1, 10, 1), 'จำนวนครั้ง'),
        )}
        <div class="flex flex-wrap gap-3">
          <button class="btn btn-dark btn-md" data-test>${icon('printer', 'w-5 h-5')} Test Print กรอบเส้นขอบ</button>
          <button class="btn btn-secondary btn-md" data-sample>${icon('image', 'w-5 h-5')} ปริ้นต์ภาพตัวอย่าง</button>
        </div>
        <div class="mt-6 rounded-2xl bg-amber-50 p-5 text-sm text-amber-900 ring-1 ring-amber-200">
          <b>เคล็ดลับ:</b> ปริ้นต์ครั้งแรกให้เปิด Chrome แบบปกติ (ไม่ใส่ --kiosk-printing) แล้วตั้งค่าในหน้าต่างพิมพ์:
          เครื่องพิมพ์ <b>EPSON L3250</b> · ขนาดกระดาษ <b>4x6 in (102x152 mm)</b> · ระยะขอบ <b>ไม่มี (None)</b> · สเกล <b>ค่าเริ่มต้น (100)</b> · เปิด <b>กราฟิกพื้นหลัง</b> · ปิด <b>ส่วนหัวและท้ายกระดาษ</b>
          — Chrome จะจำค่านี้และใช้ต่อในโหมด --kiosk-printing
        </div>
      </div>
      <div>
        <div class="sticky top-0">
          <h3 class="mb-3 font-bold">ตัวอย่างตำแหน่งบนกระดาษ</h3>
          <div class="grid place-items-center rounded-2xl bg-ink-100 p-6" data-preview></div>
          <p class="mt-2 text-xs text-ink-500" data-preview-info></p>
        </div>
      </div>
    </div>`;
  const update = () => renderPrintPreview(m.querySelector('[data-preview]'), m.querySelector('[data-preview-info]'));
  bindForm(m, update);
  update();
  m.querySelector('[data-test]').addEventListener('click', () => printTestBorder(S().print));
  m.querySelector('[data-sample]').addEventListener('click', async () => {
    const last = ctx.getLastResult();
    if (last?.printUrl) return printImage(last.printUrl, { ...S().print, copies: 1 });
    const tpl = ctx.getTemplates()[0];
    const sheet = await composeSheet(
      tpl,
      tpl.slots.map((s, i) => makePlaceholder(s.w, s.h, i)),
      { drawText: S().templates.drawText, eventName: S().eventName, brandName: S().brandName },
    );
    printImage(sheet.toDataURL('image/jpeg', 0.92), { ...S().print, copies: 1 });
  });
}

function renderPrintPreview(box, info) {
  const p = S().print;
  const a4 = p.paper === 'a4';
  const paper = a4 ? { w: 210, h: 297 } : { w: 101.6, h: 152.4 };
  const k = a4 ? 1.25 : 2.3; // px ต่อ mm
  const cells = a4
    ? [{ x: 3.4, y: 12, w: 101.6, h: 152.4 }, { x: 105, y: 12, w: 101.6, h: 152.4 }]
    : [{ x: 0, y: 0, w: 101.6, h: 152.4 }];
  const o = { marginMm: p.marginMm, scale: p.scale };
  const html = cells
    .map((cell) => {
      const box2 = imageBoxMm(cell, o);
      const cx = cell.x + cell.w / 2 + p.offsetXmm;
      const cy = cell.y + cell.h / 2 + p.offsetYmm;
      return `
        <div class="absolute ${a4 ? 'border border-dashed border-ink-400' : ''}" style="left:${cell.x * k}px;top:${cell.y * k}px;width:${cell.w * k}px;height:${cell.h * k}px"></div>
        <div class="absolute border border-dashed border-purple-400" style="left:${(cell.x + p.marginMm) * k}px;top:${(cell.y + p.marginMm) * k}px;width:${(cell.w - p.marginMm * 2) * k}px;height:${(cell.h - p.marginMm * 2) * k}px"></div>
        <div class="absolute rounded-sm bg-gradient-to-br from-pink-300 to-purple-400 shadow" style="left:${(cx - box2.w / 2) * k}px;top:${(cy - box2.h / 2) * k}px;width:${box2.w * k}px;height:${box2.h * k}px"></div>`;
    })
    .join('');
  box.innerHTML = `<div class="relative bg-white shadow-lg" style="width:${paper.w * k}px;height:${paper.h * k}px">${html}</div>`;
  const b = imageBoxMm(cells[0], o);
  info.textContent = `ขนาดภาพที่พิมพ์ ≈ ${b.w.toFixed(1)} x ${b.h.toFixed(1)} mm · ขอบซ้าย/ขวา ≈ ${((cells[0].w - b.w) / 2).toFixed(1)} mm · บน/ล่าง ≈ ${((cells[0].h - b.h) / 2).toFixed(1)} mm`;
}

// ═════════ Tab: จอประชาสัมพันธ์ (Gallery Moderation) ═════════
function tabGallery(m) {
  m.innerHTML = `
    <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-3xl font-bold">จัดการภาพบนจอประชาสัมพันธ์</h2>
      <div class="flex gap-2">
        <a href="/display" target="_blank" rel="noopener" class="btn btn-primary btn-sm">${icon('monitor', 'w-4 h-4')} เปิด /display</a>
        <a href="/display?mode=grid" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">${icon('grid', 'w-4 h-4')} Grid Wall</a>
      </div>
    </div>
    <div class="mb-6 flex flex-wrap items-end gap-3 rounded-2xl bg-gradient-to-r from-pink-50 to-purple-50 p-4 ring-1 ring-pink-100">
      <div>
        <label class="label">Admin PIN ของเซิร์ฟเวอร์ (ADMIN_PIN)</label>
        <input type="password" class="input w-64" data-pin autocomplete="off" />
      </div>
      <button class="btn btn-dark btn-sm h-11" data-load>${icon('refresh', 'w-4 h-4')} โหลดรายการภาพ</button>
      <div class="ml-auto flex gap-4 text-sm" data-stats></div>
    </div>
    <div data-queue class="mb-6"></div>
    <div data-list class="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4"></div>`;

  const pinInput = m.querySelector('[data-pin]');
  pinInput.value = serverPin;
  pinInput.addEventListener('input', () => {
    serverPin = pinInput.value;
  });
  m.querySelector('[data-load]').addEventListener('click', () => loadGallery(m));
  renderQueue(m.querySelector('[data-queue]'));
  if (galleryCache) renderGallery(m, galleryCache);
  else loadGallery(m);
}

async function loadGallery(m) {
  const list = m.querySelector('[data-list]');
  list.innerHTML = `<p class="col-span-full text-ink-500">กำลังโหลด…</p>`;
  try {
    galleryCache = await adminApi('/api/gallery?all=1&limit=500');
    renderGallery(m, galleryCache);
  } catch (err) {
    list.innerHTML = `<p class="col-span-full rounded-xl bg-rose-50 p-4 text-rose-700">โหลดไม่สำเร็จ: ${esc(err.message)}</p>`;
  }
}

function renderGallery(m, data) {
  m.querySelector('[data-stats]').innerHTML = `
    <span>ทั้งหมด <b>${data.total}</b></span>
    <span class="text-emerald-600">แสดง <b>${data.visible}</b></span>
    <span class="text-ink-500">ซ่อน <b>${data.hidden}</b></span>`;
  const list = m.querySelector('[data-list]');
  if (!data.items.length) {
    list.innerHTML = `<p class="col-span-full text-ink-500">ยังไม่มีภาพในระบบ</p>`;
    return;
  }
  list.innerHTML = data.items
    .map(
      (it) => `
      <div class="overflow-hidden rounded-2xl bg-white/90 shadow-sm ring-1 ring-ink-100 ${it.show ? '' : 'opacity-60'}" data-id="${esc(it.id)}">
        <div class="relative aspect-[2/3] bg-ink-100">
          <img src="${esc(it.thumb)}" loading="lazy" class="h-full w-full object-cover" alt="" />
          <span class="chip absolute left-2 top-2 bg-ink-900/70 px-2 py-0.5 text-xs text-white">#${it.seq}</span>
          ${it.show ? '' : `<span class="chip absolute right-2 top-2 bg-amber-500 px-2 py-0.5 text-xs text-white">ซ่อนอยู่</span>`}
        </div>
        <div class="p-3">
          <div class="truncate font-medium">${esc(it.nickname || '—')}</div>
          <div class="text-xs text-ink-500">${esc(fmtTime(it.createdAt))}</div>
          <div class="mt-2 flex gap-2">
            <button class="btn btn-sm flex-1 ${it.show ? 'btn-secondary' : 'bg-emerald-500 text-white hover:bg-emerald-600'}" data-toggle>
              ${icon(it.show ? 'eyeOff' : 'eye', 'w-4 h-4')} ${it.show ? 'ซ่อน' : 'แสดง'}
            </button>
            <button class="btn btn-sm bg-rose-50 text-rose-600 hover:bg-rose-100" data-delete title="ลบ">${icon('trash', 'w-4 h-4')}</button>
          </div>
        </div>
      </div>`,
    )
    .join('');
  list.onclick = async (e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const item = data.items.find((x) => x.id === card.dataset.id);
    try {
      if (e.target.closest('[data-toggle]')) {
        await adminApi(`/api/manage/${item.id}`, { method: 'POST', body: { show: !item.show } });
        item.show = !item.show;
        data.visible += item.show ? 1 : -1;
        data.hidden += item.show ? -1 : 1;
        renderGallery(m, data);
        toast(item.show ? 'แสดงภาพบนจอแล้ว' : 'ซ่อนภาพจากจอแล้ว', 'success');
      }
      if (e.target.closest('[data-delete]')) {
        const ok = await confirmDialog({ title: `ลบภาพ #${item.seq}?`, message: 'ภาพจะถูกลบออกจาก R2 ถาวร และลิงก์ QR จะใช้ไม่ได้อีก', okText: 'ลบถาวร', danger: true });
        if (!ok) return;
        await adminApi(`/api/manage/${item.id}`, { method: 'DELETE' });
        data.items = data.items.filter((x) => x.id !== item.id);
        data.total -= 1;
        item.show ? (data.visible -= 1) : (data.hidden -= 1);
        renderGallery(m, data);
        toast('ลบภาพแล้ว', 'success');
      }
    } catch (err) {
      toast(err.message, 'error', 4000);
    }
  };
}

async function renderQueue(box) {
  queueUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const items = await ctx.uploader.listQueue().catch(() => []);
  const st = ctx.uploader.status();
  if (!items.length) {
    box.innerHTML = `<div class="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200">${icon('check', 'inline w-4 h-4')} ไม่มีภาพค้างอัปโหลด</div>`;
    return;
  }
  box.innerHTML = `
    <div class="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="text-amber-900"><b>ภาพค้างอัปโหลด ${items.length} ภาพ</b> (เก็บไว้ใน IndexedDB ของเครื่องนี้)
          ${st.lastError ? `<div class="text-xs text-amber-700">ข้อผิดพลาดล่าสุด: ${esc(st.lastError)}</div>` : ''}</div>
        <div class="flex gap-2">
          <button class="btn btn-dark btn-sm" data-flush>${icon('cloud', 'w-4 h-4')} อัปโหลดตอนนี้</button>
          <button class="btn btn-secondary btn-sm" data-dlall>${icon('download', 'w-4 h-4')} ดาวน์โหลดทั้งหมด</button>
        </div>
      </div>
      <div class="mt-3 flex gap-2 overflow-x-auto pb-1">
        ${items
          .map((it) => {
            const u = URL.createObjectURL(it.thumb || it.blob);
            queueUrls.push(u);
            return `<img src="${u}" class="h-24 rounded-lg ring-1 ring-amber-300 ${it.failed ? 'opacity-50' : ''}" title="${esc(it.meta?.nickname || '')} ${it.error ? `· ${esc(it.error)}` : ''}" alt="" />`;
          })
          .join('')}
      </div>
    </div>`;
  box.querySelector('[data-flush]').addEventListener('click', async () => {
    await ctx.uploader.flush();
    renderQueue(box);
  });
  box.querySelector('[data-dlall]').addEventListener('click', () => {
    items.forEach((it, i) => setTimeout(() => downloadBlob(it.blob, `AS-Booth_${fileStamp(new Date(it.meta.createdAt))}_${it.id.slice(-4)}.jpg`), i * 300));
  });
}

// ═════════ Tab: ระบบ ═════════
async function tabSystem(m) {
  let storage = '';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) storage = `${(est.usage / 1048576).toFixed(1)} MB / ${(est.quota / 1048576 / 1024).toFixed(1)} GB`;
  } catch {
    /* ignore */
  }
  m.innerHTML = `
    <h2 class="mb-6 text-3xl font-bold">ระบบ</h2>
    ${section(
      'ความปลอดภัย',
      row(
        'PIN เข้าหน้า Admin (บนเครื่องนี้)',
        `<div class="flex gap-2"><input type="password" inputmode="numeric" class="input w-40" maxlength="12" data-newpin placeholder="ตัวเลข 4-12 หลัก" /><button class="btn btn-dark btn-sm h-11" data-savepin>บันทึก</button></div>`,
        'แยกจาก ADMIN_PIN บนเซิร์ฟเวอร์ (ใช้ลบ/ซ่อนภาพ)',
      ),
    )}
    ${section(
      'สำรอง / กู้คืนการตั้งค่า',
      row('ส่งออกการตั้งค่า (.json)', `<button class="btn btn-secondary btn-sm" data-export>${icon('download', 'w-4 h-4')} ส่งออก</button>`) +
        row('นำเข้าการตั้งค่า', `<input type="file" accept="application/json" class="input w-72 pt-2" data-import />`) +
        row('คืนค่าเริ่มต้นทั้งหมด', `<button class="btn btn-sm bg-rose-50 text-rose-600 hover:bg-rose-100" data-reset>รีเซ็ต</button>`, 'ไม่ลบกรอบรูปที่อัปโหลดไว้'),
    )}
    ${section(
      'หน้าจอ',
      row('โหมดเต็มจอ', `<button class="btn btn-secondary btn-sm" data-fs>${icon('maximize', 'w-4 h-4')} สลับเต็มจอ</button>`, 'แนะนำให้เปิด Chrome ด้วย --kiosk แทน') +
        row('โหลดหน้าใหม่', `<button class="btn btn-secondary btn-sm" data-reload>${icon('refresh', 'w-4 h-4')} Reload</button>`),
    )}
    ${section(
      'ข้อมูลระบบ',
      row('พื้นที่เก็บข้อมูลในเบราว์เซอร์', `<span class="text-ink-600">${esc(storage || '—')}</span>`) +
        row('สถานะเครือข่าย', `<span class="${navigator.onLine ? 'text-emerald-600' : 'text-amber-600'}">${navigator.onLine ? 'ออนไลน์' : 'ออฟไลน์'}</span>`) +
        row('โดเมน', `<span class="text-ink-600">${esc(location.origin)}</span>`),
    )}`;

  m.querySelector('[data-savepin]').addEventListener('click', () => {
    const v = m.querySelector('[data-newpin]').value.trim();
    if (!/^\d{4,12}$/.test(v)) return toast('PIN ต้องเป็นตัวเลข 4-12 หลัก', 'warn');
    setSetting('adminPin', v);
    toast('เปลี่ยน PIN แล้ว ✓', 'success');
  });
  m.querySelector('[data-export]').addEventListener('click', () => {
    const data = { ...S() };
    delete data.adminPin;
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `asbooth-settings-${fileStamp()}.json`);
  });
  m.querySelector('[data-import]').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      replaceSettings({ ...data, adminPin: S().adminPin });
      toast('นำเข้าการตั้งค่าแล้ว ✓', 'success');
      await ctx.restartCamera();
    } catch {
      toast('ไฟล์ไม่ถูกต้อง', 'error');
    }
  });
  m.querySelector('[data-reset]').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'คืนค่าเริ่มต้นทั้งหมด?', message: `PIN จะกลับเป็น ${DEFAULT_SETTINGS.adminPin}`, okText: 'รีเซ็ต', danger: true }))) return;
    resetSettings();
    await ctx.restartCamera();
    tabSystem(m);
    toast('คืนค่าเริ่มต้นแล้ว', 'success');
  });
  m.querySelector('[data-fs]').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
  m.querySelector('[data-reload]').addEventListener('click', () => location.reload());
}
