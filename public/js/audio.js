// ───── เสียงบี๊บ / ชัตเตอร์ / เสียงสำเร็จ — สร้างด้วย Web Audio API (ไม่ต้องใช้ไฟล์เสียง) ─────

let ctx = null;
let enabled = true;
let volume = 0.7;
let noise = null;

export function configureAudio({ sound = true, volume: v = 0.7 } = {}) {
  enabled = !!sound;
  volume = Math.min(1, Math.max(0, Number(v) || 0));
}

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/** เรียกครั้งแรกตอนผู้ใช้แตะหน้าจอ เพื่อปลดล็อกเสียง (นโยบาย autoplay ของเบราว์เซอร์) */
export function unlockAudio() {
  const a = ac();
  if (!a) return;
  const src = a.createBufferSource();
  src.buffer = a.createBuffer(1, 1, 22050);
  src.connect(a.destination);
  src.start(0);
}

function tone(freq, dur, delay = 0, type = 'sine', gain = 0.45) {
  const a = ac();
  if (!a || !enabled || volume <= 0) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * volume), t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** เสียงนับถอยหลัง (ตัวสุดท้ายเสียงสูงกว่า) */
export function beep(final = false) {
  tone(final ? 1320 : 880, final ? 0.22 : 0.13, 0, 'sine', 0.5);
}

function noiseBuffer(a) {
  if (noise && noise.sampleRate === a.sampleRate) return noise;
  const len = Math.floor(a.sampleRate * 0.3);
  noise = a.createBuffer(1, len, a.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

/** เสียงชัตเตอร์กล้อง "แชะ-ฉับ" */
export function shutter() {
  const a = ac();
  if (!a || !enabled || volume <= 0) return;
  const t = a.currentTime;
  const buf = noiseBuffer(a);
  const click = (start, dur, freq, gain) => {
    const src = a.createBufferSource();
    src.buffer = buf;
    const bp = a.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 0.9;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t + start);
    g.gain.exponentialRampToValueAtTime(gain * volume, t + start + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
    src.connect(bp).connect(g).connect(a.destination);
    src.start(t + start);
    src.stop(t + start + dur + 0.02);
  };
  click(0, 0.06, 4200, 1.1);
  click(0.075, 0.11, 2200, 0.9);
  tone(140, 0.08, 0, 'triangle', 0.5);
}

/** เสียงสำเร็จ (ภาพเสร็จแล้ว) */
export function chime() {
  [784, 988, 1319].forEach((f, i) => tone(f, 0.28, i * 0.1, 'sine', 0.35));
}

/** เสียงแตะปุ่มเบา ๆ */
export function tap() {
  tone(600, 0.05, 0, 'sine', 0.15);
}
