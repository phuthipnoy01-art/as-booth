// ───── การตั้งค่าทั้งหมดของตู้ (เก็บใน localStorage) ─────

const STORAGE_KEY = 'asbooth.settings.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  brandName: 'AS-Booth',
  eventName: 'AS-Booth Photo Party',
  subtitle: 'ยิ้มกว้าง ๆ แล้วมาถ่ายรูปกันเถอะ!',
  adminPin: '1234',
  autoResetSec: 45,
  defaultFilter: 'normal',

  camera: {
    deviceId: '',
    resolution: '1080p', // '2160p' | '1080p' | '720p'
    mirrorPreview: true, // พรีวิวกลับด้านเหมือนกระจก
    mirrorOutput: false, // รูปจริงกลับด้านหรือไม่
    demo: false, // ใช้กล้องจำลอง (ทดสอบเมื่อไม่มีเว็บแคม)
  },

  capture: {
    countdown: 3,
    betweenShots: 1.2,
    reviewBeforeFinish: true, // เปิดหน้าตรวจและเลือกรูปก่อนประกอบกรอบ (ถ่ายซ้ำเฉพาะช็อต / เลือกรูปที่ชอบ)
    extraShots: 0, // ถ่ายเผื่อให้เลือกเพิ่ม (0 = พอดีจำนวนช่อง, 1–2 = ถ่ายเผื่อแล้วจิ้มเลือก)
    maxRetakes: 3, // จำนวนครั้งที่ถ่ายซ้ำรายช็อตได้ต่อรอบ (0 = ไม่จำกัด)
    sound: true,
    voice: true, // เสียงพากย์นับถอยหลังภาษาไทย ("เตรียมตัว… สาม สอง หนึ่ง ยิ้ม!")
    voiceStyle: 'fun', // 'fun' | 'polite' | 'short'
    volume: 0.7,
    flash: true,
    sharpen: true, // เพิ่มความคมภาพจากเว็บแคมเล็กน้อย
  },

  checkin: {
    enabled: true, // แสดงหน้ากรอกชื่อเล่น/ห้อง/แผนก
    defaultShow: true, // ค่าเริ่มต้น "แสดงภาพบนจอประชาสัมพันธ์"
  },

  templates: {
    defaultId: 'grid4',
    disabled: [], // id ของเทมเพลตที่ปิดไว้
    drawText: true, // เขียนชื่องาน/วันที่ลงบนกรอบมาตรฐาน
  },

  print: {
    paper: '4x6', // '4x6' | 'a4'
    marginMm: 4,
    scale: 100,
    offsetXmm: 0,
    offsetYmm: 0,
    stripCutLine: true,
    stripGapMm: 4, // เว้นขอบขาวตรงกลางระหว่าง 2 แถบ (mm) สำหรับตัดแบ่ง
    autoPrint: false,
    autoPrintDelay: 5,
    copies: 1,
    maxPrints: 2, // จำนวนครั้งที่กดปริ้นต์ได้ต่อ 1 รอบถ่าย
  },

  delivery: {
    upload: true,
    autoSave: false, // ดาวน์โหลด .jpg ลงเครื่องอัตโนมัติ
    stripSingle: true, // Photo Strip: ไฟล์ดิจิทัล/QR เป็นแถบเดี่ยว 2x6
    quality: 'high', // 'high' = 2400x3600 บีบอัดอัจฉริยะ · 'max' = บีบอัดน้อย · 'standard' = 1200x1800
    format: 'jpeg', // 'jpeg' (รองรับทุกอุปกรณ์) | 'webp' (ไฟล์เล็กสุด คมชัดเท่าเดิม)
    publicBaseUrl: '', // เว้นว่าง = ใช้โดเมนปัจจุบัน
    uploadKey: '',
  },
});

const listeners = new Set();

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObj(extra)) return out;
  for (const [k, v] of Object.entries(extra)) {
    if (isObj(v) && isObj(base[k])) out[k] = deepMerge(base[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function load() {
  try {
    return deepMerge(structuredClone(DEFAULT_SETTINGS), JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

let state = load();

export function getSettings() {
  return state;
}

export function saveSettings(changedPath = '*') {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  listeners.forEach((fn) => {
    try {
      fn(state, changedPath);
    } catch (e) {
      console.error(e);
    }
  });
}

export function getPath(path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), state);
}

export function setSetting(path, value) {
  const keys = path.split('.');
  let o = state;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys.at(-1)] = value;
  saveSettings(path);
}

export function replaceSettings(next) {
  state = deepMerge(structuredClone(DEFAULT_SETTINGS), next);
  saveSettings('*');
}

export function resetSettings() {
  state = structuredClone(DEFAULT_SETTINGS);
  saveSettings('*');
}

// ซิงก์ข้ามแท็บ: แก้ค่าจากหน้า /admin แล้วตู้ /booth ที่เปิดอยู่ในเครื่องเดียวกันอัปเดตทันที
window.addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY) return;
  state = load();
  listeners.forEach((fn) => {
    try {
      fn(state, '*');
    } catch (err) {
      console.error(err);
    }
  });
});

export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
