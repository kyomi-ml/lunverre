import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openProfile, schema, nfaSchema } from '../lunverre/server/profile.js';
import { archives } from '../lunverre/server/copies.js';
import { page, mutate } from '../lunverre/server/data.js';
import { defaults } from '../lunverre/shared.js';
import { clearSecrets } from '../src/secrets.js';

const windows = { skip: process.platform !== 'win32' };
const marker = 'fixture-' + randomUUID();
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-storage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, maxRetries: 4 }));
  return { dir, file: path.join(dir, 'lunverre.sqlite'), key: path.join(dir, 'lunverre.key') };
}
function oldProfile(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec(schema + nfaSchema);
    db.prepare('INSERT INTO settings VALUES(1,1,?)').run(JSON.stringify(defaults));
    mutate(db, 'entry', { title: marker, price: 250, note: marker });
    db.exec(`INSERT INTO nfa_accounts(id,token,added_at) VALUES(10,'',100);
      INSERT INTO nfa_orders(nfa_account_id,order_id) VALUES(10,'fixture');
      INSERT INTO nfa_order_items(nfa_account_id,order_id,item_id,note) VALUES(10,'fixture','1','retained');
      INSERT INTO nfa_refunds(nfa_account_id,order_id) VALUES(10,'fixture');
      INSERT INTO nfa_bonus_log(nfa_account_id,amount) VALUES(10,4);
      INSERT INTO files(ref,name,mime,bytes) VALUES('fixture','test.png','image/png',x'012345');
      UPDATE sqlite_sequence SET seq=100 WHERE name='nfa_accounts';`);
  } finally {
    db.close();
  }
}
function assertSealed(file) {
  const bytes = fs.readFileSync(file);
  assert.ok(bytes.length > 0);
  assert.equal(bytes.includes('SQLite format 3'), false, 'plaintext SQLite header');
  assert.equal(bytes.includes(marker), false, 'visible fixture');
}
test('Windows · новая база и активный WAL защищены, повторное открытие читает данные', windows, (t) => {
  const { dir, file, key } = fixture(t);
  let db = openProfile(dir);
  try {
    mutate(db, 'entry', { title: marker });
    assertSealed(file);
    assertSealed(file + '-wal');
    assert.ok(fs.readFileSync(key, 'utf8').startsWith('dpapi1:'));
    db.close();
    clearSecrets();
    db = openProfile(dir);
    assert.equal(page(db, {}, 'catalog').rows[0].title, marker);
  } finally {
    db.close();
  }
});
test('Windows · перенос сохраняет данные и номера NFA, вложения и проверенную копию исходной базы', windows, async (t) => {
  const { dir, file } = fixture(t);
  oldProfile(file);
  const db = openProfile(dir);
  try {
    assertSealed(file);
    const copies = archives(dir, db);
    const [backup] = copies.list();
    assert.match(backup.name, /^restore-/);
    assertSealed(path.join(dir, 'lunverre-copies', backup.name));
    for (let pass = 0; pass < 2; pass++) {
      if (pass) await copies.restore(backup.name);
      assert.equal(page(db, {}, 'catalog').rows[0].note, marker);
      assert.equal(db.prepare("SELECT hex(bytes) b FROM files WHERE ref='fixture'").get().b, '012345');
      for (const table of ['nfa_accounts', 'nfa_orders', 'nfa_order_items', 'nfa_refunds', 'nfa_bonus_log'])
        assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 1);
      // A restore must not reuse the ID allocated by the first pass.
      assert.equal(db.prepare("INSERT INTO nfa_accounts(token,added_at) VALUES('',101)").run().lastInsertRowid, pass === 0 ? 101 : 102);
    }
  } finally {
    db.close();
  }
});
test('Windows · при утрате или повреждении ключа запись запрещена, возврат исходного ключа восстанавливает доступ', windows, (t) => {
  const { dir, file, key } = fixture(t);
  const db = openProfile(dir);
  mutate(db, 'entry', { title: marker });
  db.close();
  const before = fs.readFileSync(file);
  fs.renameSync(key, key + '.fixture');
  assert.throws(() => openProfile(dir), /profile_key/);
  assert.ok(!fs.existsSync(key));
  fs.writeFileSync(key, 'invalid');
  assert.throws(() => openProfile(dir), /profile_key/);
  assert.ok(fs.readFileSync(file).equals(before));
  fs.renameSync(key + '.fixture', key);
  const again = openProfile(dir);
  try {
    assert.equal(page(again, {}, 'catalog').rows[0].title, marker);
  } finally {
    again.close();
  }
});
test('Windows · отказ перед переключением оставляет старую базу доступной и допускает повтор', windows, (t) => {
  const { dir, file } = fixture(t);
  oldProfile(file);
  const before = fs.readFileSync(file);
  assert.throws(
    () =>
      openProfile(dir, {
        stage(phase) {
          if (phase === 'protected') throw Error('interrupted');
        },
      }),
    /interrupted/
  );
  assert.ok(fs.readFileSync(file).equals(before));
  const again = openProfile(dir);
  try {
    assert.equal(page(again, {}, 'catalog').rows[0].title, marker);
    assertSealed(file);
  } finally {
    again.close();
  }
});

test('Windows · перенос учитывает зафиксированные изменения WAL после аварийного выхода', windows, (t) => {
  const { dir, file } = fixture(t);
  oldProfile(file);
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA journal_mode=WAL; UPDATE entries SET title='after-crash'");
    process.exit(73);
  `,
      file,
    ],
    { timeout: 8000, windowsHide: true }
  );
  assert.equal(child.status, 73);
  assert.ok(fs.statSync(file + '-wal').size > 32);
  const db = openProfile(dir);
  try {
    assert.equal(page(db, {}, 'catalog').rows[0].title, 'after-crash');
    assertSealed(file);
  } finally {
    db.close();
  }
});

test('Windows · существующий ключ без базы не приводит к созданию нового профиля', windows, (t) => {
  const { dir, file, key } = fixture(t);
  openProfile(dir).close();
  const before = fs.readFileSync(key);
  fs.renameSync(file, file + '.fixture');
  assert.throws(() => openProfile(dir), /incomplete_profile/);
  assert.equal(fs.existsSync(file), false);
  assert.ok(fs.readFileSync(key).equals(before));
});

test('Windows · перенос не подменяет исходную базу при неизвестной таблице с данными', windows, (t) => {
  const { dir, file } = fixture(t);
  oldProfile(file);
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE nfa_extension(id INTEGER); INSERT INTO nfa_extension VALUES(1)');
  old.close();
  const before = fs.readFileSync(file);
  assert.throws(() => openProfile(dir).close(), /unknown_schema/);
  assert.ok(fs.readFileSync(file).equals(before));
});

for (const version of [3, 4])
  test('Windows · перенос базы v' + version + ' без индекса поиска сохраняет записи и события', windows, (t) => {
    const { dir, file } = fixture(t);
    const old = new DatabaseSync(file);
    try {
      old.exec(schema);
      old.prepare('INSERT INTO settings VALUES(1,1,?)').run(JSON.stringify(defaults));
      mutate(old, 'entry', { title: 'Проверка', price: 250 });
      old.exec('DROP INDEX by_title; ALTER TABLE entries DROP COLUMN folded; ALTER TABLE events DROP COLUMN text; PRAGMA user_version=' + version);
      if (version === 3) old.exec('ALTER TABLE entries DROP COLUMN nfa');
    } finally {
      old.close();
    }
    const db = openProfile(dir);
    try {
      assert.equal(page(db, { q: 'проверка' }, 'catalog').rows[0].price, 250);
      assert.equal(db.prepare('SELECT kind FROM events').get().kind, 'created');
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
      assertSealed(file);
    } finally {
      db.close();
    }
  });
