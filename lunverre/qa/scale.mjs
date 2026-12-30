import fs from 'node:fs';
import assert from 'node:assert/strict';
import { launchBrowser } from './browser.mjs';
import { openProfile } from '../server/profile.js';
import { mutate } from '../server/data.js';
import { serve } from '../server/index.js';
import { sections } from '../shared.js';
fs.mkdirSync('build/validation', { recursive: true });
const browser = await launchBrowser();
const report = { checked: 0, critical: [], focus: [], unlabelled: {}, transitions: [] };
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
      await p.goto(s.origin + '?tab=catalog#' + s.token);
      const input = p.locator('.search input').first();
      await input.fill('A very long');
      await p.locator('.entry .title').first().waitFor();
      for (const factor of [1, 1.25, 1.5, 2, 1]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: Math.round(1600 / factor),
          height: Math.round(1000 / factor),
          deviceScaleFactor: factor,
          mobile: false,
        });
        await p.waitForFunction((dpr) => devicePixelRatio === dpr, factor);
        await p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await input.inputValue(), 'A very long');
        assert.ok(await input.evaluate((el) => el === document.activeElement));
        assert.ok(await p.locator('.entry .title').first().isVisible());
        assert.ok(await p.evaluate(() => [...document.querySelectorAll('main,header')].every((el) => el.scrollWidth <= el.clientWidth + 1)));
        report.transitions.push([lang, factor]);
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
