import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openProfile, transaction } from '../lunverre/server/profile.js';
import { applyNfaCatalog, scanNfa, fetchNfaCatalog } from '../lunverre/server/nfa.js';
import { overview } from '../lunverre/server/data.js';
import { serve } from '../lunverre/server/index.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-nfa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}
const lot = (id, extra = {}) => ({
  id,
  persona_name: 'persona-' + id,
  price: id * 10,
  wallet_currency: 'USD',
  wallet_balance: 5,
  level: 10,
  total_hours: 100,
  game_count: 2,
  games: [{ appid: 730, name: 'Counter-Strike 2' }],
  country: 'RU',
  steam_guard: 'mobile',
  ...extra,
});

test('NFA · сканирование добавляет записи, хранит связь и повторно не дублирует', (t) => {
  const db = openProfile(fixture(t));
  try {
    const r = transaction(db, () => applyNfaCatalog(db, [lot(101), lot(102)], { now: 1000 }));
    assert.deepEqual({ added: r.added, updated: r.updated, unchanged: r.unchanged }, { added: 2, updated: 0, unchanged: 0 });
    assert.equal(overview(db).total, 2);
    const row = db.prepare('SELECT * FROM entries WHERE title LIKE ?').get('#101%');
    assert.equal(row.price, 1010);
    assert.match(row.note, /NFA-аккаунт #101/);
    assert.match(row.note, /Баланс: 5 USD/);
    assert.match(row.note, /Counter-Strike 2/);
    assert.equal(db.prepare("SELECT value FROM journal WHERE key='nfa:101'").get().value, String(row.id));
    const again = transaction(db, () => applyNfaCatalog(db, [lot(101), lot(102)], { now: 2000 }));
    assert.equal(again.unchanged, 2);
    assert.equal(overview(db).total, 2);
  } finally {
    db.close();
  }
});

test('NFA · обновляет цену и пишет историю, не трогая метки, заметку и цель', (t) => {
  const db = openProfile(fixture(t));
  try {
    transaction(db, () => applyNfaCatalog(db, [lot(101)], { now: 1000 }));
    const id = Number(db.prepare("SELECT value v FROM journal WHERE key='nfa:101'").get().v);
    db.prepare("UPDATE entries SET watched=1,target=1010,mark='favorite',note='моя заметка' WHERE id=?").run(id);
    const r = transaction(db, () => applyNfaCatalog(db, [lot(101, { price: 1011 })], { now: 2000 }));
    assert.equal(r.updated, 1);
    let row = db.prepare('SELECT * FROM entries WHERE id=?').get(id);
    assert.equal(row.price, 1011);
    assert.equal(row.note, 'моя заметка');
    assert.equal(row.watched, 1);
    assert.equal(row.mark, 'favorite');
    assert.equal(row.target, 1010);
    assert.equal(db.prepare('SELECT count(*) n FROM prices WHERE id=?').get(id).n, 2);
    assert.equal(db.prepare('SELECT kind FROM events WHERE entity=? ORDER BY id DESC LIMIT 1').get(id).kind, 'updated');
    transaction(db, () => applyNfaCatalog(db, [lot(101, { price: 1000 })], { now: 3000 }));
    row = db.prepare('SELECT * FROM entries WHERE id=?').get(id);
    assert.equal(row.price, 1000);
    assert.equal(db.prepare('SELECT kind FROM events WHERE entity=? ORDER BY id DESC LIMIT 1').get(id).kind, 'target');
    assert.equal(overview(db).reached, 1);
    const before = db.prepare('SELECT count(*) n FROM events').get().n;
    transaction(db, () => applyNfaCatalog(db, [lot(101, { price: 1000 })], { now: 4000 }));
    assert.equal(db.prepare('SELECT count(*) n FROM events').get().n, before);
  } finally {
    db.close();
  }
});

test('NFA · перенятый из NFA Hub watched-лот не дублируется', (t) => {
  const db = openProfile(fixture(t));
  try {
    db.prepare("INSERT INTO entries(id,title,folded,price,watched,note,ts) VALUES(303,'#303','#303',NULL,1,'старая заметка',1)").run();
    const r = transaction(db, () => applyNfaCatalog(db, [lot(303)], { now: 5000 }));
    assert.equal(r.added, 0);
    assert.equal(r.updated, 1);
    assert.equal(overview(db).total, 1);
    const row = db.prepare('SELECT * FROM entries WHERE id=303').get();
    assert.equal(row.watched, 1);
    assert.equal(row.note, 'старая заметка');
    assert.match(row.title, /^#303 · persona-303$/);
    assert.equal(db.prepare("SELECT value FROM journal WHERE key='nfa:303'").get().value, '303');
  } finally {
    db.close();
  }
});

test('NFA · fetch и scanNfa с подменённым fetch, запись nfa-scan', async (t) => {
  const dir = fixture(t);
  const db = openProfile(dir);
  let calls = 0;
  const fakeFetch = async (url) => {
    calls += 1;
    const u = new URL(String(url));
    assert.equal(u.pathname, '/api/accounts');
    return new Response(JSON.stringify({ accounts: [lot(11), lot(12)], total: 2, pages: 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const got = await fetchNfaCatalog({ baseUrl: 'https://nfa.test', fetchImpl: fakeFetch });
    assert.equal(got.accounts.length, 2);
    assert.equal(got.complete, true);
    const r = await scanNfa(db, { baseUrl: 'https://nfa.test', fetchImpl: fakeFetch });
    assert.equal(r.added, 2);
    assert.equal(r.complete, true);
    assert.equal(overview(db).total, 2);
    assert.ok(JSON.parse(db.prepare("SELECT value FROM journal WHERE key='nfa-scan'").get().value).at > 0);
    assert.ok(calls >= 2);
  } finally {
    db.close();
  }
});

test('NFA · HTTP: /api/nfa статус и ручной скан', async (t) => {
  const dir = fixture(t);
  const fakeFetch = async () =>
    new Response(JSON.stringify({ accounts: [lot(21), lot(22)], total: 2, pages: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  const s = await serve(dir, 0, { nfaFetch: fakeFetch });
  const get = (route, body) =>
    fetch(s.origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Lunverre': s.token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  try {
    let st = await (await get('nfa')).json();
    assert.equal(st.count, 0);
    assert.equal(st.scanning, false);
    assert.equal(st.intervalMinutes, 0);
    const r = await (await get('nfa', { action: 'scan' })).json();
    assert.equal(r.ok, true);
    assert.equal(r.added, 2);
    st = await (await get('nfa')).json();
    assert.equal(st.count, 2);
    assert.equal(st.last.added, 2);
    const page = await (await get('catalog?q=persona-21')).json();
    assert.equal(page.total, 1);
    assert.match(page.rows[0].title, /#21/);
  } finally {
    await s.close();
  }
});
test('NFA · автоскан запускается по расписанию, когда включён scan', async (t) => {
  const dir = fixture(t);
  const fakeFetch = async () =>
    new Response(JSON.stringify({ accounts: [lot(31)], total: 1, pages: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  const s = await serve(dir, 0, { scan: true, nfaIntervalMs: 1000, nfaFetch: fakeFetch });
  const get = async () => (await fetch(s.origin + '/api/nfa', { headers: { 'X-Lunverre': s.token } })).json();
  try {
    let st = null;
    for (let i = 0; i < 50; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      st = await get();
      if (st.count === 1) break;
    }
    assert.equal(st.count, 1);
    assert.equal(st.last.added, 1);
  } finally {
    await s.close();
  }
});
