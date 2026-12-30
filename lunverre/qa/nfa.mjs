import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchBrowser } from './browser.mjs';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { applyNfaCatalog } from '../server/nfa.js';
import { serve } from '../server/index.js';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-qa-ui-'));
const db = openProfile(dir);
mutate(db, 'prefs', { version: 1, patch: { welcome: false, lang: 'en', autoBackup: false, glass: false } });
applyNfaCatalog(db, [
  { id: 201, price: 120, persona_name: 'Alpha' },
  { id: 202, price: 90, persona_name: 'Bravo' },
]);
db.exec(
  "INSERT INTO nfa_order_items(nfa_account_id,order_id,item_id,login,password,account_key,warranty_at) VALUES(1,'sample','1','demo-one','demo-two','demo-three',1)"
);
db.close();
let browser, s;
try {
  const blocked = [],
    errors = [];
  s = await serve(dir, 0, {
    nfaFetch: async () => {
      blocked.push('external');
      throw Error('offline');
    },
  });
  browser = await launchBrowser();
  const p = await browser.newPage({ viewport: { width: 1250, height: 800 } });
  p.setDefaultTimeout(7000);
  p.setDefaultNavigationTimeout(45000);
  p.on('pageerror', (e) => errors.push(e.name));
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === s.origin) return route.continue();
    blocked.push(url.protocol);
    return route.abort();
  });
  await p.goto(s.origin + '?tab=matches#' + s.token);
  const sort = p.getByRole('combobox', { name: 'Sort', exact: true });
  await sort.selectOption('price');
  await p.locator('.entry .title').first().filter({ hasText: 'Bravo' }).waitFor();
  await sort.selectOption('name');
  await p.locator('.entry .title').first().filter({ hasText: 'Alpha' }).waitFor();
  await p.getByRole('button', { name: /Buy .*Alpha/ }).click();
  await p.locator('dialog [role=alert]').waitFor();
  assert.equal(await p.locator('dialog input[type=radio]').count(), 0);
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Orders', exact: true }).first().click();
  const item = p.locator('.order-item').first();
  await item.waitFor();
  assert.equal((await item.textContent()).includes('demo-'), false);
  await item.getByRole('button', { name: 'Show sensitive data' }).click();
  await item.locator('.cred-box').first().waitFor();
  assert.ok((await item.textContent()).includes('demo-two'));
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await item.locator('.cred-box').first().waitFor({ state: 'detached' });
  assert.equal((await item.textContent()).includes('demo-'), false);
  await item.getByRole('button', { name: 'Show sensitive data' }).click();
  await item.locator('.cred-box').first().waitFor();
  const started = Date.now();
  await item.locator('.cred-box').first().waitFor({ state: 'detached', timeout: 35000 });
  assert.ok(Date.now() - started >= 28500, 'Private fields closed before the timeout');
  assert.equal((await item.textContent()).includes('demo-'), false);
  await item.getByRole('button', { name: 'Show sensitive data' }).click();
  await item.locator('.cred-box').first().waitFor();
  await p.getByRole('button', { name: 'Overview', exact: true }).first().click();
  await p.getByRole('button', { name: 'Orders', exact: true }).first().click();
  await item.waitFor();
  assert.equal((await item.textContent()).includes('demo-'), false);
  assert.match(await item.textContent(), /Warranty expired/);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
  console.log('NFA UI: sorting, no linked account, blur, 30-second timeout, navigation and English locale passed offline');
} finally {
  await browser?.close();
  await s?.close();
  fs.rmSync(dir, { recursive: true, maxRetries: 4 });
}
