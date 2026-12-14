// ─────────────────────────────────────────────────────────────
//  หน้าตั้งค่าและควบคุมสำหรับผู้จัดงาน (Hidden Admin Panel)
//  เข้าถึง: แตะมุมซ้ายบน 5 ครั้งติดกัน หรือ Ctrl + Shift + A  → ใส่ PIN (เริ่มต้น 1234)
// ─────────────────────────────────────────────────────────────
import QRCode from './vendor/qrcode.mjs';
import { CANVAS_H, CANVAS_W, FILTERS, SLOT_PRESETS, STRIP_W } from './layouts.js';
import { DEFAULT_SETTINGS, getPath, getSettings, replaceSettings, resetSettings, setSetting } from './settings.js';
import { deleteCloudTemplate, deleteCustomTemplate, saveCloudTemplate, saveCustomTemplate } from './templates.js';
import { composeSheet, makePlaceholder, makePrintCanvas, renderTemplatePreview, roundRectPath } from './compositor.js';
import * as audio from './audio.js';
import * as camera from './camera.js';
import { imageBoxMm, printImage, printTestBorder } from './print.js';
import { exportMosaicPoster } from './mosaic.js';
import { buildZipBlob, safeZipName } from './zip.js';
import { icon } from './icons.js';
import { $, $$, confirmDialog, downloadBlob, esc, fileStamp, fmtBytes, fmtTime, loadImage, publicUrl, randomString, toast } from './util.js';

const S = () => getSettings();
let ctx = null;
let root = null;
let serverPin = (() => {
  try {
    return sessionStorage.getItem('asbooth.serverPin') || '';
  } catch {
    return '';
  }
})();
let activeTab = 'general';
let editor = null;
let galleryCache = null;
let galleryEventFilter = '';
let serverSecurity = null;
const selectedIds = new Set();
const queueUrls = [];

async function fetchServerSecurity(timeoutMs = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch('/api/config', { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return { online: false, adminPinConfigured: false, uploadKeyConfigured: false };
    const data = await res.json();
    serverSecurity = {
      online: true,
      adminPinConfigured: !!data?.security?.adminPinConfigured,
      uploadKeyConfigured: !!data?.security?.uploadKeyConfigured,
    };
    return serverSecurity;
  } catch {
    return { online: false, adminPinConfigured: false, uploadKeyConfigured: false };
  } finally {
    clearTimeout(timer);
  }
}

const TABS = [
  ['general', 'ทั่วไป', 'sliders'],
  ['camera', 'กล้อง', 'camera'],
  ['frames', 'กรอบรูป', 'grid'],
  ['print', 'การพิมพ์', 'printer'],
  ['gallery', 'จัดการภาพ & จอทีวี', 'image'],
  ['analytics', 'สถิติ & อีเวนต์', 'chart'],
  ['system', 'ระบบ', 'power'],
];

export function initAdmin(context) {
  ctx = context;
  root = document.getElementById('adminRoot');
  const hashTab = location.hash.replace(/^#/, '');
  if (TABS.some(([id]) => id === hashTab)) activeTab = hashTab;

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
    <div class="card w-[22rem] bg-white/95 p-8 text-center animate-pop-in" data-box>
      <img src="/logo.svg" alt="AS-Booth" class="as-logo mx-auto h-20 w-20" />
      <h3 class="mt-3 text-2xl font-extrabold tracking-tight text-ink-950">สำหรับ<span class="text-gradient">ผู้ดูแลระบบ</span></h3>
      <div data-dots class="my-6 flex h-5 justify-center gap-3"></div>
      <div class="grid grid-cols-3 gap-2.5">
        ${keys
          .map((k) => {
            if (k === 'cancel') return `<button data-k="cancel" class="btn btn-ghost h-15 rounded-2xl text-sm font-semibold text-ink-500" style="height:3.75rem">ยกเลิก</button>`;
            if (k === 'del') return `<button data-k="del" class="btn btn-ghost h-15 rounded-2xl text-ink-700" style="height:3.75rem">${icon('backspace', 'w-6 h-6')}</button>`;
            return `<button data-k="${k}" class="btn h-15 rounded-2xl bg-ink-100/90 text-2xl font-semibold text-ink-950 ring-1 ring-black/[0.04] hover:bg-ink-200/75" style="height:3.75rem">${k}</button>`;
          })
          .join('')}
      </div>
      <button data-k="ok" class="btn btn-dark btn-md mt-5 w-full rounded-full">เข้าสู่ระบบ</button>
    </div>`;
  document.body.appendChild(wrap);
  const dots = wrap.querySelector('[data-dots]');
  const render = () => {
    const slots = Math.min(12, Math.max(4, pin.length));
    dots.innerHTML = Array.from({ length: slots }, (_, i) =>
      `<span class="h-3.5 w-3.5 rounded-full ${i < pin.length ? 'bg-ink-900 scale-110' : 'bg-ink-200'} transition"></span>`,
    ).join('');
  };
  const close = (opened) => {
    wrap.remove();
    window.removeEventListener('keydown', onKey, true);
    if (!opened) ctx.onOpenChange(false);
  };
  // โหลดสถานะความปลอดภัยจากโฮสล่วงหน้า (ถ้าโฮสตั้ง ADMIN_PIN ไว้แล้ว จะปิดรหัสเริ่มต้น 1234 อัตโนมัติ)
  const secPromise = fetchServerSecurity();
  let checking = false;
  const shakeFail = (msg = 'PIN ไม่ถูกต้อง') => {
    const box = wrap.querySelector('[data-box]');
    box.animate([{ transform: 'translateX(-10px)' }, { transform: 'translateX(10px)' }, { transform: 'none' }], { duration: 250, iterations: 2 });
    pin = '';
    render();
    toast(msg, 'error', 4000);
  };
  const submit = async () => {
    if (!pin || checking) return;
    const okBtn = wrap.querySelector('[data-k="ok"]');
    checking = true;
    okBtn.disabled = true;
    okBtn.textContent = 'กำลังตรวจสอบ…';
    let sec;
    try {
      sec = await secPromise;
    } catch {
      sec = { online: false, adminPinConfigured: false };
    }

    // โหมดโฮสสาธารณะที่ตั้ง ADMIN_PIN แล้ว: บังคับตรวจสอบกับเซิร์ฟเวอร์ (ไม่ให้เดา 1234 เข้าได้)
    if (sec.online && sec.adminPinConfigured) {
      let status = 0;
      let errMsg = '';
      try {
        const res = await fetch('/api/manage/verify', { headers: { 'X-Admin-Pin': pin } });
        status = res.status;
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          errMsg = d.error || '';
        }
      } catch {
        // เน็ตหลุดกะทันหัน → อนุญาตใช้ PIN ในเครื่องเฉพาะโหมดออฟไลน์
        status = -1;
      } finally {
        checking = false;
        okBtn.disabled = false;
        okBtn.textContent = 'เข้าสู่ระบบ';
      }
      if (status === 200) {
        serverPin = pin;
        try {
          sessionStorage.setItem('asbooth.serverPin', pin);
        } catch {
          /* ignore */
        }
        close(true);
        openPanel();
        return;
      }
      if (status === -1 && pin === String(S().adminPin)) {
        close(true);
        openPanel();
        toast('เข้าสู่ระบบด้วย PIN ออฟไลน์', 'warn');
        return;
      }
      shakeFail(status === 429 ? errMsg || 'ลองรหัสผิดหลายครั้งเกินไป กรุณารอสักครู่' : 'PIN ไม่ถูกต้อง');
      return;
    }

    // โหมดออฟไลน์หรือยังไม่ได้ตั้ง ADMIN_PIN บนเซิร์ฟเวอร์ → ใช้ PIN ของเครื่อง
    checking = false;
    okBtn.disabled = false;
    okBtn.textContent = 'เข้าสู่ระบบ';
    if (pin === String(S().adminPin)) {
      serverPin = serverPin || pin;
      close(true);
      openPanel();
      return;
    }
    shakeFail('PIN ไม่ถูกต้อง');
  };
  const press = (k) => {
    if (k === 'cancel') return close(false);
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 32) pin += k;
    render();
  };
  const onKey = (e) => {
    if (e.key === 'Backspace') press('del');
    else if (e.key === 'Enter') press('ok');
    else if (e.key === 'Escape') press('cancel');
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) press(e.key);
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
      <div class="mx-auto flex h-full max-w-[92rem] overflow-hidden bg-white/95 shadow-[0_32px_80px_-24px_rgba(15,23,42,0.22)] ring-1 ring-black/[0.07] backdrop-blur-2xl ${standalone ? 'lg:rounded-[1.75rem]' : 'rounded-[1.75rem]'}">
        <aside class="flex w-64 shrink-0 flex-col border-r border-black/[0.06] bg-ink-50/90 p-4">
          <a href="/" class="mb-6 flex items-center gap-3 rounded-2xl px-2 py-1.5 transition hover:bg-black/[0.04]" title="กลับเมนูหลัก">
            <img src="/logo.svg" alt="AS-Booth" class="as-logo as-logo-sm h-11 w-11 shrink-0" />
            <div><div class="font-bold leading-tight tracking-tight text-ink-950">${esc(S().brandName)}</div><div class="text-xs font-medium text-ink-400">Admin Console</div></div>
          </a>
          <nav class="flex flex-col gap-1" data-tabs>
            ${TABS.map(([id, label, ic]) => `<button class="admin-tab" data-tab="${id}">${icon(ic, 'w-5 h-5')} ${label}</button>`).join('')}
          </nav>
          <div class="mt-auto flex flex-col gap-1.5 pt-4 border-t border-black/[0.05]">
            <p class="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-400">ทางลัด</p>
            <a href="/" class="btn btn-secondary btn-sm justify-start">${icon('grid', 'w-4 h-4 text-ink-500')} เมนูหลัก</a>
            ${standalone ? `<a href="/booth" class="btn btn-secondary btn-sm justify-start">${icon('camera', 'w-4 h-4 text-rose-500')} ตู้ถ่ายรูป</a>` : ''}
            <a href="/display" target="_blank" rel="noopener" class="btn btn-secondary btn-sm justify-start">${icon('monitor', 'w-4 h-4 text-ink-500')} จอประชาสัมพันธ์ ${icon('external', 'w-3.5 h-3.5 ml-auto text-ink-400')}</a>
            <button class="btn btn-dark btn-md mt-2 rounded-full" data-close>${icon(standalone ? 'left' : 'check', 'w-4 h-4')} ${standalone ? 'กลับเมนูหลัก' : 'บันทึก & ปิด'}</button>
          </div>
        </aside>
        <main class="scrollbar-thin min-w-0 flex-1 overflow-y-auto bg-white/50 p-6 lg:p-10" data-main></main>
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
  ({ general: tabGeneral, camera: tabCamera, frames: tabFrames, print: tabPrint, gallery: tabGallery, analytics: tabAnalytics, system: tabSystem })[id](m);
}

// ═════════ Form helpers (data-bind → settings) ═════════
const section = (title, body, desc = '') => `
  <section class="mb-8">
    <h3 class="text-base font-bold tracking-tight text-ink-950">${title}</h3>
    ${desc ? `<p class="mb-2 mt-0.5 text-sm text-ink-500">${desc}</p>` : ''}
    <div class="mt-2.5 rounded-2xl bg-white px-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">${body}</div>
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
        row(
          'ตรวจและเลือกรูปก่อนสร้างภาพ (Single Retake & Shot Picker)',
          sw('capture.reviewBeforeFinish'),
          'หลังถ่ายครบ จะให้ตรวจทีละช็อต กดถ่ายซ้ำเฉพาะรูปที่หลุด หรือแตะสลับตำแหน่งก่อนปริ้นต์/สร้าง QR',
        ) +
        row(
          'ถ่ายเผื่อให้เลือกรูปที่ชอบ',
          sel(
            'capture.extraShots',
            [
              ['0', 'พอดีจำนวนช่องกรอบ (ถ่ายซ้ำทีละรูปได้)'],
              ['1', 'ถ่ายเผื่อ +1 ช็อต ให้จิ้มเลือกรูปที่ชอบ'],
              ['2', 'ถ่ายเผื่อ +2 ช็อต (สไตล์ตู้ Photoism)'],
            ],
            'number',
          ),
          'ใช้เมื่อเปิดหน้าตรวจและเลือกรูปด้านบน',
        ) +
        row(
          'จำกัดจำนวนครั้งถ่ายซ้ำรายช็อต (ต่อรอบ)',
          sel(
            'capture.maxRetakes',
            [
              ['3', 'สูงสุด 3 ครั้ง (แนะนำ)'],
              ['1', 'สูงสุด 1 ครั้ง'],
              ['2', 'สูงสุด 2 ครั้ง'],
              ['5', 'สูงสุด 5 ครั้ง'],
              ['0', 'ไม่จำกัด'],
            ],
            'number',
          ),
          'ช่วยคุมเวลาไม่ให้คิวหน้าตู้รอนานเกินไป',
        ) +
        row('ฟิลเตอร์เริ่มต้น', sel('defaultFilter', FILTERS.map((f) => [f.id, f.name]))) +
        row('เสียงบี๊บ/ชัตเตอร์', sw('capture.sound')) +
        row('เสียงพากย์นับถอยหลังภาษาไทย', sw('capture.voice'), 'พากย์ "เตรียมตัว… สาม สอง หนึ่ง ยิ้ม!" สร้างบรรยากาศสนุกหน้าตู้') +
        row(
          'สไตล์เสียงพากย์',
          `<div class="flex items-center gap-2">${sel('capture.voiceStyle', [['fun', 'สนุกสนาน ("เตรียมตัวนะ… ยิ้มกว้าง ๆ!")'], ['polite', 'สุภาพ ("เตรียมตัวครับ… ยิ้มครับ")'], ['short', 'กระชับ ("เตรียมตัว… สาม สอง หนึ่ง ยิ้ม!")']])}<button type="button" class="btn btn-secondary btn-sm shrink-0" data-test-voice>${icon('volume', 'w-4 h-4 text-rose-500')} ทดสอบ</button></div>`,
        ) +
        row('ระดับเสียง', range('capture.volume', 0, 1, 0.1, '')) +
        row('Screen Flash (จอขาววาบเพิ่มแสง)', sw('capture.flash')) +
        row('เพิ่มความคมภาพจากกล้อง', sw('capture.sharpen'), 'เว็บแคมส่วนใหญ่ภาพนุ่ม ช่วยให้ภาพดูชัดขึ้น (ปิดถ้าเห็นนอยส์มาก)') +
        row('กลับหน้าแรกอัตโนมัติเมื่อไม่มีการใช้งาน', num('autoResetSec', 15, 600, 5), 'หน่วยวินาที (ค่าเริ่มต้น 45)'),
    )}
    ${section(
      'การส่งไฟล์',
      row('อัปโหลดขึ้น Cloudflare R2 + แสดง QR Code', sw('delivery.upload'), 'ปิด = โหมดออฟไลน์ล้วน (ถ่าย/ปริ้นต์/เซฟลงเครื่อง)') +
        row(
          'ความคมชัด & การบีบอัดภาพ',
          sel('delivery.quality', [
            ['high', 'คมชัดสูง · บีบอัดอัจฉริยะ (แนะนำ)'],
            ['max', 'คมชัดสูงสุด · บีบอัดน้อย (ไฟล์ใหญ่)'],
            ['standard', 'มาตรฐาน · 1200x1800 (ไฟล์เล็กมาก)'],
          ]),
          'บีบอัดอัจฉริยะ: คงความละเอียด 2400x3600 (Strip 1200x3600) แต่ลดขนาดไฟล์เหลือ ~500–950 KB โดยคุณภาพคมชัดใกล้เคียงเดิม · งานปริ้นต์ยังคมชัดเต็มที่',
        ) +
        row(
          'รูปแบบไฟล์ภาพบนโฮส',
          sel('delivery.format', [
            ['jpeg', 'JPEG (.jpg) · รองรับทุกมือถือ/แอป (แนะนำ)'],
            ['webp', 'WebP (.webp) · ไฟล์เล็กสุด คมชัดเท่าเดิม'],
          ]),
          'JPEG ใช้ได้ทุกอุปกรณ์และร้านอัดรูป · WebP ลดขนาดไฟล์เพิ่มอีก ~35% ที่ความคมชัดเท่าเดิม',
        ) +
        row('Photo Strip: ไฟล์ดิจิทัลเป็นแถบเดี่ยว 2x6', sw('delivery.stripSingle'), 'ปิด = ไฟล์ 4x6 ที่มี 2 แถบเหมือนตอนปริ้นต์') +
        row('Auto-Save ไฟล์ .jpg ลงเครื่อง', sw('delivery.autoSave'), 'บันทึกลงโฟลเดอร์ Downloads (ปิด "ถามตำแหน่งที่จะบันทึก" ใน Chrome)') +
        row('Upload Key', txt('delivery.uploadKey', 'type="password" autocomplete="off" placeholder="(ไม่บังคับ)"'), 'ต้องตรงกับ Secret UPLOAD_KEY บนเซิร์ฟเวอร์ (ถ้าตั้งไว้)') +
        row('Public URL สำหรับ QR', txt('delivery.publicBaseUrl', 'placeholder="เว้นว่าง = ใช้โดเมนปัจจุบัน"'), 'เช่น https://photo.example.com'),
    )}`;
  bindForm(m);
  m.querySelector('[data-test-voice]')?.addEventListener('click', () => {
    audio.configureAudio(S().capture);
    audio.unlockAudio();
    const ok = audio.testVoiceSample();
    if (!ok) toast('เบราว์เซอร์นี้ไม่รองรับเสียงพากย์ Speech Synthesis', 'warn');
  });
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

// ═════════ Tab: กรอบรูป (Cloud Frames บน R2 + แคชออฟไลน์) ═════════
async function tabFrames(m) {
  let all = ctx.getTemplates();
  if (!all.length) {
    m.innerHTML = `<p class="text-sm text-ink-500">กำลังโหลดกรอบรูป…</p>`;
    await ctx.reloadTemplates();
    if (activeTab !== 'frames') return;
    all = ctx.getTemplates();
  }
  const disabled = new Set(S().templates.disabled || []);
  const localOnly = all.filter((t) => !t.builtin && t.source !== 'cloud');
  const cloudCount = all.filter((t) => !t.builtin && t.source === 'cloud').length;
  m.innerHTML = `
    <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-3xl font-bold">จัดการกรอบรูป</h2>
        <p class="mt-1 text-sm text-ink-500">กรอบที่เก็บขึ้นโฮส Cloudflare R2 (${cloudCount} กรอบ) จะใช้งานได้เหมือนกันทุกเครื่อง และแคชไว้ใช้งานแบบออฟไลน์อัตโนมัติ</p>
      </div>
      <button class="btn btn-secondary btn-sm" data-sync-frames>${icon('refresh', 'w-4 h-4')} โหลดกรอบจากโฮส</button>
    </div>
    ${
      localOnly.length
        ? `<div class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-4 text-amber-900 ring-1 ring-amber-200">
            <div class="text-sm"><b>มีกรอบในเครื่องนี้ ${localOnly.length} กรอบที่ยังไม่ถูกเก็บขึ้นโฮส</b> — เครื่องอื่นจะยังไม่เห็นกรอบเหล่านี้</div>
            <button class="btn btn-dark btn-sm" data-migrate-all>${icon('cloud', 'w-4 h-4')} อัปโหลดทั้งหมดขึ้นโฮส (R2)</button>
          </div>`
        : ''
    }
    ${section('ตัวเลือก', row('เขียนชื่องาน + วันที่ลงบนกรอบมาตรฐานอัตโนมัติ', sw('templates.drawText')))}
    <section class="mb-10">
      <h3 class="text-lg font-bold">กรอบรูปทั้งหมด</h3>
      <p class="mb-3 text-sm text-ink-500">เปิด/ปิดกรอบที่ให้ผู้ใช้เลือก และกำหนดกรอบเริ่มต้น</p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4" data-tpl-grid>
        ${all
          .map((t) => {
            const isCloud = !t.builtin && t.source === 'cloud';
            const isLocal = !t.builtin && t.source !== 'cloud';
            return `
          <div class="rounded-2xl bg-white p-3 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.07)] ring-1 ring-black/[0.06] transition hover:shadow-[0_12px_28px_-12px_rgba(15,23,42,0.16)]" data-id="${esc(t.id)}">
            <div class="relative aspect-[2/3] overflow-hidden rounded-xl bg-ink-100/85">
              <img data-prev class="absolute inset-0 h-full w-full object-contain p-1" alt="" />
              ${isCloud ? `<span class="chip absolute left-2 top-2 bg-emerald-600/90 px-2 py-0.5 text-[11px] text-white shadow">${icon('cloud', 'w-3 h-3')} บนโฮส</span>` : ''}
              ${isLocal ? `<span class="chip absolute left-2 top-2 bg-amber-500/95 px-2 py-0.5 text-[11px] text-white shadow">เฉพาะเครื่องนี้</span>` : ''}
            </div>
            <div class="mt-2 truncate font-semibold leading-tight" title="${esc(t.name)}">${esc(t.name)}</div>
            <div class="text-xs text-ink-500">${t.builtin ? 'มาตรฐาน' : isCloud ? 'บนโฮส R2' : 'ในเครื่องนี้'} · ${t.kind === 'strip' ? 'Strip 2x6' : '4x6'} · ${t.slots.length} ช่อง${t.size ? ` · ${fmtBytes(t.size)}` : ''}</div>
            <div class="mt-3 flex items-center justify-between">
              <label class="flex items-center gap-2 text-sm"><input type="checkbox" class="switch" data-enable ${disabled.has(t.id) ? '' : 'checked'} /> ใช้งาน</label>
              <label class="flex items-center gap-1 text-sm"><input type="radio" name="defTpl" class="accent-purple-500" data-default ${S().templates.defaultId === t.id ? 'checked' : ''} /> ค่าเริ่มต้น</label>
            </div>
            <div class="mt-3 flex gap-1.5">
              ${
                t.builtin
                  ? `<a class="btn btn-secondary btn-sm flex-1" href="${esc(t.frame)}" download>${icon('download', 'w-4 h-4')} PNG ต้นแบบ</a>`
                  : `${isLocal ? `<button class="btn btn-soft btn-sm px-2.5" data-push title="อัปโหลดขึ้นโฮส R2">${icon('cloud', 'w-4 h-4')}</button>` : ''}<button class="btn btn-secondary btn-sm flex-1" data-edit>แก้ไข</button><button class="btn btn-sm bg-rose-50 px-2.5 text-rose-600 hover:bg-rose-100" data-del title="ลบ">${icon('trash', 'w-4 h-4')}</button>`
              }
            </div>
          </div>`;
          })
          .join('')}
      </div>
    </section>
    <section class="rounded-3xl bg-ink-50/90 p-6 ring-1 ring-black/[0.06]" data-editor></section>`;
  bindForm(m);

  m.querySelector('[data-sync-frames]').addEventListener('click', async () => {
    await ctx.reloadTemplates();
    tabFrames(m);
    toast('ซิงก์กรอบรูปจากโฮสแล้ว ✓', 'success');
  });

  m.querySelector('[data-migrate-all]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'กำลังอัปโหลด…';
    let okCount = 0;
    try {
      for (const tpl of localOnly) {
        await saveCloudTemplate(tpl, serverPin);
        okCount += 1;
      }
      await ctx.reloadTemplates();
      toast(`อัปโหลดขึ้นโฮสแล้ว ${okCount} กรอบ ✓`, 'success');
      tabFrames(m);
    } catch (err) {
      toast(`อัปโหลดไม่สำเร็จ: ${err.message}`, 'error', 5000);
      btn.disabled = false;
      btn.innerHTML = `${icon('cloud', 'w-4 h-4')} อัปโหลดทั้งหมดขึ้นโฮส (R2)`;
    }
  });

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
    if (!tpl) return;
    if (e.target.closest('[data-push]')) {
      try {
        await saveCloudTemplate(tpl, serverPin);
        await ctx.reloadTemplates();
        toast(`อัปโหลด "${tpl.name}" ขึ้นโฮสแล้ว ✓`, 'success');
        tabFrames(m);
      } catch (err) {
        toast(`อัปโหลดไม่สำเร็จ: ${err.message}`, 'error', 5000);
      }
      return;
    }
    if (e.target.closest('[data-del]')) {
      const isCloud = tpl.source === 'cloud';
      const ok = await confirmDialog({
        title: `ลบกรอบรูป "${tpl.name}"?`,
        message: isCloud ? 'กรอบนี้จะถูกลบออกจากโฮส Cloudflare R2 ถาวร และหายจากทุกเครื่องที่ใช้ระบบนี้' : 'ลบกรอบนี้ออกจากเครื่องนี้',
        okText: 'ลบถาวร',
        danger: true,
      });
      if (!ok) return;
      try {
        if (isCloud) await deleteCloudTemplate(tpl.id, serverPin);
        else await deleteCustomTemplate(tpl.id);
        await ctx.reloadTemplates();
        toast('ลบกรอบรูปแล้ว ✓', 'success');
        tabFrames(m);
      } catch (err) {
        toast(`ลบไม่สำเร็จ: ${err.message}`, 'error', 5000);
      }
      return;
    }
    if (e.target.closest('[data-edit]')) {
      const imgUrl = tpl.blob ? URL.createObjectURL(tpl.blob) : tpl.frame;
      editor = {
        id: tpl.id,
        name: tpl.name,
        kind: tpl.kind,
        slots: structuredClone(tpl.slots),
        drawText: !!tpl.drawText,
        blob: tpl.blob || null,
        hasRemoteImage: tpl.source === 'cloud',
        saveToCloud: true,
        img: null,
        radius: medianRadius(tpl.slots),
        selected: 0,
      };
      try {
        if (imgUrl) editor.img = await loadImage(imgUrl);
      } catch {
        /* ignore */
      }
      renderEditor(m.querySelector('[data-editor]'));
      m.querySelector('[data-editor]').scrollIntoView({ behavior: 'smooth' });
    }
  });

  if (!editor) {
    editor = {
      id: null,
      name: '',
      kind: 'full',
      slots: structuredClone(SLOT_PRESETS.full[0].slots),
      drawText: false,
      blob: null,
      hasRemoteImage: false,
      saveToCloud: true,
      img: null,
      radius: 0,
      selected: 0,
    };
  }
  renderEditor(m.querySelector('[data-editor]'));
}

function renderEditor(box) {
  const ed = editor;
  if (!ed.slots.length) ed.selected = -1;
  else if (ed.selected == null || ed.selected < 0 || ed.selected >= ed.slots.length) ed.selected = 0;
  const selSlot = ed.selected >= 0 ? ed.slots[ed.selected] : null;
  const selRot = Number(selSlot?.rot) || 0;
  const presets = SLOT_PRESETS[ed.kind];
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-lg font-bold">${ed.id ? 'แก้ไขกรอบรูป' : 'เพิ่มกรอบรูปของคุณเอง (.png โปร่งใส)'}</h3>
      ${ed.id ? `<button class="btn btn-ghost btn-sm" data-new>+ สร้างกรอบใหม่แทน</button>` : ''}
    </div>
    <p class="mt-1 text-sm text-ink-500">ออกแบบที่ <b>2400x3600 px</b> (4x6 นิ้ว @600DPI คมชัดสูง) หรือ 1200x1800 px · Photo Strip 2x6 ใช้ <b>1200x3600</b> หรือ 600x1800 — เจาะช่องรูปให้โปร่งใส (รองรับช่องเอียง)</p>
    <div class="mt-5 grid gap-6 xl:grid-cols-[1fr_21rem]">
      <div class="space-y-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <div><label class="label">ไฟล์กรอบ (.png)${ed.hasRemoteImage && !ed.blob ? ' <span class="text-xs text-emerald-600">(ใช้ไฟล์เดิมบนโฮสได้)</span>' : ''}</label><input type="file" accept="image/png" class="input pt-2" data-file /></div>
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
        <div class="grid gap-3 md:grid-cols-2">
          <div class="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-black/[0.06]">
            <div class="w-full">
              <div class="text-sm font-semibold text-ink-900">มุมโค้งของช่องรูป (ทุกช่อง)</div>
              <div class="hint !mt-0">ให้ตรงกับความโค้งของรูในกรอบ (0 = มุมเหลี่ยม)</div>
            </div>
            <input type="range" class="range min-w-[8rem] flex-1" min="0" max="200" step="1" value="${ed.radius || 0}" data-radius />
            <input type="number" class="input input-sm w-20" min="0" max="400" value="${ed.radius || 0}" data-radius-num />
            <span class="text-xs text-ink-500">px</span>
          </div>
          <div class="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-black/[0.06]">
            <div class="flex w-full items-center justify-between gap-2">
              <div>
                <div class="text-sm font-semibold text-ink-900">หมุนเอียงช่องที่ <span class="text-rose-600" data-sel-label>${ed.selected >= 0 ? ed.selected + 1 : '—'}</span></div>
                <div class="hint !mt-0">ลากจุดหมุนด้านบนกรอบในพรีวิว หรือเลื่อนแถบนี้</div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm h-7 px-2.5 text-xs" data-rot-zero ${selSlot ? '' : 'disabled'}>ตั้งตรง 0°</button>
            </div>
            <input type="range" class="range min-w-[8rem] flex-1" min="-45" max="45" step="0.5" value="${selRot}" data-rot-range ${selSlot ? '' : 'disabled'} />
            <input type="number" class="input input-sm w-20" min="-45" max="45" step="0.5" value="${selRot}" data-rot-num ${selSlot ? '' : 'disabled'} />
            <span class="text-xs text-ink-500">°</span>
          </div>
        </div>
        <div class="overflow-x-auto rounded-xl bg-white ring-1 ring-black/[0.07]">
          <table class="w-full text-sm">
            <thead class="bg-ink-50 text-xs text-ink-500"><tr><th class="p-2">ช่อง</th><th>x</th><th>y</th><th>width</th><th>height</th><th>มุมโค้ง</th><th>เอียง (°)</th><th>สัดส่วน</th><th></th></tr></thead>
            <tbody data-slots>
              ${ed.slots
                .map(
                  (s, i) => `<tr class="border-t border-ink-100 cursor-pointer transition ${i === ed.selected ? 'bg-rose-50/60' : 'hover:bg-ink-50/70'}" data-i="${i}">
                    <td class="p-2 text-center font-bold ${i === ed.selected ? 'text-rose-600' : 'text-ink-700'}">${i + 1}</td>
                    ${['x', 'y', 'w', 'h'].map((k) => `<td class="p-1"><input type="number" class="input input-sm w-20" data-k="${k}" value="${Math.round(s[k])}" /></td>`).join('')}
                    <td class="p-1"><input type="number" class="input input-sm w-16" min="0" data-k="r" value="${Math.round(s.r || 0)}" /></td>
                    <td class="p-1"><input type="number" class="input input-sm w-18" style="width:4.5rem" min="-45" max="45" step="0.5" data-k="rot" value="${Number(s.rot) || 0}" /></td>
                    <td class="p-1 text-center text-xs tabular-nums text-ink-500">${(s.w / s.h).toFixed(2)}</td>
                    <td class="p-1 text-right"><button class="btn btn-ghost btn-sm text-rose-500" data-rm>${icon('x', 'w-4 h-4')}</button></td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <label class="flex items-center gap-2.5 text-sm font-medium text-ink-700">
            <input type="checkbox" class="switch" data-cloud ${ed.saveToCloud !== false ? 'checked' : ''} />
            เก็บขึ้นโฮส Cloudflare R2 (ใช้ได้เหมือนกันทุกเครื่อง)
          </label>
          <button class="btn btn-primary btn-md rounded-full" data-save>${icon('cloud', 'w-5 h-5')} บันทึกกรอบรูป</button>
        </div>
      </div>
      <div>
        <canvas data-canvas class="w-full touch-none rounded-xl bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:20px_20px] ring-1 ring-black/[0.08]"></canvas>
        <p class="mt-2 text-xs leading-relaxed text-ink-500"><b>คลิกช่องบนรูปเพื่อเลือก</b> · ลากกลางช่องเพื่อย้าย · ลากจุดมุมขวาล่างเพื่อปรับขนาด · <b>ลากจุดวงกลมด้านบนเพื่อหมุนเอียง</b></p>
      </div>
    </div>`;

  const canvas = box.querySelector('[data-canvas]');
  drawEditorPreview(canvas);

  const syncSelectedControls = () => {
    const idx = ed.selected;
    const s = idx >= 0 ? ed.slots[idx] : null;
    const rot = Number(s?.rot) || 0;
    const lbl = box.querySelector('[data-sel-label]');
    const rRange = box.querySelector('[data-rot-range]');
    const rNum = box.querySelector('[data-rot-num]');
    const rZero = box.querySelector('[data-rot-zero]');
    if (lbl) lbl.textContent = s ? String(idx + 1) : '—';
    if (rRange) { rRange.value = rot; rRange.disabled = !s; }
    if (rNum) { rNum.value = rot; rNum.disabled = !s; }
    if (rZero) rZero.disabled = !s;
    box.querySelectorAll('[data-slots] tr[data-i]').forEach((tr) => {
      const active = Number(tr.dataset.i) === idx;
      tr.classList.toggle('bg-rose-50/60', active);
      const cell = tr.querySelector('td');
      if (cell) {
        cell.classList.toggle('text-rose-600', active);
        cell.classList.toggle('text-ink-700', !active);
      }
    });
  };

  const syncRowInputs = (idx) => {
    const s = ed.slots[idx];
    const tr = box.querySelector(`[data-slots] tr[data-i="${idx}"]`);
    if (!s || !tr) return;
    for (const k of ['x', 'y', 'w', 'h', 'r']) {
      const inp = tr.querySelector(`[data-k="${k}"]`);
      if (inp) inp.value = Math.round(s[k] || 0);
    }
    const rotInp = tr.querySelector('[data-k="rot"]');
    if (rotInp) rotInp.value = Number(s.rot) || 0;
    const ratioCell = tr.children[7];
    if (ratioCell && s.h > 0) ratioCell.textContent = (s.w / s.h).toFixed(2);
  };

  const setSelectedRot = (v) => {
    const idx = ed.selected;
    if (idx < 0 || !ed.slots[idx]) return;
    const rot = Math.max(-45, Math.min(45, Math.round((Number(v) || 0) * 2) / 2));
    ed.slots[idx].rot = rot;
    box.querySelector('[data-rot-range]').value = rot;
    box.querySelector('[data-rot-num]').value = rot;
    syncRowInputs(idx);
    drawEditorPreview(canvas);
  };

  box.querySelector('[data-rot-range]').addEventListener('input', (e) => setSelectedRot(e.target.value));
  box.querySelector('[data-rot-num]').addEventListener('input', (e) => setSelectedRot(e.target.value));
  box.querySelector('[data-rot-zero]').addEventListener('click', () => setSelectedRot(0));

  // ── โต้ตอบบนแคนวาส: คลิกเลือก / ลากย้าย / ลากมุมปรับขนาด / ลากก้านหมุนเอียง ──
  const W = ed.kind === 'strip' ? STRIP_W : CANVAS_W;
  const STEM = 72;
  const toTpl = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * CANVAS_H };
  };
  const slotGeom = (s) => {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    const rad = ((Number(s.rot) || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      cx,
      cy,
      cos,
      sin,
      rotHandle: { x: cx + (s.h / 2 + STEM) * sin, y: cy - (s.h / 2 + STEM) * cos },
      resizeHandle: { x: cx + (s.w / 2) * cos - (s.h / 2) * sin, y: cy + (s.w / 2) * sin + (s.h / 2) * cos },
    };
  };
  const hitSlot = (pt, s) => {
    const { cx, cy, cos, sin } = slotGeom(s);
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    return Math.abs(lx) <= s.w / 2 && Math.abs(ly) <= s.h / 2;
  };
  let drag = null;

  canvas.addEventListener('pointerdown', (e) => {
    const pt = toTpl(e);
    // 1) เช็กจุดจับหมุน / ปรับขนาดของช่องที่เลือกอยู่ก่อน
    if (ed.selected >= 0 && ed.slots[ed.selected]) {
      const s = ed.slots[ed.selected];
      const g = slotGeom(s);
      if (Math.hypot(pt.x - g.rotHandle.x, pt.y - g.rotHandle.y) <= 44) {
        drag = { mode: 'rotate', idx: ed.selected, cx: g.cx, cy: g.cy };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (Math.hypot(pt.x - g.resizeHandle.x, pt.y - g.resizeHandle.y) <= 44) {
        drag = { mode: 'resize', idx: ed.selected, cx: g.cx, cy: g.cy, cos: g.cos, sin: g.sin, startW: s.w, startH: s.h, startPt: pt };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    // 2) เช็กคลิกโดนช่องใด (บนสุดก่อน)
    for (let i = ed.slots.length - 1; i >= 0; i--) {
      if (hitSlot(pt, ed.slots[i])) {
        ed.selected = i;
        syncSelectedControls();
        drawEditorPreview(canvas);
        drag = { mode: 'move', idx: i, startPt: pt, startX: ed.slots[i].x, startY: ed.slots[i].y };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const pt = toTpl(e);
    if (!drag) {
      let cur = 'default';
      if (ed.selected >= 0 && ed.slots[ed.selected]) {
        const g = slotGeom(ed.slots[ed.selected]);
        if (Math.hypot(pt.x - g.rotHandle.x, pt.y - g.rotHandle.y) <= 44) cur = 'grab';
        else if (Math.hypot(pt.x - g.resizeHandle.x, pt.y - g.resizeHandle.y) <= 44) cur = 'nwse-resize';
      }
      if (cur === 'default' && ed.slots.some((s) => hitSlot(pt, s))) cur = 'move';
      canvas.style.cursor = cur;
      return;
    }
    const s = ed.slots[drag.idx];
    if (!s) return;
    if (drag.mode === 'rotate') {
      canvas.style.cursor = 'grabbing';
      let deg = (Math.atan2(pt.x - drag.cx, -(pt.y - drag.cy)) * 180) / Math.PI;
      if (Math.abs(deg) < 1) deg = 0;
      setSelectedRot(deg);
    } else if (drag.mode === 'move') {
      s.x = Math.round(Math.max(-200, Math.min(W - 10, drag.startX + (pt.x - drag.startPt.x))));
      s.y = Math.round(Math.max(-200, Math.min(CANVAS_H - 10, drag.startY + (pt.y - drag.startPt.y))));
      syncRowInputs(drag.idx);
      drawEditorPreview(canvas);
    } else if (drag.mode === 'resize') {
      const dx = pt.x - drag.startPt.x;
      const dy = pt.y - drag.startPt.y;
      const dlx = dx * drag.cos + dy * drag.sin;
      const dly = -dx * drag.sin + dy * drag.cos;
      const nextW = Math.round(Math.max(80, Math.min(W + 150, drag.startW + dlx * 2)));
      const nextH = Math.round(Math.max(80, Math.min(CANVAS_H + 150, drag.startH + dly * 2)));
      s.w = nextW;
      s.h = nextH;
      s.x = Math.round(drag.cx - nextW / 2);
      s.y = Math.round(drag.cy - nextH / 2);
      syncRowInputs(drag.idx);
      drawEditorPreview(canvas);
    }
  });

  const endDrag = () => {
    drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  box.querySelector('[data-new]')?.addEventListener('click', () => {
    editor = { id: null, name: '', kind: 'full', slots: structuredClone(SLOT_PRESETS.full[0].slots), drawText: false, blob: null, hasRemoteImage: false, saveToCloud: true, img: null, radius: 0, selected: 0 };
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
      ed.selected = 0;
      const tilted = found.slots.filter((sl) => Math.abs(Number(sl.rot) || 0) >= 1).length;
      toast(`ตรวจพบช่องรูป ${found.slots.length} ช่อง${tilted ? ` · ช่องเอียง ${tilted} ช่อง` : ''}${found.radius ? ` · มุมโค้ง ${found.radius}px` : ''}`, 'success', 4000);
    }
    renderEditor(box);
  });
  box.querySelector('[data-name]').addEventListener('input', (e) => {
    ed.name = e.target.value;
  });
  box.querySelector('[data-kind]').addEventListener('change', (e) => {
    ed.kind = e.target.value;
    ed.slots = withRadius(SLOT_PRESETS[ed.kind][0].slots, ed.radius);
    ed.selected = 0;
    renderEditor(box);
  });
  box.querySelector('[data-preset]').addEventListener('change', (e) => {
    const p = SLOT_PRESETS[ed.kind].find((x) => x.id === e.target.value);
    if (p) ed.slots = withRadius(p.slots, ed.radius);
    ed.selected = 0;
    renderEditor(box);
  });
  box.querySelector('[data-detect]').addEventListener('click', () => {
    const found = detectSlots(ed.img, ed.kind);
    if (!found.slots.length) return toast('ไม่พบพื้นที่โปร่งใส — กำหนดพิกัดเองหรือเลือก Preset', 'warn');
    ed.slots = found.slots;
    ed.radius = found.radius;
    ed.selected = 0;
    const tilted = found.slots.filter((sl) => Math.abs(Number(sl.rot) || 0) >= 1).length;
    toast(`ตรวจพบช่องรูป ${found.slots.length} ช่อง${tilted ? ` · ช่องเอียง ${tilted} ช่อง` : ''}${found.radius ? ` · มุมโค้ง ${found.radius}px` : ''}`, 'success', 4000);
    renderEditor(box);
  });
  box.querySelector('[data-add]').addEventListener('click', () => {
    ed.slots.push({ x: 60, y: 60, w: ed.kind === 'strip' ? 480 : 500, h: 360, r: ed.radius || 0, rot: 0 });
    ed.selected = ed.slots.length - 1;
    renderEditor(box);
  });
  box.querySelector('[data-drawtext]').addEventListener('change', (e) => {
    ed.drawText = e.target.checked;
  });
  box.querySelector('[data-cloud]').addEventListener('change', (e) => {
    ed.saveToCloud = e.target.checked;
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
    const idx = Number(tr.dataset.i);
    const k = e.target.dataset.k;
    const raw = Number(e.target.value);
    if (!Number.isFinite(raw)) return;
    if (k === 'rot') {
      ed.slots[idx].rot = Math.max(-45, Math.min(45, Math.round(raw * 2) / 2));
      if (idx === ed.selected) syncSelectedControls();
    } else if (k === 'x' || k === 'y') {
      ed.slots[idx][k] = Math.max(-200, Math.round(raw));
    } else {
      ed.slots[idx][k] = Math.max(k === 'r' ? 0 : 10, Math.round(raw));
    }
    const ratioCell = tr.children[7];
    if (ratioCell && ed.slots[idx].h > 0) ratioCell.textContent = (ed.slots[idx].w / ed.slots[idx].h).toFixed(2);
    drawEditorPreview(canvas);
  });
  tbody.addEventListener('click', (e) => {
    const tr = e.target.closest('[data-i]');
    if (!tr) return;
    const idx = Number(tr.dataset.i);
    if (e.target.closest('[data-rm]')) {
      ed.slots.splice(idx, 1);
      if (ed.selected >= ed.slots.length) ed.selected = ed.slots.length - 1;
      renderEditor(box);
      return;
    }
    if (ed.selected !== idx) {
      ed.selected = idx;
      syncSelectedControls();
      drawEditorPreview(canvas);
    }
  });
  box.querySelector('[data-save]').addEventListener('click', async (e) => {
    if (!ed.blob && !ed.hasRemoteImage) return toast('กรุณาเลือกไฟล์กรอบ .png', 'warn');
    if (!ed.slots.length) return toast('ต้องมีช่องรูปอย่างน้อย 1 ช่อง', 'warn');
    const btn = e.currentTarget;
    const id = ed.id || `custom-${randomString(6)}`;
    const payload = { id, name: ed.name || 'กรอบของฉัน', kind: ed.kind, slots: ed.slots, drawText: ed.drawText, blob: ed.blob, bg: '#ffffff' };
    btn.disabled = true;
    btn.textContent = ed.saveToCloud !== false ? 'กำลังอัปโหลดขึ้นโฮส…' : 'กำลังบันทึก…';
    try {
      if (ed.saveToCloud !== false) {
        await saveCloudTemplate(payload, serverPin);
        toast('บันทึกกรอบขึ้นโฮส R2 แล้ว ✓ (ใช้ได้ทุกเครื่อง)', 'success');
      } else {
        if (!ed.blob) throw new Error('กรุณาเลือกไฟล์กรอบ .png ใหม่หากต้องการบันทึกเฉพาะในเครื่อง');
        await saveCustomTemplate(payload);
        toast('บันทึกกรอบลงเครื่องนี้แล้ว ✓', 'success');
      }
      await ctx.reloadTemplates();
      editor = null;
      tabFrames(main());
    } catch (err) {
      toast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error', 5000);
      btn.disabled = false;
      btn.innerHTML = `${icon('cloud', 'w-5 h-5')} บันทึกกรอบรูป`;
    }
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
  const withRot = (s, fn) => {
    const deg = Number(s.rot) || 0;
    c.save();
    if (deg) {
      const cx = s.x + s.w / 2;
      const cy = s.y + s.h / 2;
      c.translate(cx, cy);
      c.rotate((deg * Math.PI) / 180);
      c.translate(-cx, -cy);
    }
    fn();
    c.restore();
  };

  ed.slots.forEach((s, i) => {
    withRot(s, () => {
      c.fillStyle = i === ed.selected ? 'rgba(244, 63, 94, .42)' : 'rgba(139, 92, 246, .42)';
      roundRectPath(c, s.x, s.y, s.w, s.h, rOf(s));
      c.fill();
    });
  });
  if (ed.img) c.drawImage(ed.img, 0, 0, W, CANVAS_H);
  ed.slots.forEach((s, i) => {
    const isSel = i === ed.selected;
    const deg = Number(s.rot) || 0;
    withRot(s, () => {
      c.strokeStyle = isSel ? '#f43f5e' : '#7c3aed';
      c.lineWidth = isSel ? 8 : 6;
      c.setLineDash([24, 14]);
      roundRectPath(c, s.x, s.y, s.w, s.h, rOf(s));
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = isSel ? '#e11d48' : '#7c3aed';
      c.font = '800 84px Prompt, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(i + 1), s.x + s.w / 2, s.y + s.h / 2);
      if (deg) {
        c.font = '700 34px Prompt, sans-serif';
        c.fillText(`${deg > 0 ? '+' : ''}${deg}°`, s.x + s.w / 2, s.y + s.h / 2 + 62);
      }

      // จุดจับหมุนเอียง (ก้านด้านบน) และจุดปรับขนาด (มุมขวาล่าง) ของช่องที่เลือก
      if (isSel) {
        const cx = s.x + s.w / 2;
        const topY = s.y;
        const handleY = topY - 72;
        c.strokeStyle = '#f43f5e';
        c.lineWidth = 6;
        c.beginPath();
        c.moveTo(cx, topY);
        c.lineTo(cx, handleY);
        c.stroke();
        // วงกลมจุดหมุน
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(cx, handleY, 26, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.fillStyle = '#f43f5e';
        c.font = '700 28px Prompt, sans-serif';
        c.fillText('↻', cx, handleY + 2);
        // จุดปรับขนาดมุมขวาล่าง
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(s.x + s.w, s.y + s.h, 20, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
    });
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
    if (count < w * h * 0.008 || count / (bw * bh) < 0.45) continue; // เล็กเกินไป / ไม่ใช่สี่เหลี่ยม (รองรับช่องเอียงด้วย)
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
    // Flood fill ภายในกรอบสี่เหลี่ยมของช่อง + เก็บพิกเซลขอบเพื่อคำนวณองศาเอียงอัตโนมัติ
    let L = cx, R = cx, T = cy, B = cy;
    const st = [cy * W + cx];
    const borderX = [];
    const borderY = [];
    hole[cy * W + cx] = tag;
    while (st.length) {
      const q = st.pop();
      const qx = q % W;
      const qy = (q - qx) / W;
      if (qx < L) L = qx;
      if (qx > R) R = qx;
      if (qy < T) T = qy;
      if (qy > B) B = qy;
      let isEdge = false;
      if (qx > x0 && clear(qx - 1, qy)) { if (hole[q - 1] !== tag) { hole[q - 1] = tag; st.push(q - 1); } } else isEdge = true;
      if (qx < x1 && clear(qx + 1, qy)) { if (hole[q + 1] !== tag) { hole[q + 1] = tag; st.push(q + 1); } } else isEdge = true;
      if (qy > y0 && clear(qx, qy - 1)) { if (hole[q - W] !== tag) { hole[q - W] = tag; st.push(q - W); } } else isEdge = true;
      if (qy < y1 && clear(qx, qy + 1)) { if (hole[q + W] !== tag) { hole[q + W] = tag; st.push(q + W); } } else isEdge = true;
      if (isEdge) { borderX.push(qx); borderY.push(qy); }
    }
    if (R - L < 20 || B - T < 20) return { ...b, r: 0, rot: 0 };

    // หาสี่เหลี่ยมครอบพื้นที่เล็กสุด (Oriented Bounding Box) เพื่อจับองศาเอียงอัตโนมัติ (-35° ถึง +35°)
    const stepPts = Math.max(1, Math.floor(borderX.length / 900));
    const evalAngle = (deg) => {
      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (let k = 0; k < borderX.length; k += stepPts) {
        const px = borderX[k];
        const py = borderY[k];
        const u = px * cos + py * sin;
        const v = -px * sin + py * cos;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const ow = maxU - minU;
      const oh = maxV - minV;
      const uc = (minU + maxU) / 2;
      const vc = (minV + maxV) / 2;
      return {
        deg,
        area: ow * oh,
        w: ow,
        h: oh,
        cx: uc * cos - vc * sin,
        cy: uc * sin + vc * cos,
        cos,
        sin,
      };
    };

    const axisBox = evalAngle(0);
    let best = axisBox;
    for (let deg = -35; deg <= 35; deg += 1) {
      const cur = evalAngle(deg);
      if (cur.area < best.area) best = cur;
    }
    for (let deg = best.deg - 1.5; deg <= best.deg + 1.5; deg += 0.5) {
      const cur = evalAngle(deg);
      if (cur.area < best.area) best = cur;
    }

    const isTilted = Math.abs(best.deg) >= 1.5 && best.area < axisBox.area * 0.965;
    const inHole = (x, y) => {
      const ix = Math.round(x);
      const iy = Math.round(y);
      return ix >= 0 && iy >= 0 && ix < W && iy < H && hole[iy * W + ix] === tag;
    };

    if (isTilted) {
      const lim = Math.floor(Math.min(best.w, best.h) / 2);
      const diagRot = (sx, sy, dx, dy) => {
        let t = 0;
        while (t < lim) {
          const lx = sx + dx * t;
          const ly = sy + dy * t;
          const wx = best.cx + lx * best.cos - ly * best.sin;
          const wy = best.cy + lx * best.sin + ly * best.cos;
          if (inHole(wx, wy)) break;
          t++;
        }
        return t * (2 + Math.SQRT2);
      };
      const hw = best.w / 2;
      const hh = best.h / 2;
      const rs = [diagRot(-hw, -hh, 1, 1), diagRot(hw, -hh, -1, 1), diagRot(-hw, hh, 1, -1), diagRot(hw, hh, -1, -1)].sort((a, b2) => a - b2);
      const rEst = (rs[1] + rs[2]) / 2;
      const r = rEst < 3 ? 0 : Math.round(rEst) + PAD;
      const fw = Math.round(best.w + 1 + PAD * 2);
      const fh = Math.round(best.h + 1 + PAD * 2);
      return {
        x: Math.round(best.cx - fw / 2),
        y: Math.round(best.cy - fh / 2),
        w: fw,
        h: fh,
        r,
        rot: Math.round(best.deg * 2) / 2,
      };
    }

    // เดินตามแนวทแยงจากมุมกรอบสี่เหลี่ยมของรูเข้าไปจนเจอรู → t;  รัศมี r = t·(2+√2)
    const lim = Math.floor(Math.min(R - L, B - T) / 2);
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
    return { x, y, w: Math.min(W - x, R - L + 1 + PAD * 2), h: Math.min(H - y, B - T + 1 + PAD * 2), r, rot: 0 };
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
          row(
            'โหมดกระดาษ',
            sel('print.paper', [
              ['4x6', '4x6 นิ้ว (ไดรเวอร์ตั้ง 4x6)'],
              ['4x6-a4', '4x6 ป้อนกลาง บนไดรเวอร์ A4 (แก้ภาพตกครึ่งล่าง)'],
              ['a4', 'A4 เต็มแผ่น (วาง 2 รูป 4x6 พร้อมเส้นตัด)'],
            ]),
            'ถ้าสั่งพิมพ์แล้วหัวกระดาษว่างครึ่งแผ่น/ภาพตกขอบล่าง (ไดรเวอร์ยังเป็น A4) ให้เลือก "4x6 ป้อนกลาง บนไดรเวอร์ A4" หรือเปลี่ยน Paper size ในเครื่องพิมพ์เป็น 4x6',
          ) +
            row('Safe Margin', range('print.marginMm', 0, 10, 0.5, 'mm'), 'ขอบขาวรอบภาพ (เริ่มต้น 4 mm) กันโลโก้ริมกรอบถูกตัด') +
            row('Print Scale', range('print.scale', 85, 100, 1, '%')) +
            row('Offset X', range('print.offsetXmm', -15, 15, 0.5, 'mm'), 'ค่าบวก = เลื่อนไปทางขวา') +
            row('Offset Y', range('print.offsetYmm', -15, 15, 0.5, 'mm'), 'ค่าบวก = เลื่อนลง') +
            row('เว้นขอบขาวตรงกลางสำหรับตัด (Strip 2x6)', range('print.stripGapMm', 0, 10, 0.5, 'mm'), 'ช่องว่างสีขาวระหว่าง 2 แถบ (เริ่มต้น 4 mm) ช่วยให้ตัดแบ่งได้ง่ายโดยไม่กินขอบลาย') +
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
        <div class="mt-6 space-y-2 rounded-2xl bg-amber-50 p-5 text-sm text-amber-900 ring-1 ring-amber-200">
          <p><b>เคล็ดลับตั้งค่า Chrome ครั้งแรก:</b> ในหน้าต่างพิมพ์ตั้ง ระยะขอบ <b>ไม่มี (None)</b> · สเกล <b>ค่าเริ่มต้น (100)</b> · เปิด <b>กราฟิกพื้นหลัง</b> · ปิด <b>ส่วนหัวและท้ายกระดาษ (Headers and footers)</b></p>
          <p><b>ถ้าพิมพ์กระดาษ 4×6 แล้วด้านบนว่างครึ่งแผ่น / ด้านล่างขาด:</b> เกิดจากไดรเวอร์เครื่องพิมพ์หรือ Chrome ยังตั้งกระดาษเป็น <b>A4</b> — แก้ได้ 2 วิธี: (1) เปลี่ยน Paper size เป็น <b>4×6 in (10×15 cm)</b> ทั้งใน Chrome และ Printer Preferences หรือ (2) เปลี่ยนโหมดกระดาษด้านบนเป็น <b>"4x6 ป้อนกลาง บนไดรเวอร์ A4"</b> เพื่อพิมพ์ได้ทันทีโดยไม่ต้องสลับไดรเวอร์</p>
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
    const printable = makePrintCanvas(sheet, tpl, { cutLine: S().print.stripCutLine, stripGapMm: S().print.stripGapMm });
    printImage(printable.toDataURL('image/jpeg', 0.92), { ...S().print, copies: 1 });
  });
}

function renderPrintPreview(box, info) {
  const p = S().print;
  const isA4Sheet = p.paper === 'a4' || p.paper === '4x6-a4';
  const paper = isA4Sheet ? { w: 210, h: 297 } : { w: 101.6, h: 152.4 };
  const k = isA4Sheet ? 1.25 : 2.3; // px ต่อ mm
  const cells =
    p.paper === 'a4'
      ? [{ x: 3.4, y: 12, w: 101.6, h: 152.4 }, { x: 105, y: 12, w: 101.6, h: 152.4 }]
      : p.paper === '4x6-a4'
        ? [{ x: (210 - 101.6) / 2, y: 0, w: 101.6, h: 152.4 }]
        : [{ x: 0, y: 0, w: 101.6, h: 152.4 }];
  const o = { marginMm: p.marginMm, scale: p.scale };
  const html = cells
    .map((cell) => {
      const box2 = imageBoxMm(cell, o);
      const cx = cell.x + cell.w / 2 + p.offsetXmm;
      const cy = cell.y + cell.h / 2 + p.offsetYmm;
      return `
        <div class="absolute ${isA4Sheet ? 'border border-dashed border-ink-400 bg-pink-50/40' : ''}" style="left:${cell.x * k}px;top:${cell.y * k}px;width:${cell.w * k}px;height:${cell.h * k}px"></div>
        <div class="absolute border border-dashed border-purple-400" style="left:${(cell.x + p.marginMm) * k}px;top:${(cell.y + p.marginMm) * k}px;width:${(cell.w - p.marginMm * 2) * k}px;height:${(cell.h - p.marginMm * 2) * k}px"></div>
        <div class="absolute rounded-sm bg-gradient-to-br from-pink-300 to-purple-400 shadow" style="left:${(cx - box2.w / 2) * k}px;top:${(cy - box2.h / 2) * k}px;width:${box2.w * k}px;height:${box2.h * k}px"></div>`;
    })
    .join('');
  box.innerHTML = `<div class="relative bg-white shadow-lg" style="width:${paper.w * k}px;height:${paper.h * k}px">${html}</div>`;
  const b = imageBoxMm(cells[0], o);
  const note = p.paper === '4x6-a4' ? ' · ป้อนกระดาษ 4×6 กึ่งกลางถาดบนไดรเวอร์ A4' : '';
  info.textContent = `ขนาดภาพที่พิมพ์ ≈ ${b.w.toFixed(1)} x ${b.h.toFixed(1)} mm · ขอบซ้าย/ขวา ≈ ${((cells[0].w - b.w) / 2).toFixed(1)} mm · บน/ล่าง ≈ ${((cells[0].h - b.h) / 2).toFixed(1)} mm${note}`;
}

// ═════════ Tab: จัดการภาพ & จอทีวี (R2 Gallery, Live TV Controls & Deletion) ═════════
function tabGallery(m) {
  m.innerHTML = `
    <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-3xl font-bold">จัดการภาพ & จอทีวี</h2>
        <p class="mt-1 text-sm text-ink-500">คุมข้อความประกาศ/สุ่มผู้โชคดีบนจอทีวี, ตั้งค่าแกลเลอรีสาธารณะ, โหลด ZIP และลบภาพบน R2</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a href="/gallery" target="_blank" rel="noopener" class="btn btn-soft btn-sm">${icon('image', 'w-4 h-4')} เปิด /gallery</a>
        <button class="btn btn-secondary btn-sm" data-gallery-qr>${icon('qr', 'w-4 h-4 text-rose-500')} QR แกลเลอรีงาน</button>
        <a href="/display" target="_blank" rel="noopener" class="btn btn-dark btn-sm">${icon('monitor', 'w-4 h-4')} เปิด /display</a>
        <a href="/display?mode=grid" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">${icon('grid', 'w-4 h-4')} Grid Wall</a>
        <a href="/display?mode=mosaic" target="_blank" rel="noopener" class="btn btn-soft btn-sm">${icon('sparkles', 'w-4 h-4')} Mosaic อศ.</a>
        <a href="/display?mode=globe" target="_blank" rel="noopener" class="btn btn-secondary btn-sm text-violet-700">${icon('sparkles', 'w-4 h-4 text-violet-600')} 3D Globe</a>
      </div>
    </div>
    <div data-display-cfg class="mb-4 rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]"></div>
    <div data-pub-cfg class="mb-4 rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]"></div>
    <div class="mb-4 flex flex-wrap items-end gap-3 rounded-2xl bg-ink-50/90 p-4 ring-1 ring-black/[0.06]">
      <div>
        <label class="label">Admin PIN ของเซิร์ฟเวอร์ (ADMIN_PIN)</label>
        <input type="password" class="input w-56" data-pin autocomplete="off" placeholder="ใส่ ADMIN_PIN แล้วกดโหลด" />
      </div>
      <div>
        <label class="label">อัลบั้มที่แสดง</label>
        <select class="input w-52" data-ev-filter><option value="">อัลบั้มที่ใช้งานอยู่</option><option value="all">ทุกอัลบั้มรวมกัน</option></select>
      </div>
      <button class="btn btn-dark btn-sm h-11" data-load>${icon('refresh', 'w-4 h-4')} โหลดรายการภาพ</button>
      <div class="ml-auto flex flex-wrap gap-3 text-sm" data-stats></div>
    </div>
    <div data-bulk class="mb-5" hidden></div>
    <div data-queue class="mb-6"></div>
    <div data-list class="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-4"></div>`;

  const pinInput = m.querySelector('[data-pin]');
  pinInput.value = serverPin;
  pinInput.addEventListener('input', () => {
    serverPin = pinInput.value;
  });
  pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadGallery(m);
  });
  const evSelect = m.querySelector('[data-ev-filter]');
  evSelect.addEventListener('change', () => {
    galleryEventFilter = evSelect.value;
    loadGallery(m);
  });
  m.querySelector('[data-load]').addEventListener('click', () => loadGallery(m));
  m.querySelector('[data-gallery-qr]').addEventListener('click', () => showGalleryQrModal());
  renderDisplayControls(m.querySelector('[data-display-cfg]'));
  renderPublicGallerySettings(m.querySelector('[data-pub-cfg]'));
  renderQueue(m.querySelector('[data-queue]'));
  if (galleryCache) {
    populateEventFilter(m, galleryCache.config, galleryCache.eventCounts);
    renderGallery(m, galleryCache);
  } else {
    loadGallery(m);
  }
}

function populateEventFilter(m, cfg, counts = {}) {
  const selEl = m.querySelector('[data-ev-filter]');
  if (!selEl || !cfg?.events) return;
  const active = cfg.activeEventId || 'default';
  const opts = [
    `<option value="">อัลบั้มปัจจุบัน (${esc(cfg.events.find((e) => e.id === active)?.name || cfg.eventName)})</option>`,
    ...cfg.events.map((ev) => `<option value="${esc(ev.id)}">${esc(ev.name)} (${counts[ev.id] || 0})${ev.id === active ? ' ★' : ''}</option>`),
    `<option value="all">ทุกอัลบั้มรวมกัน</option>`,
  ];
  selEl.innerHTML = opts.join('');
  selEl.value = galleryEventFilter;
}

async function renderDisplayControls(box) {
  if (!box) return;
  box.innerHTML = `<p class="text-sm text-ink-400">กำลังโหลดแผงควบคุมจอทีวี…</p>`;
  let cfg = { displayAnnouncement: '', displayShowGalleryQr: false };
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    const d = await res.json();
    if (d?.config) cfg = d.config;
  } catch {
    /* ignore */
  }
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2 font-bold text-ink-950">
          ${icon('megaphone', 'w-4 h-4 text-rose-500')} ควบคุมจอทีวีประชาสัมพันธ์ (<code>/display</code>) แบบเรียลไทม์
        </div>
        <p class="mt-0.5 text-xs text-ink-500">ขึ้นข้อความประกาศสด, โชว์ QR แกลเลอรีรวมทั้งงาน หรือสั่งสุ่มผู้โชคดี (Lucky Draw) บนจอทีวีได้ทันที</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-primary btn-sm rounded-full" data-lucky-trigger>${icon('trophy', 'w-4 h-4')} สุ่มผู้โชคดีบนจอทีวี</button>
        <a href="/display?draw=1" target="_blank" rel="noopener" class="btn btn-secondary btn-sm rounded-full">${icon('external', 'w-3.5 h-3.5')} เปิดจอสุ่มทันที</a>
      </div>
    </div>
    <div class="mt-3.5 flex flex-wrap items-end gap-2.5 border-t border-ink-100 pt-3.5">
      <div class="min-w-[16rem] flex-1">
        <label class="label !text-xs">ข้อความประกาศวิ่ง / แบนเนอร์บนจอทีวี (เว้นว่างเพื่อซ่อน)</label>
        <input type="text" maxlength="160" class="input input-sm h-9" data-ann-input value="${esc(cfg.displayAnnouncement || '')}" placeholder="เช่น 🎉 กิจกรรมจับรางวัลเริ่มเวลา 14:00 น. · แวะถ่ายรูปรับสิทธิ์ลุ้นรางวัลฟรี!" />
      </div>
      <button type="button" class="btn btn-dark btn-sm h-9" data-ann-save>${icon('save', 'w-4 h-4')} อัปเดตประกาศ</button>
      ${cfg.displayAnnouncement ? `<button type="button" class="btn btn-secondary btn-sm h-9 text-rose-600" data-ann-clear>ซ่อนประกาศ</button>` : ''}
    </div>
    <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3">
      <label class="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-800">
        <input type="checkbox" class="switch" data-show-gal-qr ${cfg.displayShowGalleryQr ? 'checked' : ''} />
        แสดงกล่อง QR "ดูแกลเลอรีรวมทั้งงาน (/gallery)" มุมซ้ายล่างของจอทีวี
      </label>
      <span class="text-xs text-ink-400">จอทีวีจะอัปเดตอัตโนมัติในรอบถัดไป (~10–15 วิ)</span>
    </div>`;

  const saveDisplayCfg = async (payload, okMsg) => {
    try {
      await adminApi('/api/config', { method: 'PUT', body: payload });
      toast(okMsg, 'success');
      renderDisplayControls(box);
    } catch (err) {
      toast(`อัปเดตไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  };
  box.querySelector('[data-ann-save]').addEventListener('click', () => {
    saveDisplayCfg({ displayAnnouncement: box.querySelector('[data-ann-input]').value.trim() }, 'อัปเดตข้อความประกาศบนจอทีวีแล้ว ✓');
  });
  box.querySelector('[data-ann-clear]')?.addEventListener('click', () => {
    saveDisplayCfg({ displayAnnouncement: '' }, 'ซ่อนข้อความประกาศแล้ว ✓');
  });
  box.querySelector('[data-show-gal-qr]').addEventListener('change', (e) => {
    saveDisplayCfg({ displayShowGalleryQr: e.target.checked }, e.target.checked ? 'เปิด QR แกลเลอรีรวมบนจอทีวีแล้ว ✓' : 'ปิด QR แกลเลอรีรวมแล้ว ✓');
  });
  box.querySelector('[data-lucky-trigger]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'เริ่มสุ่มผู้โชคดี (Lucky Draw) บนจอทีวี?',
      message: 'จอประชาสัมพันธ์ (/display) ที่เปิดอยู่ทั้งหมดจะแสดงแอนิเมชันหมุนสุ่มและประกาศรายชื่อผู้โชคดีจากภาพถ่ายในงานทันที',
      okText: 'เริ่มสุ่มรางวัลเลย!',
    });
    if (!ok) return;
    saveDisplayCfg({ triggerLuckyDraw: true }, 'ส่งสัญญาณสุ่มผู้โชคดีไปที่จอทีวีแล้ว! 🎉');
  });
}

async function renderPublicGallerySettings(box) {
  if (!box) return;
  box.innerHTML = `<p class="text-sm text-ink-400">กำลังโหลดตั้งค่าแกลเลอรีสาธารณะ…</p>`;
  let cfg = { publicGalleryEnabled: true, publicGalleryLocked: false, eventName: S().eventName, brandName: S().brandName };
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    const d = await res.json();
    if (d?.config) cfg = d.config;
  } catch {
    /* ignore */
  }
  const galleryUrl = publicUrl('/gallery', S().delivery.publicBaseUrl);
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2 font-bold text-ink-900">
          ${icon('image', 'w-4 h-4 text-pink-500')} แกลเลอรีสาธารณะรวมภาพทั้งงาน (<code>/gallery</code>)
          <span class="chip px-2.5 py-0.5 text-xs ${cfg.publicGalleryEnabled ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-ink-100 text-ink-500'}">${cfg.publicGalleryEnabled ? 'เปิดอยู่' : 'ปิดอยู่'}</span>
          ${cfg.publicGalleryLocked ? `<span class="chip bg-purple-50 px-2.5 py-0.5 text-xs text-purple-700 ring-1 ring-purple-200">${icon('lock', 'w-3 h-3')} ตั้งรหัสเข้าชมแล้ว</span>` : ''}
        </div>
        <p class="mt-0.5 text-xs text-ink-500">ลิงก์กลางสำหรับผู้ร่วมงานค้นหาและดาวน์โหลดภาพย้อนหลัง: <a href="${esc(galleryUrl)}" target="_blank" rel="noopener" class="font-medium text-pink-600 underline">${esc(galleryUrl)}</a></p>
      </div>
      <label class="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" class="switch" data-pub-on ${cfg.publicGalleryEnabled ? 'checked' : ''} /> เปิดแกลเลอรีสาธารณะ
      </label>
    </div>
    <div class="mt-3 flex flex-wrap items-end gap-2.5 border-t border-ink-100 pt-3">
      <div>
        <label class="label !text-xs">รหัสเข้าชมอัลบั้ม (ไม่บังคับ · เว้นว่างเพื่อเปิดสาธารณะ)</label>
        <input type="password" class="input input-sm h-9 w-60" maxlength="32" autocomplete="off" data-pub-pass placeholder="${cfg.publicGalleryLocked ? 'ตั้งรหัสใหม่ (เว้นว่าง = ใช้รหัสเดิม)' : 'เช่น 2026 หรือเว้นว่าง'}" />
      </div>
      <button class="btn btn-dark btn-sm h-9" data-pub-save>${icon('save', 'w-4 h-4')} บันทึก</button>
      ${cfg.publicGalleryLocked ? `<button class="btn btn-secondary btn-sm h-9 text-rose-600" data-pub-clear>ล้างรหัสผ่าน</button>` : ''}
    </div>`;

  const saveCfg = async (payload) => {
    try {
      await adminApi('/api/config', { method: 'PUT', body: payload });
      toast('บันทึกตั้งค่าแกลเลอรีแล้ว ✓', 'success');
      renderPublicGallerySettings(box);
    } catch (err) {
      toast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  };
  box.querySelector('[data-pub-on]').addEventListener('change', (e) => {
    saveCfg({ publicGalleryEnabled: e.target.checked });
  });
  box.querySelector('[data-pub-save]').addEventListener('click', () => {
    const enabled = box.querySelector('[data-pub-on]').checked;
    const passVal = box.querySelector('[data-pub-pass]').value.trim();
    const body = { publicGalleryEnabled: enabled };
    if (passVal) body.publicGalleryPasscode = passVal;
    saveCfg(body);
  });
  box.querySelector('[data-pub-clear]')?.addEventListener('click', () => {
    saveCfg({ clearGalleryPass: true });
  });
}

async function showGalleryQrModal() {
  const s = S();
  const url = publicUrl('/gallery', s.delivery.publicBaseUrl);
  let title = s.eventName || 'AS-Booth';
  let brand = s.brandName || 'AS-Booth';
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    const d = await res.json();
    if (d?.config?.eventName) title = d.config.eventName;
    if (d?.config?.brandName) brand = d.config.brandName;
  } catch {
    /* ignore */
  }

  const wrap = document.createElement('div');
  wrap.className = 'fixed inset-0 z-[300] grid place-items-center bg-ink-950/65 p-5 backdrop-blur-sm animate-fade-in';
  wrap.innerHTML = `
    <div class="card w-full max-w-md bg-white/95 p-6 text-center animate-pop-in">
      <div class="flex items-center justify-between">
        <span class="chip bg-pink-50 text-xs text-pink-600 ring-1 ring-pink-100">${icon('qr', 'w-3.5 h-3.5')} QR กลางสำหรับตั้งหน้าบูธ</span>
        <button class="grid h-8 w-8 place-items-center rounded-lg text-ink-400 hover:bg-ink-100 hover:text-ink-700" data-x>${icon('x', 'w-5 h-5')}</button>
      </div>
      <h3 class="mt-3 text-xl font-extrabold text-ink-900">${esc(title)}</h3>
      <p class="mt-1 text-sm text-ink-500">สแกนเพื่อดูและดาวน์โหลดภาพทั้งหมดในงาน</p>
      <div class="gradient-ring mx-auto mt-4 w-fit rounded-3xl">
        <div class="rounded-[1.35rem] bg-white p-3">
          <canvas data-qr class="block h-56 w-56"></canvas>
        </div>
      </div>
      <p class="mt-3 break-all rounded-xl bg-ink-50 px-3 py-2 font-mono text-xs text-ink-600">${esc(url)}</p>
      <div class="mt-4 grid grid-cols-2 gap-2.5">
        <button class="btn btn-secondary btn-sm h-11" data-copy>${icon('save', 'w-4 h-4')} คัดลอกลิงก์</button>
        <button class="btn btn-primary btn-sm h-11" data-dl-qr>${icon('download', 'w-4 h-4')} โหลดป้าย QR (.png)</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);

  const qrCanvas = wrap.querySelector('[data-qr]');
  await QRCode.toCanvas(qrCanvas, url, { width: 640, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#281a33', light: '#ffffff' } });
  qrCanvas.style.width = '';
  qrCanvas.style.height = '';

  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-x]')) close();
  });
  wrap.querySelector('[data-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast('คัดลอกลิงก์แกลเลอรีแล้ว ✓', 'success');
    } catch {
      toast('คัดลอกไม่สำเร็จ', 'warn');
    }
  });
  wrap.querySelector('[data-dl-qr]').addEventListener('click', () => {
    // สร้างป้าย QR ความละเอียดสูง 1200x1600 พร้อมชื่องาน สำหรับปริ้นต์ตั้งหน้าบูธ
    const poster = document.createElement('canvas');
    poster.width = 1200;
    poster.height = 1600;
    const c = poster.getContext('2d');
    const bg = c.createLinearGradient(0, 0, 1200, 1600);
    bg.addColorStop(0, '#fdf4ff');
    bg.addColorStop(0.5, '#fce7f3');
    bg.addColorStop(1, '#f3e8ff');
    c.fillStyle = bg;
    c.fillRect(0, 0, 1200, 1600);

    // การ์ดสีขาวตรงกลาง
    c.fillStyle = '#ffffff';
    roundRectPath(c, 90, 90, 1020, 1420, 56);
    c.fill();
    c.strokeStyle = '#f0abfc';
    c.lineWidth = 6;
    c.stroke();

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#db2777';
    c.font = '700 34px Prompt, Tahoma, sans-serif';
    c.fillText(brand.toUpperCase(), 600, 190);

    c.fillStyle = '#281a33';
    c.font = '800 58px Prompt, Tahoma, sans-serif';
    c.fillText(title.slice(0, 32), 600, 275, 920);

    c.fillStyle = '#6f5482';
    c.font = '500 34px Prompt, Tahoma, sans-serif';
    c.fillText('สแกน QR เพื่อดูและดาวน์โหลดภาพทั้งหมดในงาน', 600, 355, 920);

    // กรอบไล่สีรอบ QR
    const ring = c.createLinearGradient(230, 430, 970, 1170);
    ring.addColorStop(0, '#ec4899');
    ring.addColorStop(0.5, '#d946ef');
    ring.addColorStop(1, '#9333ea');
    c.fillStyle = ring;
    roundRectPath(c, 220, 425, 760, 760, 48);
    c.fill();
    c.fillStyle = '#ffffff';
    roundRectPath(c, 234, 439, 732, 732, 38);
    c.fill();
    c.drawImage(qrCanvas, 266, 471, 668, 668);

    c.fillStyle = '#563f66';
    c.font = '600 30px Prompt, Tahoma, sans-serif';
    c.fillText(url, 600, 1275, 940);

    c.fillStyle = '#8f72a1';
    c.font = '400 26px Prompt, Tahoma, sans-serif';
    c.fillText('สแกนดูและบันทึกภาพได้ทุกเมื่อ', 600, 1360);

    poster.toBlob((blob) => {
      if (blob) downloadBlob(blob, `AS-Booth-Gallery-QR.png`);
    }, 'image/png');
  });
}

async function loadGallery(m) {
  const list = m.querySelector('[data-list]');
  const bulk = m.querySelector('[data-bulk]');
  if (bulk) bulk.hidden = true;
  list.innerHTML = `<p class="col-span-full text-ink-500">กำลังโหลดรายการภาพจากโฮส…</p>`;
  try {
    const qs = galleryEventFilter ? `&event=${encodeURIComponent(galleryEventFilter)}` : '';
    galleryCache = await adminApi(`/api/gallery?all=1&limit=1000${qs}`);
    try {
      if (serverPin) sessionStorage.setItem('asbooth.serverPin', serverPin);
    } catch {
      /* ignore */
    }
    selectedIds.clear();
    populateEventFilter(m, galleryCache.config, galleryCache.eventCounts);
    renderGallery(m, galleryCache);
  } catch (err) {
    const isUnset = /ADMIN_PIN/.test(err.message) && /ยังไม่ได้ตั้งค่า/.test(err.message);
    list.innerHTML = `
      <div class="col-span-full rounded-2xl bg-rose-50 p-5 text-rose-800 ring-1 ring-rose-200">
        <b class="flex items-center gap-2">${icon('alert', 'w-5 h-5 shrink-0')} โหลดรายการภาพจากโฮสไม่สำเร็จ: ${esc(err.message)}</b>
        ${
          isUnset
            ? `<p class="mt-2 text-sm text-rose-700">กรุณาตั้งค่า Secret ชื่อ <b>ADMIN_PIN</b> ใน Cloudflare Pages (Settings → Variables and Secrets) หรือรัน <code>npx wrangler pages secret put ADMIN_PIN --project-name as-booth</code> แล้ว Deploy ซ้ำครับ</p>`
            : `<p class="mt-1.5 text-sm text-rose-700">ตรวจสอบว่ากรอก <b>ADMIN_PIN</b> ด้านบนตรงกับที่ตั้งไว้บนเซิร์ฟเวอร์ แล้วกด <b>โหลดรายการภาพ</b> อีกครั้ง</p>`
        }
      </div>`;
  }
}

function renderBulkBar(m, data) {
  const bulk = m.querySelector('[data-bulk]');
  if (!bulk) return;
  if (!data.items.length) {
    bulk.hidden = true;
    return;
  }
  // กรองเฉพาะ ID ที่ยังมีอยู่ในรายการปัจจุบัน
  const present = new Set(data.items.map((x) => x.id));
  for (const id of [...selectedIds]) {
    if (!present.has(id)) selectedIds.delete(id);
  }
  const count = selectedIds.size;
  const allSelected = count > 0 && count === data.items.length;
  const selectedBytes = data.items.reduce((sum, x) => sum + (selectedIds.has(x.id) ? x.size || 0 : 0), 0);

  bulk.hidden = false;
  bulk.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-secondary btn-sm" data-sel-all>
          ${icon(allSelected ? 'x' : 'check', 'w-4 h-4')} ${allSelected ? 'ยกเลิกเลือกทั้งหมด' : `เลือกทั้งหมด (${data.items.length})`}
        </button>
        <button class="btn btn-dark btn-sm" data-zip-export>
          ${icon('archive', 'w-4 h-4')} ${count ? `โหลด ZIP ที่เลือก (${count})` : `โหลด ZIP ทั้งหมด (${data.items.length})`}
        </button>
        <button class="btn btn-danger btn-sm" data-del-sel ${count ? '' : 'disabled'}>
          ${icon('trash', 'w-4 h-4')} ลบที่เลือก${count ? ` (${count} ภาพ${selectedBytes ? ` · ${fmtBytes(selectedBytes)}` : ''})` : ''}
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        ${data.hidden > 0 ? `<button class="btn btn-sm bg-amber-50 text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100" data-del-hidden>${icon('trash', 'w-4 h-4')} ลบภาพที่ซ่อน (${data.hidden})</button>` : ''}
        <button class="btn btn-sm bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100" data-del-all>${icon('trash', 'w-4 h-4')} ล้างภาพทั้งหมดบนโฮส</button>
      </div>
    </div>`;

  bulk.querySelector('[data-zip-export]').addEventListener('click', () => {
    const targets = count ? data.items.filter((x) => selectedIds.has(x.id)) : data.items;
    const evName = data.config?.events?.find((e) => e.id === data.eventId)?.name || data.config?.eventName || S().eventName;
    exportPhotosZip(targets, evName);
  });

  bulk.querySelector('[data-sel-all]').addEventListener('click', () => {
    if (allSelected) selectedIds.clear();
    else data.items.forEach((x) => selectedIds.add(x.id));
    renderGallery(m, data);
  });

  bulk.querySelector('[data-del-sel]').addEventListener('click', async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const ok = await confirmDialog({
      title: `ลบภาพที่เลือก ${ids.length} ภาพ?`,
      message: `ภาพทั้ง ${ids.length} ภาพ${selectedBytes ? ` (${fmtBytes(selectedBytes)})` : ''} จะถูกลบออกจากโฮส R2 ถาวร และลิงก์ QR เดิมจะใช้ไม่ได้อีก`,
      okText: `ลบถาวร ${ids.length} ภาพ`,
      danger: true,
    });
    if (!ok) return;
    try {
      await adminApi('/api/manage/bulk-delete', { method: 'POST', body: { ids } });
      const removed = new Set(ids);
      data.items = data.items.filter((x) => !removed.has(x.id));
      selectedIds.clear();
      recalcGalleryStats(data);
      renderGallery(m, data);
      toast(`ลบภาพแล้ว ${ids.length} ภาพ ✓`, 'success');
    } catch (err) {
      toast(`ลบไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  });

  bulk.querySelector('[data-del-hidden]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `ลบภาพที่ซ่อนอยู่ทั้งหมด (${data.hidden} ภาพ)?`,
      message: 'ภาพที่ถูกซ่อนจากจอประชาสัมพันธ์ทั้งหมดจะถูกลบออกจากโฮส R2 ถาวร',
      okText: 'ลบภาพที่ซ่อนทั้งหมด',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await adminApi('/api/manage/bulk-delete', { method: 'POST', body: { mode: 'hidden' } });
      data.items = data.items.filter((x) => x.show);
      selectedIds.clear();
      recalcGalleryStats(data);
      renderGallery(m, data);
      toast(`ลบภาพที่ซ่อนแล้ว ${res.deleted || 0} ภาพ ✓`, 'success');
    } catch (err) {
      toast(`ลบไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  });

  bulk.querySelector('[data-del-all]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `ล้างภาพทั้งหมดบนโฮส (${data.total} ภาพ)?`,
      message: `ภาพทั้งหมด${data.totalBytes ? ` (${fmtBytes(data.totalBytes)})` : ''} และภาพย่อบน Cloudflare R2 จะถูกลบถาวร (การตั้งค่าชื่องานยังคงอยู่)`,
      okText: 'ยืนยันล้างทั้งหมด',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await adminApi('/api/manage/bulk-delete', { method: 'POST', body: { mode: 'all' } });
      data.items = [];
      data.total = 0;
      data.visible = 0;
      data.hidden = 0;
      data.totalBytes = 0;
      selectedIds.clear();
      renderGallery(m, data);
      toast(`ล้างภาพทั้งหมดบนโฮสแล้ว (${res.deleted || 0} ภาพ) ✓`, 'success');
    } catch (err) {
      toast(`ล้างไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  });
}

function recalcGalleryStats(data) {
  data.total = data.items.length;
  data.visible = data.items.filter((x) => x.show).length;
  data.hidden = data.total - data.visible;
  data.totalBytes = data.items.reduce((sum, x) => sum + (Number(x.size) || 0), 0);
}

function renderGallery(m, data) {
  m.querySelector('[data-stats]').innerHTML = `
    <span>ทั้งหมด <b>${data.total}</b> ภาพ</span>
    <span class="text-emerald-600">แสดง <b>${data.visible}</b></span>
    <span class="text-ink-500">ซ่อน <b>${data.hidden}</b></span>
    <span class="text-purple-700">พื้นที่โฮส <b>${fmtBytes(data.totalBytes || 0)}</b></span>`;
  renderBulkBar(m, data);

  const list = m.querySelector('[data-list]');
  if (!data.items.length) {
    list.innerHTML = `<p class="col-span-full rounded-2xl bg-white/70 p-8 text-center text-ink-500 ring-1 ring-ink-100">ยังไม่มีภาพที่บันทึกอยู่บนโฮส</p>`;
    return;
  }
  list.innerHTML = data.items
    .map((it) => {
      const checked = selectedIds.has(it.id);
      return `
      <div class="overflow-hidden rounded-2xl bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] transition ${checked ? 'ring-2 ring-ink-900 shadow-md' : 'ring-1 ring-black/[0.06]'} ${it.show ? '' : 'opacity-65'}" data-id="${esc(it.id)}">
        <div class="relative aspect-[2/3] bg-ink-100/85 p-1">
          <a href="/view?id=${encodeURIComponent(it.id)}" target="_blank" rel="noopener" class="block h-full w-full" title="เปิดดูภาพเต็ม">
            <img src="${esc(it.thumb)}" loading="lazy" class="h-full w-full rounded-lg object-contain" alt="" />
          </a>
          <label class="absolute left-2 top-2 grid h-7 w-7 cursor-pointer place-items-center rounded-lg bg-white/95 shadow-sm ring-1 ring-black/[0.08] hover:bg-white" title="เลือกภาพนี้">
            <input type="checkbox" class="h-4 w-4 cursor-pointer accent-ink-900" data-select ${checked ? 'checked' : ''} />
          </label>
          <span class="chip absolute right-2 top-2 bg-ink-900/75 px-2 py-0.5 text-[11px] text-white">#${it.seq}</span>
          ${it.size ? `<span class="chip absolute bottom-2 left-2 bg-ink-900/70 px-2 py-0.5 text-[11px] text-white">${esc(fmtBytes(it.size))}</span>` : ''}
          ${it.show ? '' : `<span class="chip absolute bottom-2 right-2 bg-amber-500 px-2 py-0.5 text-[11px] text-white">ซ่อนอยู่</span>`}
        </div>
        <div class="p-3">
          <div class="truncate font-medium">${esc(it.nickname || '—')}</div>
          <div class="text-xs text-ink-500">${esc(fmtTime(it.createdAt))}</div>
          <div class="mt-2 flex gap-1.5">
            <button class="btn btn-sm flex-1 px-2.5 ${it.show ? 'btn-secondary' : 'bg-emerald-500 text-white hover:bg-emerald-600'}" data-toggle>
              ${icon(it.show ? 'eyeOff' : 'eye', 'w-4 h-4')} ${it.show ? 'ซ่อน' : 'แสดง'}
            </button>
            <a class="btn btn-secondary btn-sm px-2.5" href="/api/image/${encodeURIComponent(it.id)}?dl=1" title="ดาวน์โหลด">${icon('download', 'w-4 h-4')}</a>
            <button class="btn btn-sm bg-rose-50 px-2.5 text-rose-600 hover:bg-rose-100" data-delete title="ลบออกจากโฮสถาวร">${icon('trash', 'w-4 h-4')}</button>
          </div>
        </div>
      </div>`;
    })
    .join('');

  list.onchange = (e) => {
    if (!e.target.matches('[data-select]')) return;
    const card = e.target.closest('[data-id]');
    if (!card) return;
    if (e.target.checked) selectedIds.add(card.dataset.id);
    else selectedIds.delete(card.dataset.id);
    card.classList.toggle('ring-2', e.target.checked);
    card.classList.toggle('ring-ink-900', e.target.checked);
    card.classList.toggle('shadow-md', e.target.checked);
    card.classList.toggle('ring-1', !e.target.checked);
    card.classList.toggle('ring-black/[0.06]', !e.target.checked);
    renderBulkBar(m, data);
  };

  list.onclick = async (e) => {
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const item = data.items.find((x) => x.id === card.dataset.id);
    if (!item) return;
    try {
      if (e.target.closest('[data-toggle]')) {
        await adminApi(`/api/manage/${item.id}`, { method: 'POST', body: { show: !item.show } });
        item.show = !item.show;
        recalcGalleryStats(data);
        renderGallery(m, data);
        toast(item.show ? 'แสดงภาพบนจอแล้ว' : 'ซ่อนภาพจากจอแล้ว', 'success');
      }
      if (e.target.closest('[data-delete]')) {
        const ok = await confirmDialog({
          title: `ลบภาพ #${item.seq}?`,
          message: `ภาพนี้${item.size ? ` (${fmtBytes(item.size)})` : ''} จะถูกลบออกจากโฮส R2 ถาวร และลิงก์ QR จะใช้ไม่ได้อีก`,
          okText: 'ลบถาวร',
          danger: true,
        });
        if (!ok) return;
        await adminApi(`/api/manage/${item.id}`, { method: 'DELETE' });
        data.items = data.items.filter((x) => x.id !== item.id);
        selectedIds.delete(item.id);
        recalcGalleryStats(data);
        renderGallery(m, data);
        toast('ลบภาพออกจากโฮสแล้ว ✓', 'success');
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
    items.forEach((it, i) => {
      const ext = it.blob?.type === 'image/webp' ? 'webp' : 'jpg';
      setTimeout(() => downloadBlob(it.blob, `AS-Booth_${fileStamp(new Date(it.meta.createdAt))}_${it.id.slice(-4)}.${ext}`), i * 300);
    });
  });
}

// ═════════ Bulk ZIP Export (ดึงภาพจาก R2 แล้วแพ็กเป็นไฟล์ .zip ในเบราว์เซอร์) ═════════
async function exportPhotosZip(items, albumName = 'AS-Booth') {
  if (!items?.length) return toast('ยังไม่มีภาพสำหรับส่งออก', 'warn');
  let cancelled = false;
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-[310] grid place-items-center bg-ink-950/65 p-6 backdrop-blur-sm animate-fade-in';
  modal.innerHTML = `
    <div class="card w-full max-w-md p-7 text-center animate-pop-in">
      <div class="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-ink-900 text-white shadow-md">${icon('archive', 'w-7 h-7')}</div>
      <h3 class="mt-4 text-xl font-bold text-ink-950">กำลังเตรียมไฟล์ ZIP…</h3>
      <p class="mt-1 text-sm text-ink-500" data-zip-msg>กำลังดึงภาพ 0 / ${items.length} ภาพ</p>
      <div class="mt-4 h-2 overflow-hidden rounded-full bg-ink-100">
        <div class="h-full w-0 bg-brand transition-all duration-150" data-zip-bar></div>
      </div>
      <p class="mt-2 text-xs tabular-nums text-ink-400" data-zip-bytes>0 KB</p>
      <button type="button" class="btn btn-secondary btn-sm mt-5 rounded-full" data-zip-cancel>ยกเลิก</button>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('[data-zip-cancel]').addEventListener('click', () => {
    cancelled = true;
    modal.remove();
  });

  const msgEl = modal.querySelector('[data-zip-msg]');
  const barEl = modal.querySelector('[data-zip-bar]');
  const bytesEl = modal.querySelector('[data-zip-bytes]');
  const entries = [];
  const usedNames = new Set();
  let totalBytes = 0;
  let failed = 0;

  // โหลดแบบแบ่งรอบละ 4 ภาพ เพื่อให้ไวและไม่ค้างเบราว์เซอร์
  const CONCURRENCY = 4;
  let cursor = 0;
  let done = 0;
  const worker = async () => {
    while (cursor < items.length && !cancelled) {
      const it = items[cursor++];
      try {
        const res = await fetch(it.url, { cache: 'force-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ct = res.headers.get('Content-Type') || '';
        const ext = ct.includes('webp') ? 'webp' : 'jpg';
        const buf = new Uint8Array(await res.arrayBuffer());
        const d = new Date(it.createdAt || Date.now());
        const hhmm = Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
        const seqStr = String(it.seq || cursor).padStart(3, '0');
        const nickPart = it.nickname ? `_${safeZipName(it.nickname, '')}` : '';
        let name = `${seqStr}${nickPart}${hhmm ? `_${hhmm}` : ''}.${ext}`;
        let suffix = 1;
        while (usedNames.has(name)) {
          name = `${seqStr}${nickPart}_${++suffix}.${ext}`;
        }
        usedNames.add(name);
        entries.push({ name, data: buf, date: d });
        totalBytes += buf.byteLength;
      } catch {
        failed += 1;
      } finally {
        done += 1;
        if (!cancelled) {
          msgEl.textContent = `กำลังดึงภาพ ${done} / ${items.length} ภาพ`;
          barEl.style.width = `${Math.round((done / items.length) * 100)}%`;
          bytesEl.textContent = fmtBytes(totalBytes);
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  if (cancelled) return;
  if (!entries.length) {
    modal.remove();
    return toast('ดึงภาพสำหรับสร้าง ZIP ไม่สำเร็จ', 'error', 4000);
  }
  msgEl.textContent = 'กำลังรวมไฟล์ ZIP…';
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const zipBlob = buildZipBlob(entries);
  modal.remove();
  const stamp = fileStamp();
  downloadBlob(zipBlob, `${safeZipName(albumName, 'AS-Booth')}_${stamp}.zip`);
  toast(`ดาวน์โหลด ZIP แล้ว (${entries.length} ภาพ · ${fmtBytes(zipBlob.size)})${failed ? ` · ข้าม ${failed} ภาพ` : ''} ✓`, 'success', 4000);
}

// ═════════ Tab: สถิติ & อีเวนต์ (Event Analytics + Multi-Event Albums + Bulk ZIP) ═════════
async function tabAnalytics(m) {
  m.innerHTML = `
    <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-3xl font-bold">สถิติ & อีเวนต์</h2>
        <p class="mt-1 text-sm text-ink-500">สลับอัลบั้มแยกตามงาน, ดาวน์โหลดรูปทั้งงานเป็น .zip และดูสรุปสถิติสำหรับทำรายงาน</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-secondary btn-sm" data-an-refresh>${icon('refresh', 'w-4 h-4')} รีเฟรชข้อมูล</button>
      </div>
    </div>
    <div data-an-body class="space-y-6">
      <p class="text-sm text-ink-500">กำลังโหลดข้อมูลอีเวนต์และสถิติจากโฮส…</p>
    </div>`;

  const loadAnalytics = async () => {
    const body = m.querySelector('[data-an-body]');
    try {
      const qs = galleryEventFilter ? `&event=${encodeURIComponent(galleryEventFilter)}` : '';
      const data = await adminApi(`/api/gallery?all=1&limit=1000${qs}`);
      galleryCache = data;
      renderAnalyticsBody(m, body, data, loadAnalytics);
    } catch (err) {
      body.innerHTML = `
        <div class="rounded-2xl bg-rose-50 p-5 text-rose-800 ring-1 ring-rose-200">
          <b class="flex items-center gap-2">${icon('alert', 'w-5 h-5')} โหลดสถิติไม่สำเร็จ: ${esc(err.message)}</b>
          <p class="mt-1.5 text-sm text-rose-700">กรุณาตรวจสอบ <b>ADMIN_PIN</b> ในแท็บ "จัดการภาพ & จอทีวี" หรือเข้าสู่ระบบด้วย ADMIN_PIN ของโฮส</p>
        </div>`;
    }
  };

  m.querySelector('[data-an-refresh]').addEventListener('click', loadAnalytics);
  loadAnalytics();
}

function renderAnalyticsBody(m, body, data, reload) {
  const cfg = data.config || {};
  const events = Array.isArray(cfg.events) && cfg.events.length ? cfg.events : [{ id: 'default', name: cfg.eventName || S().eventName }];
  const activeId = cfg.activeEventId || 'default';
  const counts = data.eventCounts || {};
  const activeEvent = events.find((e) => e.id === (data.eventId === 'all' ? activeId : data.eventId)) || events[0];
  const items = data.items || [];

  // คำนวณสถิติรายชั่วโมง / กรอบรูป / ฟิลเตอร์
  const byHour = new Map();
  const byLayout = new Map();
  const byFilter = new Map();
  for (const it of items) {
    const d = new Date(it.createdAt);
    if (!Number.isNaN(d.getTime())) {
      const h = d.getHours();
      byHour.set(h, (byHour.get(h) || 0) + 1);
    }
    const lay = it.layout || 'ไม่ระบุ';
    byLayout.set(lay, (byLayout.get(lay) || 0) + 1);
    const flt = it.filter || 'ไม่ระบุ';
    byFilter.set(flt, (byFilter.get(flt) || 0) + 1);
  }

  const tplMap = new Map((ctx.getTemplates() || []).map((t) => [t.id, t.name]));
  const fltMap = new Map(FILTERS.map((f) => [f.id, f.name]));

  const hoursSorted = [...byHour.entries()].sort((a, b) => a[0] - b[0]);
  const peakEntry = [...byHour.entries()].sort((a, b) => b[1] - a[1])[0];
  const peakLabel = peakEntry ? `${String(peakEntry[0]).padStart(2, '0')}:00–${String((peakEntry[0] + 1) % 24).padStart(2, '0')}:00 น.` : '—';
  const maxHourVal = Math.max(1, ...hoursSorted.map(([, v]) => v));

  const topLayouts = [...byLayout.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topFilters = [...byFilter.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

  const renderRankBars = (rows, labelMap) =>
    rows.length
      ? rows
          .map(([key, cnt]) => {
            const pct = items.length ? Math.round((cnt / items.length) * 100) : 0;
            const name = labelMap.get(key) || (key === 'ไม่ระบุ' ? 'ภาพก่อนอัปเดตสถิติ' : key);
            return `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs sm:text-sm">
                <span class="truncate font-medium text-ink-800">${esc(name)}</span>
                <span class="shrink-0 tabular-nums text-ink-500"><b class="text-ink-900">${cnt}</b> ภาพ (${pct}%)</span>
              </div>
              <div class="h-2 overflow-hidden rounded-full bg-ink-100">
                <div class="h-full rounded-full bg-brand" style="width:${Math.max(4, pct)}%"></div>
              </div>
            </div>`;
          })
          .join('')
      : `<p class="text-sm text-ink-400">ยังไม่มีข้อมูล</p>`;

  body.innerHTML = `
    <!-- 1) สลับหลายอีเวนต์ / แยกอัลบั้ม -->
    <section class="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="flex items-center gap-2 text-base font-bold text-ink-950">${icon('folder', 'w-4 h-4 text-rose-500')} อัลบั้ม / อีเวนต์ทั้งหมด (Multi-Event)</h3>
          <p class="mt-0.5 text-xs text-ink-500">แยกอัลบั้มตามงานได้โดยไม่ต้องลบรูปเก่า — ตู้ถ่ายรูป จอทีวี และ /gallery จะใช้เฉพาะอัลบั้มที่เลือกใช้งานอยู่</p>
        </div>
        <span class="chip bg-ink-100 px-3 py-1 text-xs text-ink-700">รวมทุกงาน <b>${data.allTotal ?? data.total}</b> ภาพ · ${fmtBytes(data.allBytes ?? data.totalBytes)}</span>
      </div>

      <div class="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        ${events
          .map((ev) => {
            const isActive = ev.id === activeId;
            const n = counts[ev.id] || 0;
            return `
            <div class="flex flex-col justify-between gap-3 rounded-2xl p-3.5 transition ${isActive ? 'bg-ink-950 text-white shadow-md' : 'bg-ink-50/90 text-ink-900 ring-1 ring-black/[0.06]'}">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <b class="line-clamp-2 text-sm font-bold leading-snug">${esc(ev.name)}</b>
                  ${isActive ? `<span class="shrink-0 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">ใช้งานอยู่</span>` : ''}
                </div>
                <div class="mt-1 text-xs ${isActive ? 'text-white/65' : 'text-ink-500'}">${n.toLocaleString('th-TH')} ภาพ</div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${
                  isActive
                    ? `<button type="button" class="btn btn-glass btn-sm h-8 flex-1 text-xs" data-ev-zip="${esc(ev.id)}">${icon('archive', 'w-3.5 h-3.5')} โหลด ZIP</button>`
                    : `<button type="button" class="btn btn-dark btn-sm h-8 flex-1 text-xs" data-ev-switch="${esc(ev.id)}">สลับมาใช้งาน</button>
                       <button type="button" class="btn btn-secondary btn-sm h-8 px-2.5 text-xs" data-ev-zip="${esc(ev.id)}" title="โหลด ZIP อัลบั้มนี้">${icon('archive', 'w-3.5 h-3.5')}</button>`
                }
                ${ev.id !== 'default' ? `<button type="button" class="btn btn-sm h-8 px-2.5 text-xs ${isActive ? 'bg-white/10 text-rose-300 hover:bg-white/20' : 'bg-rose-50 text-rose-600 hover:bg-rose-100'}" data-ev-del="${esc(ev.id)}" title="ซ่อน/ลบชื่ออัลบั้ม">${icon('trash', 'w-3.5 h-3.5')}</button>` : ''}
              </div>
            </div>`;
          })
          .join('')}
      </div>

      <form class="mt-4 flex flex-wrap items-end gap-2.5 border-t border-ink-100 pt-4" data-ev-create>
        <div class="min-w-[13rem] flex-1">
          <label class="label !text-xs">สร้างอีเวนต์ / อัลบั้มใหม่</label>
          <input type="text" maxlength="80" required class="input input-sm h-9" data-ev-new-name placeholder="เช่น วันวิทยาศาสตร์ 2569 · งานปัจฉิมนิเทศ" />
        </div>
        <div class="min-w-[12rem] flex-1">
          <label class="label !text-xs">คำโปรยรอง (ไม่บังคับ)</label>
          <input type="text" maxlength="120" class="input input-sm h-9" data-ev-new-sub placeholder="เช่น ยิ้มกว้าง ๆ แล้วมาถ่ายรูปกัน!" />
        </div>
        <button type="submit" class="btn btn-primary btn-sm h-9 rounded-xl">${icon('plus', 'w-4 h-4')} สร้างและสลับทันที</button>
      </form>
    </section>

    <!-- 2) KPI Cards + Export Report / ZIP -->
    <section class="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      <div class="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <div class="text-xs font-medium text-ink-400">ภาพทั้งหมดในงานนี้</div>
        <div class="mt-1.5 text-3xl font-extrabold tabular-nums text-ink-950">${data.total.toLocaleString('th-TH')}</div>
        <div class="mt-1 truncate text-xs text-ink-500">${esc(activeEvent?.name || '')}</div>
      </div>
      <div class="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <div class="text-xs font-medium text-ink-400">แสดงบนจอ / ซ่อน</div>
        <div class="mt-1.5 text-3xl font-extrabold tabular-nums text-emerald-600">${data.visible} <span class="text-base font-medium text-ink-400">/ ${data.hidden} ซ่อน</span></div>
        <div class="mt-1 text-xs text-ink-500">พร้อมโชว์บน /display และ /gallery</div>
      </div>
      <div class="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <div class="text-xs font-medium text-ink-400">ขนาดไฟล์รวม</div>
        <div class="mt-1.5 text-3xl font-extrabold tabular-nums text-ink-950">${fmtBytes(data.totalBytes || 0)}</div>
        <div class="mt-1 text-xs text-ink-500">เฉลี่ย ${data.total ? fmtBytes((data.totalBytes || 0) / data.total) : '0 KB'} / ภาพ</div>
      </div>
      <div class="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <div class="text-xs font-medium text-ink-400">ช่วงเวลายอดฮิต (Peak)</div>
        <div class="mt-1.5 text-xl font-extrabold tabular-nums text-rose-600">${esc(peakLabel)}</div>
        <div class="mt-1 text-xs text-ink-500">${peakEntry ? `${peakEntry[1]} ภาพในช่วงนี้` : 'ยังไม่มีข้อมูลเวลา'}</div>
      </div>
    </section>

    <!-- 3) กราฟรายชั่วโมง + ปุ่มส่งออก ZIP / สรุปรายงาน -->
    <section class="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="flex items-center gap-2 text-base font-bold text-ink-950">${icon('chart', 'w-4 h-4 text-rose-500')} ยอดถ่ายภาพรายชั่วโมง</h3>
          <p class="text-xs text-ink-500">จำนวนผู้ร่วมถ่ายภาพแยกตามช่วงเวลาในงาน</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-soft btn-sm rounded-full" data-an-mosaic ${items.length ? '' : 'disabled'}>${icon('sparkles', 'w-4 h-4')} โปสเตอร์โมเสก อศ. (HD)</button>
          <button type="button" class="btn btn-secondary btn-sm rounded-full" data-copy-report>${icon('save', 'w-4 h-4')} คัดลอกสรุปรายงาน</button>
          <button type="button" class="btn btn-dark btn-sm rounded-full" data-an-zip ${items.length ? '' : 'disabled'}>${icon('archive', 'w-4 h-4')} โหลด ZIP ทั้งงาน (${items.length})</button>
        </div>
      </div>
      ${
        hoursSorted.length
          ? `<div class="flex h-44 items-end gap-2 overflow-x-auto pb-1 pt-4">
              ${hoursSorted
                .map(([h, cnt]) => {
                  const pct = Math.max(10, Math.round((cnt / maxHourVal) * 100));
                  return `
                  <div class="flex min-w-[3.2rem] flex-1 flex-col items-center gap-1.5">
                    <span class="text-xs font-bold tabular-nums text-ink-700">${cnt}</span>
                    <div class="flex h-28 w-full max-w-[2.5rem] items-end rounded-t-xl bg-ink-100/80 p-0.5">
                      <div class="w-full rounded-t-lg bg-brand transition-all" style="height:${pct}%"></div>
                    </div>
                    <span class="text-[11px] font-medium tabular-nums text-ink-400">${String(h).padStart(2, '0')}:00</span>
                  </div>`;
                })
                .join('')}
            </div>`
          : `<p class="rounded-xl bg-ink-50 py-8 text-center text-sm text-ink-400">ยังไม่มีภาพในอัลบั้มนี้</p>`
      }
    </section>

    <!-- 4) กรอบยอดนิยม & ฟิลเตอร์ยอดนิยม -->
    <section class="grid gap-5 lg:grid-cols-2">
      <div class="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <h3 class="mb-4 flex items-center gap-2 text-base font-bold text-ink-950">${icon('grid', 'w-4 h-4 text-ink-600')} กรอบรูปยอดนิยม</h3>
        <div class="space-y-3">${renderRankBars(topLayouts, tplMap)}</div>
      </div>
      <div class="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ring-1 ring-black/[0.06]">
        <h3 class="mb-4 flex items-center gap-2 text-base font-bold text-ink-950">${icon('palette', 'w-4 h-4 text-rose-500')} ฟิลเตอร์ยอดนิยม</h3>
        <div class="space-y-3">${renderRankBars(topFilters, fltMap)}</div>
      </div>
    </section>`;

  // Events: สร้างอีเวนต์ใหม่
  body.querySelector('[data-ev-create]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = body.querySelector('[data-ev-new-name]').value.trim();
    const subtitle = body.querySelector('[data-ev-new-sub]').value.trim();
    if (!name) return;
    try {
      const res = await adminApi('/api/config', { method: 'PUT', body: { createEvent: { name, subtitle: subtitle || undefined } } });
      setSetting('eventName', res.config.eventName);
      if (res.config.subtitle) setSetting('subtitle', res.config.subtitle);
      galleryEventFilter = '';
      galleryCache = null;
      toast(`สร้างและสลับไปใช้อัลบั้ม "${name}" แล้ว ✓`, 'success');
      reload();
    } catch (err) {
      toast(`สร้างไม่สำเร็จ: ${err.message}`, 'error', 4000);
    }
  });

  // Events: สลับอัลบั้ม / โหลด ZIP รายอัลบั้ม / ลบชื่ออัลบั้ม
  body.addEventListener('click', async (e) => {
    const swBtn = e.target.closest('[data-ev-switch]');
    if (swBtn) {
      const id = swBtn.dataset.evSwitch;
      try {
        const res = await adminApi('/api/config', { method: 'PUT', body: { activeEventId: id } });
        setSetting('eventName', res.config.eventName);
        if (res.config.subtitle) setSetting('subtitle', res.config.subtitle);
        galleryEventFilter = '';
        galleryCache = null;
        toast(`สลับไปใช้อัลบั้ม "${res.config.eventName}" แล้ว ✓`, 'success');
        reload();
      } catch (err) {
        toast(`สลับไม่สำเร็จ: ${err.message}`, 'error', 4000);
      }
      return;
    }

    const zipEvBtn = e.target.closest('[data-ev-zip]');
    if (zipEvBtn) {
      const evId = zipEvBtn.dataset.evZip;
      const evObj = events.find((x) => x.id === evId);
      try {
        const d = evId === data.eventId ? data : await adminApi(`/api/gallery?all=1&limit=1000&event=${encodeURIComponent(evId)}`);
        exportPhotosZip(d.items || [], evObj?.name || 'AS-Booth');
      } catch (err) {
        toast(`โหลดรายการภาพไม่สำเร็จ: ${err.message}`, 'error', 4000);
      }
      return;
    }

    const delBtn = e.target.closest('[data-ev-del]');
    if (delBtn) {
      const evId = delBtn.dataset.evDel;
      const evObj = events.find((x) => x.id === evId);
      const ok = await confirmDialog({
        title: `ลบชื่ออัลบั้ม "${evObj?.name || evId}"?`,
        message: 'จะลบเฉพาะชื่ออัลบั้มออกจากรายการเลือก (ภาพเดิมบน R2 จะไม่ถูกลบ และยังดูย้อนหลังได้ในโหมด "ทุกอัลบั้มรวมกัน")',
        okText: 'ลบชื่ออัลบั้ม',
        danger: true,
      });
      if (!ok) return;
      try {
        await adminApi('/api/config', { method: 'PUT', body: { deleteEvent: evId } });
        galleryEventFilter = '';
        galleryCache = null;
        toast('ลบชื่ออัลบั้มแล้ว ✓', 'success');
        reload();
      } catch (err) {
        toast(`ลบไม่สำเร็จ: ${err.message}`, 'error', 4000);
      }
    }
  });

  // ส่งออกโปสเตอร์ Photo Mosaic ตราโรงเรียน (HD 2400×2760 px)
  body.querySelector('[data-an-mosaic]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="h-4 w-4 rounded-full border-2 border-rose-300 border-t-rose-600 animate-spin-slow"></span> กำลังสร้างโปสเตอร์ HD…`;
    try {
      await exportMosaicPoster(items, {
        eventName: activeEvent?.name || cfg.eventName || S().eventName,
        brandName: cfg.brandName || S().brandName,
      });
      toast('บันทึกโปสเตอร์ Photo Mosaic ตรา อศ. (HD) แล้ว ✓', 'success', 3500);
    } catch (err) {
      toast(`สร้างโปสเตอร์ไม่สำเร็จ: ${err.message}`, 'error', 4000);
    } finally {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  });

  // โหลด ZIP อัลบั้มปัจจุบัน
  body.querySelector('[data-an-zip]')?.addEventListener('click', () => {
    exportPhotosZip(items, activeEvent?.name || S().eventName);
  });

  // คัดลอกสรุปรายงานเป็นข้อความภาษาไทย
  body.querySelector('[data-copy-report]')?.addEventListener('click', async () => {
    const topLayText = topLayouts[0] ? `${tplMap.get(topLayouts[0][0]) || topLayouts[0][0]} (${topLayouts[0][1]} ภาพ)` : '—';
    const topFltText = topFilters[0] ? `${fltMap.get(topFilters[0][0]) || topFilters[0][0]} (${topFilters[0][1]} ภาพ)` : '—';
    const report = [
      `📊 สรุปสถิติตู้ถ่ายรูป ${cfg.brandName || S().brandName}`,
      `งาน: ${activeEvent?.name || cfg.eventName || S().eventName}`,
      `วันที่สรุป: ${new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })}`,
      `• ยอดถ่ายภาพทั้งหมด: ${data.total.toLocaleString('th-TH')} ภาพ (แสดงบนจอ ${data.visible} / ซ่อน ${data.hidden})`,
      `• ช่วงเวลายอดฮิต: ${peakLabel}${peakEntry ? ` (${peakEntry[1]} ภาพ)` : ''}`,
      `• กรอบรูปยอดนิยม: ${topLayText}`,
      `• ฟิลเตอร์ยอดนิยม: ${topFltText}`,
      `• พื้นที่ใช้งานบนโฮส: ${fmtBytes(data.totalBytes || 0)}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(report);
      toast('คัดลอกสรุปรายงานแล้ว ✓ วางส่งใน LINE / เอกสารได้เลย', 'success', 3500);
    } catch {
      toast('คัดลอกไม่สำเร็จ', 'warn');
    }
  });
}

// ═════════ Tab: ระบบ & ความปลอดภัย ═════════
async function tabSystem(m) {
  let storage = '';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) storage = `${(est.usage / 1048576).toFixed(1)} MB / ${(est.quota / 1048576 / 1024).toFixed(1)} GB`;
  } catch {
    /* ignore */
  }
  const sec = await fetchServerSecurity();
  const isHttps = location.protocol === 'https:';
  const defaultLocalPin = String(S().adminPin) === DEFAULT_SETTINGS.adminPin;
  const badge = (ok, text) =>
    `<span class="chip px-3 py-1 text-xs font-semibold ${ok ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'}">${ok ? '✓ ' : '⚠ '}${esc(text)}</span>`;

  m.innerHTML = `
    <h2 class="mb-6 text-3xl font-bold">ระบบและความปลอดภัย</h2>
    ${section(
      'สถานะความปลอดภัยโฮส (Production Security)',
      row(
        'ADMIN_PIN บนเซิร์ฟเวอร์',
        sec.online
          ? badge(sec.adminPinConfigured, sec.adminPinConfigured ? 'เปิดใช้งานแล้ว · บังคับใช้แทน 1234' : 'ยังไม่ได้ตั้งค่า')
          : badge(false, 'ออฟไลน์ — ตรวจสอบไม่ได้'),
        'ปิดรหัสเริ่มต้น 1234 อัตโนมัติบนโฮสสาธารณะ และจำกัดการลองผิดไม่เกิน 5 ครั้ง/5 นาทีต่อ IP',
      ) +
        row(
          'UPLOAD_KEY ป้องกันคนนอกยิงอัปโหลด',
          sec.online
            ? badge(sec.uploadKeyConfigured, sec.uploadKeyConfigured ? 'เปิดใช้งานแล้ว' : 'ยังไม่ตั้ง (เปิดรับอัปโหลดสาธารณะ)')
            : badge(false, 'ออฟไลน์'),
          'แนะนำตั้ง Secret UPLOAD_KEY ใน Cloudflare Pages แล้วกรอกคีย์เดียวกันที่ ทั่วไป → Upload Key (มี Rate Limit 40 ภาพ/5 นาทีอยู่แล้ว)',
        ) +
        row(
          'การเชื่อมต่อ & Security Headers',
          badge(isHttps, isHttps ? 'HTTPS + CSP + Anti-Clickjacking' : 'HTTP (ทดสอบในเครื่อง)'),
          'ปิดการฝัง iframe, บล็อก search engine index หน้าส่วนตัว, และจำกัดแหล่งสคริปต์เฉพาะโดเมนตัวเอง',
        ) +
        row(
          'PIN สำรองในเครื่อง (ใช้เมื่อออฟไลน์)',
          badge(!defaultLocalPin, defaultLocalPin ? 'ยังเป็นค่าเริ่มต้น' : 'ตั้งรหัสเฉพาะแล้ว'),
          'ใช้เฉพาะกรณีตู้ถ่ายรูปขาดอินเทอร์เน็ต — แนะนำให้เปลี่ยนด้านล่าง',
        ) +
        row(
          'เซสชันผู้ดูแลในเบราว์เซอร์นี้',
          `<button class="btn btn-sm bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100" data-lockout>${icon('lock', 'w-4 h-4')} ล้าง Session & ล็อกทันที</button>`,
          'ล้าง ADMIN_PIN ออกจากเบราว์เซอร์ทันทีเมื่อใช้งานเสร็จบนเครื่องส่วนกลาง',
        ),
    )}
    ${section(
      'ตั้งค่า PIN สำรอง (โหมดออฟไลน์)',
      row(
        'PIN เข้าหน้า Admin (เฉพาะตอนออฟไลน์)',
        `<div class="flex gap-2"><input type="password" inputmode="numeric" class="input w-40" maxlength="12" data-newpin placeholder="ตัวเลข 4-12 หลัก" /><button class="btn btn-dark btn-sm h-11" data-savepin>บันทึก</button></div>`,
        'เมื่อออนไลน์บนโฮสที่ตั้ง ADMIN_PIN แล้ว ระบบจะใช้ ADMIN_PIN ของโฮสเป็นหลักเสมอ',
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
        row('โดเมน', `<span class="text-ink-600">${esc(location.origin)}</span>`) +
        row(
          'โลโก้ระบบ (เคลื่อนไหว)',
          `<div class="flex items-center gap-3"><img src="/logo.svg" alt="AS-Booth" class="as-logo as-logo-sm h-11 w-11" /><a href="/logo.svg" download="AS-Booth-Logo.svg" class="btn btn-secondary btn-sm">${icon('download', 'w-4 h-4')} ดาวน์โหลด .svg</a></div>`,
        ) +
        row(
          'พัฒนาโดย',
          `<a href="https://www.facebook.com/profile.php?id=61591898819391" target="_blank" rel="noopener noreferrer" aria-label="Facebook ครูน้อย RAM เต็ม" class="group inline-flex items-center gap-2 rounded-full bg-ink-50 py-1 pl-3 pr-1.5 text-sm ring-1 ring-black/[0.06] transition hover:bg-white hover:shadow-sm hover:ring-black/[0.12]"><b class="text-gradient font-bold">ครูน้อย RAM เต็ม</b><span class="grid h-6 w-6 place-items-center rounded-full bg-[#1877F2] text-white shadow-sm transition group-hover:scale-110"><svg viewBox="0 0 24 24" class="h-3.5 w-3.5 fill-current" aria-hidden="true"><path d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21h3z"/></svg></span></a>`,
        ),
    )}`;

  m.querySelector('[data-lockout]').addEventListener('click', () => {
    serverPin = '';
    galleryCache = null;
    try {
      sessionStorage.removeItem('asbooth.serverPin');
    } catch {
      /* ignore */
    }
    toast('ล้าง Session และล็อกหน้าผู้ดูแลแล้ว', 'info');
    closePanel();
  });
  m.querySelector('[data-savepin]').addEventListener('click', () => {
    const v = m.querySelector('[data-newpin]').value.trim();
    if (!/^\d{4,12}$/.test(v)) return toast('PIN ต้องเป็นตัวเลข 4-12 หลัก', 'warn');
    setSetting('adminPin', v);
    toast('เปลี่ยน PIN สำรองแล้ว ✓', 'success');
    tabSystem(m);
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
