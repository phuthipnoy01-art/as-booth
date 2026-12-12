// ───── เมนูหลัก (/) — เลือกโหมด: ตู้ถ่ายรูป · จอประชาสัมพันธ์ · ผู้ดูแลระบบ ─────
import { STORE_QUEUE, idb } from './db.js';
import { hydrateIcons, icon } from './icons.js';
import { DEFAULT_SETTINGS, getSettings } from './settings.js';
import { $, $$, esc, fmtTime, registerServiceWorker, toast } from './util.js';

hydrateIcons();
const S = getSettings();

function applyBranding(server = {}) {
  // เครื่องที่ยังไม่เคยตั้งค่า (เช่น มือถือ/เครื่องจอ) ใช้ชื่องานจากเซิร์ฟเวอร์
  const isDefault = S.eventName === DEFAULT_SETTINGS.eventName;
  const brand = (isDefault && server.brandName) || S.brandName;
  const event = (isDefault && server.eventName) || S.eventName;
  $$('[data-text="brandName"]').forEach((el) => (el.textContent = brand));
  $$('[data-text="eventName"]').forEach((el) => (el.textContent = event));
  document.title = `${brand} — เมนูหลัก`;
}

function tickClock() {
  $('#hubClock').textContent = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

function setServer(ok) {
  $('#hubServer').className = `chip ring-1 backdrop-blur ${ok ? 'bg-emerald-50/80 text-emerald-700 ring-emerald-200' : 'bg-rose-50/80 text-rose-700 ring-rose-200'}`;
  $('#hubServer').innerHTML = `<span class="h-2 w-2 rounded-full ${ok ? 'bg-emerald-500 animate-live' : 'bg-rose-500'}"></span> ${ok ? 'เซิร์ฟเวอร์ออนไลน์' : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'}`;
}

async function loadGallery() {
  try {
    const res = await fetch('/api/gallery?limit=16', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    setServer(true);
    applyBranding(data.config);
    $('#hubTotal').textContent = data.total.toLocaleString('th-TH');
    $('#hubStats').innerHTML = `
      <span class="chip bg-pink-50 text-pink-700 ring-1 ring-pink-100">ทั้งหมด <b>${data.total}</b></span>
      <span class="chip bg-purple-50 text-purple-700 ring-1 ring-purple-100">แสดงบนจอ <b>${data.visible}</b></span>`;
    const items = data.items.slice(0, 8);
    $('#hubRecent').innerHTML = items.length
      ? items
          .map(
            (it) => `
        <a href="/view?id=${encodeURIComponent(it.id)}" target="_blank" rel="noopener" class="group relative aspect-[2/3] overflow-hidden rounded-2xl bg-ink-100 shadow-md ring-1 ring-white/80 transition hover:-translate-y-1 hover:shadow-xl hover:shadow-pink-500/20">
          <img src="${esc(it.thumb)}" loading="lazy" class="h-full w-full object-cover transition duration-500 group-hover:scale-105" alt="" />
          <span class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/80 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white">
            <b class="block truncate">${esc(it.nickname || `#${it.seq}`)}</b>${esc(fmtTime(it.createdAt))}
          </span>
        </a>`,
          )
          .join('')
      : `<div class="col-span-full grid place-items-center rounded-2xl border-2 border-dashed border-pink-200 py-10 text-center text-ink-500">
           ${icon('camera', 'w-10 h-10 text-pink-300')}<p class="mt-2">ยังไม่มีภาพในระบบ — เปิดตู้ถ่ายรูปแล้วเริ่มถ่ายได้เลย!</p></div>`;
  } catch (err) {
    console.warn(err);
    setServer(false);
    if ($('#hubTotal').textContent === '–') {
      $('#hubRecent').innerHTML = `<p class="col-span-full rounded-2xl bg-rose-50/80 p-4 text-sm text-rose-700 ring-1 ring-rose-100">ดึงข้อมูลภาพไม่สำเร็จ (${esc(err.message)}) — ตู้ถ่ายรูปยังใช้งานแบบออฟไลน์ได้</p>`;
    }
  }
}

const row = (ic, label, value, tone = 'text-ink-900') => `
  <div class="flex items-center justify-between gap-3 rounded-xl bg-white/70 px-4 py-2.5 ring-1 ring-white/80">
    <span class="flex items-center gap-2.5 text-ink-600">${icon(ic, 'w-4 h-4 text-pink-500')} ${label}</span>
    <span class="text-right font-semibold ${tone}">${value}</span>
  </div>`;

async function loadDevice() {
  let cam = 'ไม่ทราบ';
  let camTone = 'text-ink-500';
  try {
    const p = await navigator.permissions?.query({ name: 'camera' });
    const devices = (await navigator.mediaDevices?.enumerateDevices?.()) || [];
    const n = devices.filter((d) => d.kind === 'videoinput').length;
    if (p?.state === 'granted') [cam, camTone] = [`อนุญาตแล้ว · ${n} ตัว`, 'text-emerald-600'];
    else if (p?.state === 'denied') [cam, camTone] = ['ถูกบล็อก', 'text-rose-600'];
    else [cam, camTone] = [n ? `พบ ${n} ตัว · ยังไม่ได้อนุญาต` : 'ยังไม่ได้อนุญาต', 'text-amber-600'];
  } catch {
    /* ignore */
  }
  let pending = 0;
  try {
    pending = await idb.count(STORE_QUEUE);
  } catch {
    /* ignore */
  }
  $('#hubDevice').innerHTML = [
    row(navigator.onLine ? 'wifi' : 'wifiOff', 'อินเทอร์เน็ต', navigator.onLine ? 'ออนไลน์' : 'ออฟไลน์', navigator.onLine ? 'text-emerald-600' : 'text-amber-600'),
    row('camera', 'กล้อง', cam, camTone),
    row('cloud', 'ภาพรออัปโหลด (เครื่องนี้)', `${pending} ภาพ`, pending ? 'text-amber-600' : 'text-ink-900'),
    row('printer', 'การพิมพ์', `${S.print.paper === 'a4' ? 'A4 (2 รูป)' : S.print.paper === '4x6-a4' ? '4x6 (ไดรเวอร์ A4)' : '4x6 นิ้ว'} · ${S.print.autoPrint ? 'Auto-Print' : 'กดปริ้นต์เอง'}`),
    row('scan', 'QR / อัปโหลดคลาวด์', S.delivery.upload ? 'เปิด' : 'ปิด (ออฟไลน์ล้วน)'),
  ].join('');
}

function renderShortcuts() {
  const chrome = '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"';
  const o = location.origin;
  const list = [
    ['ตู้ถ่ายรูป (ปริ้นต์อัตโนมัติ)', 'camera', `${chrome} --kiosk --kiosk-printing --user-data-dir="C:\\ASBooth\\kiosk-profile" --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 --no-first-run ${o}/booth`],
    ['จอประชาสัมพันธ์ (จอที่ 2)', 'monitor', `${chrome} --kiosk --user-data-dir="C:\\ASBooth\\display-profile" --window-position=1920,0 --no-first-run ${o}/display`],
  ];
  $('#hubShortcuts').innerHTML = list
    .map(
      ([label, ic, cmd], i) => `
      <div>
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <b class="flex items-center gap-2 text-sm">${icon(ic, 'w-4 h-4 text-pink-500')} ${label}</b>
          <button class="btn btn-soft btn-sm h-8" data-copy="${i}">${icon('save', 'w-3.5 h-3.5')} คัดลอก</button>
        </div>
        <code class="block break-all rounded-xl bg-ink-950 px-4 py-3 font-mono text-xs leading-relaxed text-pink-100 shadow-inner">${esc(cmd)}</code>
      </div>`,
    )
    .join('');
  $('#hubShortcuts').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try {
      await navigator.clipboard.writeText(list[Number(b.dataset.copy)][2]);
      toast('คัดลอกแล้ว ✓', 'success');
    } catch {
      toast('คัดลอกไม่สำเร็จ — เลือกข้อความแล้วกด Ctrl+C', 'warn');
    }
  });
}

applyBranding();
tickClock();
setInterval(tickClock, 10_000);
renderShortcuts();
loadDevice();
loadGallery();
setInterval(loadGallery, 30_000);
window.addEventListener('online', loadDevice);
window.addEventListener('offline', loadDevice);
registerServiceWorker();
