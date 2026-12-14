// ─────────────────────────────────────────────────────────────
//  AS-Booth — หน้าตู้ถ่ายรูป (Kiosk)
//  โฟลว์:  หน้าแรก → (กรอกชื่อ) → เลือกกรอบ/ฟิลเตอร์ → ถ่าย 3-2-1 → ผลลัพธ์ (QR / ปริ้นต์)
// ─────────────────────────────────────────────────────────────
import QRCode from './vendor/qrcode.mjs';
import { FILTERS } from './layouts.js';
import { getSettings, onSettingsChange } from './settings.js';
import { enabledTemplates, loadAllTemplates, onTemplatesChanged } from './templates.js';
import { captureFromVideo, composeSheet, drawFilteredCover, makePrintCanvas, newCanvas, renderReviewPreview, renderTemplatePreview, scaleCanvas, sharpenCanvas } from './compositor.js';
import * as audio from './audio.js';
import * as camera from './camera.js';
import { printImage } from './print.js';
import { Uploader } from './uploader.js';
import { OnScreenKeyboard } from './keyboard.js';
import { hydrateIcons, icon } from './icons.js';
import { initAdmin } from './admin.js';
import {
  $,
  $$,
  canvasToBlob,
  compressCanvas,
  downloadBlob,
  esc,
  fileStamp,
  keepScreenAwake,
  newPhotoId,
  publicUrl,
  randomString,
  registerServiceWorker,
  sleep,
  toast,
} from './util.js';

const S = () => getSettings();
const uploader = new Uploader();

// ถ้ากดซูมเข้าตู้มาจากหน้าแรก ให้เล่นเอฟเฟกต์เปิดฉากสตูดิโอนุ่ม ๆ ไร้รอยต่อ
try {
  if (sessionStorage.getItem('asbooth.fromPortal') === '1') {
    sessionStorage.removeItem('asbooth.fromPortal');
    const attract = document.getElementById('screen-attract');
    if (attract) attract.classList.add('portal-arrive');
  }
} catch {
  /* ignore */
}

const state = {
  screen: 'attract',
  templates: [],
  template: null,
  filter: FILTERS[0],
  nickname: '',
  show: true,
  shots: [],
  picked: [], // ลำดับ index ของ state.shots ที่วางลงแต่ละช่องของกรอบ
  swapFrom: null, // สำหรับแตะ 2 รูปเพื่อสลับตำแหน่ง
  retakesUsed: 0,
  retakeTarget: null, // null = ถ่ายครบชุด, number = กำลังถ่ายซ้ำเฉพาะช็อตนั้น
  shotIndex: 0,
  capturing: false,
  abortCapture: false,
  result: null,
  copies: 1,
  printing: false,
  camera: { ok: false, demo: false, error: '' },
  forceDemo: false, // กดปุ่ม "ใช้กล้องจำลอง" (ไม่บันทึกลงการตั้งค่า)
  adminOpen: false,
  autoPrintTimer: null,
  autoPrintTick: null,
  swatchTimer: null,
  osk: null,
};

let lastActivity = Date.now();
let lastCameraKey = JSON.stringify(getSettings().camera);
const previewCache = new Map();

// ═════════ Screens ═════════
const SCREENS = ['attract', 'checkin', 'select', 'capture', 'review', 'result'];
const VIDEO_FOR = { attract: '#attractVideo, #attractLens', select: '#selectVideo', capture: '#captureVideo' };

function go(name) {
  for (const s of SCREENS) {
    const sec = $(`#screen-${s}`);
    const on = s === name;
    sec.hidden = !on;
    if (on) {
      sec.classList.remove('is-entering');
      void sec.offsetWidth;
      sec.classList.add('is-entering');
    }
  }
  const prev = state.screen;
  state.screen = name;
  lastActivity = Date.now();
  if (prev === 'select') stopSwatches();
  if (name === 'attract') startAttract3D();
  else stopAttract3D();
  attachVideoFor(name);
  renderSteps();
  ({ attract: enterAttract, checkin: enterCheckin, select: enterSelect, review: enterReview, result: enterResult })[name]?.();
}

function attachVideoFor(name) {
  for (const [scr, sel] of Object.entries(VIDEO_FOR)) {
    $$(sel).forEach((v) => (scr === name ? camera.attachVideo(v) : camera.detachVideo(v)));
  }
}

function applyMirror() {
  $$('.mirrorable').forEach((v) => v.classList.toggle('mirror', !!S().camera.mirrorPreview));
}

function renderSteps() {
  const s = S();
  const steps = [
    ...(s.checkin.enabled ? [['checkin', 'ข้อมูล']] : []),
    ['select', 'เลือกกรอบ'],
    ['capture', 'ถ่ายรูป'],
    ...(s.capture.reviewBeforeFinish !== false ? [['review', 'เลือกรูป']] : []),
    ['result', 'รับรูป'],
  ];
  $$('nav.steps').forEach((nav) => {
    const cur = steps.findIndex(([k]) => k === nav.dataset.current);
    nav.innerHTML = steps
      .map(([, label], i) => {
        const cls = i === cur ? 'is-active' : i < cur ? 'is-done' : '';
        const mark = i < cur ? icon('check', 'w-5 h-5') : i + 1;
        return `<span class="step-dot ${cls}"><b>${mark}</b><span class="hidden lg:inline">${label}</span></span>`;
      })
      .join('');
  });
}

function applyBranding() {
  const s = S();
  $$('[data-text]').forEach((el) => {
    el.textContent = s[el.dataset.text] || '';
  });
  document.title = `${s.brandName} — ${s.eventName}`;
}

// ═════════ Camera ═════════
async function initCamera() {
  const c = S().camera;
  try {
    const info = await camera.startCamera({
      deviceId: c.deviceId,
      resolution: c.resolution,
      demo: c.demo || state.forceDemo,
      onEnded: () => {
        state.camera = { ok: false, demo: false, error: 'กล้องหลุดการเชื่อมต่อ' };
        renderCameraState();
        toast('กล้องหลุดการเชื่อมต่อ กำลังลองใหม่…', 'warn');
        setTimeout(initCamera, 2500);
      },
    });
    state.camera = { ok: true, demo: info.demo, error: '' };
    attachVideoFor(state.screen);
  } catch (err) {
    console.warn(err);
    state.camera = { ok: false, demo: false, error: camera.cameraErrorMessage(err) };
  }
  applyMirror();
  renderCameraState();
}

function renderCameraState() {
  const box = $('#cameraError');
  box.hidden = state.camera.ok;
  $('#cameraErrorMsg').textContent = state.camera.error;
  renderStatusBar();
}

// ═════════ Status bar (หน้าแรก) ═════════
function pill(iconName, text, tone = 'white') {
  const tones = {
    white: 'bg-white/90 text-ink-600 ring-black/[0.06]',
    green: 'bg-emerald-50/95 text-emerald-700 ring-emerald-200/80',
    amber: 'bg-amber-50/95 text-amber-800 ring-amber-200/80',
    red: 'bg-rose-50/95 text-rose-700 ring-rose-200/80',
  };
  return `<span class="chip ${tones[tone]} shadow-sm ring-1 backdrop-blur-xl">${icon(iconName, 'w-4 h-4')}${esc(text)}</span>`;
}

function renderStatusBar() {
  const s = S();
  const st = uploader.status();
  const parts = [];
  if (!s.delivery.upload) parts.push(pill('cloud', 'ปิดการอัปโหลด (ออฟไลน์ล้วน)', 'white'));
  else parts.push(st.online ? pill('wifi', 'ออนไลน์', 'green') : pill('wifiOff', 'ออฟไลน์ — ยังถ่าย/ปริ้นต์ได้', 'amber'));
  if (st.pending > 0) parts.push(pill('cloud', `รออัปโหลด ${st.pending} ภาพ`, 'amber'));
  parts.push(
    state.camera.ok
      ? pill('camera', state.camera.demo ? 'กล้องจำลอง' : 'กล้องพร้อม', state.camera.demo ? 'amber' : 'green')
      : pill('camera', 'กล้องไม่พร้อม', 'red'),
  );
  const paperLabel = s.print.paper === 'a4' ? 'A4 (2 รูป)' : s.print.paper === '4x6-a4' ? '4x6 (ไดรเวอร์ A4)' : '4x6';
  parts.push(pill('printer', `${paperLabel}${s.print.autoPrint ? ' · อัตโนมัติ' : ''}`));
  $('#statusBar').innerHTML = parts.join('');
}

function tickClock() {
  $('#clock').textContent = new Date().toLocaleString('th-TH', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ═════════ 1) Attract (3D Floating Studio Particles) ═════════
let attract3dRaf = 0;
let attract3dRunning = false;
const attract3dPtr = { x: 0, y: 0 };
const attract3dPts = Array.from({ length: 34 }, (_, i) => ({
  x: ((i * 73) % 200) / 100 - 1,
  y: ((i * 41) % 200) / 100 - 1,
  z: 0.25 + ((i * 29) % 100) / 70,
  vz: 0.0022 + (i % 5) * 0.0007,
  r: 3.5 + (i % 4) * 2.4,
  diamond: i % 3 === 0,
  color: i % 3 === 0 ? 'rgba(244,63,94,0.28)' : i % 3 === 1 ? 'rgba(139,92,246,0.26)' : 'rgba(236,72,153,0.24)',
}));

function startAttract3D() {
  const cv = $('#attract3dBg');
  if (!cv || attract3dRunning || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  attract3dRunning = true;
  const draw = () => {
    if (!attract3dRunning) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2 + attract3dPtr.x * 28;
    const cy = h / 2 + attract3dPtr.y * 22;
    const f = Math.min(w, h) * 0.65;
    for (const p of attract3dPts) {
      p.z -= p.vz;
      if (p.z < 0.16) p.z = 1.68;
      const k = f / p.z;
      const sx = cx + p.x * k;
      const sy = cy + p.y * k;
      const rad = Math.max(1.5, (p.r / p.z) * 0.85);
      const alpha = Math.min(1, Math.max(0, (1.68 - p.z) * 0.85)) * Math.min(1, (p.z - 0.16) * 3.5);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.translate(sx, sy);
      if (p.diamond) {
        ctx.rotate(p.z * 2.2);
        ctx.beginPath();
        ctx.moveTo(0, -rad * 1.4);
        ctx.lineTo(rad * 0.45, -rad * 0.45);
        ctx.lineTo(rad * 1.4, 0);
        ctx.lineTo(rad * 0.45, rad * 0.45);
        ctx.lineTo(0, rad * 1.4);
        ctx.lineTo(-rad * 0.45, rad * 0.45);
        ctx.lineTo(-rad * 1.4, 0);
        ctx.lineTo(-rad * 0.45, -rad * 0.45);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    attract3dRaf = requestAnimationFrame(draw);
  };
  attract3dRaf = requestAnimationFrame(draw);
}

function stopAttract3D() {
  attract3dRunning = false;
  cancelAnimationFrame(attract3dRaf);
}

function enterAttract() {
  renderStatusBar();
  startAttract3D();
}

async function startSession() {
  audio.unlockAudio();
  audio.tap();
  if (!state.camera.ok) {
    await initCamera();
    if (!state.camera.ok) {
      toast(state.camera.error || 'กล้องยังไม่พร้อม', 'error', 5000);
      return;
    }
  }
  const s = S();
  state.nickname = '';
  state.show = s.checkin.defaultShow;
  state.shots = [];
  state.picked = [];
  state.swapFrom = null;
  state.retakesUsed = 0;
  state.retakeTarget = null;
  state.filter = FILTERS.find((f) => f.id === s.defaultFilter) || FILTERS[0];
  const list = enabledTemplates(state.templates);
  state.template = list.find((t) => t.id === s.templates.defaultId) || list[0];
  go(s.checkin.enabled ? 'checkin' : 'select');
}

// ═════════ 2) Check-in ═════════
const isTouch = () => matchMedia('(pointer: coarse)').matches;

function setOskVisible(on) {
  const box = $('#osk');
  const input = $('#nicknameInput');
  if (on && !state.osk) state.osk = new OnScreenKeyboard(box, input);
  box.hidden = !on;
  input.inputMode = on ? 'none' : 'text'; // ซ่อนคีย์บอร์ดของระบบเมื่อใช้คีย์บอร์ดบนจอ
}

function enterCheckin() {
  const input = $('#nicknameInput');
  input.value = state.nickname;
  $('#showOnDisplayInput').checked = state.show;
  setOskVisible(isTouch());
  setTimeout(() => input.focus({ preventScroll: true }), 150);
}

function submitCheckin(skip = false) {
  state.nickname = skip ? '' : $('#nicknameInput').value.trim().slice(0, 30);
  state.show = $('#showOnDisplayInput').checked;
  $('#nicknameInput').blur();
  go('select');
}

// ═════════ 3) Select template & filter ═════════
function previewKey(t) {
  const s = S();
  return `${t.id}:${t.updatedAt || ''}:${s.eventName}:${s.brandName}:${s.templates.drawText}`;
}

async function getPreview(t) {
  const key = previewKey(t);
  if (!previewCache.has(key)) {
    const s = S();
    previewCache.set(
      key,
      renderTemplatePreview(t, { drawText: s.templates.drawText, eventName: s.eventName, brandName: s.brandName }, 400)
        .then((c) => c.toDataURL('image/jpeg', 0.85))
        .catch(() => ''),
    );
  }
  return previewCache.get(key);
}

function renderTemplates() {
  const list = enabledTemplates(state.templates);
  if (!state.template || !list.some((t) => t.id === state.template.id)) {
    state.template = list.find((t) => t.id === S().templates.defaultId) || list[0];
  }
  const box = $('#templateList');
  box.innerHTML = list
    .map(
      (t) => `
      <button class="option-card ${t.id === state.template.id ? 'is-selected' : ''}" data-tpl="${esc(t.id)}">
        <div class="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-ink-100/85">
          <img data-preview="${esc(t.id)}" class="absolute inset-0 h-full w-full object-contain p-1.5 opacity-0 drop-shadow-sm transition-opacity duration-300" alt="" />
        </div>
        <div class="mt-2.5 px-1">
          <div class="text-base font-bold leading-tight text-ink-950">${esc(t.name)}</div>
          <div class="mt-0.5 text-xs text-ink-500">${esc(t.description || '')}</div>
        </div>
        <span class="chip absolute left-4 top-4 bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-ink-800 shadow-sm ring-1 ring-black/[0.06] backdrop-blur">${icon('camera', 'w-3 h-3 text-ink-500')} ${t.slots.length} ภาพ</span>
        <span class="check">${icon('check', 'w-4 h-4')}</span>
      </button>`,
    )
    .join('');
  list.forEach(async (t) => {
    const url = await getPreview(t);
    const img = box.querySelector(`img[data-preview="${CSS.escape(t.id)}"]`);
    if (img && url) {
      img.src = url;
      img.classList.remove('opacity-0');
    }
  });
  renderSelectSummary();
}

function renderFilters() {
  $('#filterList').innerHTML = FILTERS.map(
    (f) => `
    <button type="button" class="filter-chip text-white ${f.id === state.filter.id ? 'is-selected !bg-white/15' : ''}" data-filter="${f.id}">
      <canvas class="swatch" width="160" height="108" data-swatch="${f.id}"></canvas>
      <span class="whitespace-nowrap text-xs font-medium sm:text-sm">${esc(f.name)}</span>
    </button>`,
  ).join('');
  applyFilterToVideos();
  $('#filterList .is-selected')?.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
}

function applyFilterOverlay(prefix, f) {
  const tint = $(`#${prefix}FilterTint`);
  const matte = $(`#${prefix}FilterMatte`);
  const vig = $(`#${prefix}FilterVig`);
  if (tint) {
    if (f.tint?.color) {
      tint.style.background = f.glow
        ? `radial-gradient(circle at 50% 42%, rgba(255,240,248,${(f.glow * 0.75).toFixed(2)}), transparent 70%), ${f.tint.color}`
        : f.tint.color;
      tint.style.mixBlendMode = f.tint.blend || 'soft-light';
    } else if (f.glow) {
      tint.style.background = `radial-gradient(circle at 50% 42%, rgba(255,244,250,${(f.glow * 0.8).toFixed(2)}), transparent 70%)`;
      tint.style.mixBlendMode = 'screen';
    } else {
      tint.style.background = '';
      tint.style.mixBlendMode = '';
    }
  }
  if (matte) {
    if (f.matte > 0) {
      const v = Math.round(255 * f.matte);
      matte.style.background = `rgb(${v}, ${Math.round(v * 0.96)}, ${Math.round(v * 1.04)})`;
      matte.style.mixBlendMode = 'lighten';
    } else {
      matte.style.background = '';
      matte.style.mixBlendMode = '';
    }
  }
  if (vig) {
    vig.style.background = f.vignette > 0 ? `radial-gradient(ellipse at center, rgba(16,8,24,0) 52%, rgba(16,8,24,${f.vignette}) 100%)` : '';
  }
}

function applyFilterToVideos() {
  const f = state.filter || FILTERS[0];
  const css = f.css === 'none' ? '' : f.css;
  $('#selectVideo').style.filter = css;
  $('#captureVideo').style.filter = css;
  applyFilterOverlay('select', f);
  applyFilterOverlay('capture', f);
  const badge = $('#filterActiveName');
  if (badge) badge.textContent = f.name;
}

function renderSelectSummary() {
  const t = state.template;
  const nick = state.nickname ? ` · ${state.nickname}` : '';
  $('#selectSummary').innerHTML = t
    ? `กรอบ: <b>${esc(t.name)}</b> · ฟิลเตอร์: <b>${esc(state.filter.name)}</b>${esc(nick)}`
    : '';
}

function updateSwatches() {
  const v = $('#selectVideo');
  if (!v.videoWidth) return;
  const mirror = S().camera.mirrorPreview;
  $$('canvas[data-swatch]').forEach((c) => {
    const f = FILTERS.find((x) => x.id === c.dataset.swatch);
    const ctx = c.getContext('2d');
    ctx.save();
    if (mirror) {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    drawFilteredCover(ctx, v, 0, 0, c.width, c.height, f);
    ctx.restore();
  });
}

function startSwatches() {
  stopSwatches();
  updateSwatches();
  state.swatchTimer = setInterval(updateSwatches, 600);
}
function stopSwatches() {
  clearInterval(state.swatchTimer);
  state.swatchTimer = null;
}

function enterSelect() {
  renderTemplates();
  renderFilters();
  startSwatches();
}

// ═════════ 4) Capture ═════════
function targetSlotForShot(shotIdx) {
  const tpl = state.template;
  const pickedSlot = state.picked.indexOf(shotIdx);
  if (pickedSlot >= 0 && tpl.slots[pickedSlot]) return tpl.slots[pickedSlot];
  return tpl.slots[Math.min(shotIdx, tpl.slots.length - 1)] || tpl.slots[0];
}

function plannedShotCount() {
  const tpl = state.template;
  const s = S().capture;
  const extra = s.reviewBeforeFinish !== false ? Math.max(0, Math.min(2, Number(s.extraShots) || 0)) : 0;
  return tpl.slots.length + extra;
}

function layoutStage() {
  const slot = targetSlotForShot(state.shotIndex);
  const area = $('#captureArea').getBoundingClientRect();
  const aspect = slot.w / slot.h;
  let w = area.width;
  let h = w / aspect;
  if (h > area.height) {
    h = area.height;
    w = h * aspect;
  }
  const stage = $('#captureStage');
  stage.style.width = `${Math.floor(w)}px`;
  stage.style.height = `${Math.floor(h)}px`;
}

function renderShotList() {
  const total = Math.max(state.shots.length, plannedShotCount());
  $('#shotList').innerHTML = Array.from({ length: total }, (_, i) => {
    const slot = targetSlotForShot(i);
    const done = state.shots[i];
    const isRetakingThis = state.retakeTarget === i && state.capturing;
    const current = isRetakingThis || (state.retakeTarget === null && i === state.shotIndex && !done && state.capturing);
    return `<div class="relative w-full shrink-0 overflow-hidden rounded-2xl ${current ? 'ring-2 ring-white shadow-[0_0_24px_rgba(255,255,255,.35)]' : 'ring-1 ring-white/15'} bg-white/[0.06]" style="aspect-ratio:${slot.w}/${slot.h}">
        ${done ? `<img src="${done.__thumb}" class="h-full w-full object-cover ${isRetakingThis ? 'opacity-40' : 'animate-pop-in'}" alt="">` : `<div class="grid h-full place-items-center text-3xl font-bold text-white/30">${i + 1}</div>`}
        ${isRetakingThis ? `<span class="absolute inset-0 grid place-items-center bg-black/35 text-sm font-bold text-white">ถ่ายซ้ำ</span>` : ''}
      </div>`;
  }).join('');
}

function showCount(text, animate = true) {
  const el = $('#countdownNum');
  const ring = $('#countRing');
  el.textContent = text;
  el.classList.remove('animate-count');
  if (ring) {
    ring.hidden = !text;
    ring.classList.remove('count-ring-halo');
  }
  if (animate && text) {
    void el.offsetWidth;
    el.classList.add('animate-count');
    if (ring) ring.classList.add('count-ring-halo');
  }
}

async function flashAndCapture(slot) {
  const flash = $('#flash');
  const s = S();
  if (s.capture.flash) {
    flash.classList.remove('animate-flash');
    flash.style.opacity = '1'; // จอขาวสว่างเพิ่มแสงที่หน้า
    await sleep(110); // ให้กล้องรับแสงสักครู่ (≈3 เฟรม)
  }
  audio.shutter();
  const video = $('#captureVideo');
  // ถ้าเปิดโหมดตรวจและเลือกรูป → เก็บเต็มเฟรมกล้อง เพื่อให้สลับข้ามช่องต่างสัดส่วนได้โดยไม่โดนตัดขอบ
  const aspect = s.capture.reviewBeforeFinish !== false ? 0 : slot.w / slot.h;
  const shot = captureFromVideo(video, aspect, s.camera.mirrorOutput);
  if (s.capture.flash) {
    flash.style.opacity = '';
    void flash.offsetWidth;
    flash.classList.add('animate-flash'); // จางหายใน 200ms
  }
  return shot;
}

function makeShotThumb(shot, slot) {
  const aspect = slot ? slot.w / slot.h : shot.width / shot.height;
  const tw = 320;
  const th = Math.max(120, Math.round(tw / aspect));
  const thumbCv = newCanvas(tw, th);
  drawFilteredCover(thumbCv.getContext('2d'), shot, 0, 0, thumbCv.width, thumbCv.height, state.filter);
  return thumbCv.toDataURL('image/jpeg', 0.78);
}

async function runCapture() {
  const tpl = state.template;
  const totalShots = plannedShotCount();
  state.shots = [];
  state.picked = [];
  state.swapFrom = null;
  state.retakesUsed = 0;
  state.retakeTarget = null;
  state.shotIndex = 0;
  state.capturing = true;
  state.abortCapture = false;
  applyFilterToVideos();
  try {
    for (let i = 0; i < totalShots; i++) {
      state.shotIndex = i;
      const slot = targetSlotForShot(i);
      layoutStage();
      renderShotList();
      $('#shotBadge').textContent = `ภาพที่ ${i + 1}/${totalShots}`;
      $('#getReady').textContent = i === 0 ? 'เตรียมตัว… มองที่กล้องเลย!' : i >= tpl.slots.length ? 'ช็อตสำรอง! ลองท่าใหม่ได้เลย ✨' : 'เปลี่ยนท่าได้เลย! 🎉';
      showCount('', false);
      audio.speakReady(i);
      await sleep(i === 0 ? 1250 : 850);
      if (state.abortCapture) return;

      for (let n = S().capture.countdown; n >= 1; n--) {
        showCount(String(n));
        audio.beep(n === 1);
        audio.speakCount(n);
        await sleep(1000);
        if (state.abortCapture) return;
      }
      showCount('', false);
      $('#getReady').textContent = 'ยิ้ม! 😁';
      audio.speakSmile(i);
      await sleep(220);
      if (state.abortCapture) return;

      const video = $('#captureVideo');
      if (!video.videoWidth) throw new Error('ไม่มีภาพจากกล้อง');
      const shot = await flashAndCapture(slot);
      if (S().capture.sharpen !== false) sharpenCanvas(shot, 0.22);
      shot.__thumb = makeShotThumb(shot, slot);
      state.shots.push(shot);
      renderShotList();
      await sleep(Math.max(300, S().capture.betweenShots * 1000));
      if (state.abortCapture) return;
    }
    state.picked = tpl.slots.map((_, i) => i);
    if (S().capture.reviewBeforeFinish !== false) {
      audio.chime();
      go('review');
    } else {
      await finishCapture(state.shots.slice(0, tpl.slots.length));
    }
  } catch (err) {
    console.error(err);
    toast(`ถ่ายภาพไม่สำเร็จ: ${err.message}`, 'error', 4000);
    go('select');
  } finally {
    state.capturing = false;
    showCount('', false);
  }
}

/** ถ่ายซ้ำเฉพาะช็อตเดียว (ไม่เสียภาพช็อตอื่นที่ถ่ายดีอยู่แล้ว) */
async function runSingleRetake(shotIdx) {
  const max = Number(S().capture.maxRetakes) || 0;
  if (max > 0 && state.retakesUsed >= max) {
    toast(`ถ่ายซ้ำครบ ${max} ครั้งแล้ว`, 'warn');
    return;
  }
  state.retakeTarget = shotIdx;
  state.shotIndex = shotIdx;
  state.capturing = true;
  state.abortCapture = false;
  go('capture');
  applyFilterToVideos();
  try {
    const slot = targetSlotForShot(shotIdx);
    layoutStage();
    renderShotList();
    $('#shotBadge').textContent = `ถ่ายซ้ำ ช็อตที่ ${shotIdx + 1}`;
    $('#getReady').textContent = `เตรียมถ่ายซ้ำช็อตที่ ${shotIdx + 1} · มองกล้องเลย!`;
    showCount('', false);
    audio.speak('เตรียมถ่ายซ้ำนะ มองกล้องเลย!', { rate: 1.08 });
    await sleep(1100);
    if (state.abortCapture) return;

    for (let n = S().capture.countdown; n >= 1; n--) {
      showCount(String(n));
      audio.beep(n === 1);
      audio.speakCount(n);
      await sleep(1000);
      if (state.abortCapture) return;
    }
    showCount('', false);
    $('#getReady').textContent = 'ยิ้ม! 😁';
    audio.speakSmile(shotIdx);
    await sleep(220);
    if (state.abortCapture) return;

    const video = $('#captureVideo');
    if (!video.videoWidth) throw new Error('ไม่มีภาพจากกล้อง');
    const shot = await flashAndCapture(slot);
    if (S().capture.sharpen !== false) sharpenCanvas(shot, 0.22);
    shot.__thumb = makeShotThumb(shot, slot);
    state.shots[shotIdx] = shot;
    state.retakesUsed += 1;
    renderShotList();
    await sleep(450);
    if (state.abortCapture) return;
    audio.chime();
    state.retakeTarget = null;
    go('review');
  } catch (err) {
    console.error(err);
    toast(`ถ่ายซ้ำไม่สำเร็จ: ${err.message}`, 'error', 4000);
    state.retakeTarget = null;
    go('review');
  } finally {
    state.capturing = false;
    state.retakeTarget = null;
    showCount('', false);
  }
}

function cancelCapture() {
  const wasSingleRetake = state.retakeTarget !== null;
  state.abortCapture = true;
  state.capturing = false;
  state.retakeTarget = null;
  audio.stopSpeech();
  go(wasSingleRetake ? 'review' : 'select');
}

// ═════════ 4.5) Review / Shot Picker & Single Retake ═════════
let reviewPreviewToken = 0;

function enterReview() {
  if (!state.shots.length || !state.template) return go('select');
  state.swapFrom = null;
  renderReview();
}

async function updateReviewPreview() {
  const token = ++reviewPreviewToken;
  const tpl = state.template;
  const s = S();
  const chosen = tpl.slots.map((_, i) => {
    const idx = state.picked[i];
    return idx != null ? state.shots[idx] : null;
  });
  try {
    const cv = await renderReviewPreview(
      tpl,
      chosen,
      { filter: state.filter, filterCss: state.filter.css, drawText: s.templates.drawText, eventName: s.eventName, brandName: s.brandName, date: new Date() },
      0.55,
    );
    if (token !== reviewPreviewToken) return;
    $('#reviewPreviewImg').src = cv.toDataURL('image/jpeg', 0.86);
  } catch (err) {
    console.warn('review preview failed', err);
  }
}

function renderReview() {
  const tpl = state.template;
  const need = tpl.slots.length;
  const hasExtra = state.shots.length > need;
  const maxRetakes = Number(S().capture.maxRetakes) || 0;
  const retakesLeft = maxRetakes > 0 ? Math.max(0, maxRetakes - state.retakesUsed) : Infinity;
  const canRetake = retakesLeft > 0;
  const filledCount = state.picked.filter((x) => x != null).length;

  $('#reviewQuota').innerHTML =
    maxRetakes > 0
      ? `${icon('refresh', 'w-4 h-4 text-rose-500')} ถ่ายซ้ำได้อีก <b class="tabular-nums text-ink-950">${retakesLeft}</b>/${maxRetakes} ครั้ง`
      : `${icon('refresh', 'w-4 h-4 text-rose-500')} ถ่ายซ้ำได้ไม่จำกัด`;

  $('#reviewTitle').textContent = hasExtra ? `เลือกภาพที่ชอบ ${need} ภาพ (เลือกแล้ว ${filledCount}/${need})` : 'ตรวจสอบภาพแต่ละช็อต';
  $('#reviewHint').textContent = hasExtra
    ? 'แตะที่รูปเพื่อเลือกเข้ากรอบตามลำดับ หรือกด "ถ่ายซ้ำ" เฉพาะรูปที่ต้องการเปลี่ยน'
    : state.swapFrom !== null
      ? `กำลังสลับตำแหน่งรูปที่ ${state.swapFrom + 1} — แตะอีกรูปที่ต้องการสลับ`
      : 'กด "ถ่ายซ้ำ" เฉพาะรูปที่หลุด หรือแตะ 2 รูปเพื่อสลับตำแหน่งในกรอบ';

  $('#btnReviewClear').hidden = !hasExtra || filledCount === 0;

  $('#reviewGrid').innerHTML = state.shots
    .map((shot, idx) => {
      const slotPos = state.picked.indexOf(idx);
      const isPicked = slotPos >= 0;
      const isSwap = state.swapFrom === idx;
      const slot = targetSlotForShot(idx);
      return `
      <div class="flex flex-col overflow-hidden rounded-2xl bg-white p-2.5 transition duration-200 ${
        isSwap
          ? 'ring-2 ring-rose-500 shadow-[0_14px_30px_-10px_rgba(244,63,94,0.3)]'
          : isPicked
            ? 'ring-2 ring-ink-900 shadow-[0_12px_28px_-14px_rgba(15,23,42,0.22)]'
            : 'opacity-75 ring-1 ring-black/[0.08] hover:opacity-100'
      }">
        <button type="button" data-pick="${idx}" class="group relative w-full overflow-hidden rounded-xl bg-ink-100 text-left focus:outline-none" style="aspect-ratio:${slot.w}/${slot.h}">
          <img src="${shot.__thumb}" class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" alt="ช็อตที่ ${idx + 1}" />
          <span class="chip absolute left-2 top-2 px-2.5 py-0.5 text-xs font-bold shadow-sm ${
            isSwap
              ? 'bg-rose-500 text-white'
              : isPicked
                ? 'bg-ink-900 text-white'
                : 'bg-white/90 text-ink-700 ring-1 ring-black/[0.08]'
          }">${isSwap ? `สลับ ช่อง ${slotPos + 1}` : isPicked ? `ช่อง ${slotPos + 1}` : `ช็อต ${idx + 1}`}</span>
        </button>
        <div class="mt-2.5 flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-ink-500">ช็อตที่ ${idx + 1}</span>
          <button type="button" data-retake-one="${idx}" ${canRetake ? '' : 'disabled'} class="btn btn-secondary h-9 rounded-full px-3.5 text-xs font-semibold">
            ${icon('refresh', 'w-3.5 h-3.5 text-rose-500')} ถ่ายซ้ำ
          </button>
        </div>
      </div>`;
    })
    .join('');

  const ready = filledCount === need;
  $('#btnConfirmReview').disabled = !ready;
  $('#reviewSummary').innerHTML = ready
    ? `${icon('check', 'w-4 h-4 text-emerald-600')} เลือกครบ <b>${need}/${need}</b> ช่องแล้ว พร้อมสร้างภาพ!`
    : `กรุณาแตะเลือกอีก <b>${need - filledCount}</b> ภาพเพื่อให้ครบกรอบ`;

  updateReviewPreview();
}

function handlePickShot(idx) {
  const tpl = state.template;
  const need = tpl.slots.length;
  const hasExtra = state.shots.length > need;
  audio.tap();

  if (hasExtra) {
    const pos = state.picked.indexOf(idx);
    if (pos >= 0) {
      state.picked[pos] = null;
    } else {
      const empty = state.picked.indexOf(null);
      if (empty >= 0) {
        state.picked[empty] = idx;
      } else {
        toast('เลือกครบทุกช่องแล้ว — แตะรูปที่เลือกไว้เพื่อนำออกก่อน', 'info', 2200);
        return;
      }
    }
  } else {
    // โหมดจำนวนช็อตพอดีช่อง: แตะ 2 รูปเพื่อสลับตำแหน่งกันในกรอบ
    if (need <= 1) return;
    if (state.swapFrom === null) {
      state.swapFrom = idx;
    } else if (state.swapFrom === idx) {
      state.swapFrom = null;
    } else {
      const pA = state.picked.indexOf(state.swapFrom);
      const pB = state.picked.indexOf(idx);
      if (pA >= 0 && pB >= 0) {
        [state.picked[pA], state.picked[pB]] = [state.picked[pB], state.picked[pA]];
      }
      state.swapFrom = null;
    }
  }
  renderReview();
}

async function confirmReview() {
  const tpl = state.template;
  if (state.picked.filter((x) => x != null).length !== tpl.slots.length) return;
  audio.tap();
  const ordered = state.picked.map((idx) => state.shots[idx]);
  await finishCapture(ordered);
}

async function finishCapture(orderedShots = state.shots) {
  $('#processing').hidden = false;
  try {
    const s = S();
    const tpl = state.template;
    const createdAt = new Date();
    const sheet = await composeSheet(tpl, orderedShots, {
      filter: state.filter,
      filterCss: state.filter.css,
      drawText: s.templates.drawText,
      eventName: s.eventName,
      brandName: s.brandName,
      date: createdAt,
      // คมชัดสูง: 2400x3600 (Strip 1200x3600) — เก็บรายละเอียดจากกล้องครบ ไม่ถูกย่อ
      scale: s.delivery.quality === 'standard' ? 1 : 2,
    });
    // ไฟล์ดิจิทัล: 4x6 = 2400x3600 (หรือ 1200x1800) · Photo Strip = แถบเดี่ยว 2x6 ตามการตั้งค่า
    const isStripSingle = !!(sheet.strip && s.delivery.stripSingle !== false);
    const digital = isStripSingle ? sheet.strip : sheet;
    // ภาพปริ้นต์: กระดาษ 4x6 เสมอ (Strip วางคู่ 2 แถบ + เว้นขอบขาวตรงกลาง + เส้นประตัดกลาง) — ใช้ในเครื่องเท่านั้น ไม่ได้อัปโหลด
    const printCanvas = makePrintCanvas(sheet, tpl, {
      cutLine: s.print.stripCutLine,
      stripGapMm: s.print.stripGapMm,
    });
    const useWebp = s.delivery.format === 'webp';
    const mime = useWebp ? 'image/webp' : 'image/jpeg';
    const qMode = s.delivery.quality || 'high';
    const compressOpts =
      qMode === 'max'
        ? { type: mime, startQuality: 0.92, minQuality: 0.92, targetBytes: 0 }
        : qMode === 'standard'
          ? { type: mime, startQuality: 0.84, minQuality: 0.74, targetBytes: (isStripSingle ? 280 : 450) * 1024 }
          : useWebp
            ? { type: 'image/webp', startQuality: 0.85, minQuality: 0.76, targetBytes: (isStripSingle ? 450 : 750) * 1024 }
            : { type: 'image/jpeg', startQuality: 0.84, minQuality: 0.75, targetBytes: (isStripSingle ? 600 : 1000) * 1024 };
    const [blob, thumb, printBlob] = await Promise.all([
      compressCanvas(digital, compressOpts),
      compressCanvas(scaleCanvas(digital, isStripSingle ? 260 : 360), {
        type: 'image/webp',
        startQuality: 0.78,
        minQuality: 0.72,
        targetBytes: 60 * 1024,
      }),
      printCanvas === digital ? Promise.resolve(null) : canvasToBlob(printCanvas, 'image/jpeg', 0.92),
    ]);
    const finalPrintBlob = printBlob || (blob.type === 'image/jpeg' ? blob : await canvasToBlob(printCanvas, 'image/jpeg', 0.92));

    state.result = {
      id: newPhotoId(createdAt),
      token: randomString(24),
      blob,
      thumb,
      layout: tpl.id,
      filter: state.filter?.id || 'normal',
      isStrip: tpl.kind === 'strip',
      createdAt: createdAt.toISOString(),
      digitalUrl: URL.createObjectURL(blob),
      printUrl: URL.createObjectURL(finalPrintBlob),
      uploadStatus: 'idle',
      prints: 0,
    };
    state.shots = [];
    audio.printerSlide();
    setTimeout(() => audio.speakDone(), 1550);
    go('result');
  } finally {
    $('#processing').hidden = true;
  }
}

// ═════════ 5) Result & Delivery ═════════
const UPLOAD_UI = {
  idle: '',
  uploading: `<span class="inline-flex items-center gap-2 text-ink-600"><span class="h-4 w-4 rounded-full border-2 border-pink-500 border-t-transparent animate-spin-slow"></span> กำลังอัปโหลดภาพ…</span>`,
  uploaded: `<span class="font-semibold text-emerald-600">✓ พร้อมแล้ว! สแกนเพื่อบันทึกภาพลงมือถือ</span>`,
  queued: `<span class="text-amber-700">⚠ เน็ตหลุด — บันทึกภาพไว้ในเครื่องแล้ว<br/>ระบบจะอัปโหลดให้อัตโนมัติ สแกนเก็บไว้ก่อนได้เลย</span>`,
  rejected: `<span class="text-rose-600">อัปโหลดไม่สำเร็จ — กรุณาแจ้งเจ้าหน้าที่</span>`,
};

function renderUploadStatus() {
  if (!state.result) return;
  $('#uploadStatus').innerHTML = UPLOAD_UI[state.result.uploadStatus] || '';
}

async function renderQr() {
  const s = S();
  const r = state.result;
  $('#qrCard').hidden = !s.delivery.upload;
  if (!s.delivery.upload) return;
  const canvas = $('#qrCanvas');
  const url = publicUrl(`/view?id=${encodeURIComponent(r.id)}`, s.delivery.publicBaseUrl);
  try {
    await QRCode.toCanvas(canvas, url, { width: 480, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f172a', light: '#ffffff' } });
  } catch (err) {
    console.error(err);
  }
  canvas.style.width = '';
  canvas.style.height = '';
}

async function startUpload() {
  const r = state.result;
  if (!S().delivery.upload) {
    r.uploadStatus = 'idle';
    return;
  }
  r.uploadStatus = 'uploading';
  renderUploadStatus();
  const status = await uploader.submit({
    id: r.id,
    token: r.token,
    blob: r.blob,
    thumb: r.thumb,
    meta: { nickname: state.nickname, show: state.show, createdAt: r.createdAt, layout: r.layout, filter: r.filter || 'normal' },
  });
  if (state.result?.id === r.id) {
    r.uploadStatus = status;
    renderUploadStatus();
  }
}

function saveLocal() {
  const r = state.result;
  if (!r) return;
  const ext = r.blob?.type === 'image/webp' ? 'webp' : 'jpg';
  downloadBlob(r.blob, `AS-Booth_${fileStamp(new Date(r.createdAt))}.${ext}`);
}

function renderCopies() {
  $$('#copiesToggle [data-copies]').forEach((b) => {
    const on = Number(b.dataset.copies) === state.copies;
    b.className = `rounded-full px-4 py-1.5 text-base font-semibold transition ${on ? 'bg-white text-ink-950 shadow-sm ring-1 ring-black/[0.06]' : 'text-ink-500 hover:text-ink-800'}`;
  });
}

function renderPrintCard() {
  const r = state.result;
  const max = S().print.maxPrints;
  const btn = $('#btnPrint');
  const left = Math.max(0, max - r.prints);
  btn.disabled = state.printing || left <= 0;
  btn.innerHTML = state.printing
    ? `<span class="h-7 w-7 rounded-full border-4 border-white/40 border-t-white animate-spin-slow"></span> กำลังส่งไปปริ้นต์…`
    : left <= 0
      ? `${icon('check', 'w-8 h-8')} ปริ้นต์ครบแล้ว`
      : `${icon('printer', 'w-8 h-8')} ${r.prints ? 'ปริ้นต์อีกครั้ง' : 'ปริ้นต์เลย'}`;
}

async function doPrint() {
  const r = state.result;
  if (!r || state.printing) return;
  cancelAutoPrint();
  if (r.prints >= S().print.maxPrints) return;
  state.printing = true;
  renderPrintCard();
  $('#printStatus').textContent = '';
  try {
    const ok = await printImage(r.printUrl, { ...S().print, copies: state.copies });
    if (ok) {
      r.prints += 1;
      $('#printStatus').textContent = `ส่งไปปริ้นต์แล้ว ${state.copies} ใบ ✓ รอรับภาพที่เครื่องปริ้นต์ได้เลย`;
    }
  } catch (err) {
    $('#printStatus').textContent = `ปริ้นต์ไม่สำเร็จ: ${err.message}`;
  } finally {
    state.printing = false;
    lastActivity = Date.now();
    renderPrintCard();
  }
}

function startAutoPrint() {
  const sec = Math.max(0, Number(S().print.autoPrintDelay) || 0);
  if (sec === 0) {
    doPrint();
    return;
  }
  const bar = $('#autoPrintBar');
  const prog = $('#autoPrintProgress');
  bar.hidden = false;
  prog.style.animationDuration = `${sec}s`;
  prog.classList.remove('progress-bar');
  void prog.offsetWidth;
  prog.classList.add('progress-bar');
  let left = sec;
  $('#autoPrintSec').textContent = left;
  state.autoPrintTick = setInterval(() => {
    left -= 1;
    $('#autoPrintSec').textContent = Math.max(0, left);
  }, 1000);
  state.autoPrintTimer = setTimeout(() => {
    cancelAutoPrint();
    doPrint();
  }, sec * 1000);
}

function cancelAutoPrint() {
  clearTimeout(state.autoPrintTimer);
  clearInterval(state.autoPrintTick);
  state.autoPrintTimer = null;
  state.autoPrintTick = null;
  $('#autoPrintBar').hidden = true;
}

let resultConfettiRaf = 0;
let resultRevealTimer = null;

function stopResultConfetti() {
  cancelAnimationFrame(resultConfettiRaf);
  clearTimeout(resultRevealTimer);
  const cv = $('#resultConfetti');
  if (cv) cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height);
}

function launchResultConfetti() {
  const cv = $('#resultConfetti');
  if (!cv || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  cv.width = window.innerWidth;
  cv.height = window.innerHeight;
  const ctx = cv.getContext('2d');
  const originX = cv.width * 0.34;
  const originY = cv.height * 0.42;
  const colors = ['#f43f5e', '#ec4899', '#8b5cf6', '#f59e0b', '#38bdf8', '#fde047'];
  const pieces = Array.from({ length: 68 }, () => {
    const ang = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
    const spd = 4 + Math.random() * 8.5;
    return {
      x: originX + (Math.random() - 0.5) * 140,
      y: originY + (Math.random() - 0.5) * 60,
      vx: Math.cos(ang) * spd + (Math.random() - 0.5) * 3,
      vy: Math.sin(ang) * spd - 2,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)],
    };
  });
  const start = performance.now();
  const draw = (now) => {
    const dt = now - start;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const alpha = Math.max(0, 1 - Math.max(0, dt - 1700) / 900);
    ctx.globalAlpha = alpha;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.99;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (alpha > 0.02 && state.screen === 'result') resultConfettiRaf = requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  };
  cancelAnimationFrame(resultConfettiRaf);
  resultConfettiRaf = requestAnimationFrame(draw);
}

function enterResult() {
  const r = state.result;
  if (!r) return go('attract');
  stopResultConfetti();
  const img = $('#resultImg');
  const wrap = $('#resultSheetWrap');
  const led = $('#printerLed');
  const lbl = $('#printerLabel');
  img.src = r.digitalUrl;

  if (wrap && img) {
    wrap.classList.remove('is-ejecting');
    img.classList.remove('is-developing');
    if (led) led.className = 'h-2.5 w-2.5 rounded-full bg-rose-500 animate-live';
    if (lbl) lbl.textContent = 'กำลังพิมพ์และล้างฟิล์ม…';
    void wrap.offsetWidth;
    wrap.classList.add('is-ejecting');
    img.classList.add('is-developing');
    resultRevealTimer = setTimeout(() => {
      if (state.screen !== 'result') return;
      if (led) led.className = 'h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]';
      if (lbl) lbl.textContent = 'ภาพของคุณพร้อมแล้ว! ✨';
      launchResultConfetti();
    }, 1450);
  }

  state.copies = S().print.copies;
  renderCopies();
  renderPrintCard();
  $('#printStatus').textContent = '';
  $('#printHint').hidden = !r.isStrip;
  renderUploadStatus();
  renderQr();
  startUpload();
  if (S().delivery.autoSave) saveLocal();
  if (S().print.autoPrint) startAutoPrint();
}

function releaseResult() {
  const r = state.result;
  if (!r) return;
  state.result = null;
  setTimeout(() => {
    URL.revokeObjectURL(r.digitalUrl);
    URL.revokeObjectURL(r.printUrl);
  }, 15_000);
}

async function retake() {
  const r = state.result;
  if (!r) return;
  stopResultConfetti();
  cancelAutoPrint();
  uploader.discard(r.id); // ลบภาพเดิมออกจากคิว/เซิร์ฟเวอร์
  releaseResult();
  go('capture');
  runCapture();
}

function resetToAttract() {
  stopResultConfetti();
  cancelAutoPrint();
  state.abortCapture = true;
  state.retakeTarget = null;
  audio.stopSpeech();
  releaseResult();
  state.shots = [];
  state.picked = [];
  state.swapFrom = null;
  state.nickname = '';
  $('#idleWarn').hidden = true;
  go('attract');
}

// ═════════ Auto-Reset (ไม่มีการใช้งาน) ═════════
function idleLoop() {
  const warn = $('#idleWarn');
  if (state.adminOpen || state.screen === 'attract' || state.capturing || state.printing || !$('#processing').hidden) {
    warn.hidden = true;
    return;
  }
  const limit = Math.max(15, Number(S().autoResetSec) || 45);
  const left = limit - (Date.now() - lastActivity) / 1000;
  if (left <= 0) {
    resetToAttract();
  } else if (left <= 10) {
    warn.hidden = false;
    $('#idleSec').textContent = Math.ceil(left);
  } else {
    warn.hidden = true;
  }
}

// ═════════ Events ═════════
function bindEvents() {
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
    window.addEventListener(
      ev,
      () => {
        lastActivity = Date.now();
      },
      { passive: true, capture: true },
    ),
  );
  document.addEventListener('contextmenu', (e) => {
    if (!state.adminOpen) e.preventDefault();
  });

  $('#btnStart').addEventListener('click', startSession);
  $('#btnRetryCamera').addEventListener('click', initCamera);
  $('#btnDemoCamera').addEventListener('click', async () => {
    state.forceDemo = true;
    await initCamera();
  });

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'home') resetToAttract();
    if (act === 'back-select') S().checkin.enabled ? go('checkin') : resetToAttract();
    if (act === 'stay') {
      lastActivity = Date.now();
      $('#idleWarn').hidden = true;
    }
  });

  // Check-in
  $('#btnSkipCheckin').addEventListener('click', () => submitCheckin(true));
  $('#btnNextCheckin').addEventListener('click', () => submitCheckin(false));
  $('#nicknameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitCheckin(false);
  });
  $('#btnToggleOsk').addEventListener('click', () => setOskVisible($('#osk').hidden));

  // Select (+ เอฟเฟกต์เอียง 3 มิติเมื่อเลื่อนเมาส์บนการ์ดกรอบรูป)
  $('#templateList').addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const card = e.target.closest('.option-card');
    if (!card) return;
    const r = card.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    card.style.setProperty('--ry', `${(nx * 9).toFixed(1)}deg`);
    card.style.setProperty('--rx', `${(-ny * 7).toFixed(1)}deg`);
  });
  $('#templateList').addEventListener('pointerout', (e) => {
    const card = e.target.closest('.option-card');
    if (card && !card.contains(e.relatedTarget)) {
      card.style.setProperty('--ry', '0deg');
      card.style.setProperty('--rx', '0deg');
    }
  });
  window.addEventListener(
    'pointermove',
    (e) => {
      if (state.screen !== 'attract' || e.pointerType === 'touch') return;
      attract3dPtr.x = (e.clientX / window.innerWidth) * 2 - 1;
      attract3dPtr.y = (e.clientY / window.innerHeight) * 2 - 1;
    },
    { passive: true },
  );
  $('#templateList').addEventListener('click', (e) => {
    const card = e.target.closest('[data-tpl]');
    if (!card) return;
    audio.tap();
    state.template = state.templates.find((t) => t.id === card.dataset.tpl) || state.template;
    $$('#templateList .option-card').forEach((c) => c.classList.toggle('is-selected', c === card));
    renderSelectSummary();
  });
  $('#filterList').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    audio.tap();
    state.filter = FILTERS.find((f) => f.id === chip.dataset.filter) || FILTERS[0];
    $$('#filterList .filter-chip').forEach((c) => {
      const on = c === chip;
      c.classList.toggle('is-selected', on);
      c.classList.toggle('!bg-white/15', on);
    });
    chip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    applyFilterToVideos();
    renderSelectSummary();
  });
  $('#btnFilterPrev').addEventListener('click', () => $('#filterList').scrollBy({ left: -240, behavior: 'smooth' }));
  $('#btnFilterNext').addEventListener('click', () => $('#filterList').scrollBy({ left: 240, behavior: 'smooth' }));
  $('#btnBeginCapture').addEventListener('click', () => {
    audio.unlockAudio();
    go('capture');
    runCapture();
  });

  // Capture
  $('#btnCancelCapture').addEventListener('click', cancelCapture);
  window.addEventListener('resize', () => {
    if (state.screen === 'capture') layoutStage();
  });

  // Review / Shot Picker & Single Retake
  $('#btnReviewRestart').addEventListener('click', () => {
    audio.tap();
    go('capture');
    runCapture();
  });
  $('#btnReviewClear').addEventListener('click', () => {
    audio.tap();
    state.picked = state.template.slots.map(() => null);
    state.swapFrom = null;
    renderReview();
  });
  $('#btnConfirmReview').addEventListener('click', confirmReview);
  $('#reviewGrid').addEventListener('click', (e) => {
    const rBtn = e.target.closest('[data-retake-one]');
    if (rBtn) {
      audio.unlockAudio();
      audio.tap();
      runSingleRetake(Number(rBtn.dataset.retakeOne));
      return;
    }
    const pBtn = e.target.closest('[data-pick]');
    if (pBtn) handlePickShot(Number(pBtn.dataset.pick));
  });

  // Result
  $('#copiesToggle').addEventListener('click', (e) => {
    const b = e.target.closest('[data-copies]');
    if (!b) return;
    state.copies = Number(b.dataset.copies);
    renderCopies();
  });
  $('#btnPrint').addEventListener('click', doPrint);
  $('#btnRetake').addEventListener('click', retake);
  $('#btnDone').addEventListener('click', resetToAttract);
  $('#btnSaveLocal').addEventListener('click', () => {
    saveLocal();
    toast('บันทึกไฟล์ลงโฟลเดอร์ Downloads แล้ว', 'success');
  });
}

// ═════════ Init ═════════
async function reloadTemplates() {
  state.templates = await loadAllTemplates();
  previewCache.clear();
  if (state.screen === 'select') renderTemplates();
}

async function init() {
  hydrateIcons();
  applyBranding();
  applyMirror();
  audio.configureAudio(S().capture);
  bindEvents();
  renderSteps();
  tickClock();
  setInterval(tickClock, 15_000);
  setInterval(idleLoop, 250);

  state.templates = await loadAllTemplates();

  onSettingsChange((s, path) => {
    applyBranding();
    applyMirror();
    audio.configureAudio(s.capture);
    renderStatusBar();
    renderSteps();
    if (path === '*' || /^(eventName|brandName|templates)/.test(path)) previewCache.clear();
    // ตั้งค่ากล้องจากแท็บ /admin อื่น → เริ่มกล้องใหม่
    const camKey = JSON.stringify(s.camera);
    if (path === '*' && camKey !== lastCameraKey && !state.adminOpen && !state.capturing) {
      lastCameraKey = camKey;
      initCamera();
    }
  });
  uploader.onStatus(renderStatusBar);
  onTemplatesChanged(reloadTemplates);
  window.addEventListener('online', reloadTemplates);

  initAdmin({
    uploader,
    getTemplates: () => state.templates,
    reloadTemplates,
    restartCamera: () => {
      state.forceDemo = false;
      return initCamera();
    },
    getLastResult: () => state.result,
    onOpenChange: (open) => {
      state.adminOpen = open;
      lastActivity = Date.now();
      if (!open && state.screen === 'select') renderTemplates();
    },
  });

  go('attract');
  await initCamera();
  keepScreenAwake();
  registerServiceWorker();
  uploader.flush();
}

init();
