// ─────────────────────────────────────────────────────────────
//  จอประชาสัมพันธ์ (/display) — Live Gallery 16:9
//
//  Query (ไม่บังคับ):
//    ?mode=slideshow|grid   โหมดแสดงผล
//    ?interval=6            วินาทีต่อภาพ (สไลด์โชว์)
//    ?poll=15               วินาทีต่อการดึงข้อมูลใหม่
//    ?rows=2                จำนวนแถวของ Grid Wall (2–4)
//    ?title=ชื่องาน          บังคับชื่องานบนจอนี้
//    ?base=https://...      โดเมนสาธารณะสำหรับ QR Code
//    ?reload=360            รีโหลดหน้าเองทุก N นาที (0 = ปิด)
// ─────────────────────────────────────────────────────────────
import QRCode from './vendor/qrcode.mjs';
import { hydrateIcons } from './icons.js';
import { $, $$, clamp, esc, fmtTime, keepScreenAwake, publicUrl, registerServiceWorker } from './util.js';

hydrateIcons();

const q = new URLSearchParams(location.search);
const POLL_MS = clamp(Number(q.get('poll')) || 15, 5, 300) * 1000;
const INTERVAL_MS = clamp(Number(q.get('interval')) || 6, 3, 120) * 1000;
const SPOTLIGHT_MS = 10_000;
const GRID_ROWS = clamp(Number(q.get('rows')) || 2, 2, 4);
const RECENT_COUNT = 8;
const FETCH_LIMIT = 60;
const BASE_URL = q.get('base') || '';
const RELOAD_MIN = q.has('reload') ? Number(q.get('reload')) : 360;

const state = {
  mode: q.get('mode') || localStorage.getItem('asbooth.display.mode') || 'slideshow',
  items: [],
  total: 0,
  shownTotal: 0,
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
};
const qrCache = new Map();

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
  $('#eventName').textContent = title;
  $('#subLine').textContent = [brand, cfg.subtitle].filter(Boolean).join(' · ');
  $('#welcomeTitle').textContent = title;
  $$('[data-brand]').forEach((el) => {
    el.textContent = brand;
  });
  document.title = `${title} — Live`;
}

// ───── Views ─────
function updateViews() {
  const empty = state.items.length === 0;
  $('#viewWelcome').hidden = !empty;
  $('#viewSlideshow').hidden = empty || state.mode !== 'slideshow';
  $('#viewGrid').hidden = empty || state.mode !== 'grid';
  if (empty) $('#gridSpot').hidden = true;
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
      await showSlide(item, false);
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
    }
    state.firstLoad = false;
  } catch (err) {
    console.warn('poll failed', err);
    state.online = false;
  }
  renderLive();
  setTimeout(poll, POLL_MS);
}

// ───── Mode switching & controls ─────
function setMode(mode) {
  state.mode = mode === 'grid' ? 'grid' : 'slideshow';
  localStorage.setItem('asbooth.display.mode', state.mode);
  const hint = $('#modeHint');
  hint.textContent = state.mode === 'grid' ? 'โหมด Grid Wall' : 'โหมด Slideshow';
  hint.hidden = false;
  clearTimeout(hint._t);
  hint._t = setTimeout(() => {
    hint.hidden = true;
  }, 1800);
  $('#gridSpot').hidden = true;
  state.spotlight = false;
  advance();
}

$('#modeToggle').addEventListener('click', () => setMode(state.mode === 'grid' ? 'slideshow' : 'grid'));
window.addEventListener('keydown', (e) => {
  if (e.key === 'g' || e.key === 'G') setMode('grid');
  if (e.key === 's' || e.key === 'S') setMode('slideshow');
  if (e.key === 'ArrowRight' || e.key === ' ') advance();
  if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  if (e.key === 'h' || e.key === 'H') location.href = '/';
});
document.addEventListener('dblclick', toggleFullscreen);
window.addEventListener('resize', () => {
  if (state.mode === 'grid' && !state.spotlight && state.items.length) renderGrid();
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
  uiTimer = setTimeout(() => document.body.classList.remove('show-ui'), 3000);
}
window.addEventListener('mousemove', pokeUi);
window.addEventListener('pointerdown', pokeUi);
$('#controls').addEventListener('click', (e) => {
  const m = e.target.closest('[data-mode]');
  if (m) setMode(m.dataset.mode);
  if (e.target.closest('[data-fullscreen]')) toggleFullscreen();
});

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
