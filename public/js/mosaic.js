// ─────────────────────────────────────────────────────────────
//  Live Photo Mosaic Engine — รวมภาพทุกคนในงานต่อเป็น "ตราโรงเรียน อศ." ยักษ์
//  - อ่านแผนที่สีจาก /images/school-crest.png (ตาราง 22×22 ภายในวงกลมตราโรงเรียน)
//  - วางภาพผู้ร่วมงานจริงลงทุกช่อง + ผสานโทนสีให้มองไกลเป็นตรา อศ. ชัดเจน มองใกล้เห็นทุกรูป
//  - ไฮไลต์ตำแหน่งช่องบนโมเสกพร้อมซูมภาพ + คิวอาร์โค้ด และส่งออกโปสเตอร์ HD 2400×2750 px ได้
// ─────────────────────────────────────────────────────────────
import { downloadBlob, fileStamp, fmtDateThai } from './util.js';

const CREST_URL = '/images/school-crest.png';
const GRID_N = 22;

let crestImgPromise = null;
let crestCellsPromise = null;
const thumbCache = new Map(); // id -> HTMLImageElement

function loadImg(src, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const timer = setTimeout(() => reject(new Error(`หมดเวลาโหลดภาพ: ${src}`)), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`โหลดภาพไม่สำเร็จ: ${src}`));
    };
    img.src = src;
  });
}

export function getCrestImage() {
  if (!crestImgPromise) crestImgPromise = loadImg(CREST_URL);
  return crestImgPromise;
}

/** วิเคราะห์ตารางสี GRID_N×GRID_N ของตราโรงเรียน (ทำครั้งเดียวแล้วแคชไว้) */
export async function getCrestCells() {
  if (!crestCellsPromise) {
    crestCellsPromise = (async () => {
      const img = await getCrestImage();
      const cv = document.createElement('canvas');
      cv.width = GRID_N;
      cv.height = GRID_N;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, GRID_N, GRID_N);
      const { data } = ctx.getImageData(0, 0, GRID_N, GRID_N);

      const cells = [];
      const half = (GRID_N - 1) / 2;
      for (let row = 0; row < GRID_N; row++) {
        for (let col = 0; col < GRID_N; col++) {
          const i = (row * GRID_N + col) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          const dist = Math.hypot(col - half, row - half) / (GRID_N / 2);
          if (a < 80 || dist > 0.995) continue;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const isEmblem = dist < 0.66 && chroma > 36;
          // แฮชตำแหน่งคงที่เพื่อให้กระจายภาพไม่ซ้ำติดกัน
          const orderHash = ((col * 73856093) ^ (row * 19349663)) >>> 0;
          cells.push({ col, row, r, g, b, a, chroma, isEmblem, dist, orderHash });
        }
      }
      return cells;
    })();
  }
  return crestCellsPromise;
}

function getThumb(item) {
  if (thumbCache.has(item.id)) return thumbCache.get(item.id);
  const p = loadImg(item.thumb || item.url).catch(() => null);
  thumbCache.set(item.id, p);
  if (thumbCache.size > 400) thumbCache.delete(thumbCache.keys().next().value);
  return p;
}

function drawCoverRect(ctx, img, x, y, w, h) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  if (!sw || !sh) return;
  const s = Math.max(w / sw, h / sh);
  const cw = w / s;
  const ch = h / s;
  ctx.drawImage(img, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
}

/** จับคู่ภาพผู้ร่วมงานลงทุกช่องในตรา อศ. (ภาพใหม่สุดจะได้ตำแหน่งเด่นกลางตรา อศ. และไม่ซ้ำช่องติดกัน) */
function assignItemsToCells(cells, items) {
  if (!items.length) return [];
  const assignments = new Array(cells.length);
  const byCoord = new Map();
  // จัดเรียงลำดับช่อง: กลางตรา อศ. ก่อน แล้วค่อยกระจายรอบวง
  const indexed = cells.map((c, idx) => ({ c, idx }));
  indexed.sort((a, b) => {
    if (a.c.isEmblem !== b.c.isEmblem) return a.c.isEmblem ? -1 : 1;
    return a.c.orderHash - b.c.orderHash;
  });

  const n = items.length;
  indexed.forEach(({ c, idx }, k) => {
    let pick = k % n;
    // กันช่องซ้าย/บนซ้ำรูปเดียวกันเมื่อมีมากกว่า 2 รูป
    if (n >= 3) {
      const leftId = byCoord.get(`${c.col - 1},${c.row}`);
      const topId = byCoord.get(`${c.col},${c.row - 1}`);
      for (let tries = 0; tries < Math.min(n, 5); tries++) {
        const cand = items[(pick + tries) % n];
        if (cand.id !== leftId && cand.id !== topId) {
          pick = (pick + tries) % n;
          break;
        }
      }
    }
    const item = items[pick];
    assignments[idx] = { cell: c, item };
    byCoord.set(`${c.col},${c.row}`, item.id);
  });
  return assignments;
}

/** วาดโมเสกตราโรงเรียนทั้งแผ่นลงบน Canvas ขนาด size×size จากแผนที่ภาพที่โหลดแล้ว */
function paintMosaicFromMap(canvas, size, crestImg, cells, items, imgMap, { hd = false } = {}) {
  const validItems = items.filter((it) => imgMap.has(it.id));
  const assignments = assignItemsToCells(cells, validItems);

  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cellSize = size / GRID_N;
  const gap = hd ? Math.max(1.5, cellSize * 0.03) : Math.max(1, cellSize * 0.035);
  const radius = Math.max(2, cellSize * 0.12);

  // 1) พื้นวงกลมตราโรงเรียนนุ่ม ๆ
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.495, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.clip();

  // 2) วาดภาพผู้ร่วมงานจริงลงในแต่ละช่อง + ผสานโทนสีตามตราโรงเรียน
  for (const { cell, item } of assignments) {
    const im = imgMap.get(item.id);
    if (!im) continue;
    const x = cell.col * cellSize + gap / 2;
    const y = cell.row * cellSize + gap / 2;
    const w = cellSize - gap;
    const h = cellSize - gap;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.clip();

    drawCoverRect(ctx, im, x, y, w, h);

    // ผสานโทนสีให้มองไกลเป็นตรา อศ. คมชัด แต่ยังเห็นหน้าคนในแต่ละช่องชัดเจน
    if (cell.chroma > 35) {
      ctx.fillStyle = `rgba(${cell.r}, ${cell.g}, ${cell.b}, ${cell.isEmblem ? 0.42 : 0.34})`;
      ctx.fillRect(x, y, w, h);
    } else {
      // พื้นสีขาวด้านในตรา → ทำให้สว่างนุ่มขึ้นเพื่อให้ตัว อศ. และขอบวงแหวนตัดชัดเจน
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }

  // 3) ซ้อนลายตราโรงเรียนโปร่งแสงทับบาง ๆ ให้ตัวหนังสือ "โรงเรียนอนุสรณ์ศุภมาศ" และ "อศ." อ่านคมกริบ
  if (assignments.length) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.5;
    ctx.drawImage(crestImg, 0, 0, size, size);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.drawImage(crestImg, 0, 0, size, size);
    ctx.restore();
  } else {
    // ระหว่างรอภาพแรกโหลดเสร็จ แสดงตราโรงเรียนจาง ๆ รอไว้ก่อน
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.drawImage(crestImg, 0, 0, size, size);
    ctx.restore();
  }

  ctx.restore(); // end circle clip

  // ขอบวงกลมบางหรู
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.495, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(147, 51, 234, 0.24)';
  ctx.lineWidth = Math.max(2, size * 0.003);
  ctx.stroke();
  ctx.restore();

  return { assignments, cellSize };
}

/** วาดโมเสกตราโรงเรียนทั้งแผ่น (รอโหลดทุกภาพ — ใช้ตอนส่งออกโปสเตอร์ HD) */
async function paintMosaicBase(canvas, size, items, { hd = false } = {}) {
  const [crestImg, cells] = await Promise.all([getCrestImage(), getCrestCells()]);
  const loadedPairs = await Promise.all(
    items.slice(0, 220).map(async (it) => [it.id, await getThumb(it)]),
  );
  const imgMap = new Map(loadedPairs.filter(([, im]) => Boolean(im)));
  return paintMosaicFromMap(canvas, size, crestImg, cells, items, imgMap, { hd });
}

/** ตัวควบคุม Live Photo Mosaic บนหน้า /display */
export class MosaicWall {
  constructor(canvas) {
    this.canvas = canvas;
    this.baseCanvas = document.createElement('canvas');
    this.assignments = [];
    this.cellSize = 0;
    this.size = 0;
    this.sig = '';
    this.renderSeq = 0;
    this.highlight = null; // { cell, item, startedAt, fresh }
    this.raf = 0;
    this.running = false;
  }

  async update(items, targetPx) {
    const size = Math.max(420, Math.min(1040, Math.round(targetPx || 720)));
    const pool = items.slice(0, 180);
    const sig = `${size}|${pool.map((x) => x.id).join(',')}`;
    if (this.sig === sig && this.assignments.length) return this.assignments;
    this.sig = sig;
    this.size = size;
    const seq = ++this.renderSeq;

    const [crestImg, cells] = await Promise.all([getCrestImage(), getCrestCells()]);
    if (seq !== this.renderSeq) return this.assignments;

    const commit = (imgMap) => {
      if (seq !== this.renderSeq) return;
      const { assignments, cellSize } = paintMosaicFromMap(this.baseCanvas, size, crestImg, cells, pool, imgMap);
      this.assignments = assignments;
      this.cellSize = cellSize;
      if (this.canvas.width !== size || this.canvas.height !== size) {
        this.canvas.width = size;
        this.canvas.height = size;
      }
      if (this.highlight?.item) {
        this.focusItem(this.highlight.item, { fresh: this.highlight.fresh, preserveStart: true });
      }
      this.drawFrame(performance.now());
    };

    // วาดโครงตราโรงเรียนทันทีถ้ายังไม่มีฐานเดิม
    if (!this.assignments.length) commit(new Map());

    const imgMap = new Map();
    // คลื่นที่ 1: โหลด 18 ภาพแรกลงเต็มตรา อศ. ทันทีภายในเสี้ยววินาที
    const wave1 = pool.slice(0, 18);
    const res1 = await Promise.all(wave1.map(async (it) => [it.id, await getThumb(it)]));
    if (seq !== this.renderSeq) return this.assignments;
    for (const [id, im] of res1) if (im) imgMap.set(id, im);
    commit(imgMap);

    // คลื่นที่ 2: เติมภาพที่เหลือทั้งหมดลงโมเสกแบบเนียน ๆ ไม่บล็อกหน้าจอ
    const wave2 = pool.slice(18);
    if (wave2.length) {
      Promise.all(wave2.map(async (it) => [it.id, await getThumb(it)])).then((res2) => {
        if (seq !== this.renderSeq) return;
        let added = 0;
        for (const [id, im] of res2) {
          if (im && !imgMap.has(id)) {
            imgMap.set(id, im);
            added++;
          }
        }
        if (added) commit(imgMap);
      });
    }
    return this.assignments;
  }

  /** ชี้ตำแหน่งช่องของภาพนี้บนโมเสกพร้อมแอนิเมชันแสงเรือง */
  focusItem(item, { fresh = false, preserveStart = false } = {}) {
    if (!item) return null;
    if (!this.assignments.length) {
      this.highlight = { cell: null, item, startedAt: performance.now(), fresh };
      return null;
    }
    const matches = this.assignments.filter((a) => a.item.id === item.id);
    if (!matches.length) return null;
    const pick = matches.find((a) => a.cell.isEmblem) || matches[0];
    const startedAt = preserveStart && this.highlight?.item?.id === item.id ? this.highlight.startedAt : performance.now();
    this.highlight = { cell: pick.cell, item, startedAt, fresh };
    return pick;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = (now) => {
      if (!this.running) return;
      this.drawFrame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  drawFrame(now) {
    const { canvas, baseCanvas, size, cellSize } = this;
    if (!size || !baseCanvas.width) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(baseCanvas, 0, 0);

    // คลื่นแสงวิบวับเบา ๆ พาดผ่านตรา อศ.
    const wavePos = ((now % 6500) / 6500) * (size * 1.8) - size * 0.4;
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.495, 0, Math.PI * 2);
    ctx.clip();
    const grad = ctx.createLinearGradient(wavePos - 90, wavePos - 90, wavePos + 90, wavePos + 90);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.restore();

    // กรอบเรืองแสง + คลื่นวงกลมตรงช่องที่กำลังซูมโชว์อยู่
    if (this.highlight?.cell) {
      const { cell, startedAt, fresh } = this.highlight;
      const cx = (cell.col + 0.5) * cellSize;
      const cy = (cell.row + 0.5) * cellSize;
      const t = (now - startedAt) / 1000;
      const pulse = (t % 1.4) / 1.4;

      // วงคลื่นกระจาย
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * (0.65 + pulse * 1.5), 0, Math.PI * 2);
      ctx.strokeStyle = fresh
        ? `rgba(244, 63, 94, ${(1 - pulse) * 0.85})`
        : `rgba(147, 51, 234, ${(1 - pulse) * 0.7})`;
      ctx.lineWidth = Math.max(2, cellSize * 0.11);
      ctx.stroke();

      // กรอบไฮไลต์ตัวช่อง
      const pad = 2;
      ctx.shadowColor = fresh ? 'rgba(244, 63, 94, 0.85)' : 'rgba(147, 51, 234, 0.75)';
      ctx.shadowBlur = 16;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(3, cellSize * 0.12);
      ctx.beginPath();
      ctx.roundRect(cell.col * cellSize - pad, cell.row * cellSize - pad, cellSize + pad * 2, cellSize + pad * 2, 6);
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.strokeStyle = fresh ? '#f43f5e' : '#9333ea';
      ctx.lineWidth = Math.max(2, cellSize * 0.065);
      ctx.stroke();
      ctx.restore();
    }
  }
}

/** ส่งออกโปสเตอร์โมเสกตราโรงเรียนความละเอียดสูง 2400×2760 px (.png) เป็นที่ระลึกของงาน */
export async function exportMosaicPoster(items, { eventName = 'AS-Booth', brandName = 'AS-Booth' } = {}) {
  if (!items?.length) throw new Error('ยังไม่มีภาพสำหรับสร้างโมเสก');
  const PW = 2400;
  const PH = 2760;
  const MOSAIC_SIZE = 2120;

  const mosaicCv = document.createElement('canvas');
  await paintMosaicBase(mosaicCv, MOSAIC_SIZE, items, { hd: true });

  const poster = document.createElement('canvas');
  poster.width = PW;
  poster.height = PH;
  const c = poster.getContext('2d');

  // พื้นหลังสตูดิโอขาวสะอาดพร้อมแสงฟุ้งชมพู-ม่วงอ่อน ๆ
  c.fillStyle = '#fafafc';
  c.fillRect(0, 0, PW, PH);
  const g1 = c.createRadialGradient(240, 220, 40, 240, 220, 1100);
  g1.addColorStop(0, 'rgba(244, 114, 182, 0.14)');
  g1.addColorStop(1, 'rgba(244, 114, 182, 0)');
  c.fillStyle = g1;
  c.fillRect(0, 0, PW, PH);
  const g2 = c.createRadialGradient(PW - 220, 320, 40, PW - 220, 320, 1100);
  g2.addColorStop(0, 'rgba(139, 92, 246, 0.13)');
  g2.addColorStop(1, 'rgba(139, 92, 246, 0)');
  c.fillStyle = g2;
  c.fillRect(0, 0, PW, PH);

  // เงาใต้ตราโมเสก
  c.save();
  c.shadowColor = 'rgba(15, 23, 42, 0.16)';
  c.shadowBlur = 70;
  c.shadowOffsetY = 28;
  c.beginPath();
  c.arc(PW / 2, 160 + MOSAIC_SIZE / 2, MOSAIC_SIZE * 0.495, 0, Math.PI * 2);
  c.fillStyle = '#ffffff';
  c.fill();
  c.restore();

  c.drawImage(mosaicCv, (PW - MOSAIC_SIZE) / 2, 160);

  // ข้อความสรุปด้านล่างโปสเตอร์
  const FONT = 'Prompt, "Leelawadee UI", "Noto Sans Thai", Tahoma, sans-serif';
  c.textAlign = 'center';
  c.fillStyle = '#141418';
  c.font = `800 76px ${FONT}`;
  c.fillText(String(eventName || brandName).slice(0, 42), PW / 2, 2440, PW - 200);

  c.fillStyle = '#e11d48';
  c.font = `700 44px ${FONT}`;
  c.fillText(`PHOTO MOSAIC · รวมภาพความทรงจำทั้งหมด ${items.length.toLocaleString('th-TH')} ภาพ`, PW / 2, 2530, PW - 200);

  c.fillStyle = '#71717c';
  c.font = `500 34px ${FONT}`;
  c.fillText(`${brandName} · ${fmtDateThai(new Date())}`, PW / 2, 2615);

  const blob = await new Promise((resolve) => poster.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('สร้างไฟล์ PNG ไม่สำเร็จ');
  downloadBlob(blob, `AS-Booth-Mosaic_${fileStamp()}.png`);
}
