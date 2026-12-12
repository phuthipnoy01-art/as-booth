// ───── หน้าแกลเลอรีสาธารณะรวมภาพทั้งงาน (/gallery) ─────
import { hydrateIcons } from './icons.js';
import { $, esc, fmtTime, registerServiceWorker } from './util.js';

hydrateIcons();
registerServiceWorker();

const PAGE_SIZE = 100;
const PASS_KEY = 'asbooth.galleryPass';
const ua = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let brand = 'AS-Booth';
let passcode = (() => {
  try {
    return sessionStorage.getItem(PASS_KEY) || '';
  } catch {
    return '';
  }
})();

let allItems = [];
let visibleTotal = 0;
let hasMore = false;
let loadingMore = false;
let sortAsc = false;
let query = '';
let filtered = [];
let lbIndex = -1;
let lbFile = null;
let lbExt = 'jpg';
let lbSeqToken = 0;

function showState(which) {
  ['stateLoading', 'stateDisabled', 'stateLocked', 'stateGallery'].forEach((id) => {
    $(`#${id}`).hidden = id !== which;
  });
}

function applyBranding(cfg = {}) {
  if (cfg.brandName) {
    brand = cfg.brandName;
    $('#brandName').textContent = brand;
    $('#footerBrand').textContent = brand;
  }
  if (cfg.eventName) {
    $('#eventName').textContent = cfg.eventName;
    document.title = `${cfg.eventName} — แกลเลอรีรวมภาพ`;
  }
  $('#subtitle').textContent = cfg.subtitle || '';
}

async function fetchPage({ offset = 0, append = false } = {}) {
  const headers = passcode ? { 'X-Gallery-Pass': passcode } : {};
  const res = await fetch(`/api/gallery?public=1&limit=${PAGE_SIZE}&offset=${offset}`, {
    headers,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (data.config) applyBranding(data.config);

  if (res.status === 403 && data.disabled) {
    showState('stateDisabled');
    return false;
  }
  if ((res.status === 401 || res.status === 429) && data.locked) {
    if (res.status === 401 && passcode) {
      passcode = '';
      try {
        sessionStorage.removeItem(PASS_KEY);
      } catch {
        /* ignore */
      }
    }
    showState('stateLocked');
    const errEl = $('#passError');
    if (data.error && (res.status === 429 || $('#passInput').value)) {
      errEl.textContent = data.error;
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
    setTimeout(() => $('#passInput').focus(), 80);
    return false;
  }
  if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

  if (passcode) {
    try {
      sessionStorage.setItem(PASS_KEY, passcode);
    } catch {
      /* ignore */
    }
  }

  visibleTotal = Number(data.visible) || 0;
  hasMore = !!data.hasMore;
  if (append) {
    const seen = new Set(allItems.map((x) => x.id));
    for (const it of data.items || []) {
      if (!seen.has(it.id)) allItems.push(it);
    }
  } else {
    allItems = data.items || [];
  }
  showState('stateGallery');
  renderGrid();
  return true;
}

function getFilteredItems() {
  const q = query.trim().toLowerCase();
  const base = sortAsc ? [...allItems].reverse() : allItems;
  if (!q) return base;
  const numQ = q.replace(/^#/, '');
  return base.filter((it) => {
    const nick = (it.nickname || '').toLowerCase();
    const time = fmtTime(it.createdAt).toLowerCase();
    const seqStr = String(it.seq);
    return nick.includes(q) || time.includes(q) || seqStr === numQ || `#${seqStr}`.includes(q);
  });
}

function renderGrid() {
  filtered = getFilteredItems();
  const q = query.trim();
  $('#btnClearSearch').hidden = !q;
  $('#btnSort').textContent = sortAsc ? 'เก่าสุดก่อน' : 'ใหม่ล่าสุด';
  $('#countLine').textContent = q
    ? `พบ ${filtered.length.toLocaleString('th-TH')} ภาพ จากที่โหลดแล้ว ${allItems.length.toLocaleString('th-TH')} ภาพ`
    : `ทั้งหมด ${visibleTotal.toLocaleString('th-TH')} ภาพ`;

  const grid = $('#photoGrid');
  const empty = $('#emptyBox');
  if (!filtered.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    $('#emptyText').textContent = q ? `ไม่พบภาพที่ตรงกับ "${q}"` : 'ยังไม่มีภาพในแกลเลอรี — มาร่วมถ่ายรูปที่บูธกันเถอะ!';
  } else {
    empty.hidden = true;
    grid.innerHTML = filtered
      .map(
        (it, idx) => `
      <button type="button" data-idx="${idx}" class="group flex w-full flex-col overflow-hidden rounded-[1.25rem] bg-white p-2 text-left shadow-[0_2px_8px_rgba(15,23,42,0.04),0_12px_28px_-14px_rgba(15,23,42,0.1)] ring-1 ring-black/[0.06] transition duration-200 hover:-translate-y-1.5 hover:shadow-[0_20px_40px_-16px_rgba(15,23,42,0.18)] focus:outline-none focus:ring-2 focus:ring-ink-900">
        <div class="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-ink-100/85 p-1.5">
          <img src="${esc(it.thumb)}" loading="lazy" class="h-full w-full rounded-lg object-contain transition duration-500 group-hover:scale-[1.03]" alt="ภาพ #${it.seq}" />
          <span class="chip absolute left-2 top-2 bg-white/90 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-800 shadow-sm ring-1 ring-black/[0.06] backdrop-blur-sm">#${it.seq}</span>
        </div>
        <div class="flex items-center justify-between gap-2 px-1.5 pb-0.5 pt-2">
          <b class="truncate text-xs font-semibold text-ink-900 sm:text-sm">${esc(it.nickname || `ภาพ #${it.seq}`)}</b>
          <span class="shrink-0 text-[11px] tabular-nums text-ink-400">${esc(fmtTime(it.createdAt))}</span>
        </div>
      </button>`,
      )
      .join('');
  }

  $('#moreWrap').hidden = !hasMore;
}

// ═════════ Lightbox ═════════
function openLightbox(index) {
  if (index < 0 || index >= filtered.length) return;
  lbIndex = index;
  const it = filtered[lbIndex];
  const token = ++lbSeqToken;
  lbFile = null;
  lbExt = 'jpg';

  $('#lightbox').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#lbTitle').textContent = it.nickname ? `#${it.seq} · ${it.nickname}` : `ภาพ #${it.seq}`;
  $('#lbSub').textContent = `${fmtTime(it.createdAt)} · ${lbIndex + 1} / ${filtered.length}`;
  $('#lbViewLink').href = `/view?id=${encodeURIComponent(it.id)}`;
  $('#lbImg').src = it.url;
  $('#lbPrev').hidden = lbIndex <= 0;
  $('#lbNext').hidden = lbIndex >= filtered.length - 1;
  $('#lbShare').hidden = true;

  // โหลดไฟล์ล่วงหน้าสำหรับ Web Share (รองรับทั้ง .jpg และ .webp)
  fetch(it.url)
    .then((r) => r.blob())
    .then((blob) => {
      if (token !== lbSeqToken) return;
      const mime = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      lbExt = mime === 'image/webp' ? 'webp' : 'jpg';
      lbFile = new File([blob], `${brand}-${it.id.slice(-8)}.${lbExt}`, { type: mime });
      if (navigator.canShare?.({ files: [lbFile] })) $('#lbShare').hidden = isIOS;
    })
    .catch(() => {});
}

function closeLightbox() {
  lbIndex = -1;
  lbSeqToken += 1;
  $('#lightbox').hidden = true;
  document.body.style.overflow = '';
}

function downloadCurrent() {
  const it = filtered[lbIndex];
  if (!it) return;
  const a = document.createElement('a');
  a.href = `/api/image/${encodeURIComponent(it.id)}?dl=1`;
  a.download = `${brand}-${it.id.slice(-8)}.${lbExt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function shareCurrent() {
  if (!lbFile || !navigator.canShare?.({ files: [lbFile] })) return downloadCurrent();
  try {
    await navigator.share({ files: [lbFile], title: document.title });
  } catch (err) {
    if (err?.name !== 'AbortError') downloadCurrent();
  }
}

// ═════════ Events ═════════
$('#passForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = $('#passInput').value.trim();
  if (!val) return;
  const btn = $('#btnUnlock');
  btn.disabled = true;
  btn.textContent = 'กำลังตรวจสอบ…';
  passcode = val;
  try {
    await fetchPage({ offset: 0, append: false });
  } catch {
    $('#passError').textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่';
    $('#passError').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'เข้าชมแกลเลอรี';
  }
});

$('#searchInput').addEventListener('input', (e) => {
  query = e.target.value;
  renderGrid();
});

$('#btnClearSearch').addEventListener('click', () => {
  query = '';
  $('#searchInput').value = '';
  renderGrid();
  $('#searchInput').focus();
});

$('#btnSort').addEventListener('click', () => {
  sortAsc = !sortAsc;
  renderGrid();
});

$('#btnRefresh').addEventListener('click', async () => {
  const btn = $('#btnRefresh');
  btn.disabled = true;
  try {
    await fetchPage({ offset: 0, append: false });
  } catch {
    /* ignore */
  } finally {
    btn.disabled = false;
  }
});

$('#btnMore').addEventListener('click', async () => {
  if (loadingMore || !hasMore) return;
  loadingMore = true;
  const btn = $('#btnMore');
  btn.disabled = true;
  btn.textContent = 'กำลังโหลด…';
  try {
    await fetchPage({ offset: allItems.length, append: true });
  } finally {
    loadingMore = false;
    btn.disabled = false;
    btn.textContent = 'โหลดภาพเพิ่มเติม';
  }
});

$('#photoGrid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-idx]');
  if (btn) openLightbox(Number(btn.dataset.idx));
});

$('#lbClose').addEventListener('click', closeLightbox);
$('#lbPrev').addEventListener('click', () => openLightbox(lbIndex - 1));
$('#lbNext').addEventListener('click', () => openLightbox(lbIndex + 1));
$('#lbSave').addEventListener('click', () => (isIOS ? shareCurrent() : downloadCurrent()));
$('#lbShare').addEventListener('click', shareCurrent);

$('#lightbox').addEventListener('click', (e) => {
  if (e.target === $('#lightbox') || e.target === $('#lbStage')) closeLightbox();
});

window.addEventListener('keydown', (e) => {
  if ($('#lightbox').hidden) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft' && lbIndex > 0) openLightbox(lbIndex - 1);
  else if (e.key === 'ArrowRight' && lbIndex < filtered.length - 1) openLightbox(lbIndex + 1);
});

// ปัดซ้าย-ขวาเปลี่ยนภาพใน Lightbox บนมือถือ
let touchStartX = 0;
$('#lbStage').addEventListener(
  'touchstart',
  (e) => {
    touchStartX = e.touches[0]?.clientX || 0;
  },
  { passive: true },
);
$('#lbStage').addEventListener(
  'touchend',
  (e) => {
    const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
    if (Math.abs(dx) < 50) return;
    if (dx > 0 && lbIndex > 0) openLightbox(lbIndex - 1);
    else if (dx < 0 && lbIndex < filtered.length - 1) openLightbox(lbIndex + 1);
  },
  { passive: true },
);

// ═════════ Init ═════════
fetchPage({ offset: 0, append: false }).catch(() => {
  showState('stateGallery');
  $('#photoGrid').innerHTML = '';
  $('#emptyBox').hidden = false;
  $('#emptyText').textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองรีเฟรชใหม่อีกครั้ง';
});
