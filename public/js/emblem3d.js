// ─────────────────────────────────────────────────────────────
//  True 3D Extruded "อศ." Emblem Engine (Zero-dependency Canvas 3D)
//  - แยกตัวอักษร "อศ." จากตราโรงเรียน (/images/school-crest.png) ที่รัศมี 72% อย่างแม่นยำ
//  - เรนเดอร์ความหนา 3 มิติแบบ Multi-Slice Extrusion + แสงสะท้อนขอบอะคริลิก + วงแหวน 3D โคจรรอบตัว
//  - ใช้ได้ทั้งเป็นโลโก้ 3D หมุนโต้ตอบบนหน้าแรก (/) และเป็นแกนกลาง 3D Photo Globe บน /display
// ─────────────────────────────────────────────────────────────

const CREST_URL = '/images/school-crest.png';
const TEX_SIZE = 256;

let layersPromise = null;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`โหลดตราโรงเรียนไม่สำเร็จ: ${src}`));
    img.src = src;
  });
}

/** เตรียมเลเยอร์พื้นผิวด้านหน้า + ด้านข้างหนา 3D ของโลโก้ อศ. (ทำครั้งเดียวแล้วแคช) */
export function getEmblem3DLayers() {
  if (!layersPromise) {
    layersPromise = (async () => {
      const img = await loadImage(CREST_URL);
      const srcCv = document.createElement('canvas');
      srcCv.width = TEX_SIZE;
      srcCv.height = TEX_SIZE;
      const sctx = srcCv.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
      const imgData = sctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
      const d = imgData.data;

      const frontData = new ImageData(TEX_SIZE, TEX_SIZE);
      const sideData = new ImageData(TEX_SIZE, TEX_SIZE);
      const rimData = new ImageData(TEX_SIZE, TEX_SIZE);
      const fd = frontData.data;
      const sd = sideData.data;
      const rd = rimData.data;

      const cx = TEX_SIZE / 2;
      const cy = TEX_SIZE / 2;
      const maxR = TEX_SIZE * 0.358; // 71.6% ของรัศมี = ตัดขอบวงแหวนตัวหนังสือออก 100% เหลือเฉพาะ "อศ."

      for (let y = 0; y < TEX_SIZE; y++) {
        for (let x = 0; x < TEX_SIZE; x++) {
          const i = (y * TEX_SIZE + x) * 4;
          const dist = Math.hypot(x - cx, y - cy);
          if (dist > maxR) continue;
          const r = d[i];
          const g = d[i + 1];
          const b = d[i + 2];
          const a = d[i + 3];
          if (a < 40) continue;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (chroma < 32 && luma > 185) continue; // ตัดพื้นสีขาวด้านในออกให้โปร่งใส

          // ด้านหน้า: สีม่วง-ชมพูสดใสคมชัด
          const alpha = chroma < 48 ? Math.round((chroma / 48) * a) : a;
          fd[i] = Math.min(255, Math.round(r * 1.06));
          fd[i + 1] = Math.round(g * 0.9);
          fd[i + 2] = Math.min(255, Math.round(b * 1.08));
          fd[i + 3] = alpha;

          // ด้านข้างความหนา 3D: โทนอะคริลิกเข้มมีมิติ (ม่วงเข้มสำหรับ อ / ชมพูเข้มสำหรับ ศ)
          sd[i] = Math.round(r * 0.58);
          sd[i + 1] = Math.round(g * 0.32);
          sd[i + 2] = Math.round(b * 0.66);
          sd[i + 3] = alpha;

          // ไฮไลต์ขอบสะท้อนแสง (สีชมพู-ขาวประกาย)
          rd[i] = Math.min(255, Math.round(r * 0.72 + 95));
          rd[i + 1] = Math.min(255, Math.round(g * 0.55 + 85));
          rd[i + 2] = Math.min(255, Math.round(b * 0.75 + 100));
          rd[i + 3] = alpha;
        }
      }

      // ครอปให้พอดีตัวอักษร อศ. เพื่อขยายเต็มพื้นที่ 3D อย่างสวยงาม
      const makeLayer = (dataObj) => {
        const tmp = document.createElement('canvas');
        tmp.width = TEX_SIZE;
        tmp.height = TEX_SIZE;
        tmp.getContext('2d').putImageData(dataObj, 0, 0);
        const out = document.createElement('canvas');
        out.width = TEX_SIZE;
        out.height = TEX_SIZE;
        // ซูมช่วงกลาง (0.14..0.86) ออกมาเต็มแคนวาส
        const crop = TEX_SIZE * 0.72;
        const off = (TEX_SIZE - crop) / 2;
        out.getContext('2d').drawImage(tmp, off, off, crop, crop, 10, 10, TEX_SIZE - 20, TEX_SIZE - 20);
        return out;
      };

      return {
        front: makeLayer(frontData),
        side: makeLayer(sideData),
        rim: makeLayer(rimData),
      };
    })();
  }
  return layersPromise;
}

/** วาดวงแหวน 3D เอียงโคจรรอบโลโก้ อศ. (แยกครึ่งหลัง/ครึ่งหน้าเพื่อให้บังกันจริงตามมิติ 3D) */
function drawOrbitalRingHalf(ctx, cx, cy, rx, ry, tilt, startAngle, endAngle, strokeStyle, lineWidth) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, startAngle, endAngle);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/**
 * วาดโลโก้ อศ. 3D หนาจริง (Extruded Acrylic Emblem) ลงบน Canvas ใดก็ได้
 * ใช้ได้ทั้งหน้าแรก (/) และใจกลาง 3D Photo Globe (/display)
 */
export function drawEmblem3D(
  ctx,
  layers,
  cx,
  cy,
  radius,
  { rotY = 0, rotX = 0.16, now = 0, showRing = true, depthRatio = 0.17, glow = true } = {},
) {
  if (!layers) return;
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);

  const size = radius * 1.72;
  const depthPx = radius * depthRatio;
  const slices = 18;

  // 1) แสงออร่าหลังโลโก้ 3D
  if (glow) {
    const g = ctx.createRadialGradient(cx, cy, radius * 0.1, cx, cy, radius * 1.15);
    g.addColorStop(0, 'rgba(236, 72, 153, 0.22)');
    g.addColorStop(0.55, 'rgba(139, 92, 246, 0.14)');
    g.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2) ครึ่งหลังของวงแหวน 3D โคจรรอบโลโก้
  const ringTilt = -0.34 + Math.sin(now * 0.0009) * 0.06;
  const ringRx = radius * 1.05;
  const ringRy = radius * 0.34;
  if (showRing) {
    drawOrbitalRingHalf(ctx, cx, cy, ringRx, ringRy, ringTilt, Math.PI, Math.PI * 2, 'rgba(139, 92, 246, 0.34)', Math.max(1.8, radius * 0.032));
  }

  // 3) เรียงลำดับชั้นความหนาจากหลังมาหน้า (Painter's Algorithm ตามทิศการหมุน rotY)
  const facingFront = cosY >= 0;
  const scaleX = Math.max(0.04, Math.abs(cosY));
  const scaleY = Math.max(0.65, Math.abs(cosX));
  const skewY = sinY * sinX * 0.26;
  const dir = facingFront ? 1 : -1;

  for (let s = 0; s <= slices; s++) {
    // t จาก -0.5 (ด้านหลัง) → +0.5 (ด้านหน้า) ตามมุมมองผู้ดู
    const t = -0.5 + s / slices;
    const localZ = t * depthPx * dir;
    const dx = localZ * sinY;
    const dy = -localZ * sinX * 0.65;
    const isOuterFace = s === slices;
    const isEdgeRim = s === slices - 1 || s === 1;
    const persp = 1 + t * 0.045;

    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    ctx.transform(scaleX * persp, skewY * persp, 0, scaleY * persp, 0, 0);
    if (!facingFront) ctx.scale(-1, 1);

    if (isOuterFace) {
      ctx.shadowColor = 'rgba(147, 51, 234, 0.22)';
      ctx.shadowBlur = radius * 0.14;
      ctx.drawImage(layers.front, -size / 2, -size / 2, size, size);
      // แสงสะท้อนเงาอะคริลิกพาดผ่านผิวหน้าตามมุมเอียง
      ctx.globalCompositeOperation = 'source-atop';
      const sheenX = -size * 0.6 + ((Math.sin(rotY * 1.5) + 1) * 0.5) * size * 1.2;
      const sg = ctx.createLinearGradient(sheenX - size * 0.28, -size / 2, sheenX + size * 0.28, size / 2);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,0.42)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(-size / 2, -size / 2, size, size);
    } else if (isEdgeRim) {
      ctx.drawImage(layers.rim, -size / 2, -size / 2, size, size);
    } else {
      // เงาไล่ระดับตามความลึกของความหนาอะคริลิก 3D
      ctx.globalAlpha = 0.72 + (s / slices) * 0.24;
      ctx.drawImage(layers.side, -size / 2, -size / 2, size, size);
    }
    ctx.restore();
  }

  // 4) ครึ่งหน้าของวงแหวน 3D + ดาวแสงโคจรรอบตัวอักษร อศ.
  if (showRing) {
    const grad = ctx.createLinearGradient(cx - ringRx, cy, cx + ringRx, cy);
    grad.addColorStop(0, 'rgba(244, 63, 94, 0.85)');
    grad.addColorStop(0.5, 'rgba(236, 72, 153, 0.95)');
    grad.addColorStop(1, 'rgba(139, 92, 246, 0.85)');
    drawOrbitalRingHalf(ctx, cx, cy, ringRx, ringRy, ringTilt, 0, Math.PI, grad, Math.max(2.2, radius * 0.04));

    // เม็ดแสงโคจรตามวงแหวน
    const orbitA = (now * 0.0018) % (Math.PI * 2);
    const ox = Math.cos(orbitA) * ringRx;
    const oy = Math.sin(orbitA) * ringRy;
    const cosT = Math.cos(ringTilt);
    const sinT = Math.sin(ringTilt);
    const px = cx + ox * cosT - oy * sinT;
    const py = cy + ox * sinT + oy * cosT;
    if (Math.sin(orbitA) >= -0.15) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2.5, radius * 0.052), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

/** วิดเจ็ตโลโก้ อศ. 3D หมุนโต้ตอบได้ (ลากหมุนได้ 360° + เอียงรับเมาส์) สำหรับหน้าแรก / */
export class Emblem3DWidget {
  constructor(canvas, { size = 148 } = {}) {
    this.canvas = canvas;
    this.cssSize = size;
    this.layers = null;
    this.rotY = -0.22;
    this.rotX = 0.14;
    this.velY = 0.011;
    this.targetRotX = 0.14;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.raf = 0;
    this.destroyed = false;
    this.init();
  }

  async init() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssSize * dpr);
    this.canvas.height = Math.round(this.cssSize * dpr);
    this.canvas.style.width = `${this.cssSize}px`;
    this.canvas.style.height = `${this.cssSize}px`;
    this.dpr = dpr;

    this.bindInput();
    try {
      this.layers = await getEmblem3DLayers();
    } catch {
      return;
    }
    if (this.destroyed) return;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      this.draw(0);
      return;
    }

    const loop = (now) => {
      if (this.destroyed) return;
      if (!this.dragging) {
        this.rotY += this.velY;
        // ผ่อนความเร็วกลับสู่การหมุนช้า ๆ อย่างนุ่มนวลหลังผู้ใช้ปัดหมุน
        this.velY += (0.012 - this.velY) * 0.03;
        this.rotX += (this.targetRotX - this.rotX) * 0.08;
      }
      this.draw(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  bindInput() {
    const cv = this.canvas;
    cv.style.cursor = 'grab';
    cv.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      cv.style.cursor = 'grabbing';
      cv.setPointerCapture?.(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.rotY += dx * 0.022;
        this.velY = Math.max(-0.22, Math.min(0.22, dx * 0.014));
        this.rotX = Math.max(-0.55, Math.min(0.55, this.rotX - dy * 0.012));
        return;
      }
      const r = cv.getBoundingClientRect();
      const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      this.targetRotX = -ny * 0.35;
    });
    const endDrag = () => {
      this.dragging = false;
      cv.style.cursor = 'grab';
    };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', endDrag);
    cv.addEventListener('pointerleave', () => {
      if (!this.dragging) this.targetRotX = 0.14;
    });
  }

  draw(now) {
    const ctx = this.canvas.getContext('2d');
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    drawEmblem3D(ctx, this.layers, w / 2, h / 2, Math.min(w, h) * 0.42, {
      rotY: this.rotY,
      rotX: this.rotX,
      now,
      showRing: true,
      depthRatio: 0.2,
    });
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
  }
}
