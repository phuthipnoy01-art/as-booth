// ─────────────────────────────────────────────────────────────
//  จอประชาสัมพันธ์ (/display) — Live Gallery 16:9
//
//  Query (ไม่บังคับ):
//    ?mode=slideshow|grid|mosaic  โหมดแสดงผล
//    ?interval=6                  วินาทีต่อภาพ (สไลด์โชว์ / โมเสก)
//    ?poll=15                     วินาทีต่อการดึงข้อมูลใหม่
//    ?rows=2                      จำนวนแถวของ Grid Wall (2–4)
//    ?title=ชื่องาน                บังคับชื่องานบนจอนี้
//    ?base=https://...            โดเมนสาธารณะสำหรับ QR Code
//    ?reload=360                  รีโหลดหน้าเองทุก N นาที (0 = ปิด)
// ─────────────────────────────────────────────────────────────
import QRCode from './vendor/qrcode.mjs';
import * as audio from './audio.js';
import { hydrateIcons, icon } from './icons.js';
import { PhotoGlobe3D } from './globe3d.js';
import { MosaicWall, exportMosaicPoster } from './mosaic.js';
import { $, $$, clamp, esc, fmtTime, keepScreenAwake, publicUrl, registerServiceWorker } from './util.js';

hydrateIcons();

try {
  if (sessionStorage.getItem('asbooth.fromPortal') === '1') {
    sessionStorage.removeItem('asbooth.fromPortal');
    document.body.firstElementChild?.classList.add('portal-arrive');
  }
} catch {
  /* ignore */
}

const q = new URLSearchParams(location.search);
const POLL_MS = clamp(Number(q.get('poll')) || 15, 5, 300) * 1000;
const INTERVAL_MS = clamp(Number(q.get('interval')) || 6, 3, 120) * 1000;
const SPOTLIGHT_MS = 10_000;
const GRID_ROWS = clamp(Number(q.get('rows')) || 2, 2, 4);
const RECENT_COUNT = 8;
const FETCH_LIMIT = 180;
const BASE_URL = q.get('base') || '';
const RELOAD_MIN = q.has('reload') ? Number(q.get('reload')) : 360;
const AUTO_DRAW = q.get('draw') === '1';

const normalizeMode = (m) => {
  if (m === 'grid' || m === 'mosaic' || m === 'globe') return m;
  if (m === '3d') return 'globe';
  return 'slideshow';
};

const state = {
  mode: normalizeMode(q.get('mode') || localStorage.getItem('asbooth.display.mode')),
  items: [],
  total: 0,
  shownTotal: 0,
  eventName: 'AS-Booth Live Gallery',
  brandName: 'AS-Booth',
  known: new Set(),
  freshIds: new Set(),
  firstLoad: true,
  index: -1,
  current: null,
  spotQueue: [],
  spotlight: false,
  timer: null,
  gridPage: 0,
  online: true,
  layer: 0,
  lastDrawNonce: null,
  lastAnnouncement: null,
  announceAlertTimer: null,
  luckyActive: false,
  luckyTimers: [],
  luckyWonIds: new Set(),
  galleryQrReady: false,
  exportingMosaic: false,
};
const qrCache = new Map();
const mosaicWall = new MosaicWall($('#mosaicCanvas'));
const photoGlobe = new PhotoGlobe3D($('#globeCanvas'));

// ───── Utilities ─────
function preload(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => (img.decode ? img.decode().catch(() => {}).then(() => resolve(img)) : resolve(img));
    img.onerror = reject;
    img.src = url;
  });
}

async function qrFor(item) {
  if (!qrCache.has(item.id)) {
    const url = publicUrl(`/view?id=${encodeURIComponent(item.id)}`, BASE_URL);
    qrCache.set(item.id, await QRCode.toDataURL(url, { width: 360, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f172a', light: '#ffffff' } }));
    if (qrCache.size > 300) qrCache.delete(qrCache.keys().next().value);
  }
  return qrCache.get(item.id);
}

const captionText = (it) => [`#${it.seq}`, it.nickname, fmtTime(it.createdAt)].filter(Boolean).join('  ·  ');

// ───── Header ─────
function tickClock() {
  $('#clock').textContent = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function animateTotal(to) {
  const from = state.shownTotal;
  state.total = to;
  if (from === to) return;
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.max(0, Math.min(1, (t - t0) / 1200));
    const v = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
    $('#totalCount').textContent = v.toLocaleString('th-TH');
    state.shownTotal = v;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderLive() {
  const badge = $('#liveBadge');
  badge.className = `chip px-[1vw] py-[0.6vh] text-[1.7vh] font-bold ring-1 ${state.online ? 'bg-rose-50 text-rose-600 ring-rose-200/80' : 'bg-ink-100 text-ink-500 ring-ink-200'}`;
  badge.innerHTML = state.online
    ? `<span class="h-[1.1vh] w-[1.1vh] rounded-full bg-rose-500 animate-live"></span><span>LIVE</span>`
    : `<span class="h-[1.1vh] w-[1.1vh] rounded-full bg-ink-400"></span><span>ออฟไลน์</span>`;
}

function applyConfig(cfg = {}) {
  const title = q.get('title') || cfg.eventName || 'AS-Booth Live Gallery';
  const brand = cfg.brandName || 'AS-Booth';
  state.eventName = title;
  state.brandName = brand;
  $('#eventName').textContent = title;
  $('#subLine').textContent = [brand, cfg.subtitle].filter(Boolean).join(' · ');
  $('#welcomeTitle').textContent = title;
  $$('[data-brand]').forEach((el) => {
    el.textContent = brand;
  });
  document.title = `${title} — Live`;

  // 1) แถบประกาศข้อความสดจากแอดมิน (แถบไล่สีวิ่งตลอด + ป๊อปอัปดึงสายตาเมื่อมีประกาศใหม่)
  const ann = String(cfg.displayAnnouncement || '').trim();
  const bar = $('#announceBar');
  const txt = $('#announceText');
  if (bar && txt) {
    bar.hidden = !ann;
    if (ann !== state.lastAnnouncement) {
      const isNewLiveUpdate = state.lastAnnouncement !== null && Boolean(ann);
      state.lastAnnouncement = ann;
      if (ann) {
        // ทำซ้ำหลายชุดเพื่อให้วิ่งต่อเนื่องไร้รอยต่อแม้เป็นข้อความสั้น
        const repeatCount = ann.length < 36 ? 4 : ann.length < 75 ? 3 : 2;
        const unit = Array.from({ length: repeatCount }, () => `<span class="inline-flex items-center"><span class="px-[2.4vw]">${esc(ann)}</span><span class="announce-star text-[2.2vh]" aria-hidden="true">✦</span></span>`).join('');
        const durSec = Math.round(clamp((ann.length * repeatCount) * 0.24, 16, 46));
        txt.style.setProperty('--marquee-dur', `${durSec}s`);
        txt.innerHTML = `<span class="inline-flex items-center">${unit}</span><span class="inline-flex items-center" aria-hidden="true">${unit}</span>`;
        if (isNewLiveUpdate && !state.luckyActive) showAnnounceAlert(ann);
      } else {
        txt.innerHTML = '';
        const alertBox = $('#announceAlert');
        if (alertBox) alertBox.hidden = true;
      }
    }
  }

  // 2) กล่อง QR แกลเลอรีรวมทั้งงาน (/gallery)
  const gBox = $('#galleryQrBox');
  if (gBox) {
    const showGalQr = Boolean(cfg.displayShowGalleryQr) && cfg.publicGalleryEnabled !== false;
    gBox.hidden = !showGalQr;
    if (showGalQr && !state.galleryQrReady) {
      state.galleryQrReady = true;
      const gUrl = publicUrl('/gallery', BASE_URL);
      QRCode.toDataURL(gUrl, { width: 300, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#141418', light: '#ffffff' } })
        .then((src) => {
          $('#galleryQrImg').src = src;
        })
        .catch(() => {
          state.galleryQrReady = false;
        });
    }
  }

  // 3) สัญญาณสุ่มผู้โชคดีจากหน้าแอดมิน (luckyDrawNonce)
  const nonce = String(cfg.luckyDrawNonce || '');
  if (state.lastDrawNonce === null) {
    state.lastDrawNonce = nonce;
  } else if (nonce && nonce !== state.lastDrawNonce) {
    state.lastDrawNonce = nonce;
    if (state.items.length) startLuckyDraw();
  }
}

function showAnnounceAlert(message) {
  const modal = $('#announceAlert');
  const textEl = $('#announceAlertText');
  const barEl = $('#announceAlertBar');
  if (!modal || !textEl) return;
  clearTimeout(state.announceAlertTimer);
  textEl.textContent = message;
  modal.hidden = false;
  if (barEl) {
    barEl.classList.remove('progress-bar');
    void barEl.offsetWidth;
    barEl.classList.add('progress-bar');
  }
  audio.beep?.(false);
  state.announceAlertTimer = setTimeout(() => {
    modal.hidden = true;
  }, 6500);
}

// ───── Lucky Draw (สุ่มผู้โชคดีพร้อมคอนเฟตติ) ─────
let confettiRaf = 0;

function stopConfetti() {
  cancelAnimationFrame(confettiRaf);
  const cv = $('#luckyConfetti');
  if (cv) cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height);
}

function launchConfetti() {
  const cv = $('#luckyConfetti');
  if (!cv) return;
  cv.width = window.innerWidth;
  cv.height = window.innerHeight;
  const ctx = cv.getContext('2d');
  const colors = ['#f43f5e', '#ec4899', '#8b5cf6', '#f59e0b', '#10b981', '#3b82f6'];
  const pieces = Array.from({ length: 130 }, () => ({
    x: Math.random() * cv.width,
    y: -20 - Math.random() * cv.height * 0.4,
    w: 7 + Math.random() * 8,
    h: 5 + Math.random() * 6,
    vx: (Math.random() - 0.5) * 3.2,
    vy: 2.5 + Math.random() * 4.5,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.2,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const draw = (now) => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    const fade = Math.max(0, 1 - Math.max(0, now - start - 4500) / 1500);
    ctx.globalAlpha = fade;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.04;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (fade > 0.02 && state.luckyActive) confettiRaf = requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  };
  cancelAnimationFrame(confettiRaf);
  confettiRaf = requestAnimationFrame(draw);
}

function clearLuckyTimers() {
  state.luckyTimers.splice(0).forEach((t) => clearTimeout(t));
}

function closeLuckyDraw() {
  clearLuckyTimers();
  stopConfetti();
  state.luckyActive = false;
  $('#luckyModal').hidden = true;
  document.body.classList.remove('show-ui');
}

function pickRandomIndex(max) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

async function startLuckyDraw() {
  if (!state.items.length) return;
  clearLuckyTimers();
  stopConfetti();
  audio.unlockAudio();
  state.luckyActive = true;
  document.body.classList.add('show-ui');

  // คัดคนยังไม่ได้รางวัลก่อน (ถ้าได้ครบทุกคนแล้วรีเซ็ตวนใหม่)
  let pool = state.items.filter((it) => !state.luckyWonIds.has(it.id));
  if (!pool.length) {
    state.luckyWonIds.clear();
    pool = state.items;
  }
  const winner = pool[pickRandomIndex(pool.length)];
  state.luckyWonIds.add(winner.id);
  preload(winner.url).catch(() => {});

  const modal = $('#luckyModal');
  const img = $('#luckyImg');
  const badge = $('#luckyBadge');
  const nameEl = $('#luckyName');
  const subEl = $('#luckySub');
  const qrWrap = $('#luckyQrWrap');
  const actions = $('#luckyActions');

  badge.className = 'inline-flex items-center gap-[0.8vw] rounded-full bg-ink-900 px-[1.8vw] py-[1vh] text-[2.6vh] font-extrabold text-white shadow-lg';
  badge.innerHTML = `${icon('trophy', 'h-[2.8vh] w-[2.8vh] text-amber-300')} กำลังสุ่มผู้โชคดี…`;
  qrWrap.hidden = true;
  actions.hidden = true;
  img.classList.remove('animate-glow', 'animate-pop-in');
  modal.hidden = false;

  // จังหวะหมุนสุ่ม: เร็ว → ค่อย ๆ ช้าลงให้ลุ้น (~3.6 วินาที)
  const delays = [65, 65, 70, 75, 80, 85, 95, 105, 120, 140, 165, 195, 235, 285, 350, 440];
  let elapsed = 0;
  delays.forEach((d, step) => {
    elapsed += d;
    state.luckyTimers.push(
      setTimeout(() => {
        if (!state.luckyActive) return;
        const pick = state.items[pickRandomIndex(state.items.length)];
        img.src = pick.thumb || pick.url;
        img.style.transform = step % 2 === 0 ? 'scale(0.985)' : 'scale(1)';
        nameEl.textContent = pick.nickname || `ผู้ร่วมสนุก #${pick.seq}`;
        subEl.textContent = `#${pick.seq} · ${fmtTime(pick.createdAt)}`;
        audio.drawTick(step);
      }, elapsed),
    );
  });

  // ประกาศผลผู้โชคดี!
  state.luckyTimers.push(
    setTimeout(async () => {
      if (!state.luckyActive) return;
      img.style.transform = '';
      img.src = winner.url;
      img.classList.add('animate-pop-in', 'animate-glow');
      badge.className = 'inline-flex items-center gap-[0.8vw] rounded-full bg-brand px-[2vw] py-[1.1vh] text-[2.9vh] font-extrabold text-white shadow-[0_1.5vh_4vh_-0.5vh_rgba(244,63,94,0.45)] animate-pop-in';
      badge.innerHTML = `${icon('trophy', 'h-[3vh] w-[3vh] text-amber-200')} ขอแสดงความยินดี! ผู้โชคดี`;
      const displayName = winner.nickname || `ภาพหมายเลข #${winner.seq}`;
      nameEl.textContent = displayName;
      subEl.textContent = `หมายเลข #${winner.seq} · ถ่ายเมื่อ ${fmtTime(winner.createdAt)}`;
      audio.fanfare();
      audio.speak(`ขอแสดงความยินดีกับผู้โชคดี ${displayName}`, { rate: 1.02 });
      launchConfetti();
      try {
        $('#luckyQr').src = await qrFor(winner);
        qrWrap.hidden = false;
      } catch {
        /* ignore */
      }
      actions.hidden = false;
      // ปิดอัตโนมัติหลัง 30 วินาทีเพื่อกลับไปแสดงสไลด์โชว์ต่อ
      state.luckyTimers.push(setTimeout(closeLuckyDraw, 30_000));
    }, elapsed + 320),
  );
}

// ───── Views ─────
function syncModeButtons() {
  $$('#controls [data-mode]').forEach((btn) => {
    const active = btn.dataset.mode === state.mode;
    btn.classList.toggle('btn-dark', active);
    btn.classList.toggle('btn-secondary', !active);
  });
  const expBtn = $('#btnMosaicExport');
  if (expBtn) expBtn.hidden = state.items.length === 0 || state.mode !== 'mosaic';
}

function updateViews() {
  const empty = state.items.length === 0;
  $('#viewWelcome').hidden = !empty;
  $('#viewSlideshow').hidden = empty || state.mode !== 'slideshow';
  $('#viewGrid').hidden = empty || state.mode !== 'grid';
  $('#viewMosaic').hidden = empty || state.mode !== 'mosaic';
  $('#viewGlobe').hidden = empty || state.mode !== 'globe';
  if (empty) $('#gridSpot').hidden = true;
  if (!empty && state.mode === 'mosaic') mosaicWall.start();
  else mosaicWall.stop();
  if (!empty && state.mode === 'globe') photoGlobe.start();
  else photoGlobe.stop();
  syncModeButtons();
}

function renderRecent() {
  const list = state.items.slice(0, RECENT_COUNT);
  $('#recentList').innerHTML = list
    .map(
      (it) => `
      <div class="flex min-h-0 items-center gap-[0.8vw] rounded-[1.3vh] p-[0.65vh] transition ${state.current?.id === it.id ? 'bg-white shadow-md ring-2 ring-ink-900' : 'bg-white/75 ring-1 ring-black/[0.05]'}" data-rid="${esc(it.id)}">
        <div class="aspect-[2/3] h-[8.2vh] shrink-0 overflow-hidden rounded-[0.8vh] bg-ink-100 p-[0.25vh]">
          <img src="${esc(it.thumb)}" class="h-full w-full rounded-[0.55vh] object-contain" alt="" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="truncate text-[1.95vh] font-semibold text-ink-950">${esc(it.nickname || 'ผู้ร่วมสนุก')}</div>
          <div class="text-[1.5vh] tabular-nums text-ink-400">#${it.seq} · ${esc(fmtTime(it.createdAt))}</div>
        </div>
        ${state.freshIds.has(it.id) ? `<span class="shrink-0 rounded-full bg-rose-500 px-[0.6vw] py-[0.2vh] text-[1.3vh] font-bold text-white">NEW</span>` : ''}
      </div>`,
    )
    .join('');
}

function highlightRecent() {
  $$('#recentList [data-rid]').forEach((el) => {
    const on = el.dataset.rid === state.current?.id;
    el.classList.toggle('bg-white', on);
    el.classList.toggle('shadow-md', on);
    el.classList.toggle('ring-2', on);
    el.classList.toggle('ring-ink-900', on);
    el.classList.toggle('bg-white/75', !on);
    el.classList.toggle('ring-1', !on);
    el.classList.toggle('ring-black/[0.05]', !on);
  });
}

// ───── Slideshow ─────
async function showSlide(item, spotlight) {
  const layers = $$('#stage .slide-layer');
  const nextLayer = layers[state.layer ^ 1];
  const curLayer = layers[state.layer];
  nextLayer.querySelector('.backdrop').style.backgroundImage = `url("${item.url}")`;
  const img = nextLayer.querySelector('.photo');
  img.src = item.url;
  img.classList.remove('animate-pop-in', 'animate-glow');
  if (spotlight) {
    void img.offsetWidth;
    img.classList.add('animate-pop-in', 'animate-glow');
  }
  nextLayer.classList.add('is-active');
  curLayer.classList.remove('is-active');
  state.layer ^= 1;
  state.current = item;

  $('#caption').textContent = captionText(item);
  $('#qrImg').src = await qrFor(item);
  $('#qrBox').hidden = false;

  const badge = $('#spotBadge');
  const prog = $('#spotProgress');
  badge.hidden = !spotlight;
  prog.hidden = !spotlight;
  if (spotlight) {
    const bar = prog.firstElementChild;
    bar.classList.remove('progress-bar');
    void bar.offsetWidth;
    bar.classList.add('progress-bar');
  }
  highlightRecent();
}

// ───── Grid Wall ─────
function gridGeometry() {
  const main = document.querySelector('main').getBoundingClientRect();
  const rows = GRID_ROWS;
  const tileH = (main.height * 0.96) / rows;
  const cols = Math.max(3, Math.floor((main.width * 0.97) / (tileH * (2 / 3) + 12)));
  return { rows, cols, perPage: rows * cols };
}

function renderGrid() {
  const { rows, cols, perPage } = gridGeometry();
  const pages = Math.max(1, Math.ceil(state.items.length / perPage));
  state.gridPage %= pages;
  const slice = state.items.slice(state.gridPage * perPage, state.gridPage * perPage + perPage);
  const wall = $('#gridWall');
  // ไม่วาดใหม่ถ้าข้อมูลเหมือนเดิม (กันจอกระพริบทุกครั้งที่ poll)
  const sig = `${rows}x${cols}|${slice.map((it) => it.id + (state.freshIds.has(it.id) ? '*' : '')).join(',')}`;
  if (wall.dataset.sig === sig) return pages;
  wall.dataset.sig = sig;
  wall.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  wall.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  wall.innerHTML = slice
    .map(
      (it, i) => `
      <figure class="relative flex min-h-0 flex-col overflow-hidden rounded-[1.5vh] bg-white p-[0.65vh] shadow-[0_1.2vh_3vh_-1vh_rgba(15,23,42,0.14)] ring-1 ring-black/[0.06] animate-fade-in ${state.freshIds.has(it.id) ? 'animate-glow' : ''}" style="animation-delay:${i * 40}ms">
        <div class="relative min-h-0 flex-1 overflow-hidden rounded-[1vh] bg-ink-100/85 p-[0.4vh]">
          <img src="${esc(it.thumb)}" class="h-full w-full rounded-[0.7vh] object-contain" alt="" />
        </div>
        <figcaption class="flex shrink-0 items-center justify-between gap-[0.4vw] px-[0.4vw] pb-[0.2vh] pt-[0.6vh]">
          <div class="truncate text-[1.75vh] font-semibold text-ink-900">${esc(it.nickname || `ภาพ #${it.seq}`)}</div>
          <div class="shrink-0 text-[1.35vh] tabular-nums text-ink-400">${esc(fmtTime(it.createdAt))}</div>
        </figcaption>
        ${state.freshIds.has(it.id) ? `<span class="absolute right-[1vh] top-[1vh] rounded-full bg-rose-500 px-[0.65vw] py-[0.25vh] text-[1.35vh] font-bold text-white shadow-md">NEW</span>` : ''}
      </figure>`,
    )
    .join('');
  return pages;
}

async function showGridSpot(item) {
  $('#gridSpotImg').src = item.url;
  $('#gridSpotImg').classList.remove('animate-pop-in');
  void $('#gridSpotImg').offsetWidth;
  $('#gridSpotImg').classList.add('animate-pop-in');
  $('#gridSpotCaption').textContent = captionText(item);
  $('#gridSpotQr').src = await qrFor(item);
  $('#gridSpot').hidden = false;
}

// ───── Live Photo Mosaic (ตราโรงเรียน อศ.) ─────
function mosaicTargetPx() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  return Math.round(Math.min(window.innerHeight * 0.71, window.innerWidth * 0.52) * dpr);
}

async function showMosaicItem(item, fresh = false) {
  state.current = item;

  const countLine = $('#mosaicCountLine');
  if (countLine) {
    const n = (state.total || state.items.length).toLocaleString('th-TH');
    countLine.textContent = `ตราโรงเรียนอนุสรณ์ศุภมาศ · รวมพลังภาพถ่ายแล้ว ${n} ภาพ`;
  }

  const badge = $('#mosaicSpotBadge');
  if (badge) {
    badge.className = fresh
      ? 'inline-flex items-center gap-[0.55vw] rounded-full bg-brand px-[1.2vw] py-[0.65vh] text-[1.85vh] font-extrabold text-white shadow-[0_1vh_2.5vh_-0.5vh_rgba(244,63,94,0.45)] animate-pop-in'
      : 'inline-flex items-center gap-[0.55vw] rounded-full bg-ink-900 px-[1.1vw] py-[0.6vh] text-[1.75vh] font-bold text-white shadow-sm';
    badge.innerHTML = fresh
      ? `${icon('sparkles', 'h-[1.9vh] w-[1.9vh] text-white')} ภาพใหม่ล่าสุด! เข้ารวมตรา อศ. แล้ว`
      : `${icon('sparkles', 'h-[1.8vh] w-[1.8vh] text-rose-300')} กำลังซูมภาพจากโมเสก`;
  }

  const img = $('#mosaicSpotImg');
  if (img) {
    img.src = item.url;
    img.classList.remove('animate-pop-in');
    void img.offsetWidth;
    img.classList.add('animate-pop-in');
  }
  const nameEl = $('#mosaicSpotName');
  if (nameEl) nameEl.textContent = item.nickname || `ผู้ร่วมสนุก #${item.seq}`;
  const subEl = $('#mosaicSpotSub');
  if (subEl) subEl.textContent = `#${item.seq} · ${fmtTime(item.createdAt)}`;

  const qrPromise = qrFor(item).then((src) => {
    const qrEl = $('#mosaicSpotQr');
    const cardEl = $('#mosaicSpotCard');
    if (qrEl) qrEl.src = src;
    if (cardEl) cardEl.hidden = false;
  });

  mosaicWall.focusItem(item, { fresh });
  const mosaicPromise = mosaicWall.update(state.items, mosaicTargetPx()).then(() => {
    mosaicWall.focusItem(item, { fresh });
  });
  await Promise.all([qrPromise, mosaicPromise]);
}

// ───── Live 3D Photo Globe (ลูกโลกภาพ 3 มิติ + แกน อศ. 3D) ─────
async function showGlobeItem(item, fresh = false) {
  state.current = item;

  const countLine = $('#globeCountLine');
  if (countLine) {
    const n = (state.total || state.items.length).toLocaleString('th-TH');
    countLine.textContent = `3D Photo Globe · โคจรภาพความทรงจำทั้งหมด ${n} ภาพ`;
  }

  const badge = $('#globeSpotBadge');
  if (badge) {
    badge.className = fresh
      ? 'inline-flex items-center gap-[0.55vw] rounded-full bg-brand px-[1.2vw] py-[0.65vh] text-[1.85vh] font-extrabold text-white shadow-[0_1vh_2.5vh_-0.5vh_rgba(244,63,94,0.45)] animate-pop-in'
      : 'inline-flex items-center gap-[0.55vw] rounded-full bg-ink-900 px-[1.1vw] py-[0.6vh] text-[1.75vh] font-bold text-white shadow-sm';
    badge.innerHTML = fresh
      ? `${icon('sparkles', 'h-[1.9vh] w-[1.9vh] text-white')} ภาพใหม่ล่าสุด! เข้าร่วมวงโคจร 3D`
      : `${icon('sparkles', 'h-[1.8vh] w-[1.8vh] text-violet-300')} กำลังโคจรโฟกัสภาพ 3D`;
  }

  const img = $('#globeSpotImg');
  if (img) {
    img.src = item.url;
    img.classList.remove('animate-pop-in');
    void img.offsetWidth;
    img.classList.add('animate-pop-in');
  }
  const nameEl = $('#globeSpotName');
  if (nameEl) nameEl.textContent = item.nickname || `ผู้ร่วมสนุก #${item.seq}`;
  const subEl = $('#globeSpotSub');
  if (subEl) subEl.textContent = `#${item.seq} · ${fmtTime(item.createdAt)}`;

  const qrPromise = qrFor(item).then((src) => {
    const qrEl = $('#globeSpotQr');
    const cardEl = $('#globeSpotCard');
    if (qrEl) qrEl.src = src;
    if (cardEl) cardEl.hidden = false;
  });

  const globePromise = photoGlobe.update(state.items).then(() => {
    photoGlobe.focusItem(item, { fresh });
  });
  await Promise.all([qrPromise, globePromise]);
}

// ───── Main loop ─────
function schedule(ms) {
  clearTimeout(state.timer);
  state.timer = setTimeout(advance, ms);
}

async function advance() {
  clearTimeout(state.timer);
  updateViews();
  if (!state.items.length) {
    state.current = null;
    return schedule(INTERVAL_MS);
  }

  // โหมด Mosaic / Globe: เริ่มวาดทันทีไม่ต้องรอโหลดภาพเต็มของ Spotlight
  if (state.mode === 'mosaic') {
    mosaicWall.update(state.items, mosaicTargetPx()).catch(() => {});
  } else if (state.mode === 'globe') {
    photoGlobe.update(state.items).catch(() => {});
  }

  // 1) มีภาพใหม่ → Spotlight 10 วินาที
  while (state.spotQueue.length) {
    const item = state.spotQueue.shift();
    if (!state.items.some((x) => x.id === item.id)) continue;
    try {
      await preload(item.url);
    } catch {
      continue;
    }
    state.spotlight = true;
    if (state.mode === 'grid') {
      await showGridSpot(item);
    } else if (state.mode === 'mosaic') {
      await showMosaicItem(item, true);
      state.index = state.items.findIndex((x) => x.id === item.id);
    } else if (state.mode === 'globe') {
      await showGlobeItem(item, true);
      state.index = state.items.findIndex((x) => x.id === item.id);
    } else {
      await showSlide(item, true);
      state.index = state.items.findIndex((x) => x.id === item.id);
    }
    preloadNext();
    return schedule(SPOTLIGHT_MS);
  }
  state.spotlight = false;
  $('#gridSpot').hidden = true;

  // 2) วนตามปกติ
  if (state.mode === 'grid') {
    const pages = renderGrid();
    if (pages > 1) state.gridPage = (state.gridPage + 1) % pages;
    return schedule(INTERVAL_MS * 2);
  }

  for (let attempt = 0; attempt < state.items.length; attempt++) {
    state.index = (state.index + 1) % state.items.length;
    const item = state.items[state.index];
    try {
      await preload(item.url);
      if (state.mode === 'mosaic') await showMosaicItem(item, false);
      else if (state.mode === 'globe') await showGlobeItem(item, false);
      else await showSlide(item, false);
      preloadNext();
      return schedule(INTERVAL_MS);
    } catch {
      /* ภาพโหลดไม่ได้ → ข้ามไปภาพถัดไป */
    }
  }
  schedule(INTERVAL_MS);
}

function preloadNext() {
  const next = state.items[(state.index + 1) % state.items.length];
  if (next) preload(next.url).catch(() => {});
}

async function poll() {
  try {
    const res = await fetch(`/api/gallery?limit=${FETCH_LIMIT}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.online = true;
    applyConfig(data.config);
    animateTotal(data.total);

    const incoming = data.items;
    const newOnes = incoming.filter((it) => !state.known.has(it.id));
    incoming.forEach((it) => state.known.add(it.id));
    const prevCurrent = state.current?.id;
    state.items = incoming;

    if (!state.firstLoad && newOnes.length) {
      // แสดงภาพใหม่ตามลำดับเวลา (สูงสุด 3 ภาพล่าสุด)
      const queue = newOnes.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-3);
      queue.forEach((it) => state.freshIds.add(it.id));
      setTimeout(() => {
        queue.forEach((it) => state.freshIds.delete(it.id));
        renderRecent();
      }, 120_000);
      state.spotQueue.push(...queue);
    }

    renderRecent();
    updateViews();

    const currentGone = prevCurrent && !incoming.some((x) => x.id === prevCurrent); // ถูกซ่อน/ลบ
    if (state.firstLoad || (state.spotQueue.length && !state.spotlight) || currentGone || !state.current) {
      advance();
    } else if (state.mode === 'grid' && !state.spotlight) {
      renderGrid();
    } else if (state.mode === 'mosaic' && !state.spotlight && state.items.length) {
      mosaicWall.update(state.items, mosaicTargetPx()).catch(() => {});
    } else if (state.mode === 'globe' && !state.spotlight && state.items.length) {
      photoGlobe.update(state.items).catch(() => {});
    }
    const wasFirst = state.firstLoad;
    state.firstLoad = false;
    if (wasFirst && AUTO_DRAW && state.items.length) {
      setTimeout(() => startLuckyDraw(), 900);
    }
  } catch (err) {
    console.warn('poll failed', err);
    state.online = false;
  }
  renderLive();
  setTimeout(poll, POLL_MS);
}

// ───── Mode switching & controls ─────
function showHint(text, ms = 1800) {
  const hint = $('#modeHint');
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(hint._t);
  hint._t = setTimeout(() => {
    hint.hidden = true;
  }, ms);
}

function setMode(mode) {
  state.mode = normalizeMode(mode);
  localStorage.setItem('asbooth.display.mode', state.mode);
  const label =
    state.mode === 'globe'
      ? 'โหมด 3D Photo Globe'
      : state.mode === 'mosaic'
        ? 'โหมด Photo Mosaic ตรา อศ.'
        : state.mode === 'grid'
          ? 'โหมด Grid Wall'
          : 'โหมด Slideshow';
  showHint(label);
  $('#gridSpot').hidden = true;
  state.spotlight = false;
  advance();
}

async function handleMosaicExport() {
  if (state.exportingMosaic || !state.items.length) return;
  state.exportingMosaic = true;
  const btn = $('#btnMosaicExport');
  const prev = btn?.innerHTML;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="h-4 w-4 rounded-full border-2 border-violet-400/40 border-t-violet-600 animate-spin-slow"></span> กำลังสร้างโปสเตอร์ HD…`;
  }
  showHint('กำลังสร้างโปสเตอร์โมเสกความละเอียดสูง…', 5000);
  try {
    await exportMosaicPoster(state.items, { eventName: state.eventName, brandName: state.brandName });
    showHint('บันทึกโปสเตอร์โมเสก HD แล้ว ✓', 2800);
  } catch (err) {
    showHint(`สร้างโปสเตอร์ไม่สำเร็จ: ${err.message}`, 3500);
  } finally {
    state.exportingMosaic = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  }
}

const MODE_ORDER = ['slideshow', 'grid', 'mosaic', 'globe'];
$('#modeToggle').addEventListener('click', () => {
  const next = MODE_ORDER[(MODE_ORDER.indexOf(state.mode) + 1) % MODE_ORDER.length];
  setMode(next);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.luckyActive) return closeLuckyDraw();
  if (e.key === 'l' || e.key === 'L') return startLuckyDraw();
  if (e.key === 'g' || e.key === 'G') setMode('grid');
  if (e.key === 's' || e.key === 'S') setMode('slideshow');
  if (e.key === 'm' || e.key === 'M') setMode('mosaic');
  if (e.key === '3') setMode('globe');
  if (e.key === 'ArrowRight' || e.key === ' ') advance();
  if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  if (e.key === 'h' || e.key === 'H') location.href = '/';
});
document.addEventListener('dblclick', toggleFullscreen);
window.addEventListener('resize', () => {
  if (state.mode === 'grid' && !state.spotlight && state.items.length) renderGrid();
  if (state.mode === 'mosaic' && state.items.length) mosaicWall.update(state.items, mosaicTargetPx()).catch(() => {});
  if (state.mode === 'globe' && state.items.length) photoGlobe.resize();
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

// แสดงเคอร์เซอร์ + แถบควบคุม (เมนูหลัก / โหมด / เต็มจอ) เมื่อขยับเมาส์หรือแตะจอ แล้วซ่อนเองใน 3 วินาที
let uiTimer;
function pokeUi() {
  document.body.classList.add('show-ui');
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => {
    if (!state.luckyActive) document.body.classList.remove('show-ui');
  }, 3000);
}
window.addEventListener('mousemove', pokeUi);
window.addEventListener('pointerdown', pokeUi);
$('#controls').addEventListener('click', (e) => {
  const m = e.target.closest('[data-mode]');
  if (m) setMode(m.dataset.mode);
  if (e.target.closest('[data-mosaic-export]')) handleMosaicExport();
  if (e.target.closest('[data-lucky]')) startLuckyDraw();
  if (e.target.closest('[data-fullscreen]')) toggleFullscreen();
});
$('#btnLuckyAgain')?.addEventListener('click', startLuckyDraw);
$('#btnLuckyClose')?.addEventListener('click', closeLuckyDraw);

// รีโหลดหน้าเป็นระยะ (กันหน่วยความจำสะสมเมื่อเปิดทิ้งไว้ทั้งวัน)
if (RELOAD_MIN > 0) {
  setTimeout(() => {
    if (navigator.onLine) location.reload();
  }, RELOAD_MIN * 60_000);
}

tickClock();
setInterval(tickClock, 1000);
renderLive();
keepScreenAwake();
registerServiceWorker();
poll();
