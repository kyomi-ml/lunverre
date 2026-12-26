import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { serve } from '../server/index.js';
fs.mkdirSync('build', { recursive: true });
const dir = fs.mkdtempSync('build/continuity-');
const db = openProfile(dir);
mutate(db, 'prefs', { version: 1, patch: { welcome: false, autoBackup: false } });
mutate(db, 'entry', { title: 'Alpha', watched: 1, note: 'Draft' });
db.close();
const s = await serve(dir),
  browser = await chromium.launch({ channel: 'chrome', args: ['--disable-webgl'] });
const errors = [];
const origin = s.origin + '#' + s.token;
const context = await browser.newContext({ reducedMotion: 'reduce' });
const one = await context.newPage(),
  two = await context.newPage();
for (const page of [one, two]) {
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(e.message));
}
try {
  await one.goto(origin);
  await one.locator('.stats').waitFor();
  await one.getByRole('button', { name: '30 дн.' }).click();
  await one.waitForFunction(() => document.querySelectorAll('.chart button').length === 30);
  assert.equal(await one.locator('canvas').count(), 0);
  await one.getByRole('button', { name: 'Каталог', exact: true }).click();
  await two.goto(s.origin + '?tab=catalog#' + s.token);
  for (const page of [one, two]) await page.locator('.entry .title').first().click();
  await one.locator('.sheet textarea').fill('Window 1');
  await two.locator('.sheet textarea').fill('Window 2');
  await two.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await one.getByText('Запись была изменена в другом окне.').waitFor();
  assert.equal(await one.locator('.sheet textarea').inputValue(), 'Window 1');
  await one.getByRole('button', { name: 'Загрузить новую версию' }).click();
  assert.equal(await one.locator('.sheet textarea').inputValue(), 'Window 2');
  await one.keyboard.press('Escape');
  await one.locator('dialog').waitFor({ state: 'detached' });
  await one.getByRole('button', { name: 'Фильтры', exact: true }).click();
  assert.equal(await one.getByRole('button', { name: 'Удалить', exact: true }).isDisabled(), true);
  await one.goBack();
  await one.locator('.entry').first().waitFor();
  await one.goForward();
  await one.getByLabel('Цена от').waitFor();
  assert.deepEqual(errors, []);
  console.log('2 windows, conflict, no WebGL, reduced motion, last preset and history passed');
} finally {
  await browser.close();
  await s.close();
}
