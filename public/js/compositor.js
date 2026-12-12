// ─────────────────────────────────────────────────────────────
//  ประกอบภาพด้วย HTML5 Canvas (ฝั่ง Client ทั้งหมด)
//  - Center-Crop (object-fit: cover) ไม่ยืด/บีบภาพ
//  - วางกรอบ PNG โปร่งใสทับ + เขียนชื่องาน/วันที่
//  - Photo Strip 2x6 → วางซ้ำ 2 แถบบนกระดาษ 4x6 อัตโนมัติ
// ─────────────────────────────────────────────────────────────
import { CANVAS_H, CANVAS_W, STRIP_W } from './layouts.js';
import { getFrameImage } from './templates.js';
import { fmtDateThai } from './util.js';

const FONT = 'Prompt, "Leelawadee UI", "Noto Sans Thai", Tahoma, sans-serif';

const SUPPORTS_FILTER = (() => {
  try {
    return 'filter' in document.createElement('canvas').getContext('2d');
  } catch {
    return false;
  }
})();

let fontsReady = null;
function ensureFonts() {
  if (!fontsReady) {
    fontsReady = Promise.all(
      ['800 64px Prompt', '700 24px Prompt', '500 32px Prompt'].map((f) => document.fonts?.load(f, 'กขAB').catch(() => null)),
    ).catch(() => null);
  }
  return fontsReady;
}

export function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

const sizeOf = (src) => ({
  w: src.videoWidth || src.naturalWidth || src.width,
  h: src.videoHeight || src.naturalHeight || src.height,
});

/** วาดภาพแบบ object-fit: cover (ตัดส่วนเกินตรงกลาง ไม่ยืดภาพ) */
export function drawCover(ctx, src, x, y, w, h) {
  const { w: sw, h: sh } = sizeOf(src);
  if (!sw || !sh) return;
  const scale = Math.max(w / sw, h / sh);
  const cw = w / scale;
  const ch = h / scale;
  ctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
}

/** วาดภาพลงพื้นที่ (x,y,w,h) พร้อมเอฟเฟกต์ฟิลเตอร์ครบชุด (CSS filter + Soft Glow + Tint + Matte + Vignette) */
export function drawFilteredCover(ctx, src, x, y, w, h, filter) {
  const f = typeof filter === 'string' ? { css: filter } : filter || {};
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  if (SUPPORTS_FILTER && f.css && f.css !== 'none') ctx.filter = f.css;
  drawCover(ctx, src, x, y, w, h);
  ctx.filter = 'none';

  if (SUPPORTS_FILTER && f.glow > 0) {
    const blurPx = Math.max(2, Math.round(Math.min(w, h) * 0.015));
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = f.glow;
    ctx.filter = `blur(${blurPx}px) brightness(1.12) saturate(1.06)`;
    drawCover(ctx, src, x, y, w, h);
    ctx.restore();
  }

  if (f.tint?.color) {
    ctx.save();
    ctx.globalCompositeOperation = f.tint.blend || 'soft-light';
    ctx.fillStyle = f.tint.color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  if (f.matte > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighten';
    const v = Math.round(255 * f.matte);
    ctx.fillStyle = `rgb(${v}, ${Math.round(v * 0.96)}, ${Math.round(v * 1.04)})`;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  if (f.vignette > 0) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const r0 = Math.min(w, h) * 0.36;
    const r1 = Math.hypot(w, h) * 0.56;
    const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    g.addColorStop(0, 'rgba(16, 8, 24, 0)');
    g.addColorStop(1, `rgba(16, 8, 24, ${f.vignette})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }

  ctx.restore();
}

/**
 * ถ่ายภาพจากวิดีโอ: ตัดกลางตามสัดส่วนช่องรูป (aspect = w/h) ที่ความละเอียดเต็มของกล้อง
 * mirror = true → กลับด้านภาพจริง (ตั้งค่าแยกจากพรีวิวได้)
 */
export function captureFromVideo(video, aspect, mirror = false) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  let cw = vw;
  let ch = vh;
  if (aspect && aspect > 0) {
    ch = vw / aspect;
    if (ch > vh) {
      ch = vh;
      cw = vh * aspect;
    }
  }
  const c = newCanvas(cw, ch);
  const ctx = c.getContext('2d');
  if (mirror) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, c.width, c.height);
  return c;
}

/** ความโค้งมุมของช่องรูป: ค่าเฉพาะช่อง (s.r) หรือค่าของทั้งกรอบ (tpl.radius) */
export function slotRadius(tpl, s) {
  const r = Number(s.r ?? tpl.radius ?? 0) || 0;
  return Math.max(0, Math.min(r, s.w / 2, s.h / 2));
}

/** สร้าง path สี่เหลี่ยมมุมโค้ง (ใช้ ctx.roundRect ถ้ามี) */
export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (r <= 0) return ctx.rect(x, y, w, h);
  if (ctx.roundRect) return ctx.roundRect(x, y, w, h, r);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitFont(ctx, text, weight, size, maxWidth) {
  let s = size;
  for (;;) {
    ctx.font = `${weight} ${s}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth || s <= 14) return s;
    s -= 2;
  }
}

function drawTexts(ctx, tpl, { eventName, brandName, date }) {
  const t = tpl.text;
  const cx = tpl.width / 2;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (eventName) {
    fitFont(ctx, eventName, 800, t.titleSize, t.maxWidth);
    ctx.fillStyle = t.color;
    ctx.fillText(eventName, cx, t.titleY);
  }
  ctx.font = `500 ${t.dateSize}px ${FONT}`;
  ctx.fillStyle = t.subColor;
  ctx.fillText(fmtDateThai(date || new Date()), cx, t.dateY);
  if (brandName && t.brandY) {
    ctx.font = `700 ${t.brandSize}px ${FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(t.brandSize * 0.3)}px`;
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = t.color;
    ctx.fillText(brandName.toUpperCase(), cx, t.brandY);
  }
  ctx.restore();
}

/**
 * วาด 1 หน่วย = กรอบเต็มใบ (1200x1800) หรือ 1 แถบ (600x1800) ในพิกัดเทมเพลต
 * opts.scale = 2 → แคนวาสจริงใหญ่ 2 เท่า (2400x3600) ภาพจากกล้อง/กรอบ/ตัวอักษรคมชัดขึ้น
 */
async function renderUnit(tpl, shots, opts) {
  const k = Math.max(0.25, Number(opts.scale) || 1);
  const c = newCanvas(tpl.width * k, tpl.height * k);
  const ctx = c.getContext('2d');
  ctx.scale(k, k); // วาดทุกอย่างด้วยพิกัดเทมเพลตเดิม
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = tpl.bg || '#ffffff';
  ctx.fillRect(0, 0, tpl.width, tpl.height);

  const activeFilter = opts.filter || (opts.filterCss ? { css: opts.filterCss } : null);
  tpl.slots.forEach((s, i) => {
    if (!shots[i]) return;
    const r = slotRadius(tpl, s);
    const deg = Number(s.rot) || 0;
    if (r > 0 || deg) {
      // หมุนทั้งภาพและหน้ากากมุมโค้งรอบจุดศูนย์กลางช่อง (รองรับกรอบโพลารอยด์เอียง)
      ctx.save();
      if (deg) {
        const cx = s.x + s.w / 2;
        const cy = s.y + s.h / 2;
        ctx.translate(cx, cy);
        ctx.rotate((deg * Math.PI) / 180);
        ctx.translate(-cx, -cy);
      }
      if (r > 0) {
        roundRectPath(ctx, s.x, s.y, s.w, s.h, r);
        ctx.clip();
      }
      drawFilteredCover(ctx, shots[i], s.x, s.y, s.w, s.h, activeFilter);
      ctx.restore();
    } else {
      drawFilteredCover(ctx, shots[i], s.x, s.y, s.w, s.h, activeFilter);
    }
  });

  const frame = await getFrameImage(tpl);
  if (frame) ctx.drawImage(frame, 0, 0, tpl.width, tpl.height);
  if (tpl.text && opts.drawText !== false) drawTexts(ctx, tpl, opts);
  return c;
}

/**
 * สร้างภาพเต็มใบ 4x6 เต็มขอบ ไม่มีเส้นตัด
 *   scale 1 = 1200x1800 (300 DPI) · scale 2 = 2400x3600 (600 DPI คมชัดสูง)
 * - Photo Strip: วางแถบ 2x6 ซ้ำ 2 แถบ และแนบแถบเดี่ยวไว้ที่ sheet.strip (600x1800 / 1200x3600) สำหรับไฟล์ดิจิทัล
 * opts: { filterCss, drawText, eventName, brandName, date, scale }
 */
export async function composeSheet(tpl, shots, opts = {}) {
  await ensureFonts();
  const k = Math.max(1, Number(opts.scale) || 1);
  const unit = await renderUnit(tpl, shots, { ...opts, scale: k });
  const sheet = newCanvas(CANVAS_W * k, CANVAS_H * k);
  const ctx = sheet.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (tpl.kind === 'strip') {
    ctx.drawImage(unit, 0, 0, STRIP_W * k, CANVAS_H * k);
    ctx.drawImage(unit, STRIP_W * k, 0, STRIP_W * k, CANVAS_H * k);
    sheet.strip = unit;
  } else {
    ctx.drawImage(unit, 0, 0, CANVAS_W * k, CANVAS_H * k);
  }
  return sheet;
}

/**
 * เพิ่มความคมให้ภาพจากเว็บแคม (Unsharp แบบเบา ๆ ด้วย kernel 3x3)
 * amount 0.15–0.35 กำลังดี — มากเกินไปจะเห็นนอยส์
 */
export function sharpenCanvas(canvas, amount = 0.22) {
  const { width: w, height: h } = canvas;
  if (!w || !h || amount <= 0) return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const src = img.data;
  const out = new Uint8ClampedArray(src); // ขอบภาพคงค่าเดิม
  const a = amount;
  const center = 1 + 4 * a;
  const row = w * 4;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * row + x * 4;
      for (let ch = 0; ch < 3; ch++) {
        const p = i + ch;
        out[p] = src[p] * center - a * (src[p - 4] + src[p + 4] + src[p - row] + src[p + row]);
      }
    }
  }
  img.data.set(out);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * วางแถบ Photo Strip 2x6 เดี่ยวเป็น 2 แถบคู่บนแผ่น 4x6 สำหรับปริ้นต์
 * - stripGapMm > 0: เว้นช่องว่างสีขาวตรงกลาง (เช่น 4 mm) พร้อมรักษาสัดส่วน 1:3 ของแต่ละแถบไม่ให้ภาพบีบ
 * - cutLine: วาดเส้นประบาง ๆ กลางช่องขาวเพื่อใช้เป็นแนวตัดแบ่ง
 */
export function composeStripPrintCanvas(stripSrc, { cutLine = true, stripGapMm = 4 } = {}) {
  const { w: sw, h: sh } = sizeOf(stripSrc);
  const cw = sw * 2;
  const ch = sh;
  const c = newCanvas(cw, ch);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);

  const gapMm = Math.max(0, Math.min(12, Number(stripGapMm ?? 4) || 0));
  // พื้นที่ภาพ 4x6 ที่พิมพ์จริงกว้าง ~93.6 mm (ขอบปลอดภัย 4 mm) → แปลง mm เป็นพิกเซลบนแคนวาส
  const gapPx = Math.round((gapMm / 94) * cw);
  const slotW = (cw - gapPx) / 2;
  const slotH = (slotW * sh) / sw;
  const topY = (ch - slotH) / 2;

  ctx.drawImage(stripSrc, 0, topY, slotW, slotH);
  ctx.drawImage(stripSrc, cw - slotW, topY, slotW, slotH);

  if (cutLine) {
    const k = cw / CANVAS_W; // รองรับภาพความละเอียด 2 เท่า
    ctx.save();
    ctx.strokeStyle = '#b8b8b8';
    ctx.lineWidth = Math.max(1, 2 * k);
    ctx.setLineDash([18 * k, 14 * k]);
    ctx.beginPath();
    ctx.moveTo(cw / 2, 0);
    ctx.lineTo(cw / 2, ch);
    ctx.stroke();
    ctx.restore();
  }
  return c;
}

/** ภาพสำหรับปริ้นต์: เหมือนไฟล์ดิจิทัล + เว้นขอบขาวตรงกลางและเส้นประตัดกลาง (เฉพาะ Photo Strip) */
export function makePrintCanvas(sheet, tpl, { cutLine = true, stripGapMm = 4 } = {}) {
  if (tpl.kind !== 'strip') return sheet;
  const gapMm = Math.max(0, Math.min(12, Number(stripGapMm ?? 4) || 0));
  if (!cutLine && gapMm === 0) return sheet;
  if (sheet.strip) return composeStripPrintCanvas(sheet.strip, { cutLine, stripGapMm: gapMm });
  // fallback กรณีไม่มี sheet.strip → ครอปครึ่งซ้ายมาจัดวางใหม่
  const half = newCanvas(sheet.width / 2, sheet.height);
  half.getContext('2d').drawImage(sheet, 0, 0, half.width, half.height, 0, 0, half.width, half.height);
  return composeStripPrintCanvas(half, { cutLine, stripGapMm: gapMm });
}

export function scaleCanvas(src, width) {
  const { w, h } = sizeOf(src);
  const c = newCanvas(width, (width * h) / w);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** ภาพตัวอย่างสำหรับช่องที่ยังไม่มีรูป */
export function makePlaceholder(w, h, index) {
  const c = newCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, h);
  const hues = [262, 292, 222, 330, 190, 40];
  const hue = hues[index % hues.length];
  g.addColorStop(0, `hsl(${hue} 70% 88%)`);
  g.addColorStop(1, `hsl(${hue + 30} 70% 78%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // ไอคอนคน
  const s = Math.min(w, h);
  ctx.fillStyle = `hsl(${hue} 45% 62% / .75)`;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2 - s * 0.12, s * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2 + s * 0.3, s * 0.27, s * 0.22, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.95)';
  ctx.font = `800 ${Math.round(s * 0.16)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(index + 1), w * 0.12 + s * 0.06, h * 0.1 + s * 0.06);
  return c;
}

/** พรีวิวกรอบจริงแบบเรียลไทม์สำหรับหน้า Shot Picker / Single Retake (วาดไว ~20ms) */
export async function renderReviewPreview(tpl, shots, opts = {}, scale = 0.55) {
  await ensureFonts();
  const filled = tpl.slots.map((s, i) => shots[i] || makePlaceholder(s.w, s.h, i));
  return renderUnit(tpl, filled, { ...opts, scale });
}

/** ภาพตัวอย่างเทมเพลต (ใช้ในการ์ดเลือกกรอบ / หน้า Admin) */
export async function renderTemplatePreview(tpl, opts = {}, width = 360) {
  const shots = tpl.slots.map((s, i) => makePlaceholder(s.w, s.h, i));
  const sheet = await composeSheet(tpl, shots, opts);
  // Photo Strip แสดงเป็นแถบเดี่ยว 2x6 ให้เห็นขนาดจริงที่ได้
  return sheet.strip ? scaleCanvas(sheet.strip, Math.round(width / 2)) : scaleCanvas(sheet, width);
}
