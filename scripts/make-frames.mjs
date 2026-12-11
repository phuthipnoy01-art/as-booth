// ─────────────────────────────────────────────────────────────
//  สร้างกรอบรูปตัวอย่าง (.png โปร่งใสตรงช่องรูป) จากพิกัดใน public/js/layouts.js
//  ไม่ต้องติดตั้งไลบรารีเพิ่ม — วาดด้วย Signed Distance Field + เข้ารหัส PNG ด้วย zlib ของ Node
//
//  ใช้งาน:  npm run frames            (ค่าเริ่มต้นสร้างที่ 2 เท่า = 600 DPI เพื่อความคมชัด)
//            FRAME_SCALE=1 npm run frames  (ขนาดมาตรฐาน 300 DPI)
//  ผลลัพธ์:  public/frames/frame-4x6-*.png  (2400x3600 @2x / 1200x1800 @1x)
//            public/frames/frame-2x6-*.png  (1200x3600 @2x / 600x1800 @1x)
//  * ชื่องาน/วันที่ ไม่ได้ฝังในไฟล์ — ตู้ถ่ายรูปจะเขียนทับให้อัตโนมัติจากหน้าตั้งค่า
// ─────────────────────────────────────────────────────────────
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_TEMPLATES } from '../public/js/layouts.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCALE = Math.max(1, Number(process.env.FRAME_SCALE) || 2);
const outDir = join(root, 'public', 'frames');
mkdirSync(outDir, { recursive: true });

// ───── utils ─────
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** SDF ของสี่เหลี่ยมมุมมน (ค่าลบ = อยู่ด้านใน) */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * พื้นที่วาดแบบพิกเซล — รับพิกัดเป็น "หน่วยเทมเพลต" (1200x1800) แล้วขยายเป็นพิกเซลจริงด้วย scale
 */
class Raster {
  constructor(w, h, scale = 1) {
    this.s = scale;
    this.w = Math.round(w * scale);
    this.h = Math.round(h * scale);
    this.px = new Float32Array(this.w * this.h * 4);
  }

  /** ระบายสีแบบ source-over ภายในกรอบ bbox (หน่วยเทมเพลต); fn(x,y) => [r,g,b,a] หรือ null */
  paint(x0, y0, x1, y1, fn) {
    const { w, h, px, s } = this;
    x0 = Math.max(0, Math.floor(x0 * s));
    y0 = Math.max(0, Math.floor(y0 * s));
    x1 = Math.min(w, Math.ceil(x1 * s));
    y1 = Math.min(h, Math.ceil(y1 * s));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const c = fn((x + 0.5) / s, (y + 0.5) / s);
        if (!c || c[3] <= 0) continue;
        const i = (y * w + x) * 4;
        const a = c[3];
        const da = px[i + 3];
        const oa = a + da * (1 - a);
        if (oa <= 0) continue;
        px[i] = (c[0] * a + px[i] * da * (1 - a)) / oa;
        px[i + 1] = (c[1] * a + px[i + 1] * da * (1 - a)) / oa;
        px[i + 2] = (c[2] * a + px[i + 2] * da * (1 - a)) / oa;
        px[i + 3] = oa;
      }
    }
  }

  /** เจาะรูโปร่งใส (ลด alpha ตาม coverage) — bbox เป็นหน่วยเทมเพลต */
  cut(x0, y0, x1, y1, coverage) {
    const { w, px, s } = this;
    for (let y = Math.max(0, Math.floor(y0 * s)); y < Math.min(this.h, Math.ceil(y1 * s)); y++) {
      for (let x = Math.max(0, Math.floor(x0 * s)); x < Math.min(w, Math.ceil(x1 * s)); x++) {
        const c = coverage((x + 0.5) / s, (y + 0.5) / s);
        if (c > 0) px[(y * w + x) * 4 + 3] *= 1 - c;
      }
    }
  }

  toPNG() {
    const { w, h, px } = this;
    const stride = w * 4 + 1;
    const raw = Buffer.alloc(stride * h);
    const row = new Uint8Array(w * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w * 4; x++) {
        const v = px[y * w * 4 + x];
        row[x] = x % 4 === 3 ? Math.round(clamp(v) * 255) : Math.round(clamp(v, 0, 255)); // alpha 0..1 → 0..255
      }
      const o = y * stride;
      raw[o] = 1; // PNG filter: Sub
      for (let x = 0; x < w * 4; x++) raw[o + 1 + x] = (row[x] - (x >= 4 ? row[x - 4] : 0)) & 0xff;
    }
    return encodePNG(w, h, deflateSync(raw, { level: 9 }), this.s);
  }
}

// ───── PNG encoder ─────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, idat, scale = 1) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  // pHYs = 300 DPI x scale (11811 px/m ที่ 300 DPI)
  const ppm = Math.round(11811 * scale);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(ppm, 0);
  phys.writeUInt32BE(ppm, 4);
  phys[8] = 1;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('pHYs', phys),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ───── ธีมสี ─────
const THEME = {
  bgA: hex('#fdf2f8'), // pink-50
  bgB: hex('#f3e8ff'), // purple-100
  glowA: hex('#fbcfe8'), // pink-200
  glowB: hex('#e9d5ff'), // purple-200
  shadow: hex('#4a044e'), // fuchsia-950
  white: [255, 255, 255],
  accentA: hex('#ec4899'), // pink-500
  accentB: hex('#9333ea'), // purple-600
  confetti: ['#f472b6', '#e879f9', '#c084fc', '#fb7185', '#f9a8d4', '#a78bfa', '#fbbf24'].map(hex),
};

const HOLE_R = 22; // รัศมีมุมช่องรูป
const RING = 12; // ขอบขาวรอบช่องรูป

function drawFrame(tpl) {
  const { width: W, height: H, slots, text } = tpl;
  const r = new Raster(W, H, SCALE);
  const aa = (d) => clamp(0.5 - d * SCALE); // ขอบเรียบ 1 พิกเซลจริง
  const rand = mulberry32(tpl.id.split('').reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7));

  // 1) พื้นหลังไล่สี + แสงฟุ้ง
  const glows = [
    { x: W * 0.92, y: H * 0.06, rad: W * 0.55, c: THEME.glowA, a: 0.7 },
    { x: W * 0.05, y: H * 0.95, rad: W * 0.6, c: THEME.glowB, a: 0.75 },
    { x: W * 0.5, y: H * 0.5, rad: W * 0.45, c: THEME.glowA, a: 0.25 },
  ];
  r.paint(0, 0, W, H, (x, y) => {
    let c = mix(THEME.bgA, THEME.bgB, clamp((x / W) * 0.35 + (y / H) * 0.65));
    for (const g of glows) {
      const d = Math.hypot(x - g.x, y - g.y) / g.rad;
      if (d < 1) c = mix(c, g.c, g.a * (1 - d) * (1 - d));
    }
    return [c[0], c[1], c[2], 1];
  });

  // 2) เส้นขอบด้านในแบบการ์ด
  const inset = 16;
  r.paint(0, 0, W, H, (x, y) => {
    const d = sdRoundRect(x, y, W / 2, H / 2, W / 2 - inset, H / 2 - inset, 26);
    const cov = clamp((1.6 - Math.abs(d)) * SCALE);
    return cov > 0 ? [255, 255, 255, cov * 0.95] : null;
  });

  // 3) Confetti (หลีกเลี่ยงช่องรูปและพื้นที่ตัวอักษร)
  const avoid = slots.map((s) => ({ x0: s.x - 16, y0: s.y - 16, x1: s.x + s.w + 16, y1: s.y + s.h + 24 }));
  if (text) {
    const tw = (W * (tpl.kind === 'strip' ? 0.74 : 0.6)) / 2;
    avoid.push({ x0: W / 2 - tw, y0: text.titleY - 60, x1: W / 2 + tw, y1: text.brandY + 24 });
  }
  const free = (x, y, pad) => !avoid.some((b) => x > b.x0 - pad && x < b.x1 + pad && y > b.y0 - pad && y < b.y1 + pad) && x > 26 && x < W - 26 && y > 26 && y < H - 26;
  const count = Math.round((W * H) / 2500);
  for (let n = 0; n < count; n++) {
    const x = rand() * W;
    const y = rand() * H;
    const size = 5 + rand() * 10;
    if (!free(x, y, size * 1.3)) continue;
    const color = THEME.confetti[(rand() * THEME.confetti.length) | 0];
    const type = rand();
    const alpha = 0.75 + rand() * 0.25;
    const ang = rand() * Math.PI;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const ext = size * 2.2;
    r.paint(x - ext, y - ext, x + ext, y + ext, (px, py) => {
      let d;
      if (type < 0.4) d = Math.hypot(px - x, py - y) - size * 0.7; // จุดกลม
      else if (type < 0.75) {
        // ริบบิ้นสี่เหลี่ยมหมุน
        const lx = (px - x) * ca + (py - y) * sa;
        const ly = -(px - x) * sa + (py - y) * ca;
        d = sdRoundRect(lx, ly, 0, 0, size * 1.1, size * 0.42, size * 0.3);
      } else d = Math.abs(Math.hypot(px - x, py - y) - size * 0.85) - 1.8; // วงแหวน
      const cov = aa(d);
      return cov > 0 ? [color[0], color[1], color[2], cov * alpha] : null;
    });
  }

  // 4) เงา → ขอบขาว → เจาะช่องรูป (ทำทีละขั้นให้ครบทุกช่องก่อน
  //    ไม่อย่างนั้นเงาของช่องข้าง ๆ จะถูกวาดทับรูที่เจาะไปแล้ว กลายเป็นสีจาง ๆ บนภาพถ่าย)
  const blur = 30;
  for (const s of slots) {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    r.paint(s.x - blur - RING, s.y - blur - RING, s.x + s.w + blur + RING, s.y + s.h + blur + RING + 12, (x, y) => {
      const d = sdRoundRect(x, y - 10, cx, cy, s.w / 2 + RING, s.h / 2 + RING, HOLE_R + RING);
      const t = d <= 0 ? 1 : clamp(1 - d / blur);
      return t > 0 ? [...THEME.shadow, 0.14 * t * t] : null;
    });
  }
  for (const s of slots) {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    r.paint(s.x - RING - 2, s.y - RING - 2, s.x + s.w + RING + 2, s.y + s.h + RING + 2, (x, y) => {
      const cov = aa(sdRoundRect(x, y, cx, cy, s.w / 2 + RING, s.h / 2 + RING, HOLE_R + RING));
      return cov > 0 ? [...THEME.white, cov] : null;
    });
  }
  for (const s of slots) {
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    r.cut(s.x - 2, s.y - 2, s.x + s.w + 2, s.y + s.h + 2, (x, y) =>
      aa(sdRoundRect(x, y, cx, cy, s.w / 2, s.h / 2, HOLE_R)),
    );
  }

  // 5) แถบสีตกแต่งระหว่างชื่องานกับวันที่
  if (text) {
    const bw = tpl.kind === 'strip' ? 46 : 70;
    r.paint(W / 2 - bw - 2, text.accentY - 6, W / 2 + bw + 2, text.accentY + 6, (x, y) => {
      const cov = aa(sdRoundRect(x, y, W / 2, text.accentY, bw, 4, 4));
      if (cov <= 0) return null;
      const c = mix(THEME.accentA, THEME.accentB, clamp((x - (W / 2 - bw)) / (bw * 2)));
      return [c[0], c[1], c[2], cov];
    });
  }

  return r.toPNG();
}

for (const tpl of BUILTIN_TEMPLATES) {
  const file = join(root, 'public', tpl.frame);
  const png = drawFrame(tpl);
  writeFileSync(file, png);
  console.log(`✓ ${tpl.frame}  (${tpl.width * SCALE}x${tpl.height * SCALE} @${SCALE}x, ${(png.length / 1024).toFixed(0)} KB)`);
}
