// ───── จัดการเว็บแคม (getUserMedia) + กล้องจำลองสำหรับทดสอบ ─────

const RESOLUTIONS = {
  '1080p': { width: 1920, height: 1080 },
  '720p': { width: 1280, height: 720 },
  '2160p': { width: 3840, height: 2160 }, // 4K (ถ้ากล้องไม่รองรับ เบราว์เซอร์จะเลือกความละเอียดสูงสุดที่ทำได้)
};

let stream = null;
let demoTimer = null;

export const getStream = () => stream;

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}

export function stopCamera() {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

/**
 * เปิดกล้อง
 * @param {{deviceId?:string, resolution?:string, demo?:boolean, onEnded?:Function}} opts
 */
export async function startCamera({ deviceId = '', resolution = '1080p', demo = false, onEnded } = {}) {
  stopCamera();
  const res = RESOLUTIONS[resolution] || RESOLUTIONS['1080p'];

  if (demo) {
    stream = createDemoStream(res);
    return { stream, demo: true };
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('เบราว์เซอร์นี้ไม่รองรับกล้อง (ต้องเปิดผ่าน HTTPS หรือ localhost)'), { name: 'NotSupportedError' });
  }

  const base = { width: { ideal: res.width }, height: { ideal: res.height }, frameRate: { ideal: 30 } };
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: deviceId ? { ...base, deviceId: { exact: deviceId } } : base,
    });
  } catch (err) {
    // กล้องที่เลือกไว้หายไป → ลองกล้องตัวไหนก็ได้
    if (deviceId && ['OverconstrainedError', 'NotFoundError'].includes(err.name)) {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: base });
    } else {
      throw err;
    }
  }
  const track = stream.getVideoTracks()[0];
  if (track && onEnded) track.addEventListener('ended', onEnded, { once: true });
  return { stream, demo: false, label: track?.label || '', settings: track?.getSettings?.() || {} };
}

export async function attachVideo(video) {
  if (!video || !stream) return;
  if (video.srcObject !== stream) video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  try {
    await video.play();
  } catch {
    /* autoplay ถูกบล็อก — จะเล่นเมื่อผู้ใช้แตะจอ */
  }
}

export function detachVideo(video) {
  if (video && video.srcObject) video.srcObject = null;
}

export function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'ไม่ได้รับอนุญาตให้ใช้กล้อง — กดไอคอนกล้องที่แถบที่อยู่ แล้วเลือก "อนุญาต"';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'ไม่พบเว็บแคม — ตรวจสอบสาย USB หรือเลือกกล้องใหม่ในหน้า Admin';
    case 'NotReadableError':
    case 'AbortError':
      return 'กล้องถูกใช้งานโดยโปรแกรมอื่นอยู่ (เช่น Zoom/LINE) — ปิดโปรแกรมนั้นแล้วลองใหม่';
    case 'NotSupportedError':
      return err.message;
    default:
      return `เปิดกล้องไม่สำเร็จ: ${err?.message || err}`;
  }
}

/** กล้องจำลอง: ภาพเคลื่อนไหวจาก canvas สำหรับทดสอบระบบเมื่อไม่มีเว็บแคม */
function createDemoStream({ width, height }) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  const t0 = performance.now();
  const draw = () => {
    const t = (performance.now() - t0) / 1000;
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, `hsl(${(t * 20) % 360} 70% 62%)`);
    g.addColorStop(1, `hsl(${(t * 20 + 120) % 360} 70% 52%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    // ลวดลายพื้นหลัง
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    for (let i = 0; i < 14; i++) {
      const x = ((i * 173 + t * 60) % (width + 200)) - 100;
      const y = (i * 97) % height;
      ctx.beginPath();
      ctx.arc(x, y, 40 + (i % 4) * 25, 0, Math.PI * 2);
      ctx.fill();
    }
    // คนจำลอง (ขยับเล็กน้อย) — มีป้าย "L" เพื่อดูว่ากลับด้านหรือไม่
    const cx = width / 2 + Math.sin(t * 1.2) * width * 0.06;
    const cy = height * 0.5 + Math.sin(t * 2.1) * 10;
    const s = height * 0.22;
    ctx.fillStyle = '#ffe0c7';
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.4, s * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#312e81';
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 1.55, s * 1.25, s * 1.05, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#1e1b4b';
    ctx.beginPath();
    ctx.arc(cx - s * 0.22, cy - s * 0.5, s * 0.07, 0, Math.PI * 2);
    ctx.arc(cx + s * 0.22, cy - s * 0.5, s * 0.07, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e1b4b';
    ctx.lineWidth = s * 0.06;
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.3, s * 0.25, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.font = `700 ${Math.round(height * 0.045)}px Prompt, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText('◀ L  กล้องจำลอง (DEMO)', width * 0.04, height * 0.09);
    ctx.textAlign = 'right';
    ctx.fillText(new Date().toLocaleTimeString('th-TH'), width * 0.96, height * 0.09);
  };
  draw();
  demoTimer = setInterval(draw, 1000 / 30);
  return c.captureStream(30);
}
