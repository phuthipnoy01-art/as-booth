// ─────────────────────────────────────────────────────────────
//  Live 3D Photo Globe Engine (/display?mode=globe)
//  - จัดเรียงภาพผู้ร่วมงานจริงบนทรงกลม 3 มิติ (Fibonacci Sphere Lattice)
//  - แกนกลางมีโลโก้ "อศ." 3 มิติแท้หมุนเรืองแสงพร้อมวงแหวนโคจร
//  - เมื่อมีภาพใหม่หรือเปลี่ยนไฮไลต์ ลูกโลกจะหมุนพาภาพนั้นมาอยู่กึ่งกลางด้านหน้าพร้อมกรอบเรืองแสง
// ─────────────────────────────────────────────────────────────
import { drawEmblem3D, getEmblem3DLayers } from './emblem3d.js';

const thumbCache = new Map();

function loadThumb(src, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function getThumb(item) {
  if (thumbCache.has(item.id)) return thumbCache.get(item.id);
  const p = loadThumb(item.thumb || item.url);
  thumbCache.set(item.id, p);
  if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value);
  return p;
}

/** สร้างพิกัดจุดกระจายสม่ำเสมอบนผิวทรงกลม 3 มิติ (Fibonacci Lattice) */
function buildSphereNodes(items) {
  if (!items.length) return [];
  const count = Math.min(40, Math.max(18, items.length));
  const golden = Math.PI * (3 - Math.sqrt(5));
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2; // +1 (บน) → -1 (ล่าง)
    const rAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    const x = Math.cos(theta) * rAtY;
    const z = Math.sin(theta) * rAtY;
    const item = items[i % items.length];
    nodes.push({ x, y: y * 0.86, z, item, index: i });
  }
  return nodes;
}

export class PhotoGlobe3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.nodes = [];
    this.imgMap = new Map();
    this.emblemLayers = null;
    this.sig = '';
    this.renderSeq = 0;
    this.yaw = 0;
    this.pitch = -0.14;
    this.targetYaw = null;
    this.targetPitch = -0.14;
    this.focusId = null;
    this.focusFresh = false;
    this.focusUntil = 0;
    this.running = false;
    this.raf = 0;
    this.lastTime = 0;
    // ดาวแสงพื้นหลัง 3 มิติ
    this.stars = Array.from({ length: 48 }, (_, i) => ({
      a: ((i * 2.39996) % (Math.PI * 2)),
      r: 0.72 + ((i * 37) % 100) / 145,
      y: ((i * 53) % 100) / 50 - 1,
      s: 1.5 + (i % 3) * 1.1,
      hue: i % 3 === 0 ? '#f43f5e' : i % 3 === 1 ? '#8b5cf6' : '#ec4899',
    }));
  }

  resize() {
    const cv = this.canvas;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
  }

  async update(items) {
    this.resize();
    const pool = items.slice(0, 60);
    const sig = pool.map((x) => x.id).join(',');
    if (!this.emblemLayers) {
      getEmblem3DLayers()
        .then((l) => {
          this.emblemLayers = l;
        })
        .catch(() => {});
    }
    if (this.sig === sig && this.nodes.length) return;
    this.sig = sig;
    const seq = ++this.renderSeq;
    this.nodes = buildSphereNodes(pool);

    // โหลดคลื่นแรก 16 ภาพทันที แล้วค่อยเติมที่เหลือแบบไม่บล็อกจอ
    const wave1 = pool.slice(0, 16);
    const res1 = await Promise.all(wave1.map(async (it) => [it.id, await getThumb(it)]));
    if (seq !== this.renderSeq) return;
    for (const [id, im] of res1) if (im) this.imgMap.set(id, im);

    const wave2 = pool.slice(16);
    if (wave2.length) {
      Promise.all(wave2.map(async (it) => [it.id, await getThumb(it)])).then((res2) => {
        if (seq !== this.renderSeq) return;
        for (const [id, im] of res2) if (im) this.imgMap.set(id, im);
      });
    }
  }

  /** หมุนลูกโลกพาการ์ดภาพของ item นี้มาอยู่หน้าสุดอย่างนุ่มนวล */
  focusItem(item, { fresh = false } = {}) {
    if (!item) return;
    this.focusId = item.id;
    this.focusFresh = fresh;
    const node = this.nodes.find((n) => n.item.id === item.id);
    if (!node) return;
    // คำนวณมุม yaw ที่หมุนจุด (x, z) มาอยู่หน้าสุด (+z)
    let desiredYaw = Math.atan2(-node.x, node.z);
    // หาเส้นทางหมุนสั้นสุดจาก yaw ปัจจุบัน
    const TWO_PI = Math.PI * 2;
    let delta = ((desiredYaw - this.yaw + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
    this.targetYaw = this.yaw + delta;
    this.targetPitch = Math.max(-0.42, Math.min(0.42, node.y * 0.42));
    this.focusUntil = performance.now() + (fresh ? 4500 : 2600);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    this.lastTime = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.step(now, dt);
      this.draw(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  step(now, dt) {
    if (this.targetYaw !== null && now < this.focusUntil) {
      this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 3.4);
      this.pitch += (this.targetPitch - this.pitch) * Math.min(1, dt * 3.4);
    } else {
      this.targetYaw = null;
      this.yaw += dt * 0.28; // หมุนลูกโลกต่อเนื่องอย่างนุ่มนวล
      const idlePitch = Math.sin(now * 0.00045) * 0.16;
      this.pitch += (idlePitch - this.pitch) * Math.min(1, dt * 1.4);
    }
  }

  draw(now) {
    const cv = this.canvas;
    const w = cv.width;
    const h = cv.height;
    if (!w || !h) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.375;
    const fov = R * 2.95;

    // 1) แสงสตูดิโอฟุ้งนุ่มกลางลูกโลก
    const bg = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * 1.35);
    bg.addColorStop(0, 'rgba(244, 114, 182, 0.16)');
    bg.addColorStop(0.5, 'rgba(139, 92, 246, 0.09)');
    bg.addColorStop(1, 'rgba(244, 244, 247, 0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 2) วงโคจรเส้นบาง 3 มิติ (สร้างความรู้สึกลูกโลกชัดเจน)
    ctx.save();
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.14)';
    ctx.lineWidth = Math.max(1.2, R * 0.004);
    [-0.38, 0, 0.38].forEach((tilt, idx) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt + Math.sin(now * 0.0004 + idx) * 0.05);
      ctx.beginPath();
      ctx.ellipse(0, 0, R * 1.06, R * (0.28 + idx * 0.06), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();

    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    // โปรเจกต์การ์ดทั้งหมดลงพิกัด 3D
    const projected = this.nodes.map((n) => {
      // หมุนรอบแกน Y
      const x1 = n.x * cosY + n.z * sinY;
      const z1 = -n.x * sinY + n.z * cosY;
      // หมุนรอบแกน X (pitch)
      const y2 = n.y * cosP - z1 * sinP;
      const z2 = n.y * sinP + z1 * cosP;

      const depth = z2 * R;
      const scale = fov / (fov - depth);
      return {
        node: n,
        sx: cx + x1 * R * scale,
        sy: cy + y2 * R * scale,
        z: z2, // -1 (หลังสุด) → +1 (หน้าสุด)
        scale,
      };
    });

    // เรียงจากหลังสุดมาหน้าสุด + แทรกโลโก้ อศ. 3D ตรงกลาง (z = 0)
    projected.sort((a, b) => a.z - b.z);
    let emblemDrawn = false;

    const drawCoreEmblem = () => {
      if (emblemDrawn) return;
      emblemDrawn = true;
      drawEmblem3D(ctx, this.emblemLayers, cx, cy, R * 0.42, {
        rotY: now * 0.0011,
        rotX: 0.14 + Math.sin(now * 0.0007) * 0.08,
        now,
        showRing: true,
        depthRatio: 0.2,
      });
    };

    // 3) เม็ดดาวแสงโคจรเบา ๆ
    for (const st of this.stars) {
      const a = st.a + this.yaw * 0.65;
      const sx = cx + Math.cos(a) * R * st.r * 1.15;
      const sy = cy + st.y * R * 0.95;
      ctx.globalAlpha = 0.25 + (Math.sin(a) + 1) * 0.22;
      ctx.fillStyle = st.hue;
      ctx.beginPath();
      ctx.arc(sx, sy, st.s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 4) วาดแผ่นภาพบนผิวทรงกลม 3 มิติ (ด้านหลัง → แกน อศ. 3D → ด้านหน้า)
    const baseCardW = R * 0.3;
    const baseCardH = baseCardW * 1.44;

    for (const p of projected) {
      if (!emblemDrawn && p.z >= 0) drawCoreEmblem();
      const im = this.imgMap.get(p.node.item.id);
      const isFocused = p.node.item.id === this.focusId && p.z > 0.35;
      const boost = isFocused ? 1.22 : 1;
      const cw = baseCardW * p.scale * boost;
      const ch = baseCardH * p.scale * boost;
      // หันหน้าเล็กน้อยตามความโค้งของทรงกลม
      const alpha = Math.max(0.22, Math.min(1, 0.34 + (p.z + 1) * 0.38));

      ctx.save();
      ctx.globalAlpha = isFocused ? 1 : alpha;
      ctx.translate(p.sx, p.sy);

      const pad = Math.max(2.5, cw * 0.06);
      const rad = Math.max(4, cw * 0.1);

      // เงา + กรอบขาว Gallery Mat
      if (isFocused) {
        ctx.shadowColor = this.focusFresh ? 'rgba(244, 63, 94, 0.62)' : 'rgba(139, 92, 246, 0.55)';
        ctx.shadowBlur = 24;
      } else if (p.z > 0) {
        ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 5;
      }

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(-cw / 2, -ch / 2, cw, ch, rad);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      if (im) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(-cw / 2 + pad, -ch / 2 + pad, cw - pad * 2, ch - pad * 2, rad * 0.65);
        ctx.clip();
        const sw = im.naturalWidth || im.width;
        const sh = im.naturalHeight || im.height;
        const iw = cw - pad * 2;
        const ih = ch - pad * 2;
        const s = Math.max(iw / sw, ih / sh);
        const rw = iw / s;
        const rh = ih / s;
        ctx.drawImage(im, (sw - rw) / 2, (sh - rh) / 2, rw, rh, -iw / 2, -ih / 2, iw, ih);
        ctx.restore();
      } else {
        ctx.fillStyle = '#f1f1f5';
        ctx.fillRect(-cw / 2 + pad, -ch / 2 + pad, cw - pad * 2, ch - pad * 2);
      }

      // เส้นขอบไฮไลต์การ์ดที่กำลังโชว์อยู่
      if (isFocused) {
        ctx.strokeStyle = this.focusFresh ? '#f43f5e' : '#8b5cf6';
        ctx.lineWidth = Math.max(2.5, cw * 0.036);
        ctx.beginPath();
        ctx.roundRect(-cw / 2, -ch / 2, cw, ch, rad);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (!emblemDrawn) drawCoreEmblem();
  }
}
