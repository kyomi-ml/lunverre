import fs from 'node:fs';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const p = await browser.newPage();
  const svg = fs.readFileSync('lunverre/web/public/mark.svg', 'utf8');
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256],
    header = Buffer.alloc(6 + 16 * sizes.length),
    images = [];
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let pos = header.length;
  for (const [i, n] of sizes.entries()) {
    await p.setViewportSize({ width: n, height: n });
    await p.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>' + svg);
    const png = await p.screenshot({ omitBackground: true });
    const at = 6 + 16 * i;
    header[at] = header[at + 1] = n % 256;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(pos, at + 12);
    images.push(png);
    pos += png.length;
  }
  fs.writeFileSync('build/lunverre.ico', Buffer.concat([header, ...images]));
} finally {
  await browser.close();
}
