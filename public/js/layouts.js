// ─────────────────────────────────────────────────────────────
//  เทมเพลต/กรอบรูปมาตรฐาน (ข้อมูลล้วน — ใช้ร่วมกันทั้งตู้ถ่ายรูป และสคริปต์สร้างกรอบ PNG)
//
//  ระบบพิกัด: กระดาษ 4x6 นิ้ว @300 DPI = 1200 x 1800 px (แนวตั้ง)
//  kind "full"  = กรอบเต็มใบ 1200x1800
//  kind "strip" = แถบ 2x6 นิ้ว (600x1800) → ระบบวางซ้ำ 2 แถบลงบน 4x6 ให้อัตโนมัติ
// ─────────────────────────────────────────────────────────────

export const CANVAS_W = 1200;
export const CANVAS_H = 1800;
export const STRIP_W = 600;

/** ตำแหน่งตัวอักษร (ชื่องาน/วันที่) ที่ระบบเขียนทับบนกรอบอัตโนมัติ */
export const fullText = (top) => ({
  color: '#581c87',
  subColor: '#db2777',
  titleY: top + 108,
  titleSize: 68,
  accentY: top + 170,
  dateY: top + 222,
  dateSize: 34,
  brandY: top + 276,
  brandSize: 22,
  maxWidth: 1040,
});

export const stripText = (top) => ({
  color: '#581c87',
  subColor: '#db2777',
  titleY: top + 106,
  titleSize: 44,
  accentY: top + 158,
  dateY: top + 206,
  dateSize: 26,
  brandY: top + 260,
  brandSize: 18,
  maxWidth: 520,
});

export const BUILTIN_TEMPLATES = [
  {
    id: 'grid4',
    name: '4 ช่อง (2x2)',
    description: 'กระดาษ 4x6 เต็มใบ · 4 ภาพ',
    kind: 'full',
    width: 1200,
    height: 1800,
    frame: '/frames/frame-4x6-grid4.png',
    bg: '#ffffff',
    slots: [
      { x: 60, y: 60, w: 525, h: 700 },
      { x: 615, y: 60, w: 525, h: 700 },
      { x: 60, y: 790, w: 525, h: 700 },
      { x: 615, y: 790, w: 525, h: 700 },
    ],
    text: fullText(1490),
  },
  {
    id: 'hero4',
    name: '1 ใหญ่ + 3 เล็ก',
    description: 'กระดาษ 4x6 เต็มใบ · 4 ภาพ',
    kind: 'full',
    width: 1200,
    height: 1800,
    frame: '/frames/frame-4x6-hero4.png',
    bg: '#ffffff',
    slots: [
      { x: 60, y: 60, w: 1080, h: 900 },
      { x: 60, y: 990, w: 340, h: 480 },
      { x: 430, y: 990, w: 340, h: 480 },
      { x: 800, y: 990, w: 340, h: 480 },
    ],
    text: fullText(1470),
  },
  {
    id: 'hero3',
    name: '3 ช่อง · 1 ใหญ่ + 2 เล็ก',
    description: 'กระดาษ 4x6 เต็มใบ · 3 ภาพ',
    kind: 'full',
    width: 1200,
    height: 1800,
    frame: '/frames/frame-4x6-hero3.png',
    bg: '#ffffff',
    slots: [
      { x: 60, y: 60, w: 1080, h: 760 },
      { x: 60, y: 850, w: 525, h: 620 },
      { x: 615, y: 850, w: 525, h: 620 },
    ],
    text: fullText(1470),
  },
  {
    id: 'stack3',
    name: '3 ช่อง · เรียงแนวนอน',
    description: 'กระดาษ 4x6 เต็มใบ · 3 ภาพแบบ Cinema',
    kind: 'full',
    width: 1200,
    height: 1800,
    frame: '/frames/frame-4x6-stack3.png',
    bg: '#ffffff',
    slots: [
      { x: 60, y: 60, w: 1080, h: 455 },
      { x: 60, y: 545, w: 1080, h: 455 },
      { x: 60, y: 1030, w: 1080, h: 455 },
    ],
    text: fullText(1485),
  },
  {
    id: 'strip3',
    name: 'Photo Strip 2x6 · 3 ช่อง',
    description: 'แถบ 2x6 นิ้ว · 3 ภาพ (ปริ้นต์ 2 แถบ/ใบ)',
    kind: 'strip',
    width: 600,
    height: 1800,
    frame: '/frames/frame-2x6-strip3.png',
    bg: '#ffffff',
    slots: [
      { x: 40, y: 50, w: 520, h: 466 },
      { x: 40, y: 542, w: 520, h: 466 },
      { x: 40, y: 1034, w: 520, h: 466 },
    ],
    text: stripText(1500),
  },
  {
    id: 'strip4',
    name: 'Photo Strip 2x6 · 4 ช่อง',
    description: 'แถบ 2x6 นิ้ว · 4 ภาพ (ปริ้นต์ 2 แถบ/ใบ)',
    kind: 'strip',
    width: 600,
    height: 1800,
    frame: '/frames/frame-2x6-strip4.png',
    bg: '#ffffff',
    slots: [
      { x: 40, y: 50, w: 520, h: 348 },
      { x: 40, y: 420, w: 520, h: 348 },
      { x: 40, y: 790, w: 520, h: 348 },
      { x: 40, y: 1160, w: 520, h: 348 },
    ],
    text: stripText(1508),
  },
];

/** Preset พิกัดช่องรูป สำหรับกรอบที่อัปโหลดเอง */
const slotsOf = (id) => BUILTIN_TEMPLATES.find((t) => t.id === id).slots;

export const SLOT_PRESETS = {
  full: [
    { id: 'grid4', name: '4 ช่อง (2x2)', slots: slotsOf('grid4') },
    { id: 'hero4', name: '1 ใหญ่ + 3 เล็ก', slots: slotsOf('hero4') },
    { id: 'hero3', name: '3 ช่อง · 1 ใหญ่ + 2 เล็ก', slots: slotsOf('hero3') },
    { id: 'stack3', name: '3 ช่อง · เรียงแนวนอน', slots: slotsOf('stack3') },
    { id: 'single', name: '1 ช่องใหญ่', slots: [{ x: 60, y: 60, w: 1080, h: 1440 }] },
    {
      id: 'grid6',
      name: '6 ช่อง (2x3)',
      slots: [
        { x: 60, y: 60, w: 525, h: 460 },
        { x: 615, y: 60, w: 525, h: 460 },
        { x: 60, y: 550, w: 525, h: 460 },
        { x: 615, y: 550, w: 525, h: 460 },
        { x: 60, y: 1040, w: 525, h: 460 },
        { x: 615, y: 1040, w: 525, h: 460 },
      ],
    },
  ],
  strip: [
    { id: 'strip3', name: '3 ช่องแนวตั้ง', slots: slotsOf('strip3') },
    { id: 'strip4', name: '4 ช่องแนวตั้ง', slots: slotsOf('strip4') },
  ],
};

export const FILTERS = [
  { id: 'normal', name: 'ปกติ', css: 'none' },
  { id: 'bw', name: 'ขาวดำ', css: 'grayscale(1) contrast(1.12) brightness(1.03)' },
  { id: 'warm', name: 'โทนฟิล์มอุ่น', css: 'sepia(0.32) saturate(1.25) contrast(1.06) brightness(1.04) hue-rotate(-8deg)' },
  { id: 'bright', name: 'สว่างใส', css: 'brightness(1.14) contrast(0.94) saturate(1.18)' },
];
