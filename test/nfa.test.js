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

test('NFA · неполная сумма срезов не снимает пропущенные записи', async (t) => {
  const db = openProfile(fixture(t));
  try {
    applyNfaCatalog(db, [lot(1), lot(2)]);
    const fetchImpl = async (url) =>
      Response.json(
        url.searchParams.has('min_price')
          ? { pages: 1, total: 1, accounts: [lot(1)] }
          : { pages: 52, total: 2500, price_range: { min: 1, max: 50 }, accounts: [lot(1)] }
      );
    const r = await scanNfa(db, { fetchImpl, rates: { USD: 1 } });
    assert.deepEqual([r.complete, r.gone], [false, 0]);
  } finally {
    db.close();
  }
});
test('NFA · противоречивые страницы и некорректный ID не подтверждают полный обход', async () => {
  const fetchImpl = async (url) =>
    Response.json(url.searchParams.get('page') === '1' ? { pages: 2, total: 2, accounts: [lot(1)] } : { pages: 2, total: 3, accounts: [lot(2)] });
  assert.equal((await fetchNfaCatalog({ fetchImpl })).complete, false);
  assert.equal((await fetchNfaCatalog({ fetchImpl: async () => Response.json({ pages: 1, total: 1, accounts: [lot(1.5)] }) })).complete, false);
});
test('NFA · свежие детали важнее старых и не меняют цену вне скана', async (t) => {
  const { applyNfaDetail, missingNfaDetails } = await import('../lunverre/server/nfa.js');
  const db = openProfile(fixture(t));
  try {
    applyNfaCatalog(db, [lot(1)]);
    applyNfaDetail(db, 1, { id: 1, country: 'ES', steam_guard: 'none', price: 555, cs2: { medals: 3 }, inventory_count: 21 }, 1);
    const current = () => JSON.parse(db.prepare('SELECT nfa FROM entries WHERE id=1').get().nfa);
    assert.equal(current().price, 10);
    assert.equal(missingNfaDetails(db).length, 1);
    applyNfaCatalog(db, [lot(1, { country: 'CA' })]);
    assert.equal(current().country, 'CA');
    assert.equal(current().steam_guard, 'mobile');
    assert.equal(current().cs2.medals, 3);
    assert.equal(current().inventory_count, 21);
    assert.equal(applyNfaDetail(db, 1, { id: 2, country: 'US' }), false);
    assert.equal(applyNfaDetail(db, 1, {}), false);
  } finally {
    db.close();
  }
});
test('NFA · резервный курс принимает строчные коды, повреждённый ответ не вытесняет пригодный', async (t) => {
  const { refreshNfaRates, readNfaRates } = await import('../lunverre/server/nfa.js');
  const db = openProfile(fixture(t));
  try {
    const rates = await refreshNfaRates(db, {
      fetchImpl: async (url) => Response.json(url.includes('jsdelivr') ? { usd: { rub: 97, eur: 0.91 } } : { result: 'error' }),
    });
    assert.equal(rates.RUB, 97);
    assert.equal(rates.EUR, 0.91);
    db.exec("UPDATE journal SET value=json_set(value,'$.fetchedAt',0) WHERE key='nfa-rates'");
    await refreshNfaRates(db, { fetchImpl: async () => Response.json({ result: 'success', rates: { RUB: 0 } }) });
    assert.equal(readNfaRates(db).RUB, 97);
  } finally {
    db.close();
  }
});

test('NFA · операции с архивом и ручной скан исключены до конца фоновой работы', async (t) => {
  const dir = fixture(t);
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers();
  const db = openProfile(dir);
  db.exec("INSERT INTO nfa_accounts(token,added_at) VALUES('',1)");
  db.close();
  const calls = [];
  const s = await serve(dir, 0, {
    scan: true,
    hubIntervalMs: 100,
    nfaFetch: async (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/api/community/me') {
        started.resolve();
        await finish.promise;
        return Response.json({ daily_bonus: { claimed_today: true } });
      }
      if (url.pathname === '/api/user/orders/check') return Response.json({ running: false });
      if (url.pathname === '/api/user/orders') return Response.json({ orders: [] });
      throw new Error('unexpected network request');
    },
  });
  const post = (route, b) =>
    fetch(s.origin + '/api/' + route, { headers: { 'X-Lunverre': s.token, 'Content-Type': 'application/json' }, method: 'POST', body: JSON.stringify(b) });
  try {
    assert.equal(await Promise.race([started.promise.then(() => true), new Promise((r) => setTimeout(() => r(false), 900))]), true);
    assert.equal((await post('backup', {})).status, 409);
    assert.equal((await post('nfa', { action: 'scan' })).status, 409);
    finish.resolve();
    for (let i = 0; i < 80 && !calls.includes('/api/user/orders'); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(calls.includes('/api/user/orders'));
    assert.ok(calls.indexOf('/api/user/orders') < calls.lastIndexOf('/api/community/me') || calls.filter((x) => x === '/api/community/me').length === 1);
  } finally {
    finish.resolve();
    await s.close();
  }
});
test('NFA · отмена сканирования останавливает ожидание после 429', async (t) => {
  const dir = fixture(t);
  const started = Promise.withResolvers();
  const s = await serve(dir, 0, {
    nfaFetch: async (url) => {
      if (typeof url === 'string') return Response.json({ result: 'success', rates: { RUB: 89 } });
      started.resolve();
      return Response.json({}, { status: 429 });
    },
  });
  const work = fetch(s.origin + '/api/nfa', {
    headers: { 'X-Lunverre': s.token, 'Content-Type': 'application/json' },
    method: 'POST',
    body: JSON.stringify({ action: 'scan' }),
  }).catch(() => null);
  await started.promise;
  const start = Date.now();
  await s.close();
  await work;
  assert.ok(Date.now() - start < 2000);
});
