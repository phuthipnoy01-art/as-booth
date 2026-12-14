// ───── หน้าดาวน์โหลด / แชร์ / พิมพ์ภาพ (/view?id=...) ─────
import QRCode from './vendor/qrcode.mjs';
import * as audio from './audio.js';
import { composeStripPrintCanvas } from './compositor.js';
import { hydrateIcons, icon } from './icons.js';
import { printImage } from './print.js';
import { getSettings, setSetting } from './settings.js';
import { $, $$, canvasToBlob, fmtTime, publicUrl, toast } from './util.js';

hydrateIcons();

const ID_RE = /^\d{13}-[a-z0-9]{6,12}$/;
const id = new URLSearchParams(location.search).get('id') || '';
const ua = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(ua);
const isInApp = /Line\/|FBAN|FBAV|FB_IAB|Instagram|Messenger|MicroMessenger/i.test(ua);

const MAX_TRIES = 40; // รออัปโหลดสูงสุด ~2 นาที
let tries = 0;
let file = null;
let brand = 'AS-Booth';
let fileExt = 'jpg';
let fileMime = 'image/jpeg';
let printCopies = getSettings().print.copies === 2 ? 2 : 1;
let printing = false;

// ───── 3D Holographic Trading Card & Collector Rarity System ─────
const RARITY_TIERS = [
  { id: 'ur', code: 'UR', title: 'COSMIC PRISM', cardCls: 'holo-ur', pillCls: 'holo-pill-ur', cut: 8 },
  { id: 'ssr', code: 'SSR', title: 'NEON AURORA', cardCls: 'holo-ssr', pillCls: 'holo-pill-ssr', cut: 25 },
  { id: 'sr', code: 'SR', title: 'CRYSTAL HOLO', cardCls: 'holo-sr', pillCls: 'holo-pill-sr', cut: 50 },
  { id: 'r', code: 'R', title: 'SILVER FOIL', cardCls: 'holo-r', pillCls: 'holo-pill-r', cut: 100 },
];

const AURA_TAGS = [
  'พลังควอนตัม',
  'สายวิทย์ตัวจริง',
  'ออร่าอัจฉริยะ',
  'ดาวเด่นเปิดบ้าน',
  'นักประดิษฐ์แห่งอนาคต',
  'คลื่นแสงซุปเปอร์โนวา',
  'ไอคิวทะลุจอ',
  'พลังงานบริสุทธิ์',
];

function hashPhotoId(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function getCardRarity(photoId) {
  const h = hashPhotoId(String(photoId || 'as-booth'));
  const roll = h % 100;
  const tier = RARITY_TIERS.find((t) => roll < t.cut) || RARITY_TIERS[RARITY_TIERS.length - 1];
  const aura = AURA_TAGS[(h >>> 8) % AURA_TAGS.length];
  return { ...tier, aura };
}

const holo = {
  enabled: true,
  flipped: false,
  rarity: null,
  gyroListening: false,
  needsGyroPerm: isIOS && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function',
  baseBeta: null,
  baseGamma: null,
  targetRx: 0,
  targetRy: 0,
  targetMx: 50,
  targetMy: 50,
  targetOp: 0,
  curRx: 0,
  curRy: 0,
  curMx: 50,
  curMy: 50,
  curOp: 0,
  raf: 0,
  introUntil: 0,
};

function syncHoloPill() {
  const card = $('#holoCard');
  const pill = $('#btnHoloToggle');
  if (!card || !pill || !holo.rarity) return;
  card.classList.remove('holo-r', 'holo-sr', 'holo-ssr', 'holo-ur', 'holo-off');
  card.classList.add(holo.rarity.cardCls);
  if (!holo.enabled) card.classList.add('holo-off');

  if (!holo.enabled) {
    pill.className = 'holo-pill holo-pill-off';
    pill.innerHTML = `${icon('sparkles', 'h-3.5 w-3.5')} <span>เปิดโฮโลแกรม 3D</span>`;
    return;
  }
  pill.className = `holo-pill ${holo.rarity.pillCls}`;
  const gyroHint = holo.needsGyroPerm && !holo.gyroListening ? ' · แตะเปิดเอียง' : '';
  pill.innerHTML = `${icon('sparkles', 'h-3.5 w-3.5')} <span>${holo.rarity.code} · ${holo.rarity.aura}${gyroHint}</span>`;
  pill.title = `ระดับการ์ด ${holo.rarity.code} (${holo.rarity.title}) — เอียงมือถือหรือเลื่อนเมาส์บนภาพเพื่อดูแสง 3D (แตะเพื่อเปิด/ปิด)`;
}

function setHoloTarget(nx, ny, op = 1) {
  const cx = Math.max(-1, Math.min(1, nx));
  const cy = Math.max(-1, Math.min(1, ny));
  holo.targetRy = cx * 13;
  holo.targetRx = -cy * 11;
  holo.targetMx = 50 + cx * 42;
  holo.targetMy = 50 + cy * 42;
  holo.targetOp = Math.max(0, Math.min(1, op));
}

function resetHoloTarget() {
  holo.targetRx = 0;
  holo.targetRy = 0;
  holo.targetMx = 50;
  holo.targetMy = 50;
  holo.targetOp = 0;
}

function attachGyroscope() {
  if (holo.gyroListening || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
  holo.gyroListening = true;
  window.addEventListener(
    'deviceorientation',
    (e) => {
      if (!holo.enabled || e.gamma == null || e.beta == null) return;
      if (holo.baseBeta === null) {
        holo.baseBeta = e.beta;
        holo.baseGamma = e.gamma;
      }
      // ปรับฐานอ้างอิงตามท่าถือมือถือนุ่ม ๆ เพื่อให้เอียงได้สบายทุกองศา
      holo.baseBeta += (e.beta - holo.baseBeta) * 0.015;
      holo.baseGamma += (e.gamma - holo.baseGamma) * 0.015;
      const dx = Math.max(-1, Math.min(1, (e.gamma - holo.baseGamma) / 22));
      const dy = Math.max(-1, Math.min(1, (e.beta - holo.baseBeta) / 22));
      const mag = Math.hypot(dx, dy);
      if (mag > 0.08) {
        holo.introUntil = 0;
        setHoloTarget(dx, dy, Math.min(1, 0.25 + mag * 0.95));
      } else if (performance.now() > holo.introUntil) {
        resetHoloTarget();
      }
    },
    { passive: true },
  );
  syncHoloPill();
}

async function requestGyroIfNeeded() {
  if (!holo.needsGyroPerm || holo.gyroListening) return false;
  try {
    const res = await DeviceOrientationEvent.requestPermission();
    if (res === 'granted') {
      attachGyroscope();
      toast('เปิดโหมดเอียงมือถือ 3D โฮโลแกรมแล้ว ✨ ลองเอียงเครื่องดูสิ!', 'success', 3000);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function populateCardBack(photoId) {
  const r = holo.rarity;
  if (!r) return;
  const codeEl = $('#backRarityCode');
  const titleEl = $('#backRarityTitle');
  const auraEl = $('#backAuraBadge');
  const evEl = $('#backEventLine');
  const serEl = $('#backSerialLine');
  if (codeEl) codeEl.textContent = r.code;
  if (titleEl) titleEl.textContent = r.title;
  if (auraEl) auraEl.textContent = `✦ ${r.aura}`;
  if (evEl) evEl.textContent = $('#eventName')?.textContent || brand;
  if (serEl) serEl.textContent = `ID · ${String(photoId || '').slice(-8).toUpperCase()}`;
}

function toggleCardFlip() {
  const flipper = $('#holoFlipper');
  const btn = $('#btnHoloFlip');
  if (!flipper) return;
  holo.flipped = !holo.flipped;
  flipper.classList.toggle('is-flipped', holo.flipped);
  if (btn) {
    btn.classList.toggle('bg-violet-600', holo.flipped);
    btn.classList.toggle('text-white', holo.flipped);
    btn.classList.toggle('bg-white', !holo.flipped);
    btn.classList.toggle('text-violet-600', !holo.flipped);
  }
  audio.tap();
}

function initHoloCard(photoId) {
  const card = $('#holoCard');
  if (!card) return;
  holo.rarity = getCardRarity(photoId);
  syncHoloPill();
  populateCardBack(photoId);

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!reduceMotion) {
    // ประกายต้อนรับเบา ๆ 2.4 วินาทีแรก เพื่อให้รู้ทันทีว่าการ์ดเอียง 3D ได้
    holo.introUntil = performance.now() + 2400;
  }

  // Android / อุปกรณ์ที่ไม่ต้องขอ permission ใช้ gyroscope ได้ทันที
  if (!holo.needsGyroPerm) attachGyroscope();

  if (!holo.bound) {
    holo.bound = true;
    const handleMove = (clientX, clientY) => {
      if (!holo.enabled) return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      holo.introUntil = 0;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
      setHoloTarget(nx, ny, 1);
    };

    card.addEventListener('pointermove', (e) => handleMove(e.clientX, e.clientY));
    card.addEventListener('pointerleave', () => {
      if (performance.now() > holo.introUntil) resetHoloTarget();
    });
    card.addEventListener('pointerup', () => {
      if (holo.needsGyroPerm && !holo.gyroListening) requestGyroIfNeeded();
    });
    card.addEventListener('dblclick', toggleCardFlip);
  }

  if (holo.raf) cancelAnimationFrame(holo.raf);
  const tick = (now) => {
    if (holo.enabled && now < holo.introUntil) {
      const p = 1 - (holo.introUntil - now) / 2400; // 0..1
      const env = Math.sin(p * Math.PI);
      const sweep = Math.sin(p * Math.PI * 2);
      setHoloTarget(sweep * 0.72, Math.cos(p * Math.PI * 2) * 0.35, env * 0.92);
    } else if (holo.introUntil && now >= holo.introUntil) {
      holo.introUntil = 0;
      resetHoloTarget();
    }

    const ease = 0.14;
    holo.curRx += (holo.targetRx - holo.curRx) * ease;
    holo.curRy += (holo.targetRy - holo.curRy) * ease;
    holo.curMx += (holo.targetMx - holo.curMx) * ease;
    holo.curMy += (holo.targetMy - holo.curMy) * ease;
    holo.curOp += (holo.targetOp - holo.curOp) * ease;

    if (holo.enabled) {
      card.style.setProperty('--rx', `${holo.curRx.toFixed(2)}deg`);
      card.style.setProperty('--ry', `${holo.curRy.toFixed(2)}deg`);
      card.style.setProperty('--mx', `${holo.curMx.toFixed(1)}%`);
      card.style.setProperty('--my', `${holo.curMy.toFixed(1)}%`);
      card.style.setProperty('--bg-x', `${(50 + (holo.curMx - 50) * 1.4).toFixed(1)}%`);
      card.style.setProperty('--bg-y', `${(50 + (holo.curMy - 50) * 1.4).toFixed(1)}%`);
      card.style.setProperty('--op', holo.curOp.toFixed(3));
    }
    holo.raf = requestAnimationFrame(tick);
  };
  holo.raf = requestAnimationFrame(tick);
}

function show(which) {
  ['stateLoading', 'stateNotFound', 'stateReady'].forEach((s) => {
    $(`#${s}`).hidden = s !== which;
  });
}

function syncPrintControls() {
  const paperSel = $('#printPaper');
  if (paperSel) paperSel.value = getSettings().print.paper || '4x6';
  $$('#printCopies [data-copies]').forEach((b) => {
    const on = Number(b.dataset.copies) === printCopies;
    b.className = `rounded-full px-3 py-1 text-xs font-semibold transition ${on ? 'bg-ink-900 text-white shadow-sm' : 'text-ink-500 hover:text-ink-900'}`;
  });
}

async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    const { config } = await res.json();
    if (config?.brandName) {
      brand = config.brandName;
      $('#brandName').textContent = brand;
    }
    if (config?.eventName) {
      $('#eventName').textContent = config.eventName;
      const backEv = $('#backEventLine');
      if (backEv) backEv.textContent = config.eventName;
    }
    document.title = `รับภาพของคุณ — ${config?.eventName || brand}`;
  } catch {
    /* ใช้ค่าเริ่มต้น */
  }
}

async function check() {
  if (!ID_RE.test(id)) {
    $('#notFoundText').textContent = 'ลิงก์ไม่ถูกต้อง — ลองสแกน QR Code อีกครั้ง';
    show('stateNotFound');
    return;
  }
  try {
    const res = await fetch(`/api/image/${id}?meta=1`, { cache: 'no-store' });
    if (res.ok) return ready(await res.json());
    if (res.status !== 404) throw new Error(`HTTP ${res.status}`);
    // ยังไม่พบ → ตู้อาจกำลังอัปโหลด (หรือเน็ตที่ตู้หลุด) รอแล้วลองใหม่
    tries += 1;
    if (tries >= MAX_TRIES) {
      $('#notFoundText').textContent = 'ภาพยังไม่ถูกอัปโหลด หรือถูกลบไปแล้ว — หากเพิ่งถ่าย ลองเปิดลิงก์นี้อีกครั้งภายหลัง';
      show('stateNotFound');
      return;
    }
    $('#loadingText').textContent = 'กำลังรับภาพจากตู้ถ่ายรูป…';
    $('#loadingSub').textContent = 'ใช้เวลาไม่กี่วินาที (หน้านี้จะอัปเดตเอง)';
    setTimeout(check, 3000);
  } catch {
    $('#loadingText').textContent = 'การเชื่อมต่อขัดข้อง กำลังลองใหม่…';
    setTimeout(check, 4000);
  }
}

function ready(meta) {
  const url = `/api/image/${id}`;
  fileMime = meta.contentType === 'image/webp' ? 'image/webp' : 'image/jpeg';
  fileExt = fileMime === 'image/webp' ? 'webp' : 'jpg';
  const img = $('#photo');
  img.onload = () => {
    const isStrip = img.naturalHeight > 0 && img.naturalWidth / img.naturalHeight < 0.5;
    const hint = $('#printStripHint');
    if (hint) hint.hidden = !isStrip;
    show('stateReady');
    initHoloCard(id);
    maybeOpenGachaPack(url);
  };
  img.onerror = () => setTimeout(check, 3000);
  img.src = url;
  const bits = [meta.nickname, fmtTime(meta.createdAt)].filter(Boolean);
  const capText = bits.join(' · ');
  $('#caption').textContent = capText;
  const qrCap = $('#qrModalCap');
  if (qrCap) qrCap.textContent = capText;
  renderViewQr();
  $('#inAppNote').hidden = !isInApp;
  $('#iosTips').hidden = !isIOS;
  $('#androidTips').hidden = !isAndroid;
  syncPrintControls();

  // โหลดไฟล์ไว้ล่วงหน้า เพื่อให้ปุ่มแชร์ทำงานทันทีในจังหวะที่ผู้ใช้แตะ (ข้อกำหนดของ iOS)
  fetch(url)
    .then((r) => r.blob())
    .then((blob) => {
      const mime = blob.type === 'image/webp' ? 'image/webp' : fileMime;
      const ext = mime === 'image/webp' ? 'webp' : 'jpg';
      fileMime = mime;
      fileExt = ext;
      file = new File([blob], `${brand}-${id.slice(-8)}.${ext}`, { type: mime });
      if (navigator.canShare?.({ files: [file] })) $('#btnShare').hidden = isIOS; // iOS ใช้ปุ่มบันทึกเป็นแชร์อยู่แล้ว
    })
    .catch(() => {});
}

function download() {
  const a = document.createElement('a');
  a.href = `/api/image/${id}?dl=1`;
  a.download = `${brand}-${id.slice(-8)}.${fileExt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function share() {
  if (!file || !navigator.canShare?.({ files: [file] })) return download();
  try {
    await navigator.share({ files: [file], title: document.title });
  } catch (err) {
    if (err?.name !== 'AbortError') download();
  }
}

/** ถ้าเป็นแถบ Photo Strip 2x6 เดี่ยว → วางคู่ 2 แถบบนกระดาษ 4x6 พร้อมเว้นขอบขาวตรงกลางและเส้นประตัดกลาง */
async function buildPrintableUrl(img, { cutLine = true, stripGapMm = 4 } = {}) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h || w / h >= 0.5) return { url: img.src, revoke: false };
  const cv = composeStripPrintCanvas(img, { cutLine, stripGapMm });
  const blob = await canvasToBlob(cv, 'image/jpeg', 0.94);
  return { url: URL.createObjectURL(blob), revoke: true };
}

async function doPrint() {
  if (printing) return;
  const img = $('#photo');
  if (!img?.complete || !img.naturalWidth) return toast('กรุณารอภาพโหลดให้เสร็จก่อน', 'warn');
  const btn = $('#btnPrint');
  const prevHtml = btn.innerHTML;
  printing = true;
  btn.disabled = true;
  btn.innerHTML = `<span class="h-4 w-4 rounded-full border-2 border-purple-500/40 border-t-purple-600 animate-spin-slow"></span> กำลังเตรียมพิมพ์…`;
  let built = null;
  try {
    const p = getSettings().print;
    built = await buildPrintableUrl(img, { cutLine: p.stripCutLine !== false, stripGapMm: p.stripGapMm });
    await printImage(built.url, { ...p, copies: printCopies });
  } catch (err) {
    toast(`สั่งพิมพ์ไม่สำเร็จ: ${err.message}`, 'error', 4000);
  } finally {
    printing = false;
    btn.disabled = false;
    btn.innerHTML = prevHtml || `${icon('printer', 'h-5 w-5 text-purple-600')} พิมพ์รูปภาพ`;
    if (built?.revoke) {
      const u = built.url;
      setTimeout(() => URL.revokeObjectURL(u), 15_000);
    }
  }
}

let viewQrSrc = '';

async function renderViewQr() {
  if (viewQrSrc || !ID_RE.test(id)) return;
  try {
    const shareUrl = publicUrl(`/view?id=${encodeURIComponent(id)}`, getSettings().delivery.publicBaseUrl);
    viewQrSrc = await QRCode.toDataURL(shareUrl, {
      width: 420,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#141418', light: '#ffffff' },
    });
    const inlineImg = $('#viewQrImg');
    const modalImg = $('#qrModalImg');
    const backImg = $('#backQrImg');
    if (inlineImg) inlineImg.src = viewQrSrc;
    if (modalImg) modalImg.src = viewQrSrc;
    if (backImg) backImg.src = viewQrSrc;
  } catch (err) {
    console.warn('QR render failed', err);
  }
}

function openQrModal() {
  renderViewQr();
  const modal = $('#qrModal');
  if (modal) modal.hidden = false;
}

function closeQrModal() {
  const modal = $('#qrModal');
  if (modal) modal.hidden = true;
}

// ───── Gacha Pack Reveal (กาชาเปิดซองลุ้นแรร์การ์ด) ─────
const PACK_COLORS = {
  r: ['#e2e8f0', '#cbd5e1', '#94a3b8', '#ffffff', '#c4b5fd'],
  sr: ['#38bdf8', '#818cf8', '#c084fc', '#f472b6', '#ffffff'],
  ssr: ['#f43f5e', '#ec4899', '#a855f7', '#fbbf24', '#38bdf8'],
  ur: ['#fde047', '#f59e0b', '#f43f5e', '#a855f7', '#22d3ee', '#ffffff'],
};

let gachaRaf = 0;
let gachaActive = false;
let gachaOpened = false;
let gachaPhotoUrl = '';

function stopGachaFx() {
  cancelAnimationFrame(gachaRaf);
  const cv = $('#gachaFx');
  if (cv) cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height);
}

function launchGachaBurst(tierId = 'r') {
  const cv = $('#gachaFx');
  if (!cv) return;
  cv.width = window.innerWidth;
  cv.height = window.innerHeight;
  const ctx = cv.getContext('2d');
  const cx = cv.width / 2;
  const cy = cv.height / 2;
  const palette = PACK_COLORS[tierId] || PACK_COLORS.r;
  const count = tierId === 'ur' ? 130 : tierId === 'ssr' ? 100 : tierId === 'sr' ? 75 : 55;
  const particles = Array.from({ length: count }, () => {
    const a = Math.random() * Math.PI * 2;
    const sp = 3 + Math.random() * (tierId === 'ur' || tierId === 'ssr' ? 12 : 9);
    return {
      x: cx,
      y: cy,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 1.5,
      size: 4 + Math.random() * 7,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.28,
      star: Math.random() < 0.45,
      color: palette[Math.floor(Math.random() * palette.length)],
    };
  });
  const start = performance.now();
  const draw = (now) => {
    const dt = now - start;
    ctx.clearRect(0, 0, cv.width, cv.height);
    // วงคลื่นแสงระเบิดตอนเปิดซอง
    if (dt < 750) {
      const p = dt / 750;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 30 + p * Math.max(cv.width, cv.height) * 0.55, 0, Math.PI * 2);
      ctx.strokeStyle = palette[0];
      ctx.globalAlpha = (1 - p) * 0.65;
      ctx.lineWidth = Math.max(2, (1 - p) * 18);
      ctx.stroke();
      ctx.restore();
    }
    const alpha = Math.max(0, 1 - Math.max(0, dt - 1800) / 1000);
    ctx.globalAlpha = alpha;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.16;
      p.vx *= 0.985;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.star) {
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.32, -p.size * 0.32);
        ctx.lineTo(p.size, 0);
        ctx.lineTo(p.size * 0.32, p.size * 0.32);
        ctx.lineTo(0, p.size);
        ctx.lineTo(-p.size * 0.32, p.size * 0.32);
        ctx.lineTo(-p.size, 0);
        ctx.lineTo(-p.size * 0.32, -p.size * 0.32);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size * 0.35, p.size, p.size * 0.7);
      }
      ctx.restore();
    }
    if (alpha > 0.02 && gachaActive) gachaRaf = requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  };
  cancelAnimationFrame(gachaRaf);
  gachaRaf = requestAnimationFrame(draw);
}

function closeGachaPack() {
  const ov = $('#gachaOverlay');
  if (!ov) return;
  gachaActive = false;
  stopGachaFx();
  ov.hidden = true;
  ov.classList.remove('is-tearing', 'is-revealed', 'tier-r', 'tier-sr', 'tier-ssr', 'tier-ur');
  // ให้การ์ดหลักเล่นแสงวิ้งต้อนรับต่อเนื่อง
  holo.introUntil = performance.now() + 2000;
}

function tearOpenGachaPack() {
  if (!gachaActive || gachaOpened) return;
  gachaOpened = true;
  const ov = $('#gachaOverlay');
  const packWrap = $('#gachaPackWrap');
  const reveal = $('#gachaReveal');
  const rarity = holo.rarity || getCardRarity(id);

  try {
    sessionStorage.setItem(`asbooth.pack.${id}`, '1');
  } catch {
    /* ignore */
  }

  audio.unlockAudio();
  audio.gachaReveal(rarity.id);
  ov.classList.add('is-tearing');

  setTimeout(() => {
    if (!gachaActive) return;
    launchGachaBurst(rarity.id);
  }, 190);

  setTimeout(() => {
    if (!gachaActive) return;
    if (packWrap) packWrap.hidden = true;
    const banner = $('#gachaRarityBanner');
    if (banner) {
      banner.className = `holo-pill px-4 py-1.5 text-sm shadow-lg ${rarity.pillCls}`;
      banner.innerHTML = `${icon('sparkles', 'h-4 w-4')} <span>${rarity.code} · ${rarity.title}</span>`;
    }
    const imgEl = $('#gachaRevealImg');
    if (imgEl) imgEl.src = gachaPhotoUrl;
    const auraEl = $('#gachaAuraLine');
    if (auraEl) auraEl.textContent = `✦ ออร่าประจำการ์ด: ${rarity.aura}`;
    if (reveal) reveal.hidden = false;
    ov.classList.add('is-revealed');
  }, 440);
}

function openGachaPack(photoUrl, { force = false } = {}) {
  gachaPhotoUrl = photoUrl || $('#photo')?.src || '';
  const ov = $('#gachaOverlay');
  if (!ov || !gachaPhotoUrl) return;
  if (!force && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const rarity = holo.rarity || getCardRarity(id);
  gachaActive = true;
  gachaOpened = false;
  ov.classList.remove('is-tearing', 'is-revealed', 'tier-r', 'tier-sr', 'tier-ssr', 'tier-ur');
  ov.classList.add(`tier-${rarity.id}`);
  const packWrap = $('#gachaPackWrap');
  const reveal = $('#gachaReveal');
  if (packWrap) packWrap.hidden = false;
  if (reveal) reveal.hidden = true;
  ov.hidden = false;
}

function maybeOpenGachaPack(photoUrl) {
  const qsPack = new URLSearchParams(location.search).get('pack');
  if (qsPack === '0') return;
  let alreadySeen = false;
  try {
    alreadySeen = sessionStorage.getItem(`asbooth.pack.${id}`) === '1';
  } catch {
    /* ignore */
  }
  if (qsPack === '1' || !alreadySeen) {
    openGachaPack(photoUrl, { force: qsPack === '1' });
  }
}

function bindGachaEvents() {
  const pack = $('#gachaPack');
  if (!pack) return;
  let swipeStartX = 0;
  pack.addEventListener('pointerdown', (e) => {
    swipeStartX = e.clientX;
  });
  pack.addEventListener('pointermove', (e) => {
    if (!swipeStartX || gachaOpened) return;
    if (Math.abs(e.clientX - swipeStartX) > 42) {
      swipeStartX = 0;
      tearOpenGachaPack();
    }
  });
  pack.addEventListener('pointerup', () => {
    swipeStartX = 0;
  });
  pack.addEventListener('click', tearOpenGachaPack);
  pack.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      tearOpenGachaPack();
    }
  });
  $('#btnGachaSkip')?.addEventListener('click', () => {
    try {
      sessionStorage.setItem(`asbooth.pack.${id}`, '1');
    } catch {
      /* ignore */
    }
    closeGachaPack();
  });
  $('#btnGachaContinue')?.addEventListener('click', closeGachaPack);
  $('#btnPackReplay')?.addEventListener('click', () => openGachaPack($('#photo')?.src, { force: true }));
}
bindGachaEvents();

$('#btnSave').addEventListener('click', () => (isIOS ? share() : download()));
$('#btnShare').addEventListener('click', share);
$('#btnPrint').addEventListener('click', doPrint);
$('#btnHoloFlip')?.addEventListener('click', toggleCardFlip);
$('#btnHoloToggle')?.addEventListener('click', async () => {
  if (holo.enabled && holo.needsGyroPerm && !holo.gyroListening) {
    const granted = await requestGyroIfNeeded();
    if (granted) return;
  }
  holo.enabled = !holo.enabled;
  if (holo.enabled) {
    holo.introUntil = performance.now() + 1800;
    toast(`เปิดการ์ด 3D โฮโลแกรม (${holo.rarity?.code || 'HOLO'}) ✨`, 'success', 2000);
  } else {
    resetHoloTarget();
  }
  syncHoloPill();
});
$('#btnQrBox')?.addEventListener('click', openQrModal);
$('#btnQrMobile')?.addEventListener('click', openQrModal);
$('#btnQrClose')?.addEventListener('click', closeQrModal);
$('#qrModal')?.addEventListener('click', (e) => {
  if (e.target === $('#qrModal')) closeQrModal();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#qrModal')?.hidden) closeQrModal();
});
$('#btnPrintOpts')?.addEventListener('click', () => {
  const box = $('#printOptsBox');
  if (!box) return;
  box.hidden = !box.hidden;
  syncPrintControls();
});
$('#printPaper')?.addEventListener('change', (e) => {
  setSetting('print.paper', e.target.value);
});
$('#printCopies')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copies]');
  if (!b) return;
  printCopies = Number(b.dataset.copies) === 2 ? 2 : 1;
  syncPrintControls();
});
$('#btnRetry').addEventListener('click', () => {
  tries = 0;
  show('stateLoading');
  check();
});

loadConfig();
check();
