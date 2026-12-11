// ───── คีย์บอร์ดบนจอ (ไทย/อังกฤษ) สำหรับตู้ที่เป็นจอสัมผัสล้วน ─────
import { esc } from './util.js';
import { icon } from './icons.js';

const LAYOUTS = {
  th: [
    ['ๅ', '/', '-', 'ภ', 'ถ', 'ุ', 'ึ', 'ค', 'ต', 'จ', 'ข', 'ช'],
    ['ๆ', 'ไ', 'ำ', 'พ', 'ะ', 'ั', 'ี', 'ร', 'น', 'ย', 'บ', 'ล'],
    ['ฟ', 'ห', 'ก', 'ด', 'เ', '้', '่', 'า', 'ส', 'ว', 'ง'],
    ['ผ', 'ป', 'แ', 'อ', 'ิ', 'ื', 'ท', 'ม', 'ใ', 'ฝ'],
  ],
  thShift: [
    ['+', '๑', '๒', '๓', '๔', 'ู', '฿', '๕', '๖', '๗', '๘', '๙'],
    ['๐', '"', 'ฎ', 'ฑ', 'ธ', 'ํ', '๊', 'ณ', 'ฯ', 'ญ', 'ฐ', ','],
    ['ฤ', 'ฆ', 'ฏ', 'โ', 'ฌ', '็', '๋', 'ษ', 'ศ', 'ซ', '.'],
    ['(', ')', 'ฉ', 'ฮ', 'ฺ', '์', '?', 'ฒ', 'ฬ', 'ฦ'],
  ],
  en: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-'],
  ],
  enShift: [
    ['!', '@', '#', '&', '(', ')', '/', '+', "'", '_'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '?'],
  ],
};

export class OnScreenKeyboard {
  /** @param {HTMLElement} container  @param {HTMLInputElement} input */
  constructor(container, input) {
    this.el = container;
    this.input = input;
    this.lang = 'th';
    this.shift = false;
    this.el.classList.add('osk');
    this.el.addEventListener('pointerdown', (e) => {
      const key = e.target.closest('[data-k]');
      if (!key) return;
      e.preventDefault(); // ไม่ให้ input เสีย focus
      this.press(key.dataset.k);
    });
    this.render();
  }

  layout() {
    return LAYOUTS[this.lang + (this.shift ? 'Shift' : '')];
  }

  render() {
    const rows = this.layout()
      .map((row) => `<div class="osk-row">${row.map((k) => `<button type="button" class="osk-key" data-k="${esc(k)}">${esc(k)}</button>`).join('')}</div>`)
      .join('');
    this.el.innerHTML = `${rows}
      <div class="osk-row">
        <button type="button" class="osk-key wide ${this.shift ? 'on' : ''}" data-k="{shift}">⇧ Shift</button>
        <button type="button" class="osk-key wide" data-k="{lang}">${this.lang === 'th' ? 'ABC' : 'ไทย'}</button>
        <button type="button" class="osk-key space" data-k=" ">เว้นวรรค</button>
        <button type="button" class="osk-key wide" data-k="{bksp}" aria-label="ลบ">${icon('backspace', 'w-7 h-7 mx-auto')}</button>
        <button type="button" class="osk-key wide" data-k="{clear}">ล้าง</button>
      </div>`;
  }

  press(k) {
    const inp = this.input;
    if (k === '{shift}') {
      this.shift = !this.shift;
      return this.render();
    }
    if (k === '{lang}') {
      this.lang = this.lang === 'th' ? 'en' : 'th';
      this.shift = false;
      return this.render();
    }
    const start = inp.selectionStart ?? inp.value.length;
    const end = inp.selectionEnd ?? inp.value.length;
    let v = inp.value;
    let caret = start;
    if (k === '{bksp}') {
      if (start !== end) v = v.slice(0, start) + v.slice(end);
      else if (start > 0) {
        v = v.slice(0, start - 1) + v.slice(start);
        caret = start - 1;
      }
    } else if (k === '{clear}') {
      v = '';
      caret = 0;
    } else {
      const max = inp.maxLength > 0 ? inp.maxLength : 999;
      if (v.length - (end - start) + k.length > max) return;
      v = v.slice(0, start) + k + v.slice(end);
      caret = start + k.length;
      if (this.shift) {
        this.shift = false;
        this.render();
      }
    }
    inp.value = v;
    try {
      inp.setSelectionRange(caret, caret);
    } catch {
      /* ignore */
    }
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
