import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { serve } from '../server/index.js';
fs.mkdirSync('build', { recursive: true });
const dir = fs.mkdtempSync('build/interaction-');
const db = openProfile(dir);
mutate(db, 'prefs', { version: 1, patch: { welcome: false, autoBackup: false } });
for (let i = 1; i <= 130; i++) mutate(db, 'entry', { title: 'Item ' + i, price: i, watched: 1 });
for (let i = 0; i < 60; i++) db.prepare('INSERT INTO records VALUES (?,?,?,?,?)').run('orders', String(300 + i), 'Завершён', 4200, Date.now() + i);
db.close();
const s = await serve(dir),
  browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
p.setDefaultTimeout(7500);
p.on('pageerror', (e) => errors.push(e.message));
const button = (name) => p.getByRole('button', { name, exact: true }).first();
const click = (name) => button(name).click();
const shot = async (n) => {
  await p.waitForTimeout(300);
  await p.screenshot({ path: 'build/' + n + '.png' });
};
const server = async (path) => (await fetch(s.origin + '/api/' + path, { headers: { 'X-Lunverre': s.token } })).json();
try {
  const started = Date.now();
  await p.goto(s.origin + '#' + s.token);
  await p.locator('.stats').waitFor();
  const firstView = Date.now() - started;
  await p.locator('header canvas').first().waitFor({ state: 'attached' });
  await p.waitForTimeout(600);
  const glass = await p
    .locator('header canvas')
    .first()
    .evaluate((el) => [el.width, el.height]);
  await p.evaluate(() => {
    const costs = [],
      inputs = [];
    let last, down;
    window.stop = false;
    window.addEventListener('pointermove', () => {
      down = performance.now();
    });
    function frame(t) {
      if (last) costs.push(t - last);
      if (down) {
        inputs.push(performance.now() - down);
        down = null;
      }
      last = t;
      if (!window.stop) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    window.fin = () => {
      window.stop = true;
      const stats = (a) => ({
        count: a.length,
        p95: a.sort((x, y) => x - y)[Math.floor(a.length * 0.95)],
        max: a.at(-1),
        over25: a.filter((x) => x > 25).length,
      });
      return { frames: stats(costs), inputs: stats(inputs) };
    };
  });
  const a = await p.locator('[role=radio]').first().boundingBox(),
    b = await p.locator('[role=radio]').last().boundingBox();
  const y = a.y + a.height / 2;
  await p.mouse.move(a.x + 20, y);
  await p.mouse.down();
  for (let n = 0; n < 6; n++) await p.mouse.move((n % 2 ? a.x : b.x) + 20, y, { steps: 20 });
  await p.mouse.move(b.x + 20, y, { steps: 14 });
  await p.mouse.up();
  await p.waitForTimeout(1100);
  const stats = await p.evaluate(() => window.fin());
  console.log({ firstView, glass, ...stats });
  fs.writeFileSync('build/lens.json', JSON.stringify({ firstView, glass, ...stats }));
  await p.locator('[role=radio]').last().click();
  await p.waitForFunction(() => document.querySelectorAll('.chart button').length === 30);
  await click('Настроить');
  await p.locator('.editing button[aria-label="Ниже"]').first().click();
  await p.locator('.editing select').first().selectOption('12');
  await click('Сохранить');
  await p.locator('.editing').first().waitFor({ state: 'detached' });
  await p.reload();
  await p.locator('.widget').first().waitFor();
  assert.match(await p.locator('.widget').first().getAttribute('class'), /activity/);
  await p.keyboard.press('Control+k');
  await p.locator('dialog input').fill('Item 128');
  await p
    .locator('.commands')
    .getByText(/Item 128 · #128/)
    .first()
    .waitFor();
  await p.keyboard.press('Enter');
  await p.locator('.sheet textarea').fill('Memo');
  await shot('inspector');
  await click('Сохранить');
  await p.locator('.sheet').waitFor({ state: 'detached' });
  assert.equal((await server('entry?id=128')).note, 'Memo');
  await click('Карточки');
  await p.locator('.cards .entry').first().waitFor();
  await p.reload();
  await p.locator('.cards .entry').first().waitFor();
  for (let i = 0; i < 4; i++)
    await p
      .locator('.entry')
      .getByRole('button', { name: /^Сравнить · / })
      .nth(i)
      .click();
  await click('Заменить');
  await click('Сравнить · 3/3');
  await p.keyboard.press('Escape');
  await click('Заказы');
  await p.locator('.archive-row').first().click();
  await p.locator('textarea').fill('Заметка QA');
  await click('Сохранить заметку');
  await p.locator('dialog').waitFor({ state: 'detached' });
  await p.locator('.archive-row').first().click();
  assert.equal(await p.locator('textarea').inputValue(), 'Заметка QA');
  await p.keyboard.press('Escape');
  const [file] = await Promise.all([p.waitForEvent('download'), click('Экспорт CSV')]);
  assert.equal(fs.readFileSync(await file.path(), 'utf8').split('\r\n').length, 61);
  await click('Уведомления');
  await p.locator('.eventrow').first().waitFor();
  await click('Прочитать показанные');
  await p.locator('.eventrow.seen').first().waitFor();
  assert.equal((await server('me')).unread, 102);
  await click('Прочитать все');
  await p.waitForFunction(() => !document.querySelector('header em'));
  await click('Настройки');
  await click('Оформление');
  await p.getByLabel('Анимации').uncheck();
  await p.locator('.still').waitFor();
  await p.getByLabel('Liquid Glass').uncheck();
  await p.locator('.solid').waitFor();
  await click('Данные');
  const [config] = await Promise.all([p.waitForEvent('download'), click('Экспорт JSON')]);
  await p.locator('input[type=file]').setInputFiles(await config.path());
  await click('Применить');
  await p.locator('dialog').waitFor({ state: 'detached' });
  assert.ok((await server('copies')).length > 0);
  await click('Основные');
  await p.getByRole('combobox', { name: 'Язык', exact: true }).selectOption('en');
  await click('Overview');
  await p.locator('.hero').waitFor();
  await p.keyboard.press('Control+k');
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Interaction QA passed');
} catch (e) {
  await shot('interaction-error');
  console.log(errors);
  throw e;
} finally {
  await browser.close();
  await s.close();
}
