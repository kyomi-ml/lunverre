// Capture the real UI in a disposable profile. Render the captured sequence with film.py.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { serve } from '../server/index.js';
import { openProfile, transaction } from '../server/profile.js';
import { mutate } from '../server/data.js';

fs.mkdirSync('build', { recursive: true });
fs.mkdirSync('media', { recursive: true });
fs.mkdirSync('dist', { recursive: true });
const dir = fs.mkdtempSync('build/preview-');
const db = openProfile(dir);
mutate(db, 'prefs', { version: 1, patch: { welcome: false, autoBackup: false } });
const titles = [
  'Камера Leica M6',
  'Камера Nikon FM2',
  'Камера Canon AE-1',
  'Альбом для снимков',
  'Проигрыватель',
  'Портативный рекордер',
  'Серебряное кольцо',
  'Объектив 50 мм',
  'Перьевая ручка',
  'Мини-проектор',
  'Фотоаппарат',
  'Винтажная оптика',
  'Студийные наушники',
  'Пластинка • Jazz',
  'Радиоприёмник',
  'Часы с автоподзаводом',
  'Механическая клавиатура',
  'Объектив 35 мм',
  'Камера среднего формата',
  'Плёночный сканер',
  'Набор светофильтров',
  'Компактный штатив',
  'Кожаная обложка',
  'Настольная лампа',
  'Наушники',
  'Камера для поездок',
  'Аудиоплеер',
  'Объектив 85 мм',
];
const now = Date.now();
transaction(db, () => {
  for (const [i, title] of titles.entries()) {
    const price = [
      48900, 34800, 21900, 2200, 24000, 12700, 13900, 22400, 9300, 17000, 26900, 9800, 12300, 5300, 9400, 36700, 9150, 17000, 45000, 22000, 1800, 4100, 3150,
      8400, 16900, 21000, 11300, 31500,
    ][i];
    const ts = now - Math.floor((i + 2) / 4) * 86400000 - i * 51000;
    db.prepare('INSERT INTO entries(id,title,folded,price,watched,note,target,mark,ts) VALUES(?,?,?,?,?,?,?,?,?)').run(
      i + 1,
      title,
      title.toLowerCase(),
      price,
      +(i % 3 !== 1),
      i === 0 ? 'Хромированный корпус, объектив 50 мм.' : '',
      i % 3 === 1 ? null : Math.round(price * 0.9),
      i % 4 === 0 ? 'favorite' : null,
      ts
    );
    for (let j = 0; j < 12; j++)
      db.prepare('INSERT INTO prices VALUES(?,?,?)').run(
        i + 1,
        ts - (11 - j) * 86400000,
        Math.round(price * (1 + (11 - j) * 0.018 * (1 + 0.5 * Math.cos(j + i))))
      );
    db.prepare('INSERT INTO events(kind,entity,ts,seen) VALUES(?,?,?,?)').run(i % 3 ? 'created' : 'updated', i + 1, ts, i % 6 === 0 ? null : ts);
  }
  for (let j = 0; j < 38; j++)
    db.prepare("INSERT INTO events(kind,entity,ts,seen) VALUES('created',?,?,?)").run(
      (j % titles.length) + 1,
      now - ((j * 3) % 29) * 86400000 - j * 2800000,
      now
    );
});
db.close();
const app = await serve(dir);
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-timer-throttling'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
page.setDefaultTimeout(7500);
const delay = (n) => page.waitForTimeout(n);
const mark = fs.readFileSync('lunverre/web/public/mark.svg', 'utf8');
const layers = Array.from(
  { length: 48 },
  (_, i) =>
    '<ellipse cx="' +
    (1000 + i * 5) +
    '" cy="' +
    (500 - i * 2) +
    '" rx="' +
    (752 + i * 4) +
    '" ry="' +
    (95 + i * 5) +
    '" transform="rotate(-21 960 420)" fill="none" stroke="white" opacity="' +
    (0.25 - i * 0.004) +
    '" stroke-width="1"/>'
).join('');
const lines = '<svg viewBox="0 0 1600 850" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none">' + layers + '</svg>';
const style =
  'font-family:"Segoe UI Variable","Segoe UI",sans-serif;color:white;background:radial-gradient(ellipse at 70% 8%,#37383b 0%,#151517 35%,#070709 75%);overflow:hidden';
const logo =
  '<div style="width:92px;height:92px;padding:17px;border-radius:27px;background:linear-gradient(155deg,#57575a,#111 60%,#222);box-shadow:inset 0 1.5px 2px #fff9,inset 0 0 1px 1px #fff3,0 16px 40px #0009">' +
  mark +
  '</div>';
const title =
  '<div style="font-size:120px;letter-spacing:-7px;font-weight:600;line-height:1.04;background:linear-gradient(#fff 25%,#acadb3 97%);color:transparent;background-clip:text">Lunverre</div>';
const button = (name) => page.getByRole('button', { name, exact: true }).first();
const errors = [];
page.on('pageerror', (e) => errors.push(e.name));
let capture;
try {
  await page.goto(app.origin + '#' + app.token);
  await page.locator('.stats').waitFor();
  await delay(800);
  const overview = await page.screenshot({ path: 'media/overview.png' });
  const poster = await browser.newPage({ viewport: { width: 1800, height: 680 } });
  await poster.setContent(
    '<style>*{box-sizing:border-box}body{margin:0;' +
      style +
      ';height:100vh}</style>' +
      lines +
      '<div style="position:absolute;left:92px;top:104px">' +
      logo +
      '<div style="height:34px"></div>' +
      title +
      '<div style="font-size:37px;line-height:1.33;margin-top:27px;letter-spacing:-1px;color:#ddd">Ваша коллекция.<br>Цены, цели и заметки.</div>' +
      '<div style="margin-top:57px;display:flex;align-items:center;gap:18px;color:#c5c6cc;font-weight:500;letter-spacing:3.3px;font-size:19px"><span style="display:inline-block;width:38px;height:1px;background:silver"></span>WINDOWS &nbsp; / &nbsp; 3.0</div></div>' +
      '<img style="position:absolute;width:1100px;top:62px;left:677px;border:1px solid #fff4;border-radius:30px;box-shadow:-16px 14px 80px #000b,0 0 48px #fff1;transform-origin:top left;transform:perspective(2200px) rotateY(-7deg) rotateZ(-2deg)" src="data:image/png;base64,' +
      overview.toString('base64') +
      '">'
  );
  await poster.screenshot({ path: 'media/cover.png' });
  await poster.close();
  if (process.argv.includes('--cover')) {
    console.log('Cover ready');
  } else {
    // Record the interface without the cursor. The renderer interpolates camera and input at 60 fps.
    const dest = 'build/tour';
    fs.mkdirSync(dest, { recursive: true });
    const ident = await browser.newPage({ viewport: { width: 950, height: 370 } });
    for (const [i, subtitle] of ['Личная коллекция для Windows', 'Windows x64     ·     github.com/kyomi-ml/lunverre'].entries()) {
      await ident.setContent(
        '<style>*{box-sizing:border-box}body{margin:0;color:white;font-family:"Segoe UI";height:100vh;display:grid;place-items:center}</style><div style="text-align:center;display:grid;justify-items:center;gap:26px">' +
          logo +
          title +
          '<div style="font-size:30px;color:#dedee4;white-space:pre">' +
          subtitle +
          '</div></div>'
      );
      await ident.screenshot({ path: dest + '/ident' + i + '.png', omitBackground: true });
    }
    await ident.close();
    const cdp = await page.context().newCDPSession(page);
    const frames = [],
      actions = [];
    cdp.on('Page.screencastFrame', (e) => {
      void cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
      frames.push({ time: e.metadata.timestamp, buf: Buffer.from(e.data, 'base64') });
    });
    const beat = async (t, el, key) => {
      let xy = null;
      if (el) {
        await el.scrollIntoViewIfNeeded();
        const b = await el.boundingBox();
        if (!b) throw Error('Missing element');
        xy = [b.x + b.width / 2, b.y + b.height / 2];
        await page.mouse.move(...xy);
      }
      const time = Date.now() / 1000;
      if (el) await page.mouse.click(...xy);
      else await page.keyboard.press(key);
      actions.push({ time, t, xy });
      await delay(720);
    };
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 98, maxWidth: 1600, maxHeight: 1000, everyNthFrame: 1 });
    capture = cdp;
    await delay(800);
    await beat(4, page.locator('[role=radio]').last());
    await page.waitForFunction(() => document.querySelectorAll('.chart button').length === 30);
    await beat(6, button('Каталог'));
    await page.locator('.entry').first().waitFor();
    const compare = page.locator('.entry').getByRole('button', { name: /^Сравнить · / });
    for (let i = 0; i < 3; i++) await beat(7.5 + i * 0.75, compare.nth(i));
    await beat(10, button('Сравнить · 3/3'));
    await page.locator('dialog').first().waitFor();
    await beat(12.5, null, 'Escape');
    await beat(13.5, button('Наблюдение'));
    await beat(15, page.locator('.entry .title').first());
    await page.locator('dialog textarea').waitFor();
    await beat(17.5, null, 'Escape');
    await beat(18, null, 'Control+k');
    await page.locator('dialog input').pressSequentially('объектив', { delay: 95 });
    await page
      .locator('.commands')
      .getByText(/Объектив 50 мм/)
      .first()
      .waitFor();
    await delay(550);
    await beat(21, null, 'Escape');
    await beat(22, button('Аналитика'));
    await beat(24.5, button('Обзор'));
    await beat(25.5, button('Настроить'));
    await beat(27.5, button('Отмена'));
    await delay(900);
    await cdp.send('Page.stopScreencast');
    capture = null;
    if (errors.length || frames.length < 50 || frames[0].time > actions[0].time) throw Error('Capture timeline invalid');
    for (const [i, frame] of frames.entries()) fs.writeFileSync(dest + '/' + i + '.jpg', frame.buf);
    fs.writeFileSync(dest + '/timeline.json', JSON.stringify({ frames: frames.map((f) => f.time), actions }));
    console.log(
      'UI frames',
      frames.length,
      actions.map((a) => [a.t, a.xy])
    );
  }
} finally {
  if (capture) await capture.send('Page.stopScreencast').catch(() => {});
  await browser.close();
  await app.close();
}
