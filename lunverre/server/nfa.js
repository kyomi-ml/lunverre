// Сканер каталога NFA-аккаунтов с nfaaccounts.com (публичная выдача /api/accounts).
// Пишет аккаунты в обычные записи Lunverre (entries) и хранит связь account id → entry id в journal.
import { transaction } from './profile.js';

const API_PAGE_CAP = 51;
const PAGE_SIZE = 48;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class NfaError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'NfaError';
    this.status = status;
  }
}

export class RateLimiter {
  constructor({ requestsPerMinute = 80, minIntervalMs = 120 } = {}) {
    this.limit = requestsPerMinute;
    this.minIntervalMs = minIntervalMs;
    this.stamps = [];
    this.last = -Infinity;
    this.blockedUntil = 0;
  }
  block(ms) {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
  }
  async acquire() {
    for (;;) {
      const t = Date.now();
      while (this.stamps.length && t - this.stamps[0] >= 60000) this.stamps.shift();
      let wait = 0;
      if (this.blockedUntil > t) wait = Math.max(wait, this.blockedUntil - t);
      if (this.last + this.minIntervalMs > t) wait = Math.max(wait, this.last + this.minIntervalMs - t);
      if (this.stamps.length >= this.limit) wait = Math.max(wait, this.stamps[0] + 60000 - t);
      if (wait <= 0) {
        this.stamps.push(t);
        this.last = t;
        return;
      }
      await sleep(Math.ceil(wait) + 5);
    }
  }
}

export function nfaBaseUrl() {
  return String(process.env.NFA_BASE_URL || 'https://nfaaccounts.com').replace(/\/+$/, '');
}

function queryString(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

export function createNfaFetcher({ baseUrl = nfaBaseUrl(), fetchImpl = fetch, requestsPerMin = 80, signal } = {}) {
  const limiter = new RateLimiter({ requestsPerMinute: requestsPerMin, minIntervalMs: 120 });
  async function request(pathname, params = {}, retries = 3) {
    const url = new URL(pathname, baseUrl);
    const qs = queryString(params);
    if (qs) url.search = qs;
    let lastErr;
    for (let attempt = 0; attempt < retries; attempt += 1) {
      await limiter.acquire();
      let res;
      try {
        const timeout = AbortSignal.timeout(25000);
        res = await fetchImpl(url, {
          headers: { accept: 'application/json', 'user-agent': 'lunverre-nfa-scan/1.0' },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        lastErr = new NfaError('Сеть: ' + (err?.message || err), 0);
        if (attempt < retries - 1) {
          await sleep(900 * (attempt + 1));
          continue;
        }
        break;
      }
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        /* non-json */
      }
      if (res.ok && data !== null) return data;
      if (res.ok && data === null) {
        if (text && /<(?:!doctype|html)/i.test(text.slice(0, 200))) {
          limiter.block(20000);
          lastErr = new NfaError('Сайт отдал HTML-челлендж', res.status);
          if (attempt < retries - 1) {
            await sleep(1500);
            continue;
          }
          break;
        }
        return text;
      }
      const message = data?.error || data?.message || 'HTTP ' + res.status;
      if (res.status === 429) {
        limiter.block(30000);
        lastErr = new NfaError(message, 429);
        await sleep(30000);
        continue;
      }
      if (res.status >= 500 && attempt < retries - 1) {
        lastErr = new NfaError(message, res.status);
        await sleep(1400 * (attempt + 1));
        continue;
      }
      throw new NfaError(message, res.status);
    }
    throw lastErr || new NfaError('Запрос не удался', 0);
  }
  const page = (params) => request('/api/accounts', { limit: PAGE_SIZE, sort: 'newest', ...params });
  function push(map, raw) {
    const id = Number(raw?.id);
    if (Number.isFinite(id) && id > 0 && !map.has(id)) map.set(id, raw);
  }
  async function slice(filters) {
    const first = await page({ page: 1, ...filters });
    const firstList = Array.isArray(first?.accounts) ? first.accounts : null;
    if (!firstList) throw new NfaError('Ответ /api/accounts без accounts');
    const pages = Math.max(1, Number(first.pages) || 1);
    const total = Number(first.total) || 0;
    if (pages > API_PAGE_CAP) return { accounts: [], total, pages, complete: false };
    const map = new Map();
    for (const raw of firstList) push(map, raw);
    for (let p = 2; p <= pages; p += 1) {
      const d = await page({ page: p, ...filters });
      const arr = Array.isArray(d?.accounts) ? d.accounts : null;
      if (!arr) throw new NfaError('Ответ без accounts');
      for (const raw of arr) push(map, raw);
    }
    return { accounts: [...map.values()], total, pages, complete: map.size >= total };
  }
  async function sliceLimited(filters) {
    const map = new Map();
    let total = 0;
    for (let p = 1; p <= API_PAGE_CAP; p += 1) {
      try {
        const d = await page({ page: p, ...filters });
        if (p === 1) total = Number(d?.total) || 0;
        const arr = Array.isArray(d?.accounts) ? d.accounts : [];
        if (!arr.length) break;
        for (const raw of arr) push(map, raw);
        if (p >= (Number(d?.pages) || 1)) break;
      } catch {
        break;
      }
    }
    return { accounts: [...map.values()], total };
  }
  // API отдаёт не больше 51 страницы на запрос (≈2448 позиций), поэтому режем выдачу по цене/уровню/часам.
  async function fullCatalog(log = () => {}) {
    const first = await page({ page: 1 });
    const firstList = Array.isArray(first?.accounts) ? first.accounts : null;
    if (!firstList) throw new NfaError('Ответ /api/accounts без accounts');
    const total0 = Number(first.total) || firstList.length;
    const pages0 = Math.max(1, Number(first.pages) || 1);
    if (pages0 <= API_PAGE_CAP) {
      const map = new Map();
      for (const r of firstList) push(map, r);
      for (let p = 2; p <= pages0; p += 1) {
        const d = await page({ page: p });
        for (const r of d?.accounts || []) push(map, r);
        if (p % 10 === 0 || p === pages0) log(`nfa: страница ${p}/${pages0} · ${map.size}/${total0}`);
      }
      const confirmed = Number.isSafeInteger(first.total) && first.total > 0 && map.size === first.total;
      return { accounts: [...map.values()], total: total0, slices: 1, complete: confirmed };
    }
    let priceLo = Number(first?.price_range?.min),
      priceHi = Number(first?.price_range?.max);
    if (!Number.isFinite(priceLo) || !Number.isFinite(priceHi) || priceHi < priceLo) {
      priceLo = 0;
      priceHi = 1_000_000;
    }
    const LEVEL_MAX = 100;
    const HOURS_MAX = 2_000_000;
    log(`nfa: каталог ${total0} > лимита API — режу по цене ${priceLo}–${priceHi} ₽`);
    const map = new Map();
    let slices = 0;
    let partial = 0;
    async function collect(pLo, pHi, lLo, lHi, hLo, hHi, depth = 0) {
      slices += 1;
      const filters = { min_price: pLo, max_price: pHi, min_level: lLo, max_level: lHi, min_hours: hLo, max_hours: hHi };
      const s = await slice(filters);
      if (s.complete) {
        for (const r of s.accounts) push(map, r);
        return;
      }
      if (depth > 48) {
        partial += 1;
        const lim = await sliceLimited(filters);
        for (const r of lim.accounts) push(map, r);
        return;
      }
      if (pLo < pHi) {
        const mid = Math.floor((pLo + pHi) / 2);
        await collect(pLo, mid, lLo, lHi, hLo, hHi, depth + 1);
        await collect(mid + 1, pHi, lLo, lHi, hLo, hHi, depth + 1);
        return;
      }
      if (lLo < lHi) {
        const mid = Math.floor((lLo + lHi) / 2);
        await collect(pLo, pHi, lLo, mid, hLo, hHi, depth + 1);
        await collect(pLo, pHi, mid + 1, lHi, hLo, hHi, depth + 1);
        return;
      }
      if (hLo < hHi) {
        const mid = Math.floor((hLo + hHi) / 2);
        await collect(pLo, pHi, lLo, lHi, hLo, mid, depth + 1);
        await collect(pLo, pHi, lLo, lHi, mid + 1, hHi, depth + 1);
        return;
      }
      partial += 1;
      const lim = await sliceLimited(filters);
      for (const r of lim.accounts) push(map, r);
      log(`nfa: срез ${pLo}–${pHi} ₽ не помещается в лимит API (${lim.accounts.length}/${lim.total})`);
    }
    await collect(priceLo, priceHi, 0, LEVEL_MAX, 0, HOURS_MAX);
    log(`nfa: каталог собран: ${map.size} из ${total0} (срезов ${slices}${partial ? ', неполных ' + partial : ''})`);
    return { accounts: [...map.values()], total: total0, slices, complete: partial === 0 };
  }
  return { fullCatalog };
}

export async function fetchNfaCatalog(options = {}) {
  const { log = () => {} } = options;
  const client = createNfaFetcher(options);
  return client.fullCatalog(log);
}

export function nfaTitle(a) {
  const persona = String(a?.persona_name || '')
    .replace(/\s+/g, ' ')
    .trim();
  return ('#' + a.id + (persona ? ' · ' + persona : '')).slice(0, 180);
}

export function nfaNote(a, baseUrl = nfaBaseUrl()) {
  const cur = String(a.wallet_currency || '').toUpperCase();
  const bal = Number(a.wallet_balance);
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? '—' : String(v));
  const yn = (v) => (v ? 'да' : 'нет');
  const lines = [
    'NFA-аккаунт #' + a.id + ' · ' + baseUrl + '/account/' + a.id,
    'Баланс: ' + (Number.isFinite(bal) ? String(bal) + (cur ? ' ' + cur : '') : '—'),
    'Уровень: ' + num(a.level) + ' · часы: ' + num(a.total_hours) + ' · игр: ' + num(a.game_count),
    'Страна: ' + (a.country || '—') + ' · Steam Guard: ' + (a.steam_guard || '—'),
    'CS2 Prime: ' +
      yn(a.cs2_prime) +
      ' · VAC: ' +
      yn(a.vac_banned) +
      ' · комм. бан: ' +
      yn(a.community_banned) +
      ' · трейд-бан: ' +
      yn(a.trade_ban) +
      ' · limited: ' +
      yn(a.limited) +
      ' · нож: ' +
      yn(a.has_knife),
    'Инвентарь: ' + num(a.inventory_value) + ' ₽ · ' + num(a.inventory_count) + ' предм. · скидка: ' + num(a.discount_percent) + '%',
  ];
  const games = Array.isArray(a.games)
    ? a.games
        .map((g) => g?.name)
        .filter(Boolean)
        .slice(0, 10)
    : [];
  if (games.length) lines.push('Игры: ' + games.join(', '));
  if (a.last_online) lines.push('Онлайн: ' + a.last_online);
  return lines.join('\n').slice(0, 4000);
}

export function applyNfaCatalog(db, accounts, { now = Date.now(), baseUrl = nfaBaseUrl() } = {}) {
  const mapGet = db.prepare('SELECT value FROM journal WHERE key=?');
  const mapSet = db.prepare('INSERT INTO journal(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const entryGet = db.prepare('SELECT * FROM entries WHERE id=?');
  const mapByEntry = db.prepare("SELECT key FROM journal WHERE key LIKE 'nfa:%' AND value=?");
  const insertEntry = db.prepare('INSERT INTO entries(title,folded,price,mark,watched,note,target,ts,version,nfa) VALUES(?,?,?,?,?,?,?,?,1,?)');
  const updateEntry = db.prepare('UPDATE entries SET title=?,folded=?,price=?,nfa=?,ts=?,version=version+1 WHERE id=?');
  const insertPrice = db.prepare('INSERT INTO prices VALUES(?,?,?)');
  const insertEvent = db.prepare('INSERT INTO events(kind,entity,ts) VALUES(?,?,?)');
  const seen = new Set();
  let added = 0,
    updated = 0,
    unchanged = 0;
  for (const a of accounts || []) {
    const id = Number(a?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const title = nfaTitle(a);
    const price = Number.isFinite(Number(a?.price)) ? Number(a.price) : null;
    let nfaJson = JSON.stringify(a);
    let entry = null;
    const mapped = mapGet.get('nfa:' + id);
    if (mapped) entry = entryGet.get(Number(mapped.value)) || null;
    if (!entry) {
      const candidate = entryGet.get(id);
      if (candidate && candidate.title === '#' + id && !mapByEntry.get(String(candidate.id))) entry = candidate;
    }
    if (!entry) {
      const info = insertEntry.run(title, title.toLowerCase(), price, null, 0, nfaNote(a, baseUrl), null, now, nfaJson);
      const entryId = Number(info.lastInsertRowid);
      mapSet.run('nfa:' + id, String(entryId));
      if (price !== null) insertPrice.run(entryId, now, price);
      added += 1;
      continue;
    }
    if (!mapped) mapSet.run('nfa:' + id, String(entry.id));
    if (entry.nfa) {
      try {
        const old = JSON.parse(entry.nfa);
        const keep = {};
        if (old.country !== undefined) keep.country = old.country;
        if (old.steam_guard !== undefined) keep.steam_guard = old.steam_guard;
        if (old.__detailAt) keep.__detailAt = old.__detailAt;
        if (Object.keys(keep).length) nfaJson = JSON.stringify({ ...a, ...keep });
      } catch {
        /* битый JSON заменяем свежим */
      }
    }
    const oldPrice = entry.price === null ? null : Number(entry.price);
    const titleChanged = entry.title !== title;
    const priceChanged = oldPrice !== price;
    const nfaChanged = entry.nfa !== nfaJson;
    if (!titleChanged && !priceChanged && !nfaChanged) {
      unchanged += 1;
      continue;
    }
    updateEntry.run(title, title.toLowerCase(), price, nfaJson, now, entry.id);
    if (priceChanged) {
      insertPrice.run(entry.id, now, price);
      const hit = entry.watched && entry.target !== null && price !== null && price <= entry.target && oldPrice !== null && oldPrice > entry.target;
      insertEvent.run(hit ? 'target' : 'updated', entry.id, now);
    }
    updated += 1;
  }
  return { added, updated, unchanged };
}

// Полный обход не вернул лот: он куплен или снят с продажи. Не удаляем запись,
// чтобы сохранить историю и заметки, но помечаем её и убираем из «Подходящих».
export function markMissingNfa(db, seen, now = Date.now()) {
  let gone = 0;
  const rows = db.prepare('SELECT id,nfa FROM entries WHERE nfa IS NOT NULL').all();
  const update = db.prepare('UPDATE entries SET nfa=? WHERE id=?');
  for (const row of rows) {
    let raw;
    try {
      raw = JSON.parse(row.nfa);
    } catch {
      continue;
    }
    if (!raw || seen.has(Number(raw.id)) || raw.__gone) continue;
    raw.__gone = now;
    update.run(JSON.stringify(raw), row.id);
    gone += 1;
  }
  return gone;
}

export function readNfaRates(db) {
  try {
    const j = JSON.parse(db.prepare("SELECT value FROM journal WHERE key='nfa-rates'").get()?.value || 'null');
    if (j && j.rates) return j.rates;
  } catch {
    /* ignore */
  }
  return { USD: 1, RUB: 80 };
}

export async function refreshNfaRates(db, { fetchImpl = fetch } = {}) {
  let current;
  try {
    current = JSON.parse(db.prepare("SELECT value FROM journal WHERE key='nfa-rates'").get()?.value || 'null');
  } catch {
    current = null;
  }
  if (current?.rates && Date.now() - (current.fetchedAt || 0) < 12 * 3600 * 1000) return current.rates;
  const urls = ['https://open.er-api.com/v6/latest/USD', 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json'];
  let rates = null;
  try {
    const r = await fetchImpl(urls[0], { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (j?.result === 'success' && j?.rates) rates = { ...j.rates, USD: 1 };
  } catch {
    /* fallback below */
  }
  if (!rates) {
    try {
      const r = await fetchImpl(urls[1], { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      if (j?.usd) rates = { ...j.usd, USD: 1 };
    } catch {
      /* ignore */
    }
  }
  if (!rates) return current?.rates || readNfaRates(db);
  db.prepare("INSERT INTO journal(key,value) VALUES('nfa-rates',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(
    JSON.stringify({ fetchedAt: Date.now(), rates })
  );
  return rates;
}

export async function scanNfa(db, { fetchImpl = fetch, baseUrl = nfaBaseUrl(), signal, log = () => {}, rates = null } = {}) {
  const started = Date.now();
  if (!rates) {
    try {
      await refreshNfaRates(db, { fetchImpl });
    } catch {
      /* курсы не обязательны для самого скана */
    }
  }
  const fetched = await fetchNfaCatalog({ baseUrl, fetchImpl, signal, log });
  const seen = new Set(fetched.accounts.map((a) => Number(a.id)));
  const summary = transaction(db, () => {
    const applied = applyNfaCatalog(db, fetched.accounts, { baseUrl });
    const gone = fetched.complete ? markMissingNfa(db, seen, started) : 0;
    return { ...applied, gone };
  });
  const result = {
    at: Date.now(),
    durationMs: Date.now() - started,
    added: summary.added,
    updated: summary.updated,
    unchanged: summary.unchanged,
    gone: summary.gone,
    total: fetched.accounts.length,
    available: fetched.total,
    slices: fetched.slices,
    complete: fetched.complete,
  };
  db.prepare("INSERT INTO journal(key,value) VALUES('nfa-scan',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(result));
  return result;
}

// ---------- детали лота: страна и Steam Guard (нужны фильтрам и карточкам) ----------
const detailFailures = new Map();
export async function fetchNfaDetail(id, { baseUrl = nfaBaseUrl(), fetchImpl = fetch, signal } = {}) {
  const url = new URL('/api/accounts/id/' + encodeURIComponent(id), baseUrl);
  const res = await fetchImpl(url, {
    headers: { accept: 'application/json', 'user-agent': 'lunverre-nfa-scan/1.0' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new NfaError('HTTP ' + res.status, res.status);
  const data = await res.json();
  return data?.account ?? data;
}

export function missingNfaDetails(db, limit = 12) {
  const ids = [];
  const rows = db.prepare('SELECT id,nfa FROM entries WHERE nfa IS NOT NULL ORDER BY id DESC').iterate();
  for (const row of rows) {
    let raw;
    try {
      raw = JSON.parse(row.nfa);
    } catch {
      continue;
    }
    if (!raw || raw.__detailAt || (raw.country !== undefined && raw.country !== null && raw.steam_guard !== undefined && raw.steam_guard !== null)) continue;
    if (detailFailures.get(raw.id) > Date.now() - 600000) continue;
    ids.push({ accountId: Number(raw.id), entryId: row.id });
    if (ids.length >= limit) break;
  }
  return ids;
}

export function applyNfaDetail(db, entryId, detail) {
  const row = db.prepare('SELECT id,nfa FROM entries WHERE id=?').get(Number(entryId));
  if (!row?.nfa) return false;
  let raw;
  try {
    raw = JSON.parse(row.nfa);
  } catch {
    return false;
  }
  const merged = { ...raw, ...detail, __detailAt: Date.now() };
  db.prepare('UPDATE entries SET nfa=? WHERE id=?').run(JSON.stringify(merged), row.id);
  return true;
}

export async function refreshNfaDetails(db, { limit = 12, fetchImpl = fetch, baseUrl = nfaBaseUrl(), signal, log = () => {} } = {}) {
  const queue = missingNfaDetails(db, limit);
  let done = 0;
  for (const item of queue) {
    try {
      const detail = await fetchNfaDetail(item.accountId, { baseUrl, fetchImpl, signal });
      if (detail && typeof detail === 'object') {
        applyNfaDetail(db, item.entryId, detail);
        detailFailures.delete(item.accountId);
        done += 1;
      }
    } catch (e) {
      detailFailures.set(item.accountId, Date.now());
      log('nfa detail ' + item.accountId + ': ' + (e?.message || e));
    }
    await sleep(120);
  }
  return done;
}
