import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openProfile, verify } from '../lunverre/server/profile.js';
import { archives } from '../lunverre/server/copies.js';
import { nfaAccountsView, nfaBonusView, nfaOrdersView } from '../lunverre/server/nfa-account.js';
import { page, mutate } from '../lunverre/server/data.js';
import { defaults } from '../lunverre/shared.js';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-snapshot-'));
  const db = openProfile(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, maxRetries: 4 });
  });
  return { db, dir, copies: archives(dir, db) };
}
function seed(db) {
  db.exec(`INSERT INTO nfa_accounts(token,added_at,site_username) VALUES('',1,'demo');
 INSERT INTO nfa_orders(nfa_account_id,order_id) VALUES(1,'sample');
 INSERT INTO nfa_order_items(nfa_account_id,order_id,item_id,note) VALUES(1,'sample','1','snapshot');
 INSERT INTO nfa_bonus_log(nfa_account_id,ok,amount,ts) VALUES(1,1,7,10000);
 INSERT INTO nfa_refunds(nfa_account_id,item_id,status) VALUES(1,'1','ok');`);
}
function view(db) {
  return [nfaAccountsView(db), nfaBonusView(db), nfaOrdersView(db)];
}
test('NFA · список и синхронизация не передают закрытые поля в браузер', async (t) => {
  const { serve } = await import('../lunverre/server/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-masked-'));
  t.after(() => fs.rmSync(dir, { recursive: true, maxRetries: 4 }));
  const db = openProfile(dir);
  db.exec("INSERT INTO nfa_order_items(order_id,item_id,login,password,account_key) VALUES('local','1','private-a','private-b','private-c')");
  db.close();
  const server = await serve(dir, 0, {
    nfaFetch: async () => {
      throw Error('offline');
    },
  });
  try {
    const headers = { 'X-Lunverre': server.token, 'Content-Type': 'application/json' };
    for (const [route, opts] of [
      ['?view=orders', {}],
      ['', { method: 'POST', body: JSON.stringify({ action: 'orders-sync' }) }],
    ]) {
      const r = await fetch(server.origin + '/api/nfa' + route, { headers, ...opts });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      const result = await r.json();
      assert.equal(JSON.stringify(result).includes('private-'), false);
      assert.equal(result.items[0].hasSensitive, true);
    }
  } finally {
    await server.close();
  }
});
test('v5 · восстановление возвращает все пять таблиц NFA и позволяет отменить его', async (t) => {
  const { db, copies } = setup(t);
  seed(db);
  const original = view(db);
  const name = await copies.save();
  db.exec('DELETE FROM nfa_accounts; DELETE FROM nfa_orders; DELETE FROM nfa_order_items; DELETE FROM nfa_bonus_log; DELETE FROM nfa_refunds;');
  const next = view(db);
  await copies.restore(name);
  assert.deepEqual(view(db), original);
  await copies.restore(copies.list().find((x) => x.name.startsWith('restore-')).name);
  assert.deepEqual(view(db), next);
});
for (const v of [3, 4])
  test('v' + v + ' · копия с пятью полями events совместима с v5 и не сбрасывает новые привязки', async (t) => {
    const { db, dir, copies } = setup(t);
    seed(db);
    const original = view(db);
    const old = new DatabaseSync(path.join(dir, 'prior.sqlite'));
    let name;
    try {
      old.exec(`PRAGMA user_version=${v};
 CREATE TABLE events(id INTEGER PRIMARY KEY,kind TEXT,entity INTEGER,ts INTEGER,seen INTEGER);
 INSERT INTO events VALUES(1,'created',1,20,NULL);
 CREATE TABLE entries(id INTEGER PRIMARY KEY,title TEXT,folded TEXT,price REAL,mark TEXT,watched INTEGER,note TEXT,target REAL,ts INTEGER,version INTEGER${v === 4 ? ',nfa TEXT' : ''});
 INSERT INTO entries(id,title,folded,ts,version) VALUES(1,'Saved','saved',20,1);
 CREATE TABLE settings(id INTEGER PRIMARY KEY,version INTEGER,payload TEXT);
 CREATE TABLE files(id,ref,name,mime,bytes);
 CREATE TABLE prices(id,ts,price);
 CREATE TABLE records(kind,ref,status,total,ts);
 CREATE TABLE journal(key,value);`);
      old.prepare('INSERT INTO settings VALUES(1,1,?)').run(JSON.stringify(defaults));
      name = await archives(dir, old).save();
    } finally {
      old.close();
    }
    await copies.restore(name);
    assert.equal(page(db, {}, 'catalog').rows[0].title, 'Saved');
    assert.deepEqual(view(db), original);
  });
test('v5 · потеря части таблиц обнаруживается до восстановления', (t) => {
  const { db } = setup(t);
  db.exec('DROP TABLE nfa_bonus_log');
  assert.throws(() => verify(db));
});
test('восстановление не позволяет старому редактору затереть одноимённую запись с тем же номером версии', async (t) => {
  const { db, copies } = setup(t);
  mutate(db, 'entry', { title: 'Original' });
  const stale = page(db, {}, 'catalog').rows[0];
  const name = await copies.save();
  mutate(db, 'entry', { ...stale, title: 'Edit' });
  await copies.restore(name);
  assert.throws(() => mutate(db, 'entry', { ...stale, title: 'Stale' }), /conflict/);
});

test('Windows · прежние поля заказов и исходные ответы защищены после переноса и восстановления', { skip: process.platform !== 'win32' }, async (t) => {
  const { serve } = await import('../lunverre/server/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-private-'));
  t.after(() => fs.rmSync(dir, { recursive: true, maxRetries: 4 }));
  const old = openProfile(dir);
  seed(old);
  old.exec("UPDATE nfa_order_items SET login='TEST-ONE',password='TEST-TWO',account_key='TEST-THREE',raw='TEST-ITEM'; UPDATE nfa_orders SET raw='TEST-ORDER'");
  old.close();
  const server = await serve(dir);
  await server.close();
  const db = openProfile(dir);
  try {
    const copies = archives(dir, db);
    const before = copies.list().find((x) => x.name.startsWith('restore-'));
    assert.ok(before);
    for (const cycle of [1, 2]) {
      if (cycle === 2) await copies.restore(before.name);
      const item = nfaOrdersView(db).items[0];
      assert.equal(item.login, 'TEST-ONE');
      assert.equal(item.password, 'TEST-TWO');
      assert.equal(item.account_key, 'TEST-THREE');
      assert.equal(item.note, 'snapshot');
      const stored = db
        .prepare('SELECT i.login,i.password,i.account_key,i.raw,o.raw AS details FROM nfa_order_items i JOIN nfa_orders o ON o.order_id=i.order_id')
        .get();
      assert.equal(JSON.stringify(stored).includes('TEST-'), false);
    }
  } finally {
    db.close();
  }
});
