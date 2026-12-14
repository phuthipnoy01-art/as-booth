// ───── หน้า /admin แบบแยก (เปิดจากเมนูหลัก) ─────
// การตั้งค่าเครื่อง (กล้อง/กรอบ/การพิมพ์) เก็บในเบราว์เซอร์ของเครื่องนี้ → มีผลกับตู้ /booth บนเครื่องเดียวกัน
// ส่วน "จัดการภาพบนจอประชาสัมพันธ์" ทำงานผ่านเซิร์ฟเวอร์ → ใช้จากเครื่องไหนก็ได้
import { initAdmin } from './admin.js';
import * as camera from './camera.js';
import { getSettings } from './settings.js';
import { loadAllTemplates, onTemplatesChanged } from './templates.js';
import { Uploader } from './uploader.js';
import { toast } from './util.js';

let templates = [];
const reloadTemplates = async () => {
  templates = await loadAllTemplates();
};
onTemplatesChanged(reloadTemplates);
reloadTemplates().catch(() => {});

try {
  if (sessionStorage.getItem('asbooth.fromPortal') === '1') {
    sessionStorage.removeItem('asbooth.fromPortal');
    document.body.classList.add('portal-arrive');
  }
} catch {
  /* ignore */
}

initAdmin({
  standalone: true,
  uploader: new Uploader(),
  getTemplates: () => templates,
  reloadTemplates,
  restartCamera: async () => {
    const c = getSettings().camera;
    try {
      await camera.startCamera({ deviceId: c.deviceId, resolution: c.resolution, demo: c.demo });
    } catch (err) {
      toast(camera.cameraErrorMessage(err), 'error', 5000);
    }
  },
  releaseCamera: () => camera.stopCamera(),
  getLastResult: () => null,
  onOpenChange: (open) => {
    if (!open) location.href = '/';
  },
});
