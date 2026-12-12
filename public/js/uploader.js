// ─────────────────────────────────────────────────────────────
//  อัปโหลดภาพขึ้น Cloudflare R2 (ผ่าน /api/upload) แบบทนเน็ตหลุด
//  1) เก็บภาพลง IndexedDB ก่อนเสมอ (กันข้อมูลหาย)
//  2) พยายามอัปโหลดทันที → สำเร็จค่อยลบออกจากคิว
//  3) ล้มเหลว/ออฟไลน์ → ค้างในคิว แล้วลองใหม่ทุก 30 วินาที และเมื่อเน็ตกลับมา
// ─────────────────────────────────────────────────────────────
import { STORE_QUEUE, idb } from './db.js';
import { getSettings } from './settings.js';

const RETRY_MS = 30_000;
const TIMEOUT_MS = 90_000; // ไฟล์คมชัดสูง ~2–4 MB เผื่อเน็ตช้าในงาน

export class Uploader {
  constructor() {
    this.listeners = new Set();
    this.flushing = false;
    this.pending = 0;
    this.lastError = '';
    this.uploaded = new Map(); // id → token (สำหรับยกเลิกเมื่อกด "ถ่ายใหม่")
    this.discarded = new Set();
    window.addEventListener('online', () => this.flush());
    setInterval(() => this.flush(), RETRY_MS);
    this.refreshCount();
  }

  onStatus(fn) {
    this.listeners.add(fn);
    fn(this.status());
    return () => this.listeners.delete(fn);
  }

  status() {
    return { pending: this.pending, online: navigator.onLine, lastError: this.lastError, flushing: this.flushing };
  }

  emit() {
    const s = this.status();
    this.listeners.forEach((fn) => fn(s));
  }

  async refreshCount() {
    try {
      this.pending = await idb.count(STORE_QUEUE);
    } catch {
      this.pending = 0;
    }
    this.emit();
  }

  headers() {
    const key = getSettings().delivery.uploadKey;
    return key ? { 'X-Upload-Key': key } : {};
  }

  async send(entry) {
    const fd = new FormData();
    const photoExt = entry.blob?.type === 'image/webp' ? 'webp' : 'jpg';
    const thumbExt = entry.thumb?.type === 'image/webp' ? 'webp' : 'jpg';
    fd.append('id', entry.id);
    fd.append('photo', entry.blob, `${entry.id}.${photoExt}`);
    if (entry.thumb) fd.append('thumb', entry.thumb, `${entry.id}-thumb.${thumbExt}`);
    fd.append('nickname', entry.meta.nickname || '');
    fd.append('show', entry.meta.show ? '1' : '0');
    fd.append('createdAt', entry.meta.createdAt);
    fd.append('layout', entry.meta.layout || '');
    if (entry.meta.filter) fd.append('filter', entry.meta.filter);
    if (entry.token) fd.append('token', entry.token);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: fd, headers: this.headers(), signal: ctrl.signal });
      let data = {};
      try {
        data = await res.json();
      } catch {
        /* ignore */
      }
      if (!res.ok) {
        const err = new Error(data.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * ส่งภาพเข้าคิวและพยายามอัปโหลดทันที
   * @returns {'uploaded'|'queued'|'rejected'}
   */
  async submit(entry) {
    await idb.put(STORE_QUEUE, { ...entry, tries: 0, queuedAt: Date.now() });
    await this.refreshCount();
    return this.tryOne(entry.id);
  }

  async tryOne(id) {
    const entry = await idb.get(STORE_QUEUE, id);
    if (!entry) return this.uploaded.has(id) ? 'uploaded' : 'rejected';
    if (!navigator.onLine) return 'queued';
    try {
      await this.send(entry);
      await idb.delete(STORE_QUEUE, id);
      this.uploaded.set(id, entry.token);
      this.lastError = '';
      await this.refreshCount();
      if (this.discarded.has(id)) this.discard(id); // กด "ถ่ายใหม่" ระหว่างอัปโหลด
      return 'uploaded';
    } catch (err) {
      this.lastError = err.message;
      // ข้อมูลเสีย (400/413/415) → ไม่ต้องลองซ้ำ แต่เก็บไฟล์ไว้ในคิวให้ผู้ดูแลดาวน์โหลดได้
      if ([400, 413, 415].includes(err.status)) {
        await idb.put(STORE_QUEUE, { ...entry, tries: (entry.tries || 0) + 1, failed: true, error: err.message });
        this.emit();
        return 'rejected';
      }
      await idb.put(STORE_QUEUE, { ...entry, tries: (entry.tries || 0) + 1, error: err.message });
      this.emit();
      return 'queued';
    }
  }

  async flush() {
    if (this.flushing || !navigator.onLine || !getSettings().delivery.upload) return;
    this.flushing = true;
    this.emit();
    try {
      const all = (await idb.getAll(STORE_QUEUE)).filter((e) => !e.failed).sort((a, b) => a.queuedAt - b.queuedAt);
      for (const e of all) {
        const r = await this.tryOne(e.id);
        if (r === 'queued') break; // ยังออฟไลน์/เซิร์ฟเวอร์มีปัญหา → รอรอบถัดไป
      }
    } catch (err) {
      console.warn('flush error', err);
    } finally {
      this.flushing = false;
      await this.refreshCount();
    }
  }

  /** ยกเลิกภาพ (กด "ถ่ายใหม่") — ลบจากคิว หรือขอให้เซิร์ฟเวอร์ลบด้วย token */
  async discard(id) {
    this.discarded.add(id);
    const queued = await idb.get(STORE_QUEUE, id).catch(() => null);
    if (queued) {
      await idb.delete(STORE_QUEUE, id);
      await this.refreshCount();
    }
    const token = this.uploaded.get(id);
    if (!token) return;
    try {
      await fetch('/api/upload', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...this.headers() },
        body: JSON.stringify({ id, token }),
      });
      this.uploaded.delete(id);
    } catch {
      /* ไม่เป็นไร — ผู้ดูแลลบเองได้ภายหลัง */
    }
  }

  listQueue() {
    return idb.getAll(STORE_QUEUE);
  }

  async removeFromQueue(id) {
    await idb.delete(STORE_QUEUE, id);
    await this.refreshCount();
  }
}
