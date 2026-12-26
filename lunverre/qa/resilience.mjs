import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { serve } from '../server/index.js';
fs.mkdirSync('build/validation', { recursive: true });
const dir = fs.mkdtempSync('build/reconnect-');
const db = openProfile(dir);
mutate(db, 'prefs', { version: 1, patch: { welcome: false, autoBackup: false } });
for (let i = 1; i <= 128; i++) mutate(db, 'entry', { title: 'Entry ' + i, watched: 1, price: i });
db.close();
const s = await serve(dir);
const browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
p.on('pageerror', (e) => errors.push(e.name));
p.setDefaultTimeout(8500);
try {
  const cdp = await p.context().newCDPSession(p);
  let attempts = 0;
  await p.route('**/api/events', (route) => (++attempts <= 3 ? route.abort('failed') : route.continue()));
  await p.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      const ctx = get.apply(this, args);
      if (args[0] === 'webgl2' && ctx) window.qaGl = ctx;
      return ctx;
    };
  });
  await p.goto(s.origin + '#' + s.token);
  await p.locator('.stats').waitFor();
  await p.locator('main [role=alert], [role=alert]').first().waitFor();
  await p.getByRole('button', { name: 'Каталог', exact: true }).click();
  await p.locator('.entry').first().waitFor();
  await p.locator('[role=alert]').first().waitFor({ state: 'hidden' });
  assert.equal(attempts, 4);
  const counters = [];
  const samples = [];
  const go = async (index, selector) =>
    p.evaluate(
      async ([index, selector]) => {
        const start = performance.now();
        document.querySelectorAll('nav button')[index].click();
        let node;
        do {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          node = document.querySelector(selector);
          if (performance.now() - start > 5000) throw Error('No visible ' + selector);
        } while (!node || node.getBoundingClientRect().width < 1 || node.closest('[inert]'));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        return performance.now() - start;
      },
      [index, selector]
    );
  await go(0, '.hero');
  for (let pass = 0; pass < 4; pass++) {
    const cycles = pass ? 50 : 10;
    for (let i = 0; i < cycles; i++) {
      const ready = await go(2, '.entry .title');
      if (pass) samples.push(ready);
      await p.waitForTimeout(145);
      await go(0, '.hero');
      await p.waitForTimeout(145);
    }
    await p.waitForTimeout(1250);
    await cdp.send('HeapProfiler.collectGarbage');
    const data = await cdp.send('Memory.getDOMCounters');
    const heap = await cdp.send('Runtime.getHeapUsage');
    counters.push({ ...data, heap: heap.usedSize, requests: attempts });
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const result = {
    counters,
    list: { count: samples.length, median: sorted[74], p95: sorted[Math.ceil(samples.length * 0.95) - 1], max: sorted.at(-1), samples },
  };
  fs.writeFileSync('build/validation/browser-stress.json', JSON.stringify(result, null, 2));
  console.log(counters, 'List p95', result.list.p95);
  assert.equal(attempts, 4);
  assert.ok(counters.at(-1).jsEventListeners <= counters[0].jsEventListeners + 5);
  assert.ok(counters.at(-1).nodes <= counters[0].nodes + 50);
  await p.waitForFunction(() => window.qaGl && !window.qaGl.isContextLost());
  await p.evaluate(() => window.qaGl.getExtension('WEBGL_lose_context').loseContext());
  await p.waitForFunction(() => window.qaGl.isContextLost());
  await p.waitForTimeout(400);
  await p.getByText('30 дн.', { exact: true }).first().click();
  await p.waitForFunction(() => document.querySelectorAll('.chart button').length === 30);
  await p.keyboard.press('Control+k');
  await p.locator('dialog input').fill('Entry 120');
  await p
    .locator('.commands')
    .getByText(/Entry 120 · #120/)
    .first()
    .waitFor();
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('SSE recovered after 3 failures, 300 switches, one active stream, usable after WebGL loss');
} finally {
  await browser.close();
  await s.close();
}
