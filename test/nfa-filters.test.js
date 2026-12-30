import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openProfile, transaction } from '../lunverre/server/profile.js';
import { page, preferences, mutate } from '../lunverre/server/data.js';
import { applyNfaCatalog } from '../lunverre/server/nfa.js';
import { presetFromLegacy } from '../lunverre/shared.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunverre-filters-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}

export { applyNfaCatalog };
const base = {
  persona_name: 'x',
  games: [],
  wallet_currency: 'USD',
  wallet_balance: 0,
  level: 0,
  total_hours: 0,
  game_count: 0,
  discount_percent: 0,
  inventory_value: 0,
  inventory_count: 0,
  cs2_prime: false,
  vac_banned: false,
  community_banned: false,
  trade_ban: null,
  limited: false,
  has_knife: false,
  has_payment_method: false,
  last_online: '2026-12-01T00:00:00Z',
  country: 'RU',
  steam_guard: 'mobile',
};
const accounts = [
  {
    ...base,
    id: 101,
    persona_name: 'alpha',
    price: 100,
    wallet_balance: 20,
    level: 10,
    total_hours: 100,
    game_count: 3,
    discount_percent: 5,
    inventory_value: 150,
    inventory_count: 2,
    cs2_prime: true,
    games: [{ appid: 730, name: 'Counter-Strike 2' }],
  },
  {
    ...base,
    id: 102,
    persona_name: 'beta',
    price: 50,
    wallet_balance: 1,
    level: 2,
    total_hours: 10,
    game_count: 1,
    vac_banned: true,
    country: 'KZ',
    steam_guard: 'none',
    games: [{ appid: 570, name: 'Dota 2' }],
  },
  {
    ...base,
    id: 103,
    persona_name: 'gamma',
    price: 250,
    wallet_currency: 'RUB',
    wallet_balance: 800,
    level: 20,
    total_hours: 500,
    game_count: 5,
    discount_percent: 15,
    inventory_value: 500,
    inventory_count: 9,
    has_knife: true,
    country: 'KZ',
    steam_guard: 'email',
    games: [{ appid: 252490, name: 'Rust' }],
  },
];

function seeded(t) {
  const db = openProfile(fixture(t));
  db.prepare("INSERT INTO journal(key,value) VALUES('nfa-rates',?)").run(JSON.stringify({ fetchedAt: Date.now(), rates: { USD: 1, RUB: 80 } }));
  transaction(db, () => applyNfaCatalog(db, accounts, { now: 1000 }));
  mutate(db, 'entry', { title: 'Camera', price: 100 });
  return db;
}
function setPreset(db, extra) {
  const { version, prefs } = preferences(db);
  mutate(db, 'prefs', { version, patch: { presets: [{ name: 'F', q: '', min: null, max: null, ...extra }], active: 0 } });
  return preferences(db).prefs.presets[0];
}
const titles = (r) => r.rows.map((x) => x.title);
const basePreset = { name: 'F', q: '', min: null, max: null };
function preview(db, f) {
  return page(db, { f: JSON.stringify(f), limit: '1' }, 'preview');
}

test('NFA-фильтры: баланс, цена за $1, флаги, страна, игры, подарки и деньги', (t) => {
  const db = seeded(t);
  try {
    assert.equal(page(db, {}, 'matches').total, 4);
    assert.ok(titles(page(db, {}, 'matches')).includes('Camera'));
    assert.equal(page(db, { q: 'gamma' }, 'matches').total, 1);

    setPreset(db, { minBalanceUsd: 4, withBalance: true, sort: 'value' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#101 · alpha', '#103 · gamma']);

    setPreset(db, { maxRubPerUsd: 20 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#101 · alpha']);
    assert.equal(preview(db, { ...basePreset, maxRubPerUsd: 20 }).total, 1);

    setPreset(db, { noVac: true });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma', '#101 · alpha']);
    setPreset(db, { cs2Prime: true });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#101 · alpha']);
    setPreset(db, { hasKnife: true });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { withInventory: true });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma', '#101 · alpha']);
    setPreset(db, { guard: 'linked', sort: 'recent' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#101 · alpha']);
    setPreset(db, { country: 'ru' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#101 · alpha']);
    setPreset(db, { games: 'rust' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { excludeGames: 'counter-strike' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma', '#102 · beta']);
    setPreset(db, { minDiscount: 10 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { minLevel: 15 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { minHours: 200 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { minBalanceUsd: 2, maxBalanceUsd: 15 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { wallets: 'rub' });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { minGameCount: 4 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
    setPreset(db, { hasPayment: false });
    assert.equal(page(db, {}, 'matches').total, 3);
    setPreset(db, { minInventoryValue: 200 });
    assert.deepEqual(titles(page(db, {}, 'matches')), ['#103 · gamma']);
  } finally {
    db.close();
  }
});

test('NFA-фильтры: сортировки value/balance/level/newest и ручные записи в конце', (t) => {
  const db = seeded(t);
  try {
    setPreset(db, { sort: 'value' });
    let r = page(db, {}, 'matches');
    assert.deepEqual(titles(r), ['#101 · alpha', '#103 · gamma', '#102 · beta', 'Camera']);
    setPreset(db, { sort: 'balance_desc' });
    r = page(db, {}, 'matches');
    assert.deepEqual(titles(r).slice(0, 3), ['#101 · alpha', '#103 · gamma', '#102 · beta']);
    setPreset(db, { sort: 'level_desc' });
    r = page(db, {}, 'matches');
    assert.deepEqual(titles(r).slice(0, 3), ['#103 · gamma', '#101 · alpha', '#102 · beta']);
    setPreset(db, { sort: 'newest' });
    r = page(db, {}, 'matches');
    assert.deepEqual(titles(r).slice(0, 3), ['#103 · gamma', '#102 · beta', '#101 · alpha']);
    setPreset(db, { sort: 'score' });
    r = page(db, {}, 'matches');
    assert.deepEqual(titles(r)[0], '#101 · alpha');
    // явный sort в запросе важнее пресета
    setPreset(db, { sort: 'balance_desc' });
    r = page(db, { sort: 'level_desc' }, 'matches');
    assert.equal(r.rows[0].title, '#103 · gamma');
  } finally {
    db.close();
  }
});

test('NFA-фильтры: ручные записи не проходят при включённом NFA-условии и видны без него', (t) => {
  const db = seeded(t);
  try {
    setPreset(db, { withBalance: true });
    assert.ok(!titles(page(db, {}, 'matches')).includes('Camera'));
    setPreset(db, { min: 50, max: 150 });
    assert.ok(titles(page(db, {}, 'matches')).includes('Camera'));
    // без NFA-условий работают старые price/q-фильтры
    assert.deepEqual(titles(page(db, { q: 'camera' }, 'matches')), ['Camera']);
    assert.equal(page(db, { q: '101' }, 'matches').total, 1);
    // фильтр по цене применяется к NFA-лотам
    setPreset(db, { min: 100, max: 100 });
    assert.deepEqual(titles(page(db, {}, 'matches')).sort(), ['#101 · alpha', 'Camera'].sort());
  } finally {
    db.close();
  }
});

test('v3 → v5: колонка nfa, фильтры и таблицы NFA Hub возвращаются', (t) => {
  const dir = fixture(t);
  let db = openProfile(dir);
  const payload = JSON.parse(db.prepare('SELECT payload FROM settings').get().payload);
  payload.presets = [{ name: 'Мои фильтры', q: '', min: null, max: null }];
  db.prepare('UPDATE settings SET payload=?').run(JSON.stringify(payload));
  db.exec('PRAGMA user_version=3');
  db.exec('ALTER TABLE entries DROP COLUMN nfa');
  db.close();
  const legacy = new DatabaseSync(path.join(dir, 'nfa-hub.sqlite'));
  legacy.exec('CREATE TABLE presets(name TEXT, filters TEXT)');
  legacy
    .prepare('INSERT INTO presets VALUES(?,?)')
    .run(
      'Мои фильтры',
      JSON.stringify({ q: '', minBalanceUsd: 4, maxRubPerUsd: 20, hotRubPerUsd: 7, withBalance: true, sort: 'value', country: ['RU'], games: ['Rust'] })
    );
  legacy.close();
  db = openProfile(dir);
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    for (const table of ['nfa_accounts', 'nfa_orders', 'nfa_order_items', 'nfa_refunds', 'nfa_bonus_log'])
      assert.ok(db.prepare('PRAGMA table_info(' + table + ')').all().length > 0);
    assert.ok(
      db
        .prepare('PRAGMA table_info(entries)')
        .all()
        .some((x) => x.name === 'nfa')
    );
    const f = preferences(db).prefs.presets[0];
    assert.equal(f.minBalanceUsd, 4);
    assert.equal(f.maxRubPerUsd, 20);
    assert.equal(f.hotRubPerUsd, 7);
    assert.equal(f.withBalance, true);
    assert.equal(f.sort, 'value');
    assert.equal(f.country, 'RU');
    assert.equal(f.games, 'Rust');
  } finally {
    db.close();
  }
});

test('Подходящие · все сортировки доступны, сохранённый поиск сохраняет порядок, кэш учитывает изменения', async (t) => {
  const db = openProfile(fixture(t));
  try {
    const { filterSorts, validPrefs, defaults } = await import('../lunverre/shared.js');
    const { mutate } = await import('../lunverre/server/data.js');
    mutate(db, 'entry', { title: 'B', price: 5 });
    mutate(db, 'entry', { title: 'A', price: 9 });
    mutate(db, 'entry', { title: 'H', price: 20, mark: 'hidden' });
    assert.deepEqual(titles(page(db, { sort: 'name' }, 'matches')), ['A', 'B']);
    assert.deepEqual(titles(page(db, { sort: 'price' }, 'matches')), ['B', 'A']);
    for (const sort of filterSorts) {
      const saved = validPrefs({ ...defaults, savedSearches: [{ label: 'demo', q: 'x', sort }] });
      assert.equal(saved.savedSearches[0].sort, sort);
      assert.equal(page(db, { sort }, 'matches').total, 2);
    }
    applyNfaCatalog(db, [{ id: 42, price: 8, level: 2 }]);
    assert.equal(page(db, { sort: 'level_desc' }, 'matches').rows[0].price, 8);
    assert.equal(page(db, { sort: 'level_desc', page: 2, limit: 2 }, 'matches').rows.length, 1);
    applyNfaCatalog(db, [{ id: 42, price: 50, level: 4 }]);
    assert.equal(page(db, { sort: 'level_desc' }, 'matches').rows[0].price, 50);
    assert.equal(page(db, { sort: 'level_desc' }, 'matches').median, 9);
    assert.equal(page(db, { mark: 'hidden' }, 'matches').total, 1);
    assert.throws(() => page(db, { sort: 'unknown' }, 'matches'), /invalid_sort/);
  } finally {
    db.close();
  }
});
