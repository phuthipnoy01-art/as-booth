// ───── เมนูหลัก (/) — เลือกโหมด: ตู้ถ่ายรูป · จอประชาสัมพันธ์ · ผู้ดูแลระบบ ─────
import { STORE_QUEUE, idb } from './db.js';
import { Emblem3DWidget } from './emblem3d.js';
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
  $('#hubServer').className = `chip px-3 py-1 text-xs ring-1 ${ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/80' : 'bg-rose-50 text-rose-700 ring-rose-200/80'}`;
  $('#hubServer').innerHTML = `<span class="h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-500 animate-live' : 'bg-rose-500'}"></span> ${ok ? 'ออนไลน์' : 'ออฟไลน์'}`;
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
      <span class="chip bg-ink-100/90 px-3 py-1 text-xs text-ink-700 ring-1 ring-black/[0.05]">ทั้งหมด <b class="tabular-nums text-ink-950">${data.total}</b></span>
      <span class="chip bg-ink-100/90 px-3 py-1 text-xs text-ink-700 ring-1 ring-black/[0.05]">บนจอ <b class="tabular-nums text-ink-950">${data.visible}</b></span>`;
    const items = data.items.slice(0, 8);
    $('#hubRecent').innerHTML = items.length
      ? items
          .map(
            (it) => `
        <a href="/view?id=${encodeURIComponent(it.id)}" target="_blank" rel="noopener" class="group flex flex-col overflow-hidden rounded-2xl bg-white p-1.5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] ring-1 ring-black/[0.06] transition duration-200 hover:-translate-y-1 hover:shadow-[0_14px_28px_-12px_rgba(15,23,42,0.18)]">
          <div class="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-ink-100/80 p-1">
            <img src="${esc(it.thumb)}" loading="lazy" class="h-full w-full rounded-lg object-contain transition duration-500 group-hover:scale-[1.03]" alt="" />
          </div>
          <div class="mt-1.5 flex items-center justify-between gap-1 px-1 pb-0.5 text-[11px]">
            <b class="truncate font-semibold text-ink-800">${esc(it.nickname || `#${it.seq}`)}</b>
            <span class="shrink-0 tabular-nums text-ink-400">${esc(fmtTime(it.createdAt).replace(' น.', ''))}</span>
          </div>
        </a>`,
          )
          .join('')
      : `<div class="col-span-full grid place-items-center rounded-2xl border border-dashed border-ink-200 bg-ink-50/70 py-10 text-center text-sm text-ink-500">
           ${icon('camera', 'w-9 h-9 text-ink-300')}<p class="mt-2">ยังไม่มีภาพในระบบ — เปิดตู้ถ่ายรูปแล้วเริ่มถ่ายได้เลย!</p></div>`;
  } catch (err) {
    console.warn(err);
    setServer(false);
    if ($('#hubTotal').textContent === '–') {
      $('#hubRecent').innerHTML = `<p class="col-span-full rounded-2xl bg-rose-50/80 p-4 text-sm text-rose-700 ring-1 ring-rose-100">ดึงข้อมูลภาพไม่สำเร็จ (${esc(err.message)}) — ตู้ถ่ายรูปยังใช้งานแบบออฟไลน์ได้</p>`;
    }
  }
}

const row = (ic, label, value, tone = 'text-ink-900') => `
  <div class="flex items-center justify-between gap-3 py-3 text-sm">
    <span class="flex items-center gap-2.5 text-ink-500">${icon(ic, 'w-4 h-4 text-ink-400')} ${label}</span>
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
          <b class="flex items-center gap-2 text-xs font-semibold text-ink-700 sm:text-sm">${icon(ic, 'w-4 h-4 text-rose-500')} ${label}</b>
          <button class="btn btn-secondary btn-sm h-7 rounded-full px-3 text-xs" data-copy="${i}">${icon('save', 'w-3.5 h-3.5')} คัดลอก</button>
        </div>
        <code class="block break-all rounded-xl bg-ink-950 px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 ring-1 ring-black/10">${esc(cmd)}</code>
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

let portalBusy = false;

function cleanupMenuPortals() {
  portalBusy = false;
  document.getElementById('boothPortal')?.remove();
  $$('[data-tilt-rig]').forEach((rig) => {
    rig.style.opacity = '';
  });
}

function launchModelPortal(card, href) {
  const img = card.querySelector('[data-portal-img]');
  const rig = card.querySelector('[data-tilt-rig]');
  if (
    portalBusy ||
    !img ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    location.href = href;
    return;
  }
  portalBusy = true;

  const ox = Number(card.dataset.originX || 50);
  const oy = Number(card.dataset.originY || 50);
  const isBooth = card.dataset.portalTone === 'rose';
  const rect = img.getBoundingClientRect();
  const focusX = rect.left + rect.width * (ox / 100);
  const focusY = rect.top + rect.height * (oy / 100);
  const dx = window.innerWidth / 2 - focusX;
  const dy = window.innerHeight / 2 - focusY;

  const portal = document.createElement('div');
  portal.id = 'boothPortal';
  portal.className = 'booth-portal';
  portal.innerHTML = `
    <div class="booth-portal-veil"></div>
    <div class="booth-portal-rig" style="left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;transform-origin:${ox}% ${oy}%;transform:translate3d(0,0,0) scale(1)">
      <div class="booth-portal-doorglow" style="left:${ox}%;top:${oy}%"></div>
      <img src="${esc(img.currentSrc || img.src)}" alt="" />
      ${isBooth ? `<span class="booth-kiosk-flash" style="animation:kiosk-lens-flash 0.55s ease-out 1"></span>` : ''}
    </div>
    <div class="booth-portal-bloom"></div>`;
  document.body.appendChild(portal);

  if (rig) rig.style.opacity = '0';
  const cloneRig = portal.querySelector('.booth-portal-rig');

  try {
    sessionStorage.setItem('asbooth.fromPortal', '1');
  } catch {
    /* ignore */
  }

  // จังหวะที่ 1 (0 → 330ms): ดึงโมเดล 3D ลอยเข้ากลางจออย่างนุ่มนวล
  requestAnimationFrame(() => {
    portal.classList.add('is-stage1');
    cloneRig.style.transition = 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
    cloneRig.style.transform = `translate3d(${(dx * 0.88).toFixed(1)}px, ${(dy * 0.88).toFixed(1)}px, 0) scale(1.52)`;
  });

  // จังหวะที่ 2 (340 → 940ms): ซูมพุ่งนุ่ม ๆ เข้าไปในหน้าจอ/ซุ้มตู้ของโมเดล 3D
  setTimeout(() => {
    portal.classList.add('is-stage2');
    cloneRig.style.transition = 'transform 0.62s cubic-bezier(0.55, 0.05, 0.82, 0.42), opacity 0.25s ease-in 0.4s';
    cloneRig.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(10.2)`;
  }, 340);

  // จังหวะที่ 3 (730 → 970ms): แสงสตูดิโอสว่างคลุมเต็มจอแล้วสลับหน้าไร้รอยต่อ
  setTimeout(() => {
    portal.classList.add('is-bloom');
  }, 730);

  setTimeout(() => {
    location.href = href;
  }, 980);
}

function initAll3DCards() {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  $$('[data-portal-card]').forEach((card) => {
    const rig = card.querySelector('[data-tilt-rig]');
    const shadow = card.querySelector('[data-tilt-shadow]');

    // รองรับทั้งการ์ดที่เป็น <a href="..."> ทั้งใบ และการกดลิงก์ย่อย [data-portal-link] ภายใน์การ์ดจอทีวี
    card.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = card.matches('a[href]') ? card : e.target.closest('a[data-portal-link]');
      if (!link) return;
      e.preventDefault();
      launchModelPortal(card, link.getAttribute('href'));
    });

    if (reduced || !rig) return;

    card.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || portalBusy) return;
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      rig.classList.add('is-tilting');
      rig.style.setProperty('--ry', `${(nx * 13).toFixed(2)}deg`);
      rig.style.setProperty('--rx', `${(-ny * 9).toFixed(2)}deg`);
      rig.style.setProperty('--ty', '-7px');
      rig.style.setProperty('--sc', '1.05');
      if (shadow) shadow.style.setProperty('--sx', `${(-nx * 10).toFixed(1)}px`);
    });

    card.addEventListener('pointerleave', () => {
      rig.classList.remove('is-tilting');
      rig.style.setProperty('--ry', '0deg');
      rig.style.setProperty('--rx', '0deg');
      rig.style.setProperty('--ty', '0px');
      rig.style.setProperty('--sc', '1');
      if (shadow) shadow.style.setProperty('--sx', '0px');
    });
  });
}

function initStudioStageParallax() {
  const stage = $('#studioStage3d');
  if (!stage || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  let targetRx = 0;
  let targetRy = 0;
  let curRx = 0;
  let curRy = 0;
  let raf = 0;

  const tick = () => {
    curRx += (targetRx - curRx) * 0.08;
    curRy += (targetRy - curRy) * 0.08;
    stage.style.setProperty('--stage-rx', `${curRx.toFixed(2)}deg`);
    stage.style.setProperty('--stage-ry', `${curRy.toFixed(2)}deg`);
    if (Math.abs(targetRx - curRx) > 0.02 || Math.abs(targetRy - curRy) > 0.02) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = 0;
    }
  };

  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' || portalBusy) return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = (e.clientY / window.innerHeight) * 2 - 1;
      targetRy = nx * 1.8;
      targetRx = -ny * 1.4;
      if (!raf) raf = requestAnimationFrame(tick);
    },
    { passive: true },
  );
  window.addEventListener('pointerleave', () => {
    targetRx = 0;
    targetRy = 0;
    if (!raf) raf = requestAnimationFrame(tick);
  });
}

window.addEventListener('pageshow', cleanupMenuPortals);
applyBranding();
if ($('#heroEmblem3d')) new Emblem3DWidget($('#heroEmblem3d'), { size: 136 });
initAll3DCards();
initStudioStageParallax();
tickClock();
setInterval(tickClock, 10_000);
renderShortcuts();
loadDevice();
loadGallery();
setInterval(loadGallery, 30_000);
window.addEventListener('online', loadDevice);
window.addEventListener('offline', loadDevice);
registerServiceWorker();
