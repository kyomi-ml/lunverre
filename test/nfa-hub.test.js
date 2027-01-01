import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openProfile } from '../lunverre/server/profile.js';
import { page } from '../lunverre/server/data.js';
import { applyNfaCatalog, applyNfaDetail, missingNfaDetails, scanNfa } from '../lunverre/server/nfa.js';
import {
  nfaUserClient,
  addNfaAccount,
  nfaAccountsView,
  updateNfaAccountPriority,
  removeNfaAccount,
  runNfaBonus,
  nfaBonusView,
  syncNfaOrders,
  nfaOrdersView,
  checkNfaOrders,
  previewNfaBuyers,
  buyNfaAccount,
  refundNfaOrder,
  setNfaOrderNote,
  savedSearchAlerts,
} from '../lunverre/server/nfa-account.js';

function openFor(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-nfahub-'));
  const db = openProfile(dir);
  t.after(() => {
    try {
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  return db;
}
const lot = (id, extra = {}) => ({
  id,
  persona_name: 'persona-' + id,
  price: 500,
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

function fakeSite(routes) {
  return async (url, opts = {}) => {
    const u = new URL(url);
    const method = (opts.method || 'GET').toUpperCase();
    let key = method + ' ' + u.pathname;
    if (routes[key] === undefined) throw new Error('unexpected ' + key);
    const r = routes[key];
    const body = typeof r === 'function' ? r(JSON.parse(opts.body || '{}')) : r;
    if (body && body.__status) return new Response(JSON.stringify(body.body || {}), { status: body.__status });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('NFA Hub · ответы 401 и 403 не выводят содержимое ответа и не меняют профиль', async (t) => {
  const db = openFor(t);
  for (const status of [401, 403]) {
    const fetchImpl = fakeSite({ 'GET /api/user/me': { __status: status, body: { error: 'sensitive-fixture' } } });
    const result = await addNfaAccount(db, 'fixture-not-a-credential', nfaUserClient({ baseUrl: 'https://nfa.test', fetchImpl }));
    assert.equal(result.ok, false);
    assert.equal(result.error, 'token_invalid');
    assert.equal(JSON.stringify(result).includes('sensitive-fixture'), false);
    assert.equal(nfaAccountsView(db).accounts.length, 0);
  }
});

test('NFA Hub · привязка user_token, приоритет, удаление и защита токена', async (t) => {
  const db = openFor(t);
  const fetchImpl = fakeSite({ 'GET /api/user/me': { username: 'tester', email: 't@e.ru', balance: 1234 } });
  const client = nfaUserClient({ baseUrl: 'https://nfa.test', fetchImpl });
  const r = await addNfaAccount(db, 'token-1234567890-abcdefgh', client);
  assert.equal(r.ok, true);
  const view = nfaAccountsView(db);
  assert.equal(view.accounts.length, 1);
  assert.equal(view.accounts[0].site_username, 'tester');
  assert.equal(view.accounts[0].balance, 1234);
  assert.equal(view.totalBalance, 1234);
  assert.ok(!JSON.stringify(view).includes('abcdefgh'), 'токен не должен выходить из API');
  assert.equal(view.accounts[0].token_tail, 'cdefgh');
  assert.equal((await addNfaAccount(db, 'token-1234567890-abcdefgh', client)).ok, false);
  assert.equal(updateNfaAccountPriority(db, view.accounts[0].id, 5).accounts[0].priority, 5);
  removeNfaAccount(db, view.accounts[0].id);
  assert.equal(nfaAccountsView(db).accounts.length, 0);
});

test('NFA Hub · ежедневный бонус начисляется и пишется в журнал', async (t) => {
  const db = openFor(t);
  const fetchImpl = fakeSite({
    'GET /api/user/me': { username: 'tester', balance: 100 },
    'GET /api/community/me': { daily_bonus: { enabled: true, claimed_today: false, next_amount: 7 } },
    'POST /api/community/daily-bonus/claim': { ok: true, amount: 7, streak: 3 },
  });
  const client = nfaUserClient({ baseUrl: 'https://nfa.test', fetchImpl });
  await addNfaAccount(db, 'token-1234567890-abcdefgh', client);
  const b = await runNfaBonus(db, client);
  assert.equal(b.claimed, 1);
  assert.equal(b.total, 7);
  assert.equal(nfaBonusView(db).claims, 1);
  assert.equal(nfaBonusView(db).logs[0].amount, 7);
  const acc = nfaAccountsView(db).accounts[0];
  assert.equal(acc.bonus_status, 'claimed');
  assert.equal(acc.bonus_streak, 3);
});

test('NFA Hub · заказы приходят с сайта, заметка сохраняется, статусы проверяются', async (t) => {
  const db = openFor(t);
  const order = {
    id: '777',
    status: 'paid',
    total: 500,
    created_at: '2026-12-26T10:00:00Z',
    items: [
      {
        id: '888',
        account_id: 123,
        persona_name: 'persona-123',
        price: 500,
        status: 'delivered',
        live_status: 'alive',
        login: 'steam-login',
        password: 'secret',
        account_key: 'key-1',
      },
    ],
  };
  let checkCalls = 0;
  const fetchImpl = fakeSite({
    'GET /api/user/me': { username: 'tester', balance: 1000 },
    'GET /api/user/orders': { orders: [{ id: '777', status: 'paid', total: 500 }], pages: 1 },
    'GET /api/user/orders/777': { order },
    'POST /api/user/orders/check': () => {
      checkCalls += 1;
      return { ok: true };
    },
    'GET /api/user/orders/check': { running: false },
  });
  const client = nfaUserClient({ baseUrl: 'https://nfa.test', fetchImpl });
  await addNfaAccount(db, 'token-1234567890-abcdefgh', client);
  const synced = await syncNfaOrders(db, client);
  assert.equal(synced.ok, true);
  const view = nfaOrdersView(db);
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].login, 'steam-login');
  assert.equal(view.items[0].item_id, '888');
  setNfaOrderNote(db, view.items[0].id, 'вернуть если что');
  assert.equal(nfaOrdersView(db).items[0].note, 'вернуть если что');
  await checkNfaOrders(db, client, { timeoutMs: 1000 });
  assert.equal(checkCalls, 1);
  const after = nfaOrdersView(db);
  assert.equal(after.items[0].note, 'вернуть если что');
  assert.equal(after.items.length, 1);
});

test('NFA Hub · предпросмотр покупателей, покупка и запрос подтверждения', async (t) => {
  const db = openFor(t);
  const inserted = applyNfaCatalog(db, [lot(33)], { now: 1000 });
  assert.equal(inserted.added, 1);
  let createBody = null;
  const fetchImpl = fakeSite({
    'GET /api/user/me': { username: 'tester', balance: 1000 },
    'GET /api/user/orders': { orders: [], pages: 1 },
    'POST /api/orders': (body) => {
      createBody = body;
      return { order_id: '901' };
    },
  });
  const client = nfaUserClient({ baseUrl: 'https://nfa.test', fetchImpl });
  await addNfaAccount(db, 'token-1234567890-abcdefgh', client);
  const entry = db.prepare("SELECT id FROM entries WHERE title LIKE '#33%'").get();
  const preview = await previewNfaBuyers(db, client, entry.id);
  assert.equal(preview.ok, true);
  assert.equal(preview.price, 500);
  assert.equal(preview.choices.length, 1);
  assert.equal(preview.choices[0].eligible, true);
  assert.ok(preview.autoBuyerId);
  const bought = await buyNfaAccount(db, client, entry.id, { buyerAccountId: preview.autoBuyerId });
  assert.equal(bought.ok, true);
  assert.equal(bought.orderId, '901');
  assert.deepEqual(createBody.account_ids, [33]);
  assert.equal(createBody.seen['33'].level, 10);
});

test('NFA Hub · сохранённый поиск уведомляет о новых подходящих лотах', (t) => {
  const db = openFor(t);
  const payload = JSON.parse(db.prepare('SELECT payload FROM settings WHERE id=1').get().payload);
  payload.savedSearches = [{ label: 'Rust', q: 'rust', sort: 'recent' }];
  db.prepare('UPDATE settings SET payload=? WHERE id=1').run(JSON.stringify(payload));
  const before = new Set(
    db
      .prepare('SELECT id FROM entries')
      .all()
      .map((r) => r.id)
  );
  applyNfaCatalog(db, [lot(44, { games: [{ appid: 252490, name: 'Rust' }] })], { now: 1000 });
  assert.equal(savedSearchAlerts(db, before), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM events WHERE kind='search'").get().n, 1);
});

test('NFA · детали country/steam_guard переживают повторный скан', (t) => {
  const db = openFor(t);
  applyNfaCatalog(db, [lot(61, { country: undefined, steam_guard: undefined })], { now: 1000 });
  const entry = db.prepare("SELECT id FROM entries WHERE title LIKE '#61%'").get();
  assert.equal(missingNfaDetails(db, 10).length, 1);
  applyNfaDetail(db, entry.id, { id: 61, country: 'RU', steam_guard: 'mobile' });
  assert.equal(missingNfaDetails(db, 10).length, 0);
  applyNfaCatalog(db, [lot(61, { country: undefined, steam_guard: undefined, price: 600 })], { now: 2000 });
  const row = db.prepare('SELECT nfa,price FROM entries WHERE id=?').get(entry.id);
  assert.equal(row.price, 600);
  const raw = JSON.parse(row.nfa);
  assert.equal(raw.country, 'RU');
  assert.equal(raw.steam_guard, 'mobile');
});

test('NFA · полный скан убирает проданный лот из «Подходящих»', async (t) => {
  const db = openFor(t);
  applyNfaCatalog(db, [lot(71), lot(72)], { now: 1000 });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/api/accounts') {
      return new Response(JSON.stringify({ accounts: [lot(71)], total: 1, pages: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('unexpected ' + u.pathname);
  };
  const r = await scanNfa(db, { baseUrl: 'https://nfa.test', fetchImpl, rates: { USD: 1 } });
  assert.equal(r.complete, true);
  assert.equal(r.removed, 1);
  assert.equal(r.gone, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM entries WHERE title LIKE '#72%'").get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM prices WHERE id=?').get(72).n, 0);
  assert.equal(page(db, { limit: 20 }, 'matches').total, 1);
  assert.equal(page(db, { limit: 20 }, 'matches').rows[0].title.startsWith('#71'), true);
  // Повторный полный скан ничего не меняет и не накапливает старые лоты.
  const again = await scanNfa(db, { baseUrl: 'https://nfa.test', fetchImpl, rates: { USD: 1 } });
  assert.equal(again.removed, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM entries WHERE nfa IS NOT NULL').get().n, 1);
});

test('NFA · сеть недоступна, журнал и успешный результат не подменяют сбой', async (t) => {
  const db = openFor(t);
  db.exec("INSERT INTO nfa_accounts(token,added_at) VALUES('',1); INSERT INTO nfa_bonus_log(nfa_account_id,ts,ok,amount) VALUES(1,1000,1,7);");
  const fail = async () => {
    throw Error('offline');
  };
  const client = { orders: fail, community: fail, startOrdersCheck: fail };
  const r = await syncNfaOrders(db, client);
  assert.equal(r.ok, false);
  assert.equal(r.lastSuccess, null);
  const b = await runNfaBonus(db, client);
  assert.equal(b.ok, false);
  assert.equal(b.total, 0);
  assert.equal(nfaBonusView(db).total, 7);
  const good = await syncNfaOrders(db, { orders: async () => ({ orders: [{ id: 1 }], pages: 1 }), orderDetail: async () => ({ order: { id: 1, items: [] } }) });
  assert.ok(good.ok && good.lastSuccess);
  const partial = await syncNfaOrders(db, {
    orders: async (_, q) => (q.page === 1 ? { orders: [{ id: 2 }], pages: 2 } : fail()),
    orderDetail: async () => ({ order: { id: 2, items: [] } }),
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.partial, true);
  assert.equal(partial.lastSuccess, good.lastSuccess);
  assert.equal((await checkNfaOrders(db, { startOrdersCheck: fail, orders: async () => ({ orders: [] }) })).ok, false);
});
