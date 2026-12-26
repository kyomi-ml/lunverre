import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { sections } from '../shared.js';
import { openProfile, transaction } from '../server/profile.js';
import { serve } from '../server/index.js';
import { mutate } from '../server/data.js';
import { archives } from '../server/copies.js';
const name = process.argv[2] || 'current';
const out = 'build/' + name;
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync('build/screens-');
const d = openProfile(dir);
const titles = [
  'Камера Leica M6',
  'Студийный монитор',
  'Киноплёнка 35 мм',
  'Набор оптики',
  'Серебряный браслет',
  'Виниловая пластинка',
  'Наушники',
  'Объектив 50 мм',
  'Портативный рекордер',
  'Клавиатура',
  'Коллекционный журнал',
  'Световая панель',
];
const now = Date.now();
mutate(d, 'prefs', {
  version: 1,
  patch: {
    welcome: false,
    presets: [
      { name: 'Фотостудия', q: '', min: 1000, max: 32000 },
      { name: 'Оптика', q: 'объектив', min: null, max: null },
    ],
  },
});
transaction(d, () => {
  for (let i = 0; i < 91; i++) {
    const id = i + 1,
      ts = now - Math.floor((90 - i) / 4) * 86400000 - (90 - i) * 9000;
    const price = (((93 * i) % 38) + 1) * 1300;
    d.prepare('INSERT INTO entries(id,title,folded,price,watched,note,target,mark,ts) VALUES(?,?,?,?,?,?,?,?,?)').run(
      id,
      titles[i % 12],
      titles[i % 12].toLowerCase(),
      price,
      +(i % 3 === 0),
      i % 3 ? '' : 'Сравнить с предыдущей ценой',
      i % 3 ? null : price - 500,
      i % 4 === 0 ? 'favorite' : null,
      ts
    );
    for (let j = 0; j < 12; j++) d.prepare('INSERT INTO prices VALUES(?,?,?)').run(id, ts - (11 - j) * 3600000, price + (11 - j) * 110 * Math.sin(j));
    const day = Math.floor((90 - i) / 4);
    if (i % 4 <= day % 4 || day === 0)
      d.prepare('INSERT INTO events(kind,entity,ts,seen) VALUES(?,?,?,?)').run(i % 3 ? 'created' : 'updated', id, ts, i > 84 ? null : now);
    if (i % 3 === 0) d.prepare('INSERT INTO records VALUES (?,?,?,?,?)').run('orders', String(13280 + i), i % 2 ? 'Оплачено' : 'Завершён', price, ts);
    if (i % 12 === 0) d.prepare('INSERT INTO records VALUES (?,?,?,?,?)').run('refund_requests', String(13280 + i), 'Завершён', null, ts);
    if (i < 4) d.prepare('INSERT INTO records VALUES (?,?,?,?,?)').run('nfa_accounts', String(100 + i), 'Архив', null, ts);
    if (i % 4 === 0) d.prepare('INSERT INTO records VALUES (?,?,?,?,?)').run('bonus_log', String(id), 'OK', i + 5, ts);
  }
});
await archives(dir, d).save();
d.close();
const s = await serve(dir),
  browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage({ viewport: { width: 1330, height: 875 }, colorScheme: 'dark' });
const size = process.argv[3] ? +process.argv[3] : 1330;
await p.setViewportSize({ width: size, height: size < 1000 ? 700 : 875 });
p.on('pageerror', (e) => console.error(e.message));
p.setDefaultTimeout(4000);
try {
  if (process.argv.includes('--trace-callbacks')) {
    p.on('console', (m) => {
      if (m.text().startsWith('frame diagnostic')) console.log(m.text().slice(0, 480));
    });
    await p.addInitScript(() => {
      for (const [ctx, keys] of [
        [
          WebGL2RenderingContext,
          ['getProgramParameter', 'useProgram', 'texImage2D', 'getUniformLocation', 'texSubImage2D', 'drawArrays', 'generateMipmap', 'checkFramebufferStatus'],
        ],
        [CanvasRenderingContext2D, ['drawImage', 'getImageData', 'putImageData']],
      ]) {
        for (const key of keys) {
          const orig = ctx.prototype[key];
          ctx.prototype[key] = function (...args) {
            const time = performance.now();
            try {
              return orig.apply(this, args);
            } finally {
              const ms = performance.now() - time;
              if (ms > 7) console.log('frame diagnostic', key, Math.round(ms), this.canvas.width, this.canvas.height);
            }
          };
        }
      }
      const orig = window.requestAnimationFrame.bind(window);
      const start = performance.now();
      window.requestAnimationFrame = (cb) =>
        orig((t) => {
          const a = performance.now();
          try {
            cb(t);
          } finally {
            const ms = performance.now() - a;
            if (ms > 16) console.log('frame diagnostic', Math.round(a - start), ms, cb.toString().slice(0, 240));
          }
        });
    });
  }
  await p.goto(s.origin + '#' + s.token);
  await p.locator('header').waitFor();
  await p.waitForTimeout(process.argv.includes('--warm') ? 2500 : 600);
  const stats = await p.evaluate(async (stress) => {
    const traces = [];
    const detail = new PerformanceObserver((entries) =>
      traces.push(
        ...entries
          .getEntries()
          .map((e) => [
            Math.round(e.duration),
            Math.round(e.blockingDuration),
            Math.round(e.styleAndLayoutStart - e.startTime),
            document.querySelector('.content')?.dataset.page,
            e.scripts?.map((s) => [s.invoker, Math.round(s.duration)]),
          ])
      )
    );
    if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) detail.observe({ type: 'long-animation-frame' });
    let done = false;
    const costs = [],
      long = [];
    const observer = new PerformanceObserver((e) => long.push(...e.getEntries().map((t) => t.duration)));
    observer.observe({ type: 'longtask' });
    const start = performance.now();
    let last = start;
    function frame(t) {
      if (last > start) costs.push(t - last);
      last = t;
      if (!done) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    for (let i = 0; i < (stress ? 100 : 12); i++) {
      document.querySelectorAll('nav button')[[2, 3, 4, 0][i % 4]].click();
      await new Promise((r) => setTimeout(r, stress ? 160 : 350));
    }
    done = true;
    detail.disconnect();
    observer.disconnect();
    return { frames: costs.length, p95: costs.sort((a, b) => a - b)[Math.floor(0.95 * costs.length)], slow: costs.filter((v) => v > 25).length, long, traces };
  }, process.argv.includes('--stress'));
  console.log(JSON.stringify({ ...stats, traces: stats.traces.slice(0, 6) }));
  fs.writeFileSync(out + '/frames.json', JSON.stringify(stats));
  for (const tab of sections) {
    await p.goto(s.origin + '?tab=' + tab);
    await p.locator('header').waitFor();
    await p.waitForTimeout(380);
    await p.screenshot({ path: out + '/' + tab + '.png' });
    const delta = await p.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth);
    if (delta > 1)
      console.error(
        tab,
        delta,
        await p.locator('main').evaluate((el) =>
          Array.from(el.querySelectorAll('*'))
            .filter((x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right + 1)
            .slice(0, 6)
            .map((x) => [x.tagName, x.className, x.offsetWidth])
        )
      );
  }
  await p.setViewportSize({ width: 1320, height: 1160 });
  await p.setContent(
    '<style>body{margin:0;display:grid;grid-template-columns:repeat(3,440px);background:black}img{width:440px;height:290px}</style>' +
      sections.map((x) => '<img src="data:image/png;base64,' + fs.readFileSync(out + '/' + x + '.png').toString('base64') + '">').join('')
  );
  await p.screenshot({ path: out + '/all.png' });
} finally {
  await browser.close();
  await s.close();
}
