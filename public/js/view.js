// ───── หน้าดาวน์โหลดภาพสำหรับมือถือ (/view?id=...) ─────
import { hydrateIcons } from './icons.js';
import { $, fmtTime } from './util.js';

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

function show(which) {
  ['stateLoading', 'stateNotFound', 'stateReady'].forEach((s) => {
    $(`#${s}`).hidden = s !== which;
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
  img.onload = () => show('stateReady');
  img.onerror = () => setTimeout(check, 3000);
  img.src = url;
  const bits = [meta.nickname, fmtTime(meta.createdAt)].filter(Boolean);
  $('#caption').textContent = bits.join(' · ');
  $('#inAppNote').hidden = !isInApp;
  $('#iosTips').hidden = !isIOS;
  $('#androidTips').hidden = !isAndroid;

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

$('#btnSave').addEventListener('click', () => (isIOS ? share() : download()));
$('#btnShare').addEventListener('click', share);
$('#btnRetry').addEventListener('click', () => {
  tries = 0;
  show('stateLoading');
  check();
});

loadConfig();
check();
