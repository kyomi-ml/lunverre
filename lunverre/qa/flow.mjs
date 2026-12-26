import { chromium } from '@playwright/test';
import { serve } from '../server/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
fs.mkdirSync('build', { recursive: true });
const dir = fs.mkdtempSync('build/ui-');
let s = await serve(dir);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const outside = [];
async function localOnly(page) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === s.origin) return route.continue();
    outside.push(url.protocol);
    return route.abort();
  });
}
const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
p.setDefaultTimeout(5000);
p.on('pageerror', (e) => errors.push(e.message));
p.on('response', (r) => {
  if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]);
});
const click = (label) => p.getByRole('button', { name: label, exact: true }).first().click();
const shot = async (label) => {
  await p.waitForTimeout(500);
  await p.screenshot({ path: 'build/' + label + '.png' });
};
try {
  await localOnly(p);
  await p.goto(s.origin + '#' + s.token);
  await click('Продолжить');
  await p.getByText('Настроить', { exact: true }).waitFor();
  await shot('overview');
  await click('Настроить');
  await p.locator('.summary [aria-label="Ниже"]').click();
  await p.locator('.activity select').selectOption('12');
  await p.locator('.summary').getByRole('button', { name: 'Скрыть' }).click();
  await click('Сохранить');
  await p.locator('.editing').first().waitFor({ state: 'detached' });
  await p.reload();
  await p.getByText('Настроить', { exact: true }).waitFor();
  assert.equal(await p.locator('.summary').count(), 0);
  await click('Настроить');
  await click('По умолчанию');
  await click('Отмена');
  await p.locator('.editing').first().waitFor({ state: 'detached' });
  assert.equal(await p.locator('.summary').count(), 0);
  await click('Добавить запись');
  await p.getByLabel('Название').fill('Лунный камень');
  await p.getByLabel('Цена · ₽').fill('123');
  await p.getByLabel('Наблюдать').check();
  await click('Сохранить');
  await p.getByText('Лунный камень').first().waitFor();
  await click('Наблюдение');
  await p.getByText('Лунный камень').first().waitFor();
  await p.reload();
  await p.getByText('Лунный камень').first().waitFor();
  await click('Фильтры');
  await p.getByLabel('Цена от').fill('123');
  await click('Обзор');
  await click('Фильтры');
  assert.equal(await p.getByLabel('Цена от').inputValue(), '123');
  await p.getByLabel('Название пресета').fill('Личный');
  await click('Сохранить как новый');
  await p.getByText('Лунный камень').first().waitFor();
  await click('Фильтры');
  assert.equal(await p.getByLabel('Цена от').inputValue(), '123');
  await click('Заказы');
  await click('Добавить в архив');
  await p.getByLabel('Номер заказа', { exact: true }).fill('M-42');
  await p.getByLabel('Сумма · ₽').fill('499');
  await click('Сохранить');
  await p.getByText('#M-42', { exact: true }).waitFor();
  await click('Настройки');
  await p.getByLabel('Стартовая страница').selectOption('catalog');
  await p.waitForTimeout(450);
  await p.close();
  await s.close();
  s = await serve(dir);
  const page = await browser.newPage();
  await localOnly(page);
  await page.goto(s.origin + '#' + s.token);
  await page.getByText('Лунный камень').first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'catalog');
  const prefs = async () => (await (await fetch(s.origin + '/api/me', { headers: { 'X-Lunverre': s.token } })).json()).prefs;
  const saved = await prefs();
  assert.deepEqual(saved.layout[0], { id: 'activity', size: 12, visible: true });
  assert.equal(saved.layout[1].visible, false);
  const nav = (name) => page.getByRole('button', { name, exact: true }).first().click();
  await nav('Обзор');
  await nav('Настроить');
  await nav('По умолчанию');
  await nav('Сохранить');
  await page.locator('.summary:not(.editing)').waitFor();
  assert.equal((await prefs()).startPage, 'catalog');
  for (const tab of [
    'overview',
    'watchlist',
    'settings',
    'admin',
    'notifications',
    'analytics',
    'filters',
    'catalog',
    'orders',
    'accounts',
    'bonus',
    'matches',
  ]) {
    await page.goto(s.origin + '?tab=' + tab);
    await page.locator('header').waitFor();
    for (const width of [360, 390, 768, 870, 1110, 1330, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(100);
      const overflow = await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth);
      if (overflow > 1) errors.push([tab, width, overflow]);
      if (width === 360 && tab === 'overview') await page.screenshot({ path: 'build/narrow.png' });
    }
  }
  console.log('Playwright flow complete', errors);
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
} catch (e) {
  if (!p.isClosed()) await shot('error');
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  await s.close();
}
