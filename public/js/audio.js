// ───── เสียงบี๊บ / ชัตเตอร์ / เสียงพากย์ภาษาไทย / เสียงสุ่มรางวัล (Web Audio + Web Speech API) ─────

let ctx = null;
let enabled = true;
let volume = 0.7;
let voiceEnabled = true;
let voiceStyle = 'fun';
let noise = null;
let cachedThaiVoice = null;

const THAI_NUMS = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า', 'สิบ'];

const VOICE_SCRIPTS = {
  fun: {
    first: 'เตรียมตัวนะ มองกล้องเลย!',
    next: ['เปลี่ยนท่าเลย!', 'โพสท่าต่อไป!', 'เอาให้ปังเลยนะ!', 'อีกช็อตจ้า!'],
    smile: ['ยิ้มกว้าง ๆ!', 'ยิ้มเลย!', 'แชะ!'],
    done: 'เสร็จแล้ว รูปสวยมาก!',
  },
  polite: {
    first: 'เตรียมตัวครับ มองที่กล้องได้เลย',
    next: ['เปลี่ยนท่าได้เลยครับ', 'เตรียมท่าถัดไปครับ', 'ภาพต่อไปครับ'],
    smile: ['ยิ้มครับ', 'พร้อมแล้ว ยิ้มครับ'],
    done: 'ถ่ายเสร็จเรียบร้อยครับ',
  },
  short: {
    first: 'เตรียมตัว',
    next: ['เปลี่ยนท่า'],
    smile: ['ยิ้ม!'],
    done: '',
  },
};

export function configureAudio({ sound = true, volume: v = 0.7, voice = true, voiceStyle: vs = 'fun' } = {}) {
  enabled = !!sound;
  volume = Math.min(1, Math.max(0, Number(v) || 0));
  voiceEnabled = voice !== false;
  voiceStyle = VOICE_SCRIPTS[vs] ? vs : 'fun';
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

function pickThaiVoice() {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return cachedThaiVoice;
  const thai = voices.filter((v) => /^th\b/i.test(v.lang));
  if (!thai.length) return null;
  // เลือกเสียงธรรมชาติก่อน (Google / Microsoft Premwadee / Niwat / Natural)
  cachedThaiVoice =
    thai.find((v) => /google|natural|premwadee|achara|kanya/i.test(v.name)) ||
    thai.find((v) => v.localService) ||
    thai[0];
  return cachedThaiVoice;
}

if (typeof speechSynthesis !== 'undefined' && 'onvoiceschanged' in speechSynthesis) {
  speechSynthesis.onvoiceschanged = () => {
    cachedThaiVoice = null;
    pickThaiVoice();
  };
}

/** เรียกครั้งแรกตอนผู้ใช้แตะหน้าจอ เพื่อปลดล็อกเสียง (นโยบาย autoplay ของเบราว์เซอร์) */
export function unlockAudio() {
  const a = ac();
  if (a) {
    const src = a.createBufferSource();
    src.buffer = a.createBuffer(1, 1, 22050);
    src.connect(a.destination);
    src.start(0);
  }
  pickThaiVoice();
}

/** พูดข้อความภาษาไทยด้วย Web Speech API (ทำงานฟรี ไม่ต้องพึ่งเซิร์ฟเวอร์) */
export function speak(text, { force = false, rate = 1.08, pitch = 1.04 } = {}) {
  if (!text || typeof speechSynthesis === 'undefined') return false;
  if (!force && (!enabled || !voiceEnabled || volume <= 0)) return false;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = 'th-TH';
    const v = pickThaiVoice();
    if (v) u.voice = v;
    u.volume = force ? Math.max(0.5, volume) : Math.min(1, volume * 1.15);
    u.rate = rate;
    u.pitch = pitch;
    speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeech() {
  try {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

export function hasThaiVoice() {
  return Boolean(pickThaiVoice()) || typeof speechSynthesis !== 'undefined';
}

export function speakReady(shotIndex = 0) {
  const pack = VOICE_SCRIPTS[voiceStyle] || VOICE_SCRIPTS.fun;
  if (shotIndex === 0) return speak(pack.first, { rate: 1.06 });
  const arr = pack.next;
  return speak(arr[(shotIndex - 1) % arr.length], { rate: 1.1 });
}

export function speakCount(n) {
  const word = THAI_NUMS[n] || String(n);
  return speak(word, { rate: 1.15, pitch: n === 1 ? 1.14 : 1.03 });
}

export function speakSmile(shotIndex = 0) {
  const pack = VOICE_SCRIPTS[voiceStyle] || VOICE_SCRIPTS.fun;
  const arr = pack.smile;
  return speak(arr[shotIndex % arr.length], { rate: 1.14, pitch: 1.14 });
}

export function speakDone() {
  const pack = VOICE_SCRIPTS[voiceStyle] || VOICE_SCRIPTS.fun;
  if (pack.done) speak(pack.done, { rate: 1.05, pitch: 1.06 });
}

/** ทดสอบเสียงพากย์นับถอยหลังในหน้าแอดมิน */
export function testVoiceSample() {
  const pack = VOICE_SCRIPTS[voiceStyle] || VOICE_SCRIPTS.fun;
  return speak(`${pack.first} … สาม … สอง … หนึ่ง … ${pack.smile[0]}`, { force: true, rate: 1.05 });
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

/** เสียงนับถอยหลัง (ตัวสุดท้ายเสียงสูงกว่า — ลดเสียงบี๊บลงเล็กน้อยเมื่อเปิดเสียงพากย์) */
export function beep(final = false) {
  const g = voiceEnabled ? 0.28 : 0.5;
  tone(final ? 1320 : 880, final ? 0.2 : 0.12, 0, 'sine', g);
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

/** เสียงติ๊กตอนสุ่มผู้โชคดี (Lucky Draw) */
export function drawTick(step = 0) {
  tone(520 + (step % 8) * 55, 0.055, 0, 'triangle', 0.28);
}

/** เสียงฉลองผู้โชคดี (Fanfare) */
export function fanfare() {
  const notes = [
    [523.25, 0, 0.16],
    [659.25, 0.12, 0.16],
    [783.99, 0.24, 0.16],
    [1046.5, 0.36, 0.45],
    [783.99, 0.54, 0.16],
    [1046.5, 0.68, 0.6],
  ];
  notes.forEach(([f, d, dur]) => tone(f, dur, d, 'triangle', 0.42));
}

/** เสียงฟีดกระดาษจากช่องปริ้นต์จำลอง (Stepper Whirr + ประกายเสร็จสมบูรณ์) */
export function printerSlide() {
  const a = ac();
  if (!a || !enabled || volume <= 0) return;
  const t = a.currentTime;
  const buf = noiseBuffer(a);
  // จังหวะมอเตอร์ฟีดกระดาษนุ่ม ๆ 3 ช่วง (~1.15 วินาที)
  [0.02, 0.36, 0.72].forEach((offset) => {
    const src = a.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = a.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1150;
    bp.Q.value = 2.4;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t + offset);
    g.gain.exponentialRampToValueAtTime(0.14 * volume, t + offset + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.27);
    src.connect(bp).connect(g).connect(a.destination);
    src.start(t + offset);
    src.stop(t + offset + 0.3);
    tone(240, 0.24, offset, 'triangle', 0.08);
  });
  // เสียงวิ้งเมื่อกระดาษไหลออกครบ
  [880, 1174.66, 1567.98].forEach((f, i) => tone(f, 0.26, 1.18 + i * 0.08, 'sine', 0.26));
}

/** เสียงฉีกซองกาชา + เสียงเปิดตัวตามระดับแรร์การ์ด (r / sr / ssr / ur) */
export function gachaReveal(tierId = 'r') {
  const a = ac();
  if (!a || !enabled || volume <= 0) return;
  const t = a.currentTime;
  // เสียงฉีกซองฟอยล์
  const src = a.createBufferSource();
  src.buffer = noiseBuffer(a);
  const hp = a.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2800;
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.45 * volume, t + 0.04);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
  src.connect(hp).connect(g).connect(a.destination);
  src.start(t);
  src.stop(t + 0.28);

  // เมโลดี้เปิดตัวตามระดับการ์ด
  const melodies = {
    r: [
      [587.33, 0.22, 0.22],
      [880, 0.34, 0.38],
    ],
    sr: [
      [523.25, 0.2, 0.16],
      [659.25, 0.3, 0.16],
      [987.77, 0.42, 0.45],
    ],
    ssr: [
      [523.25, 0.18, 0.15],
      [659.25, 0.28, 0.15],
      [783.99, 0.38, 0.15],
      [1046.5, 0.48, 0.24],
      [1318.5, 0.62, 0.55],
    ],
    ur: [
      [523.25, 0.16, 0.14],
      [659.25, 0.25, 0.14],
      [783.99, 0.34, 0.14],
      [1046.5, 0.43, 0.18],
      [1318.5, 0.54, 0.2],
      [1567.98, 0.66, 0.65],
    ],
  };
  (melodies[tierId] || melodies.r).forEach(([f, d, dur]) => tone(f, dur, d, 'triangle', 0.36));
}
