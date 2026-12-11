# 📸 AS-Booth — DIY Web Photo Booth + Live Display

ระบบตู้ถ่ายรูปบนเว็บ ใช้กับคอมพิวเตอร์ทั่วไป + เว็บแคม + เครื่องปริ้นต์ **Epson L3250 (พิมพ์แบบมีขอบ)**
พร้อม **จอประชาสัมพันธ์สไลด์โชว์ที่อัปเดตเอง** — ทำงานบน **Cloudflare Pages + Pages Functions + R2** แบบ Free Tier ทั้งหมด

| หน้า | URL | ใช้ทำอะไร |
|---|---|---|
| **เมนูหลัก** | `/` (`/index.html`) | เลือกโหมด: ตู้ถ่ายรูป · จอประชาสัมพันธ์ · ผู้ดูแลระบบ + ภาพล่าสุด/สถานะเครื่อง/Shortcut |
| ตู้ถ่ายรูป (Kiosk) | `/booth` (`/booth.html`) | ถ่าย 3-2-1 → ประกอบกรอบ → ปริ้นต์ + QR |
| จอประชาสัมพันธ์ | `/display` (`/display.html`) | สไลด์โชว์ / Grid Wall + สถิติสด |
| ผู้ดูแลระบบ | `/admin` (`/admin.html`) | ตั้งค่า/กรอบรูป/การพิมพ์/จัดการภาพ (PIN เริ่มต้น `1234`) |
| หน้าดาวน์โหลดมือถือ | `/view?id=…` (`/view.html`) | เปิดจาก QR บันทึกภาพลงมือถือ |

> ระหว่างเปิดตู้ `/booth` ก็เข้า Admin ได้ด้วยการ **แตะมุมซ้ายบน 5 ครั้ง** หรือ `Ctrl + Shift + A`
> บนจอประชาสัมพันธ์ ขยับเมาส์/แตะจอ จะมีแถบปุ่ม **เมนูหลัก · Slideshow · Grid Wall · เต็มจอ** โผล่ขึ้นมา 3 วินาที

> Cloudflare Pages ใช้ "Pretty URL" อัตโนมัติ: `/display.html` จะถูกเปลี่ยนเป็น `/display` (ใช้ได้ทั้งสองแบบ)

---

## 1. โครงสร้างโปรเจกต์

```
AS-Booth/
├── wrangler.toml               # ตั้งค่า Pages + R2 binding (BUCKET)
├── package.json                # สคริปต์ dev / deploy / build
├── tailwind.config.js
├── .dev.vars.example           # ตัวอย่าง Secret สำหรับรันในเครื่อง (ADMIN_PIN)
├── functions/                  # ── Cloudflare Pages Functions (Backend) ──
│   └── api/
│       ├── upload.js           # POST รับรูป+Metadata → R2 | DELETE ยกเลิกภาพ (ปุ่มถ่ายใหม่)
│       ├── gallery.js          # GET รายการภาพที่แสดงได้ + จำนวนรวม (edge cache 8 วิ)
│       ├── config.js           # GET/PUT ชื่องาน (ใช้ร่วมกับจอประชาสัมพันธ์)
│       ├── image/[id].js       # GET เสิร์ฟภาพ/ภาพย่อ/ข้อมูลภาพ + Cache-Control
│       └── manage/[id].js      # ซ่อน/แสดง/ลบภาพ (ตรวจ X-Admin-Pin)
├── lib/
│   └── api.js                  # ฟังก์ชันกลางของ API (ไม่ถูกสร้างเป็น route)
├── public/                     # ── Frontend (ไฟล์ที่ Deploy) ──
│   ├── index.html              # เมนูหลัก (เลือกโหมด)
│   ├── booth.html              # ตู้ถ่ายรูป
│   ├── display.html            # จอประชาสัมพันธ์
│   ├── admin.html              # หน้าผู้ดูแลระบบ (แยก)
│   ├── view.html               # หน้าดาวน์โหลดมือถือ
│   ├── sw.js                   # Service Worker (เปิดหน้าได้แม้ออฟไลน์)
│   ├── _headers                # HTTP headers ของไฟล์ static
│   ├── manifest.webmanifest, favicon.svg
│   ├── css/app.css             # Tailwind ที่ build แล้ว (พร้อมใช้)
│   ├── fonts/                  # ฟอนต์ Prompt (ไทย/อังกฤษ) ใช้ได้ออฟไลน์
│   ├── frames/                 # กรอบตัวอย่าง PNG โปร่งใส
│   │   ├── frame-4x6-grid4.png   (2400x3600 · 4 ช่อง 2x2)
│   │   ├── frame-4x6-hero4.png   (2400x3600 · 1 ใหญ่ + 3 เล็ก)
│   │   ├── frame-4x6-hero3.png   (2400x3600 · 3 ช่อง: 1 ใหญ่ + 2 เล็ก)
│   │   ├── frame-4x6-stack3.png  (2400x3600 · 3 ช่อง: เรียงแนวนอนแบบ Cinema)
│   │   ├── frame-2x6-strip3.png  (1200x3600 · Strip 3 ช่อง)
│   │   └── frame-2x6-strip4.png  (1200x3600 · Strip 4 ช่อง)
│   └── js/
│       ├── hub.js              # เมนูหลัก
│       ├── booth.js            # โฟลว์หน้าตู้ (state machine)
│       ├── admin.js            # Admin Panel (ใช้ทั้งในตู้และหน้า /admin)
│       ├── admin-page.js       # ตัวเปิดหน้า /admin
│       ├── compositor.js       # Canvas: center-crop, กรอบ, ข้อความ, strip x2
│       ├── print.js            # หน้าพิมพ์ Safe-Margin (4x6 / A4)
│       ├── uploader.js         # อัปโหลด + คิวออฟไลน์ (IndexedDB)
│       ├── camera.js, audio.js, keyboard.js, templates.js, layouts.js
│       ├── settings.js, db.js, util.js, icons.js
│       ├── display.js, view.js
│       └── vendor/qrcode.mjs   # ไลบรารี qrcode (bundle แล้ว ไม่พึ่ง CDN)
├── scripts/
│   ├── build-vendor.mjs        # bundle qrcode + คัดลอกฟอนต์
│   └── make-frames.mjs         # สร้างกรอบ PNG ตัวอย่างจาก layouts.js
└── src/styles.css              # ต้นฉบับ Tailwind
```

**ไฟล์ใน `public/` ถูก build ไว้แล้ว — Deploy ได้ทันทีโดยไม่ต้องมีขั้นตอน build**
(แก้ไข class ของ Tailwind แล้วค่อยรัน `npm run build:css`)

---

## 2. ทดสอบในเครื่องก่อน (5 นาที)

ต้องมี [Node.js 18+](https://nodejs.org) และ Google Chrome

```powershell
npm install
```

```powershell
Copy-Item .dev.vars.example .dev.vars
```

```powershell
npm run dev
```

เปิด `http://localhost:8788` (เมนูหลัก) — Wrangler จำลอง R2 ในเครื่องให้ (เก็บใน `.wrangler/`) เข้าตู้ถ่ายรูป จอประชาสัมพันธ์ และแอดมินได้จากเมนูเดียว
- ไม่มีเว็บแคม? กดปุ่ม **"ใช้กล้องจำลอง (ทดสอบ)"** ที่หน้าแรก
- ทดสอบสแกน QR ด้วยมือถือในวง LAN เดียวกัน: รัน `npm run dev:lan` แล้วเปิดตู้ผ่าน `http://<IP เครื่อง>:8788`
  (กล้องบนเบราว์เซอร์ต้องใช้ HTTPS หรือ localhost — เครื่องตู้ให้เปิด `http://localhost:8788/booth` ส่วนมือถือเปิดผ่าน IP ได้)

---

## 3. Deploy ขึ้น Cloudflare (ฟรี)

### 3.1 เข้าสู่ระบบ Cloudflare

สมัครบัญชีที่ [dash.cloudflare.com](https://dash.cloudflare.com) แล้วล็อกอิน Wrangler:

```powershell
npx wrangler login
```

### 3.2 สร้าง R2 Bucket

> ครั้งแรกที่เปิดใช้ R2 Cloudflare จะให้ผูกบัตร/PayPal เพื่อยืนยันตัวตน — **ไม่ถูกเรียกเก็บเงินถ้าใช้ไม่เกิน Free Tier** (ดูข้อ 8)

```powershell
npx wrangler r2 bucket create as-booth-photos
```

หรือผ่าน Dashboard: **R2 Object Storage → Create bucket** → ชื่อ `as-booth-photos`
(ถ้าตั้งชื่ออื่น ให้แก้ `bucket_name` ใน `wrangler.toml`)

### 3.3 ตั้ง Lifecycle Rule ลบรูปอัตโนมัติใน 7 วัน

ตั้งเฉพาะโฟลเดอร์ภาพ (**อย่าตั้งกับทั้ง bucket** เพราะไฟล์ `config/public.json` เก็บชื่องานไว้):

```powershell
npx wrangler r2 bucket lifecycle add as-booth-photos delete-photos-7d photos/ --expire-days 7
```

```powershell
npx wrangler r2 bucket lifecycle add as-booth-photos delete-thumbs-7d thumbs/ --expire-days 7
```

หรือผ่าน Dashboard: **R2 → as-booth-photos → Settings → Object lifecycle rules → Add rule**
→ Prefix `photos/` → *Delete objects after 7 days* (ทำซ้ำอีกกฎสำหรับ `thumbs/`)

### 3.4 สร้างโปรเจกต์ Pages และ Deploy

```powershell
npx wrangler pages project create as-booth --production-branch main
```

```powershell
npm run deploy
```

ได้ URL เช่น `https://as-booth.pages.dev` — R2 binding (`BUCKET`) ถูกผูกจาก `wrangler.toml` อัตโนมัติ

### 3.5 ตั้ง Admin PIN ของเซิร์ฟเวอร์ (Environment Variable / Secret)

ใช้ยืนยันการ **ซ่อน/ลบภาพ** และ **ซิงก์ชื่องาน** — แนะนำให้ยาว 6 หลักขึ้นไป:

```powershell
npx wrangler pages secret put ADMIN_PIN --project-name as-booth
```

(ไม่บังคับ) กันคนอื่นยิงอัปโหลดเข้า bucket — ตั้งแล้วต้องกรอกคีย์เดียวกันที่ **Admin → ทั่วไป → Upload Key**:

```powershell
npx wrangler pages secret put UPLOAD_KEY --project-name as-booth
```

หรือผ่าน Dashboard: **Workers & Pages → as-booth → Settings → Variables and Secrets → Add** (Type: *Secret*, Environment: *Production*)
จากนั้น Deploy ซ้ำอีกครั้งให้ค่ามีผล:

```powershell
npm run deploy
```

### 3.6 ตรวจสอบ

- `https://as-booth.pages.dev/api/gallery` ต้องได้ JSON `{"ok":true,"total":0,...}`
- เปิด `https://as-booth.pages.dev/` (เมนูหลัก) → **ตู้ถ่ายรูป** ถ่าย 1 ภาพ แล้วสแกน QR ด้วยมือถือ

> **ทางเลือก — Deploy อัตโนมัติจาก GitHub:** Dashboard → Workers & Pages → Create → Pages → Connect to Git
> Build command: *(เว้นว่าง)* · Build output directory: `public` · แล้วตั้ง Secret ตามข้อ 3.5

---

## 4. ตั้งค่าครั้งแรกบนตู้ (หน้า Admin)

เปิดหน้า Admin: จาก **เมนูหลัก → ผู้ดูแลระบบ** (`/admin`) หรือระหว่างอยู่ในตู้ **แตะมุมซ้ายบนของจอ 5 ครั้งติดกัน** / กด **`Ctrl + Shift + A`** → PIN `1234`

1. **ระบบ** → เปลี่ยน PIN เข้าหน้า Admin ของเครื่องนี้ทันที
2. **ทั่วไป** → ชื่อระบบ (เช่น AS-Booth), ชื่องาน, ข้อความต้อนรับ → กด **"ส่งขึ้นเซิร์ฟเวอร์"** (ใช้ `ADMIN_PIN`) เพื่อให้จอประชาสัมพันธ์/หน้าดาวน์โหลดแสดงชื่องานเดียวกัน
3. **กล้อง** → เลือกเว็บแคม, 1080p/720p, Mirror พรีวิว (แนะนำเปิด) / Mirror รูปจริง (แนะนำปิด)
4. **กรอบรูป** → เปิด/ปิดกรอบ, ตั้งกรอบเริ่มต้น, อัปโหลดกรอบ `.png` ของงานเอง (ดูข้อ 7)
5. **การพิมพ์** → Calibrate ตามข้อ 5.3
6. **จอประชาสัมพันธ์** → ใส่ `ADMIN_PIN` เพื่อดูรายการภาพ ซ่อน/แสดง/ลบ และดูภาพที่ค้างอัปโหลด

การตั้งค่าเก็บใน `localStorage` และกรอบที่อัปโหลดเก็บใน `IndexedDB` **ของเครื่องตู้นั้น ๆ** — ให้เปิด `/admin` บน **เครื่องเดียวกับตู้** (ถ้าเปิดตู้ค้างไว้อีกแท็บ ค่าจะอัปเดตให้ทันที)
ส่วน **จัดการภาพบนจอประชาสัมพันธ์** ทำงานผ่านเซิร์ฟเวอร์ จึงใช้จาก `/admin` ของเครื่องไหนก็ได้
(ย้ายไปเครื่องอื่นใช้ **ระบบ → ส่งออก/นำเข้าการตั้งค่า**)

---

## 5. เครื่องปริ้นต์ Epson L3250 + Chrome Kiosk

### 5.1 ติดตั้งและตั้งค่าไดรเวอร์

1. ดาวน์โหลดไดรเวอร์ **"L3250 Series"** จากเว็บไซต์ Epson ประเทศไทย (หน้า Support ของรุ่น L3250) แล้วติดตั้ง
2. ตั้งเป็นเครื่องพิมพ์หลัก: **Settings → Devices → Printers & scanners** → ปิด *"Let Windows manage my default printer"* → เลือก **EPSON L3250 Series → Manage → Set as default**
3. **Printing preferences** (แท็บ Main):
   - Paper Size: **4 x 6 in (10 x 15 cm)** · Orientation: **Portrait**
   - Paper Type: **Epson Premium Glossy / Photo Paper Glossy** (ตามกระดาษที่ใช้)
   - Quality: **High** · **ไม่ติ๊ก Borderless** (ระบบเผื่อขอบปลอดภัยให้แล้ว)
   - ปิด **Print Preview** ของไดรเวอร์ (ไม่ให้มีหน้าต่างเด้งมาขวาง)
4. ใส่กระดาษโฟโต้ที่ช่องป้อนกระดาษด้านหลัง **หันด้านมัน (ด้านพิมพ์) ขึ้น** แนวตั้ง แล้วเลื่อนแถบกั้นให้ชิดกระดาษ

### 5.2 ตั้งค่าหน้าต่างพิมพ์ของ Chrome "ครั้งแรก" (สำคัญ)

`--kiosk-printing` จะใช้ค่าที่จำไว้จากการพิมพ์ครั้งล่าสุดของ **โปรไฟล์ Chrome นั้น** จึงต้องตั้งค่าครั้งแรกด้วยมือ:

1. เปิด Chrome ด้วยโปรไฟล์ของตู้ (คำสั่งข้อ 5.4 แต่ **ยังไม่ใส่** `--kiosk --kiosk-printing`)
2. เข้าเว็บตู้ → อนุญาตกล้อง → Admin → **การพิมพ์ → Test Print กรอบเส้นขอบ**
3. ในหน้าต่างพิมพ์ตั้ง: Destination **EPSON L3250 Series** · More settings → Paper size **4 x 6 in** · Margins **None (ไม่มี)** · Scale **Default (100)** · ติ๊ก **Background graphics** · ไม่ติ๊ก **Headers and footers** → Print
4. (ถ้าใช้ Auto-Save) `chrome://settings/downloads` → ปิด *"Ask where to save each file"* และอนุญาต **Automatic downloads** ให้เว็บตู้

### 5.3 Print Calibration (Admin → การพิมพ์)

- **Safe Margin** เริ่มต้น `4 mm` → ได้ขอบขาวรอบภาพ ไม่ตัดโลโก้ริมกรอบ
- พิมพ์ **Test Print กรอบเส้นขอบ** (เส้นดำบาง ๆ ประหยัดหมึก) → วัดขอบซ้าย/ขวา และบน/ล่าง
  - ขอบไม่เท่ากัน → ปรับ **Offset X / Y** (±5 mm, บวก = ขวา/ลง)
  - เส้นขอบโดนตัด → เพิ่ม Safe Margin หรือลด **Print Scale** (85–100%)
- ภาพ 4x6 มีสัดส่วน 2:3 ส่วนพื้นที่หลังหักขอบไม่ใช่ 2:3 พอดี ขอบบน/ล่างจึงกว้างกว่าซ้าย/ขวาเล็กน้อย แต่ **สมมาตรเสมอ** (หน้า Admin แสดงค่าขอบจริงให้ดู)
- โหมด **A4** = วาง 2 รูป 4x6 คู่กันพร้อมเส้นประสำหรับตัด (1 แผ่น A4 = 2 รูป)
- **Photo Strip 2x6**: ปริ้นต์เป็น 2 แถบบนกระดาษ 4x6 (ตัดครึ่งได้ 2 แถบ) พร้อมเปิด/ปิด **เส้นประตัดกลาง** — ส่วน **ไฟล์ดิจิทัล/QR/จอประชาสัมพันธ์ เป็นแถบเดี่ยว 2x6 (1200x3600 px เมื่อเลือกคมชัดสูง)** (ปรับได้ที่ Admin → ทั่วไป → การส่งไฟล์)
  > เครื่องพิมพ์ภาพทั่วไปรวมถึง L3250 ไม่มีกระดาษ 2x6 สำเร็จรูป ตู้ photobooth ทั่วไปจึงพิมพ์ 2 แถบบน 4x6 แล้วตัดครึ่ง

### 5.4 Shortcut เปิดตู้แบบ Kiosk + ปริ้นต์อัตโนมัติ

คลิกขวาที่ Desktop → New → Shortcut → วางใน **Target** (แก้ URL เป็นของคุณ):

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --kiosk-printing --user-data-dir="C:\ASBooth\kiosk-profile" --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 --no-first-run --disable-session-crashed-bubble --disable-features=Translate https://as-booth.pages.dev/booth
```

> หน้าเมนูหลัก (`/`) มีปุ่ม **คัดลอก Shortcut** ที่ใส่โดเมนของคุณให้อัตโนมัติ

| Flag | ความหมาย |
|---|---|
| `--kiosk` | เต็มจอ ไม่มีแถบเครื่องมือ (ออกด้วย `Alt + F4`) |
| `--kiosk-printing` | ปริ้นต์ทันทีโดยไม่แสดงหน้าต่างพิมพ์ (ใช้ค่าจากข้อ 5.2) |
| `--user-data-dir` | แยกโปรไฟล์ของตู้ (จำสิทธิ์กล้อง/ค่าพิมพ์ไว้ในโปรไฟล์นี้) |
| `--autoplay-policy=…` | ให้เสียงบี๊บ/ชัตเตอร์เล่นได้ทันที |
| `--disable-pinch`, `--overscroll-history-navigation=0` | กันซูม/ปัดย้อนหน้าบนจอสัมผัส |

แล้วเปิด **Admin → การพิมพ์ → Auto-Print** ได้เลย (มีหน่วงเวลา 5 วินาที เผื่อกด "ถ่ายใหม่" ก่อนเสียกระดาษ)

**เปิดอัตโนมัติเมื่อเปิดเครื่อง:** กด `Win + R` → พิมพ์ `shell:startup` → คัดลอก Shortcut ไปวาง
**แนะนำเพิ่มเติม:** ตั้ง Power เป็น *Never sleep*, ปิด Notifications ของ Windows, ถ้าเป็นจอสัมผัสล้วนระบบมีคีย์บอร์ดไทย/อังกฤษบนจอให้แล้ว

---

## 6. จอประชาสัมพันธ์ (`/display`)

### แบบที่ 1 — จอที่ 2 ต่อกับเครื่องตู้ (Extended Display)

1. **Settings → System → Display → Multiple displays: Extend these displays** แล้วจัดตำแหน่งจอ
2. ดูความกว้างจอหลัก (เช่น 1920) แล้วสร้าง Shortcut อีกตัว (ต้องใช้ `--user-data-dir` **คนละโฟลเดอร์** กับตู้):

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --user-data-dir="C:\ASBooth\display-profile" --window-position=1920,0 --no-first-run --disable-session-crashed-bubble https://as-booth.pages.dev/display
```

### แบบที่ 2 — คอมพิวเตอร์/Smart TV อีกเครื่อง

เปิด `https://as-booth.pages.dev/display` แล้วกด **F11** (หรือดับเบิลคลิกที่จอ) — ไม่ต้องตั้งค่าอะไรเพิ่ม

### ตัวเลือกผ่าน URL Query

| Query | ตัวอย่าง | ความหมาย |
|---|---|---|
| `mode` | `?mode=grid` | `slideshow` (ภาพใหญ่ + ผู้ร่วมสนุกล่าสุด) หรือ `grid` (Grid Wall) |
| `interval` | `?interval=8` | วินาทีต่อภาพ (ค่าเริ่มต้น 6) |
| `poll` | `?poll=15` | วินาทีต่อการเช็กภาพใหม่ (ค่าเริ่มต้น 15) |
| `rows` | `?rows=3` | จำนวนแถวของ Grid Wall (2–4) |
| `title` | `?title=งานกีฬาสี` | บังคับชื่องานบนจอนี้ |
| `base` | `?base=https://photo.example.com` | โดเมนที่ใช้ใน QR Code |
| `reload` | `?reload=0` | รีโหลดหน้าอัตโนมัติทุก N นาที (เริ่มต้น 360, `0` = ปิด) |

**ปุ่มลัด:** `G` = Grid Wall · `S` = Slideshow · `→` / Space = ภาพถัดไป · `F` = เต็มจอ · `H` = กลับเมนูหลัก ·
**ปุ่มลับมุมขวาล่าง** (แตะ/คลิก) = สลับโหมด

ระบบดึง `GET /api/gallery` ทุก 15 วินาที (ไม่ใช้ WebSocket) — มีภาพใหม่จะตัดเข้า **"ภาพใหม่ล่าสุด!"** ค้าง 10 วินาที
ภาพที่ถูก **ซ่อน** ในหน้า Admin จะหายจากจอในรอบ poll ถัดไป (แต่ยังดาวน์โหลดผ่าน QR ได้)

---

## 7. ออกแบบกรอบรูปเอง

- **4x6 เต็มใบ:** PNG ขนาด **2400 x 3600 px** (600 DPI · คมชัดที่สุด) หรือ 1200 x 1800 px (300 DPI)
- **Photo Strip 2x6:** PNG ขนาด **1200 x 3600 px** หรือ 600 x 1800 px — ระบบวางคู่ 2 แถบบนกระดาษ 4x6 ให้เอง
- กรอบที่ออกแบบขนาด 1200x1800 ใช้ได้ แต่ในโหมดคมชัดสูงเส้น/ตัวอักษรบนกรอบจะถูกขยาย 2 เท่า (ภาพถ่ายยังคมเหมือนเดิม)
- เจาะ **ช่องรูปให้โปร่งใส (alpha = 0)** ภาพถ่ายจะถูกวางใต้กรอบแบบ Center-Crop (ไม่ยืด/บีบภาพ)
- เผื่อโลโก้/ตัวหนังสือให้ห่างขอบกระดาษ ≥ 5 mm (≈ 60 px)
- ใช้ไฟล์ใน `public/frames/` เป็นต้นแบบได้ (ดาวน์โหลดจากหน้า Admin → กรอบรูป → "PNG ต้นแบบ")
- อัปโหลดที่ **Admin → กรอบรูป** → ระบบ **ตรวจจับช่องโปร่งใสให้อัตโนมัติ** หรือเลือก Preset / แก้พิกัด x, y, width, height เอง
- เปลี่ยนกรอบมาตรฐานถาวร: แก้พิกัดใน `public/js/layouts.js` แล้วรัน `npm run frames`

---

## 7.1 ความคมชัดของไฟล์ภาพ

- **Admin → ทั่วไป → ความคมชัดของไฟล์ภาพ:** "คมชัดสูง" (ค่าเริ่มต้น) = **2400x3600** · Photo Strip **1200x3600** · JPEG คุณภาพ 93%
  ภาพจากกล้องถูกวางลงช่องโดยไม่ถูกย่อ จึงเก็บรายละเอียดได้ครบ ส่วนกรอบและตัวอักษรคมทุกขนาด
- **Admin → ทั่วไป → เพิ่มความคมภาพจากกล้อง:** ช่วยให้ภาพจากเว็บแคมดูชัดขึ้น (ปิดได้ถ้าเห็นนอยส์มากในที่แสงน้อย)
- **Admin → กล้อง:** เลือก 1080p หรือ 4K และดูความละเอียดจริงที่กล้องให้ ถ้าต่ำกว่า 1080p ระบบจะขึ้นคำเตือน
- ภาพจะคมแค่ไหน **ขึ้นกับกล้องและแสง** มากที่สุด: ใช้เว็บแคม Full HD ขึ้นไป เปิดไฟหน้าให้สว่าง และหลีกเลี่ยงการขยับตอนนับ 1

---

## 8. Free Tier — ใช้ได้แค่ไหน

| บริการ | โควต้าฟรี | การใช้งานของ AS-Booth |
|---|---|---|
| Pages (ไฟล์ static) | ไม่จำกัด request | หน้าเว็บ/JS/CSS/กรอบ |
| Pages Functions | 100,000 request/วัน | จอ 1 จอ poll ทุก 15 วิ ≈ 5,760/วัน · ถ่าย 1 ภาพ ≈ 1 + จำนวนครั้งที่เปิดดู |
| R2 Storage | 10 GB/เดือน | ภาพละ ≈ 1–4 MB ในโหมดคมชัดสูง (ลบเองใน 7 วัน) ≈ 2,500+ ภาพ/สัปดาห์ |
| R2 Class A (put/list) | 1,000,000/เดือน | ภาพละ 2 ครั้ง + จอ poll 1 ครั้ง/1,000 ภาพ |
| R2 Class B (get/head) | 10,000,000/เดือน | การเปิดดู/ดาวน์โหลดภาพ |
| R2 Egress | ฟรี | — |

งานขนาดปกติ (หลักร้อย–หลักพันภาพ, จอ 1–3 จอ) อยู่ใน Free Tier สบาย ๆ

---

## 9. การทำงานเมื่อเน็ตหลุด (Offline Fallback)

- ถ่าย / ประกอบภาพ / ปริ้นต์ ทำในเครื่องทั้งหมด → **ใช้งานต่อได้ไม่ค้าง**
- ภาพถูกเก็บลง **IndexedDB** ก่อนเสมอ แล้วอัปโหลดอัตโนมัติเมื่อเน็ตกลับมา (ลองใหม่ทุก 30 วินาที)
- QR Code ยังแสดงได้ทันที (ID ภาพสร้างที่ตู้) — มือถือที่สแกนไว้จะได้ภาพเมื่ออัปโหลดเสร็จ
- Service Worker แคชหน้าเว็บไว้ ทำให้รีโหลด/เปิดเครื่องใหม่ระหว่างออฟไลน์ได้
- ปิดการอัปโหลดทั้งหมดได้ที่ **Admin → ทั่วไป** (โหมดออฟไลน์ล้วน) และเปิด **Auto-Save** เพื่อเซฟ `.jpg` ลงเครื่อง

---

## 10. แก้ปัญหาที่พบบ่อย

| อาการ | วิธีแก้ |
|---|---|
| ปริ้นต์ออกมา 2 แผ่น / ภาพล้น | Chrome ต้องตั้ง Margins = **None**, Scale = **Default** · ไดรเวอร์ปิด Borderless · กระดาษ 4x6 ตรงกันทั้ง Chrome และไดรเวอร์ |
| ขอบภาพไม่เท่ากัน / โลโก้ริมโดนตัด | ใช้ Test Print แล้วปรับ Offset X/Y, เพิ่ม Safe Margin |
| Auto-Print ไม่ทำงาน (มีหน้าต่างพิมพ์เด้ง) | ลืมใส่ `--kiosk-printing` หรือยังไม่ได้ทำข้อ 5.2 ในโปรไฟล์เดียวกัน |
| กล้องไม่ขึ้น | ต้องเปิดผ่าน `https://` หรือ `localhost` · ปิดโปรแกรมอื่นที่ใช้กล้อง (Zoom/LINE) · กดอนุญาตกล้อง |
| QR สแกนแล้วขึ้น "กำลังรับภาพ…" นาน | เน็ตที่ตู้หลุด — ภาพอยู่ในคิว (ดูที่ Admin → จอประชาสัมพันธ์) |
| ลบ/ซ่อนภาพแล้วขึ้น 401 | `ADMIN_PIN` ที่กรอกไม่ตรงกับ Secret บนเซิร์ฟเวอร์ (และต้อง Deploy ใหม่หลังตั้ง Secret) |
| อัปโหลดขึ้น 401 Upload key | ตั้ง `UPLOAD_KEY` บนเซิร์ฟเวอร์แล้ว ต้องกรอกคีย์เดียวกันที่ Admin → ทั่วไป |
| แก้โค้ดแล้วตู้ยังเป็นเวอร์ชันเก่า | เปลี่ยน `VERSION` ใน `public/sw.js` แล้ว Deploy ใหม่ |
| จอประชาสัมพันธ์ขึ้น "ออฟไลน์" | เครื่องจอขาดเน็ต — จะวนภาพที่โหลดไว้แล้วต่อ และกลับมา LIVE เองเมื่อเน็ตมา |

---

## 11. ความปลอดภัย

- ชื่อผู้ถ่ายถูกทำความสะอาดฝั่งเซิร์ฟเวอร์ และแสดงผลแบบ escape ทุกจุด (กัน XSS)
- API ตรวจว่าเป็นไฟล์ JPEG จริง จำกัดขนาดไฟล์ (`MAX_UPLOAD_MB` ใน `wrangler.toml`) และรูปแบบ ID
- การซ่อน/ลบภาพต้องใช้ `ADMIN_PIN` (เปรียบเทียบแบบ constant-time + หน่วงเวลาเมื่อผิด) — **ควรตั้งให้ยาว**
- ปุ่ม "ถ่ายใหม่" ลบภาพเดิมได้ด้วย token ลับของภาพนั้นเท่านั้น (ภายใน 60 นาที)
- (แนะนำ) ตั้ง **Rate Limiting Rule** ฟรี 1 กฎใน Cloudflare WAF สำหรับ `/api/manage/*` และ `/api/upload`

---

## คำสั่งที่ใช้บ่อย

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | รันในเครื่อง (จำลอง R2) ที่ `http://localhost:8788` |
| `npm run deploy` | Deploy ขึ้น Cloudflare Pages |
| `npm run build:css` | Build Tailwind ใหม่ หลังแก้ class ใน HTML/JS |
| `npm run frames` | สร้างกรอบ PNG ตัวอย่างใหม่จาก `layouts.js` |
| `npm run build:vendor` | Bundle `qrcode` + คัดลอกฟอนต์ใหม่ |
