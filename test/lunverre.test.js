import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import { openProfile, profile, transaction } from '../lunverre/server/profile.js';
import { preferences, mutate, overview } from '../lunverre/server/data.js';
import { serve } from '../lunverre/server/index.js';
import { archives } from '../lunverre/server/copies.js';
import { relativePrice } from '../lunverre/shared.js';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-qa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}
test('Lunverre · границы и направление медианы', () => {
  assert.deepEqual(
    [
      [15, 8.93],
      [7, 10],
      [0, 0],
      [null, 1],
      [9, 9],
      [0, 1],
      [1.002, 1],
    ].map((x) => relativePrice(...x)),
    ['+68%', '−30%', null, null, '=', '−100%', '+<1%']
  );
});
test('Lunverre · перенос выбранных локальных полей, исходник не изменяется', (t) => {
  const dir = fixture(t),
    file = path.join(dir, 'nfa-hub.sqlite');
  assert.equal(profile({ DATA_DIR: './data', LOCALAPPDATA: dir, NFA_CONFIG_DIR: dir, LUNVERRE_OLD_ROOT: dir }), path.join(dir, 'data'));
  const old = new DatabaseSync(file);
  old.exec(`
 PRAGMA user_version=2;
 CREATE TABLE users AS SELECT 1 id,'Europe/Moscow' tz,1 onboarded,5 active_preset_id;
 CREATE TABLE meta AS SELECT 'ui_prefs' key,'{"lang":"en","quietHours":true}' value;
 CREATE TABLE presets AS SELECT 5 id,1 user_id,'A' name,'{"minPrice":123}' filters;
 CREATE TABLE watchlist AS SELECT 11 account_id,10 last_price,'заметка' note,123 target_price,500 created_at;
 CREATE TABLE marks AS SELECT 11 account_id,'favorite' state,400 updated_at;
 CREATE TABLE orders AS SELECT 'ref' order_id, 'done' status,3 total,400 created_at,'PRIVATE_FIXTURE' raw;
 CREATE TABLE order_items AS SELECT 3 id,'ref' order_id,'PRIVATE_FIXTURE' password;
 CREATE TABLE order_attachments AS SELECT 4 id,3 order_item_id,'sample.png' name,'image/png' mime,X'012345' data;
 `);
  old.close();
  const before = fs.readFileSync(file);
  let db = openProfile(dir);
  assert.equal(preferences(db).prefs.presets[0].min, 123);
  assert.equal(preferences(db).prefs.lang, 'en');
  assert.equal(overview(db).watched, 1);
  assert.equal(db.prepare('SELECT note FROM entries').get().note, 'заметка');
  assert.equal(db.prepare('SELECT hex(bytes) b FROM files').get().b, '012345');
  assert.equal(db.prepare('SELECT count(*) n FROM records').get().n, 1);
  db.close();
  db = openProfile(dir);
  assert.equal(overview(db).favorites, 1);
  db.close();
  assert.ok(!fs.readFileSync(path.join(dir, 'lunverre.sqlite')).includes('PRIVATE_FIXTURE'));
  assert.deepEqual(before, fs.readFileSync(file));
});
test('Lunverre · несовместимая старая схема, повтор и откат транзакции', (t) => {
  const dir = fixture(t),
    legacy = new DatabaseSync(path.join(dir, 'nfa-hub.sqlite'));
  legacy.exec('PRAGMA user_version=99');
  legacy.close();
  assert.throws(() => openProfile(dir), /legacy_schema/);
  assert.throws(() => openProfile(dir), /legacy_schema/);
  const db = openProfile(path.join(dir, 'isolated'));
  assert.throws(() =>
    transaction(db, () => {
      db.exec('DELETE FROM settings');
      throw Error('interrupt');
    })
  );
  assert.equal(preferences(db).version, 1);
  db.close();
});
test('Lunverre · независимые копии, восстановление под нагрузкой WAL и испорченная копия', async (t) => {
  const dir = fixture(t),
    db = openProfile(dir);
  try {
    const copies = archives(dir, db);
    mutate(db, 'entry', { title: 'Alpha', note: 'test' });
    const a = await copies.save();
    mutate(db, 'entry', { title: 'Beta' });
    const b = await copies.save();
    assert.notEqual(a, b);
    await copies.restore(a);
    assert.equal(overview(db).total, 1);
    await copies.restore(b);
    assert.equal(overview(db).total, 2);
    const file = path.join(dir, 'lunverre-copies', a);
    fs.writeFileSync(file, 'broken');
    await assert.rejects(copies.restore(a));
    assert.equal(overview(db).total, 2);
  } finally {
    db.close();
  }
});
test('Lunverre · сессия, конфликты, 45 событий, GET без побочной записи, 3667 строк', async (t) => {
  const dir = fixture(t),
    db = openProfile(dir);
  transaction(db, () => {
    const insert = db.prepare('INSERT INTO entries(title,folded,price,ts) VALUES(?,?,?,?)');
    for (let i = 0; i < 3667; i++) insert.run('Тест ' + i, 'тест ' + i, i, 5);
    const event = db.prepare("INSERT INTO events(kind,ts) VALUES('created',?)");
    for (let i = 0; i < 44; i++) event.run(Date.now());
  });
  db.close();
  const s = await serve(dir);
  const get = (route, body) =>
    fetch(s.origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Lunverre': s.token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  const json = async (route) => (await get(route)).json();
  try {
    assert.equal((await fetch(s.origin + '/api/me')).status, 403);
    assert.equal((await json('me')).unread, 45);
    const first = await json('notifications?after=0');
    assert.equal(first.items.length, 30);
    assert.equal(first.nextCursor, 30);
    assert.equal((await json('notifications?after=' + first.nextCursor)).items.length, 15);
    assert.equal((await get('read', {})).status, 400);
    const last = await json('matches?page=77');
    assert.equal(last.pages, 77);
    assert.equal(last.rows.length, 19);
    assert.equal(last.rows[0].id, 19);
    assert.equal(last.median, 1833);
    const ids = [];
    for (let page = 1; page <= last.pages; page++) {
      const current = await json('matches?page=' + page + '&revision=' + last.revision);
      assert.equal(current.page, page);
      assert.equal(current.median, last.median);
      assert.equal(current.total, 3667);
      ids.push(...current.rows.map((item) => item.id));
    }
    assert.deepEqual(
      ids,
      Array.from({ length: 3667 }, (_, i) => 3667 - i)
    );
    assert.equal((await json('matches?q=' + encodeURIComponent('ТЕСТ 3456'))).total, 1);
    assert.equal((await get('catalog?limit=0')).status, 400);
    assert.equal((await json('me')).unread, 45);
    assert.equal((await get('read', { ids: [1, 2] })).status, 200);
    assert.equal((await json('me')).unread, 43);
    assert.equal((await get('matches?page=2&revision=' + last.revision)).status, 409);
    assert.equal((await get('prefs', { version: 1, patch: { lang: 'en' } })).status, 200);
    assert.equal((await get('prefs', { version: 1, patch: { lang: 'ru' } })).status, 409);
    assert.equal((await get('prefs', { version: 2, patch: { presets: [] } })).status, 400);
    assert.equal((await json('me')).prefs.lang, 'en');
    const savedSearches = Array.from({ length: 20 }, (_, i) => ({ q: 'Тест ' + i, label: 'Поиск ' + i, sort: 'name' }));
    assert.equal((await get('prefs', { version: 2, patch: { savedSearches } })).status, 200);
    assert.equal((await get('prefs', { version: 3, patch: { savedSearches: [...savedSearches, savedSearches[0]] } })).status, 400);
    assert.deepEqual((await json('settings')).prefs.savedSearches, savedSearches);
  } finally {
    await s.close();
  }
});

import { archiveCrypto } from '../src/archive.js';

test('Lunverre · загрузка и скачивание PNG ровно 5 МиБ через HTTP', async (t) => {
  const dir = fixture(t);
  const db = openProfile(dir);
  db.exec("INSERT INTO records VALUES('orders','22','paid',42,1)");
  db.close();
  const s = await serve(dir);
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X2NDWQAAAABJRU5ErkJggg==', 'base64');
    const chunk = Buffer.alloc(5 * 1024 * 1024 - png.length, 65);
    chunk.writeUInt32BE(chunk.length - 12);
    chunk.write('tEXtComment\0', 4);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    const file = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
    const headers = { 'X-Lunverre': s.token, 'Content-Type': 'application/json' };
    const post = (bytes) =>
      fetch(s.origin + '/api/order', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'attach', ref: '22', name: 'Фото тест.png', content: bytes.toString('base64') }),
      });
    assert.equal((await post(file)).status, 200);
    assert.equal((await post(Buffer.concat([file, Buffer.alloc(1)]))).status, 413);
    const list = await (await fetch(s.origin + '/api/records?kind=orders', { headers })).json();
    assert.equal(list.rows[0].files.length, 1);
    const url = s.origin + '/api/file?id=' + list.rows[0].files[0].id;
    assert.equal((await fetch(url)).status, 403);
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    assert.ok(file.equals(Buffer.from(await response.arrayBuffer())));
  } finally {
    await s.close();
  }
});
import { addRecord, records, maintenance, orderEdit, previewImport, applyImport, detail } from '../lunverre/server/library.js';

test('Lunverre · повтор записи после перезапуска, порог цены, пропуск, чтение до курсора', (t) => {
  const dir = fixture(t);
  let db = openProfile(dir);
  try {
    const e = { title: 'Камера', watched: 1, price: 200, target: 120, operationId: crypto.randomUUID() };
    const { id } = mutate(db, 'entry', e);
    db.close();
    db = openProfile(dir);
    assert.equal(mutate(db, 'entry', e).id, id);
    assert.equal(overview(db).total, 1);
    const get = () => db.prepare('SELECT * FROM entries WHERE id=?').get(id);
    mutate(db, 'entry', { ...get(), price: 120 });
    const cursor = overview(db).recent[0];
    assert.equal(cursor.kind, 'target');
    assert.equal(overview(db).reached, 1);
    assert.equal(mutate(db, 'entry', get()).unchanged, true);
    mutate(db, 'entry', { ...get(), price: null });
    assert.equal(db.prepare('SELECT count(*) n FROM prices WHERE price IS NULL').get().n, 1);
    for (let i = 0; i < 125; i++) db.prepare("INSERT INTO events(kind,ts) VALUES('updated',?)").run(Date.now());
    mutate(db, 'read', { upTo: cursor.id });
    assert.equal(overview(db).unread, 126);
    assert.equal(
      detail(db, {}).hours.reduce((a, b) => a + b),
      1
    );
  } finally {
    db.close();
  }
});

test('Lunverre · архив, граница дня в зоне профиля, заметки и вложения', (t) => {
  const db = openProfile(fixture(t));
  try {
    const add = db.prepare("INSERT INTO records VALUES('orders',?,'paid',100,?)");
    add.run('a', Date.parse('2026-12-31T20:59:59Z'));
    add.run('b', Date.parse('2026-12-31T21:00:00Z'));
    const q = { kind: 'orders', from: '2027-01-01', until: '2027-01-01' };
    assert.equal(records(db, q).total, 1);
    const note = { action: 'note', ref: 'b', version: 0, note: 'Новая заметка' };
    orderEdit(db, note);
    assert.throws(() => orderEdit(db, note), { code: 'conflict' });
    const file = {
      action: 'attach',
      ref: 'b',
      name: 'test.png',
      content: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X2NDWQAAAABJRU5ErkJggg==',
    };
    assert.throws(() => orderEdit(db, { ...file, name: '../test.png' }));
    assert.throws(() => orderEdit(db, { ...file, name: 'mismatch.jpg' }));
    assert.throws(() => orderEdit(db, { ...file, content: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64') }), { code: 'too_large' });
    orderEdit(db, file);
    const row = records(db, q).rows[0];
    assert.equal(row.note, note.note);
    assert.equal(row.files.length, 1);
    assert.throws(() => orderEdit(db, { ref: 'a', action: 'remove', id: row.files[0].id }));
    orderEdit(db, { ref: 'b', action: 'remove', id: row.files[0].id });
    assert.equal(records(db, q).rows[0].files.length, 0);
  } finally {
    db.close();
  }
});
test('Lunverre · предварительный просмотр 2.5, совпадения, конфликт версии и очистка', (t) => {
  const db = openProfile(fixture(t));
  try {
    const content = {
      app: 'nfa-hub',
      presets: [{ name: 'Перенос', filters: { minPrice: 2 } }],
      watchlist: [{ account_id: 6, target_price: 9, note: 'Сохранить' }],
    };
    const summary = previewImport(db, content);
    assert.equal(summary.added.length, 1);
    assert.equal(overview(db).total, 0);
    applyImport(db, { version: 1, content });
    assert.equal(previewImport(db, content).present.length, 1);
    assert.throws(() => applyImport(db, { version: 1, content }), { code: 'conflict' });
    assert.equal(preferences(db).prefs.presets[0].min, 2);
    db.exec("INSERT INTO events(kind,ts,seen) VALUES('created',1,NULL),('updated',1,5);INSERT INTO prices VALUES(6,1,1)");
    assert.deepEqual(maintenance(db), { events: 1, prices: 1 });
    assert.deepEqual(maintenance(db, true), { events: 1, prices: 1 });
    assert.equal(db.prepare('SELECT count(*) n FROM events WHERE ts=1').get().n, 1);
  } finally {
    db.close();
  }
});
test('Lunverre · чтение архива 2.5 и возврат к предыдущему состоянию', async (t) => {
  const dir = fixture(t);
  const db = openProfile(dir);
  try {
    mutate(db, 'entry', { title: 'Original' });
    const file = path.join(dir, 'source.sqlite'),
      old = new DatabaseSync(file);
    old.exec(
      "PRAGMA user_version=2; CREATE TABLE users AS SELECT 1 id,'Europe/Moscow' tz,1 onboarded,5 active_preset_id;CREATE TABLE meta(key,value);CREATE TABLE presets(user_id,id,name,filters);CREATE TABLE watchlist AS SELECT 41 account_id,10 last_price,'заметка' note,123 target_price,500 created_at;CREATE TABLE marks(account_id,state,updated_at); CREATE TABLE order_items AS SELECT 1 id,'old' order_id,'заметка' note;"
    );
    old.close();
    const name = 'nfa-hub-2026-05-10-12-33-45-123Z.sqlite.enc';
    fs.mkdirSync(path.join(dir, 'backups'));
    const dst = path.join(dir, 'backups', name);
    const encrypted = archiveCrypto(dir).encryptBackup(fs.readFileSync(file));
    fs.writeFileSync(dst, encrypted);
    const copies = archives(dir, db);
    assert.equal(copies.list()[0].legacy, true);
    await copies.restore(name);
    assert.equal(db.prepare('SELECT note FROM entries WHERE id=41').get().note, 'заметка');
    assert.equal(JSON.parse(db.prepare("SELECT value FROM journal WHERE key='note:old'").get().value).note, 'заметка');
    await copies.restore(copies.list().find((x) => x.name.startsWith('restore-')).name);
    assert.equal(db.prepare('SELECT title FROM entries').get().title, 'Original');
    assert.deepEqual(fs.readFileSync(dst), encrypted);
  } finally {
    db.close();
  }
});
test('Архив • локальные записи, дубли, повтор операции и границы дат', (t) => {
  const dir = fixture(t);
  let db = openProfile(dir);
  const data = { kind: 'orders', ref: 'М-12', status: 'В пути', date: '2026-12-26', amount: 12.5, operationId: crypto.randomUUID() };
  try {
    assert.throws(() => addRecord(db, { ...data, date: '2026-02-31' }));
    assert.throws(() => addRecord(db, { ...data, amount: -3 }));
    addRecord(db, data);
    db.close();
    db = openProfile(dir);
    assert.equal(addRecord(db, data).unchanged, true);
    assert.throws(() => addRecord(db, { ...data, amount: 0 }), { code: 'conflict' });
    assert.throws(() => addRecord(db, { ...data, operationId: crypto.randomUUID() }), { code: 'duplicate_record' });
    const filtered = records(db, { kind: data.kind, from: data.date, until: data.date });
    assert.equal(filtered.total, 1);
    assert.equal(filtered.amount, 12.5);
    for (const kind of ['bonus_log', 'refund_requests', 'nfa_accounts']) {
      addRecord(db, { ...data, kind, amount: kind === 'bonus_log' ? -3 : null, operationId: crypto.randomUUID() });
      assert.equal(records(db, { kind }).total, 1);
    }
  } finally {
    db.close();
  }
});
