// สร้างไฟล์ vendor ที่ฝั่ง Client ต้องใช้ (ทำงานได้แม้ออฟไลน์ ไม่พึ่ง CDN)
//   1) bundle ไลบรารี `qrcode` เป็น ES Module  -> public/js/vendor/qrcode.mjs
//   2) คัดลอกฟอนต์ Prompt (ไทย + ละติน)        -> public/fonts/
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [join(root, 'node_modules/qrcode/lib/browser.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  platform: 'browser',
  target: ['chrome100', 'safari15'],
  outfile: join(root, 'public/js/vendor/qrcode.mjs'),
  legalComments: 'inline',
});
console.log('✓ public/js/vendor/qrcode.mjs');

const fontsDir = join(root, 'public/fonts');
mkdirSync(fontsDir, { recursive: true });
for (const subset of ['thai', 'latin']) {
  for (const weight of [400, 500, 700, 800]) {
    const file = `prompt-${subset}-${weight}-normal.woff2`;
    copyFileSync(join(root, 'node_modules/@fontsource/prompt/files', file), join(fontsDir, file));
  }
}
console.log('✓ public/fonts/prompt-*.woff2');
