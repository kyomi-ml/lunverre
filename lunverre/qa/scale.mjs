import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { serve } from '../server/index.js';
import { sections } from '../shared.js';
fs.mkdirSync('build/validation', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const report = { checked: 0, critical: [], focus: [], unlabelled: {} };
try {
  for (const [lang, scale] of [
    ['ru', 1.25],
    ['en', 1.5],
  ]) {
    const dir = fs.mkdtempSync('build/layout-');
    const db = openProfile(dir);
    mutate(db, 'prefs', { version: 1, patch: { lang, autoBackup: false, welcome: false } });
    mutate(db, 'entry', { title: 'Запись · A very long name '.repeat(7).slice(0, 180), price: 100, watched: 1, note: 'note' });
    db.close();
    const s = await serve(dir);
    const p = await browser.newPage({ viewport: { width: 1024, height: 690 }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
    try {
      const cdp = await p.context().newCDPSession(p);
      p.on('pageerror', (e) => report.critical.push(e.name));
      for (const tab of sections) {
        await p.goto(s.origin + '?tab=' + tab + '#' + s.token);
        await p.locator('header').waitFor();
        await p.waitForTimeout(280);
        const tree = await cdp.send('Accessibility.getFullAXTree');
        const withoutNames = tree.nodes.filter(
          (n) => !n.ignored && ['button', 'textbox', 'radio', 'combobox'].includes(n.role?.value) && !n.name?.value?.trim()
        );
        if (withoutNames.length) report.unlabelled[lang + '-' + tab] = withoutNames.map((n) => n.role.value);
        await p.keyboard.press('Tab');
        const focus = await p.evaluate(() => document.activeElement?.matches(':focus-visible') && document.activeElement !== document.body);
        if (!focus) report.focus.push(lang + '-' + tab);
        for (const width of [1024, 600, 390]) {
          await p.setViewportSize({ width, height: 690 });
          await p.waitForTimeout(120);
          const delta = await p.evaluate(() => Math.max(...Array.from(document.querySelectorAll('main,header'), (el) => el.scrollWidth - el.clientWidth)));
          if (delta > 1) report.critical.push([lang, scale, tab, width, delta]);
          report.checked++;
        }
        await p.setViewportSize({ width: 1024, height: 690 });
      }
    } finally {
      await p.close();
      await s.close();
    }
  }
  fs.writeFileSync('build/validation/scale.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  assert.deepEqual(report.critical, []);
  assert.deepEqual(report.focus, []);
  assert.deepEqual(report.unlabelled, {});
} finally {
  await browser.close();
}
