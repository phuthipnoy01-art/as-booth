// ───── หน้าดาวน์โหลด / แชร์ / พิมพ์ภาพ (/view?id=...) ─────
import QRCode from './vendor/qrcode.mjs';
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
    if (config?.eventName) $('#eventName').textContent = config.eventName;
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
    if (inlineImg) inlineImg.src = viewQrSrc;
    if (modalImg) modalImg.src = viewQrSrc;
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

$('#btnSave').addEventListener('click', () => (isIOS ? share() : download()));
$('#btnShare').addEventListener('click', share);
$('#btnPrint').addEventListener('click', doPrint);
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
