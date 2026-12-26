import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { openProfile, resolveProfile } from '../lunverre/server/profile.js';
import { serve } from '../lunverre/server/index.js';
import { mutate, overview, preferences } from '../lunverre/server/data.js';
import { records } from '../lunverre/server/library.js';
import { archives } from '../lunverre/server/copies.js';

function sandbox(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-qa-профиль '));
  t.after(() => {
    if (path.dirname(base) === os.tmpdir() && path.basename(base).startsWith('lunverre-qa-')) fs.rmSync(base, { recursive: true, maxRetries: 4 });
  });
  return base;
}
import { previous } from '../lunverre/qa/fixture.mjs';
for (const phase of ['preflight', 'schema', 'snapshot', 'transferred', 'validated', 'prepared', 'switched', 'reopened']) {
  test('Lunverre · аварийная остановка и повтор · ' + phase, (t) => {
    const dir = sandbox(t),
      name = previous(dir),
      before = fs.readFileSync(name);
    const script = "import {openProfile} from './lunverre/server/profile.js';openProfile(process.argv[1],{stage(s){if(s===process.argv[2])process.exit(73)}})";
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, dir, phase], { timeout: 8000, windowsHide: true });
    assert.equal(r.status, 73);
    let db = openProfile(dir);
    try {
      assert.equal(overview(db).total, 1);
      assert.equal(overview(db).recent.length, 1);
      assert.equal(preferences(db).prefs.presets[0].name, 'A');
      const order = records(db, { kind: 'orders' }).rows[0];
      assert.equal(order.note, 'sample');
      assert.equal(order.files[0].size, 3);
      assert.equal(db.prepare("SELECT hex(bytes) AS value FROM files WHERE ref='r1'").get().value, '012345');
      mutate(db, 'entry', { title: 'new' });
      db.close();
      db = openProfile(dir);
      assert.equal(overview(db).total, 2);
      assert.equal(overview(db).recent.length, 2);
      assert.deepEqual(fs.readFileSync(name), before);
    } finally {
      db.close();
    }
  });
}
test('Lunverre · изменение исходника между подготовкой и переключением', (t) => {
  const dir = sandbox(t);
  const file = previous(dir);
  assert.throws(
    () =>
      openProfile(dir, {
        stage(phase) {
          if (phase !== 'prepared') return;
          const old = new DatabaseSync(file);
          old.exec("UPDATE watchlist SET note='после остановки';INSERT INTO watchlist VALUES(12,30,'тест',40,600)");
          old.close();
        },
      }),
    /source_changed/
  );
  assert.equal(fs.existsSync(path.join(dir, 'lunverre.sqlite')), false);
  const reopened = openProfile(dir);
  try {
    assert.equal(overview(reopened).total, 2);
    assert.equal(reopened.prepare('SELECT note FROM entries WHERE id=11').get().note, 'после остановки');
  } finally {
    reopened.close();
  }
});
test('Lunverre · нет места, чужая схема и обрыв файла', (t) => {
  const dir = sandbox(t),
    legacy = previous(dir);
  assert.throws(() => openProfile(dir, { space: () => ({ bavail: 0, bsize: 4096 }) }), /disk_full/);
  assert.ok(fs.existsSync(legacy));
  const f = path.join(dir, 'lunverre.sqlite');
  assert.ok(!fs.existsSync(f));
  fs.writeFileSync(f, '');
  assert.throws(() => openProfile(dir), /empty_profile/);
  const db = new DatabaseSync(f);
  db.exec('PRAGMA user_version=17');
  db.close();
  const before = fs.readFileSync(f);
  assert.throws(() => openProfile(dir), /unknown_schema/);
  assert.deepEqual(fs.readFileSync(f), before);
});
test('Lunverre · занятый профиль, конфликт порта, повторное закрытие', async (t) => {
  const dir = sandbox(t),
    next = sandbox(t),
    s = await serve(dir);
  try {
    await assert.rejects(serve(dir), /profile_in_use/);
    await assert.rejects(serve(next, +new URL(s.origin).port), { code: 'EADDRINUSE' });
    const clean = await serve(next);
    await clean.close();
  } finally {
    await Promise.all([s.close(), s.close()]);
  }
  const again = await serve(dir);
  await again.close();
});
test('Lunverre · пользовательский порт, путь и задержка браузера', (t) => {
  const base = sandbox(t),
    dir = path.join(base, 'папка с пробелами');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(base, '.env'), 'PORT=17899\nDATA_DIR="папка с пробелами"\nAUTO_STOP_ON_TAB_CLOSE=0\nAUTO_STOP_GRACE_MS=15000\n');
  const config = { NFA_CONFIG_DIR: base, LOCALAPPDATA: base, NFA_APPDATA: base, LUNVERRE_OLD_ROOT: base };
  assert.deepEqual(resolveProfile(config), { dir, port: 17899, autoStop: false, delay: 15000 });
  assert.throws(() => resolveProfile({ ...config, LUNVERRE_PORT: '-1' }), /invalid_port/);
});
test('Lunverre · повторное открытие вкладки отменяет завершение', async (t) => {
  let stopped = 0;
  const s = await serve(sandbox(t), 0, {
    delay: 240,
    stopWhenIdle: () => {
      stopped++;
    },
  });
  try {
    const open = () => fetch(s.origin + '/api/events', { headers: { 'X-Lunverre': s.token } });
    let r = await open();
    await r.body.cancel();
    await new Promise((resolve) => setTimeout(resolve, 70));
    r = await open();
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(stopped, 0);
    await r.body.cancel();
    for (let n = 0; n < 40 && !stopped; n++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(stopped, 1);
  } finally {
    await s.close();
  }
});
test('Lunverre · переход часов и границы локального дня', (t) => {
  const db = openProfile(sandbox(t));
  try {
    mutate(db, 'prefs', { version: 1, patch: { tz: 'America/New_York' } });
    const insert = db.prepare("INSERT INTO records VALUES('orders',?,'ok',1,?)");
    for (const [date, start, hours] of [
      ['2026-03-08', '2026-03-08T05:00Z', 23],
      ['2026-11-01', '2026-11-01T04:00Z', 25],
    ]) {
      for (let i = -1; i <= hours; i++) insert.run(String(i), Date.parse(start) + i * 3600000);
      assert.equal(records(db, { kind: 'orders', from: date, until: date }).total, hours);
    }
  } finally {
    db.close();
  }
});
test('Lunverre · недоступный ключ не заменяет профиль', async (t) => {
  const dir = sandbox(t),
    db = openProfile(dir);
  try {
    const copies = archives(dir, db);
    const name = await copies.save();
    mutate(db, 'entry', { title: 'retained' });
    const key = path.join(dir, 'lunverre-copies', 'backup.key');
    fs.renameSync(key, key + '.fixture');
    await assert.rejects(copies.restore(name));
    assert.equal(overview(db).total, 1);
    assert.ok(!fs.existsSync(key));
  } finally {
    db.close();
  }
});
