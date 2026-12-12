// ─────────────────────────────────────────────────────────────
//  หน้าพิมพ์สำหรับเครื่องปริ้นต์ไม่ไร้ขอบ (Epson L3250 Safe-Margin Print)
//
//  - @page { size: 4in 6in; margin: 0 }  (หรือ A4 วาง 2 รูป 4x6 พร้อมเส้นตัด)
//  - วางภาพกึ่งกลางในพื้นที่ปลอดภัย (Safe Margin เริ่มต้น 4 mm) → ขอบขาวสมมาตร
//  - object-fit: contain + box-sizing: border-box + overflow: hidden + page-break-after: avoid
//  - ใช้กับ Chrome  --kiosk-printing  เพื่อปริ้นต์อัตโนมัติไม่ต้องกดยืนยัน
// ─────────────────────────────────────────────────────────────

const CARD = { w: 101.6, h: 152.4 }; // 4x6 นิ้ว (mm)
const PAPER = {
  '4x6': { w: 101.6, h: 152.4, size: '4in 6in' },
  '4x6-a4': { w: 210, h: 297, size: 'A4 portrait' },
  a4: { w: 210, h: 297, size: 'A4 portrait' },
};
// ลดความสูงหน้าลงเล็กน้อย กัน Chrome ปัดเศษแล้วดันเนื้อหาไปหน้า 2 (ภาพเลื่อนเพียง 0.25 mm)
const SAFETY_MM = 0.5;

let busy = false;

function ensureRoot() {
  let root = document.getElementById('printRoot');
  if (!root) {
    root = document.createElement('div');
    root.id = 'printRoot';
    document.body.appendChild(root);
  }
  return root;
}

function setPageSize(paper) {
  let style = document.getElementById('asb-page-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'asb-page-style';
    document.head.appendChild(style);
  }
  style.textContent = `@page { size: ${PAPER[paper].size}; margin: 0; }`;
}

function normalize(opts = {}) {
  const num = (v, d, min, max) => Math.min(max, Math.max(min, Number.isFinite(+v) ? +v : d));
  const paper = opts.paper === 'a4' || opts.paper === '4x6-a4' ? opts.paper : '4x6';
  return {
    paper,
    marginMm: num(opts.marginMm, 4, 0, 10),
    scale: num(opts.scale, 100, 85, 100),
    offsetXmm: num(opts.offsetXmm, 0, -15, 15),
    offsetYmm: num(opts.offsetYmm, 0, -15, 15),
    copies: Math.round(num(opts.copies, 1, 1, 2)),
  };
}

/** ตำแหน่งช่องการ์ด 4x6 บนกระดาษ (หน่วย mm) */
function cellRects(paper) {
  if (paper === 'a4') {
    const x0 = (PAPER.a4.w - CARD.w * 2) / 2;
    const y0 = 12;
    return [
      { x: x0, y: y0, w: CARD.w, h: CARD.h, guide: true },
      { x: x0 + CARD.w, y: y0, w: CARD.w, h: CARD.h, guide: true },
    ];
  }
  if (paper === '4x6-a4') {
    // ไดรเวอร์ยังตั้งเป็น A4 แนวตั้ง แต่ใส่กระดาษ 4x6 ป้อนกึ่งกลางด้านบน (แก้ปัญหา Chrome จัดหน้า 4x6 กลางแผ่น A4 แล้วตกครึ่งล่าง)
    const x0 = (PAPER['4x6-a4'].w - CARD.w) / 2;
    return [{ x: x0, y: 0, w: CARD.w, h: CARD.h, guide: false }];
  }
  return [{ x: 0, y: 0, w: CARD.w, h: CARD.h - SAFETY_MM, guide: false }];
}

/** ขนาดกรอบภาพจริงหลัง contain (ภาพสัดส่วน 2:3) — ใช้กับ Test Print */
export function imageBoxMm(cell, o) {
  const areaW = cell.w - o.marginMm * 2;
  const areaH = cell.h - o.marginMm * 2;
  const w = Math.min(areaW, (areaH * 2) / 3) * (o.scale / 100);
  return { w, h: w * 1.5 };
}

function buildSheet(o, fillCell, hasNext) {
  const p = PAPER[o.paper];
  const sheet = document.createElement('div');
  sheet.className = `print-sheet${hasNext ? ' has-next' : ''}`;
  sheet.style.width = `${p.w}mm`;
  sheet.style.height = `${p.h - SAFETY_MM}mm`;

  for (const r of cellRects(o.paper)) {
    const cell = document.createElement('div');
    cell.className = `print-cell${r.guide ? ' cut-guide' : ''}`;
    Object.assign(cell.style, {
      left: `${r.x}mm`,
      top: `${r.y}mm`,
      width: `${r.w}mm`,
      height: `${r.h}mm`,
      padding: `${o.marginMm}mm`,
    });
    const inner = document.createElement('div');
    inner.className = 'print-inner';
    inner.style.transform = `translate(${o.offsetXmm}mm, ${o.offsetYmm}mm)`;
    fillCell(inner, r);
    cell.appendChild(inner);
    sheet.appendChild(cell);
  }
  return sheet;
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(r, ms))]);

async function runPrint(root) {
  const imgs = [...root.querySelectorAll('img')];
  // 1) รอให้ภาพโหลดเสร็จ (blob: มักเสร็จทันที)
  await withTimeout(
    Promise.all(
      imgs.map((img) =>
        img.complete && img.naturalWidth
          ? null
          : new Promise((r) => {
              img.addEventListener('load', r, { once: true });
              img.addEventListener('error', r, { once: true });
            }),
      ),
    ),
    8000,
  );
  // 2) ขอให้ถอดรหัสภาพล่วงหน้า แต่ไม่รอเกิน 1.5 วินาที
  //    (img.decode() อาจไม่ตอบกลับเลยกับภาพใหญ่ที่อยู่ใน display:none — ห้ามให้การปริ้นต์ค้าง)
  await withTimeout(Promise.all(imgs.map((img) => img.decode?.().catch(() => {}))), 1500);
  // ให้เบราว์เซอร์ layout ก่อนเรียก print (มี setTimeout สำรอง เผื่อหน้าอยู่เบื้องหลังจน rAF หยุดทำงาน)
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, 200);
  });
  // ล้าง document.title ชั่วคราวตอนปริ้นต์ กันข้อความชื่อหน้าหลุดติดหัวกระดาษแม้ลืมปิด Headers & Footers ใน Chrome
  const prevTitle = document.title;
  document.title = '';
  const restoreTitle = () => {
    if (document.title === '') document.title = prevTitle;
  };
  window.addEventListener('afterprint', restoreTitle, { once: true });
  try {
    window.print(); // ใน --kiosk-printing จะส่งงานพิมพ์ทันทีโดยไม่แสดงหน้าต่าง
  } finally {
    setTimeout(restoreTitle, 1500);
  }
}

function cleanupLater(root) {
  const clear = () => {
    root.innerHTML = '';
  };
  window.addEventListener('afterprint', clear, { once: true });
  setTimeout(clear, 3000);
}

/**
 * ปริ้นต์ภาพ
 * @param {string} src  URL ของภาพ (blob:/data:/http)
 * @param {object} options { paper, marginMm, scale, offsetXmm, offsetYmm, copies }
 *  - 4x6: copies = จำนวนแผ่น (1–2)
 *  - A4 : 1 แผ่นมี 2 รูป, copies = จำนวนแผ่น A4
 */
export async function printImage(src, options) {
  if (busy) return false;
  busy = true;
  try {
    const o = normalize(options);
    const root = ensureRoot();
    root.innerHTML = '';
    setPageSize(o.paper);
    for (let i = 0; i < o.copies; i++) {
      root.appendChild(
        buildSheet(
          o,
          (inner) => {
            const img = document.createElement('img');
            img.className = 'print-img';
            img.alt = '';
            img.src = src;
            img.style.width = `${o.scale}%`;
            img.style.height = `${o.scale}%`;
            inner.appendChild(img);
          },
          i < o.copies - 1,
        ),
      );
    }
    await runPrint(root);
    cleanupLater(root);
    return true;
  } finally {
    busy = false;
  }
}

/** Test Print: พิมพ์เฉพาะเส้นบางสีดำตรงตำแหน่งขอบภาพจริง (ประหยัดหมึก) */
export async function printTestBorder(options) {
  if (busy) return false;
  busy = true;
  try {
    const o = normalize({ ...options, copies: 1 });
    const root = ensureRoot();
    root.innerHTML = '';
    setPageSize(o.paper);
    root.appendChild(
      buildSheet(
        o,
        (inner, cell) => {
          const box = imageBoxMm(cell, o);
          const div = document.createElement('div');
          div.className = 'print-test-box';
          div.style.width = `${box.w}mm`;
          div.style.height = `${box.h}mm`;
          const label = document.createElement('div');
          label.className = 'print-test-label';
          label.textContent = `AS-Booth Test · ${o.paper.toUpperCase()} · Margin ${o.marginMm}mm · Scale ${o.scale}% · Offset X ${o.offsetXmm} / Y ${o.offsetYmm} mm`;
          div.appendChild(label);
          inner.appendChild(div);
        },
        false,
      ),
    );
    await runPrint(root);
    cleanupLater(root);
    return true;
  } finally {
    busy = false;
  }
}
