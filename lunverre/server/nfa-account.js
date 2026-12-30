// Возможности NFA Hub 2.5 в Lunverre: привязанные user_token, бонусы, заказы и покупка.
// Личный кабинет nfaaccounts.com использует бесплатный токен user_token (Bearer).
import { setTimeout as sleep } from 'node:timers/promises';
import { check } from '../shared.js';
import { NfaError, RateLimiter, nfaBaseUrl } from './nfa.js';
import { protectToken, revealToken } from '../../src/secrets.js';
import { orderFields } from '../../src/archive.js';
import { transaction } from './profile.js';

const siteLimiter = new RateLimiter({ requestsPerMinute: 80, minIntervalMs: 120 });

export function nfaUserClient({ baseUrl = nfaBaseUrl(), fetchImpl = fetch, signal } = {}) {
  async function request(pathname, { token, method = 'GET', body, params, timeoutMs = 30000 } = {}) {
    const url = new URL(pathname, baseUrl);
    for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v));
    const headers = { accept: 'application/json', 'user-agent': 'lunverre-nfa/1.0' };
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    await siteLimiter.acquire(signal);
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new NfaError('network_error', 0);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* не JSON */
    }
    if (res.ok && data !== null) return data;
    if (res.ok) throw new NfaError('invalid_response', 502);
    // Never echo a remote error body into the local journal, notifications or UI.
    const err = new NfaError('HTTP ' + res.status, res.status);
    if (res.status === 409) err.data = data;
    throw err;
  }
  return {
    request,
    signal,
    userMe: async (token) => {
      const j = await request('/api/user/me', { token });
      return j?.user ?? j;
    },
    community: (token) => request('/api/community/me', { token }),
    claimDailyBonus: (token) => request('/api/community/daily-bonus/claim', { token, method: 'POST', body: {} }),
    orders: (token, params) => request('/api/user/orders', { token, params }),
    ordersCheck: (token) => request('/api/user/orders/check', { token }),
    startOrdersCheck: (token) => request('/api/user/orders/check', { token, method: 'POST', body: {} }),
    orderDetail: (token, id) => request('/api/user/orders/' + encodeURIComponent(id), { token }),
    reviewReward: (token) => request('/api/reviews/reward', { token }),
    draws: (token) => request('/api/draws', { token }),
    createOrder: (token, body) => request('/api/orders', { token, method: 'POST', body }),
    refund: (token, itemId) => request('/api/support/orders/items/' + encodeURIComponent(itemId) + '/refund', { token, method: 'POST', body: {} }),
    replace: (token, itemId, accountId, note) =>
      request('/api/support/orders/items/' + encodeURIComponent(itemId) + '/replace', {
        token,
        method: 'POST',
        body: { account_id: accountId, note: note || '' },
      }),
    candidates: (token, itemId, search = '') =>
      request('/api/support/orders/items/' + encodeURIComponent(itemId) + '/replacement-candidates', { token, params: search ? { search } : undefined }),
  };
}

function siteError(e, fallback) {
  return { ok: false, error: e?.status === 401 || e?.status === 403 ? 'token_invalid' : 'site_error', message: e?.message || fallback };
}
function validToken(raw) {
  const token = String(raw || '').trim();
  return token.length >= 20 && token.length <= 500 && !/\s/.test(token) ? token : '';
}
function dayInTz(ts, tz) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(ts);
  } catch {
    return new Intl.DateTimeFormat('sv-SE').format(ts);
  }
}

// ---------- NFA-аккаунты (user_token) ----------
export function listNfaAccounts(db) {
  return db.prepare('SELECT * FROM nfa_accounts ORDER BY priority ASC, id ASC').all().map(publicAccount);
}
function publicAccount(a) {
  const { token, ...rest } = a;
  return { ...rest, token_tail: rest.token_tail || (token ? String(token).slice(-6) : '') };
}
export function nfaAccountsView(db) {
  const accounts = listNfaAccounts(db);
  const valid = accounts.filter((a) => !a.token_invalid);
  return {
    accounts,
    totalBalance: valid.reduce((s, a) => s + (Number(a.balance) || 0), 0),
    valid: valid.length,
    invalid: accounts.length - valid.length,
  };
}
export async function addNfaAccount(db, rawToken, client) {
  const token = validToken(rawToken);
  if (!token) return { ok: false, error: 'invalid_token', message: 'Похоже, это не user_token. Скопируйте значение user_token из localStorage сайта.' };
  for (const row of db.prepare('SELECT id, token FROM nfa_accounts').all()) {
    if (revealToken(row.token) === token) return { ok: false, error: 'duplicate_account', message: 'Этот NFA-аккаунт уже привязан.' };
  }
  let me;
  try {
    me = await client.userMe(token);
  } catch (e) {
    return siteError(e, 'Сайт не принял user_token.');
  }
  const username = siteUsername(me) || 'NFA-аккаунт';
  const info = db
    .prepare('INSERT INTO nfa_accounts(token,token_tail,site_username,site_email,balance,priority,added_at,last_check_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(protectToken(token), token.slice(-6), username, String(me?.email || ''), Number(me?.balance ?? 0) || 0, 100, Date.now(), Date.now());
  return { ok: true, id: Number(info.lastInsertRowid), accounts: nfaAccountsView(db) };
}
export function siteUsername(me) {
  const u = me?.user ?? me ?? {};
  return String(u.username || u.display_name || u.name || (u.email ? String(u.email).split('@')[0] : '') || '').trim();
}
export async function refreshNfaAccounts(db, client) {
  let failures = 0;
  for (const a of db.prepare('SELECT * FROM nfa_accounts').all()) {
    try {
      const me = await client.userMe(revealToken(a.token));
      if (!me || me.ok === false || me.balance == null || !Number.isFinite(Number(me.balance))) throw Error('invalid_response');
      db.prepare("UPDATE nfa_accounts SET site_username=?, site_email=?, balance=?, token_invalid=0, last_check_at=?, last_error='' WHERE id=?").run(
        siteUsername(me) || a.site_username || 'NFA-аккаунт',
        String(me?.email || a.site_email || ''),
        Number(me?.balance ?? 0) || 0,
        Date.now(),
        a.id
      );
    } catch (e) {
      client.signal?.throwIfAborted();
      failures++;
      if (e?.status === 401 || e?.status === 403) {
        db.prepare("UPDATE nfa_accounts SET token_invalid=1, last_error='Токен недействителен', last_check_at=? WHERE id=?").run(Date.now(), a.id);
      } else {
        db.prepare('UPDATE nfa_accounts SET last_error=? WHERE id=?').run(String(e?.message || e).slice(0, 200), a.id);
      }
    }
  }
  const view = nfaAccountsView(db);
  return { ...view, ok: failures === 0, error: failures ? (failures === view.accounts.length ? 'sync_failed' : 'sync_partial') : undefined };
}
export function updateNfaAccountPriority(db, id, priority) {
  const p = Math.max(1, Math.min(999, Math.round(Number(priority) || 100)));
  check(db.prepare('UPDATE nfa_accounts SET priority=? WHERE id=?').run(p, Number(id)).changes, 'missing', 404);
  return nfaAccountsView(db);
}
export function removeNfaAccount(db, id) {
  check(db.prepare('DELETE FROM nfa_accounts WHERE id=?').run(Number(id)).changes, 'missing', 404);
  return nfaAccountsView(db);
}
export async function replaceNfaAccountToken(db, id, rawToken, client) {
  const token = validToken(rawToken);
  if (!token) return { ok: false, error: 'invalid_token', message: 'Похоже, это не user_token.' };
  const row = db.prepare('SELECT * FROM nfa_accounts WHERE id=?').get(Number(id));
  check(row, 'missing', 404);
  let me;
  try {
    me = await client.userMe(token);
  } catch (e) {
    return siteError(e, 'Сайт не принял user_token.');
  }
  db.prepare(
    "UPDATE nfa_accounts SET token=?, token_tail=?, site_username=?, site_email=?, balance=?, token_invalid=0, last_error='', last_check_at=? WHERE id=?"
  ).run(
    protectToken(token),
    token.slice(-6),
    siteUsername(me) || row.site_username,
    String(me?.email || row.site_email || ''),
    Number(me?.balance ?? 0) || 0,
    Date.now(),
    row.id
  );
  return { ok: true, accounts: nfaAccountsView(db) };
}

// ---------- ежедневные бонусы ----------
export function nfaBonusView(db) {
  const logs = db.prepare('SELECT * FROM nfa_bonus_log ORDER BY ts DESC LIMIT 200').all();
  const agg = db
    .prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN ok=1 THEN amount ELSE 0 END),0) AS total, COALESCE(SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END),0) AS ok FROM nfa_bonus_log'
    )
    .get();
  const byDay = new Map();
  for (const r of logs) if (r.ok) byDay.set(dayInTz(r.ts, 'Europe/Moscow'), (byDay.get(dayInTz(r.ts, 'Europe/Moscow')) || 0) + Number(r.amount || 0));
  return {
    logs,
    accounts: db.prepare('SELECT id,site_username,bonus_status,bonus_day,bonus_at,bonus_streak FROM nfa_accounts ORDER BY priority,id').all(),
    total: Number(agg.total || 0),
    claims: Number(agg.ok || 0),
    days: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14),
  };
}
export async function runNfaBonus(db, client) {
  let failures = 0,
    checked = 0;
  let claimed = 0,
    total = 0;
  const today = dayInTz(Date.now(), 'Europe/Moscow');
  for (const a of db.prepare('SELECT * FROM nfa_accounts WHERE token_invalid=0 ORDER BY priority,id').all()) {
    const token = revealToken(a.token);
    try {
      const c = await client.community(token);
      const d = c?.daily_bonus;
      if (!d) throw Error('invalid_response');
      checked++;
      if (d.enabled === false) {
        db.prepare('UPDATE nfa_accounts SET bonus_status=? WHERE id=?').run('disabled', a.id);
        continue;
      }
      if (d.claimed_today) {
        db.prepare('UPDATE nfa_accounts SET bonus_status=?, bonus_day=?, bonus_streak=?, bonus_at=? WHERE id=?').run(
          'already-claimed',
          today,
          Number(d.streak || a.bonus_streak || 0),
          Date.now(),
          a.id
        );
        continue;
      }
      const res = await client.claimDailyBonus(token);
      if (res?.ok) {
        const amt = Number(res.amount || d.next_amount || 0);
        db.prepare('UPDATE nfa_accounts SET bonus_status=?, bonus_day=?, bonus_streak=?, bonus_at=? WHERE id=?').run(
          'claimed',
          today,
          Number(res.streak || d.next_streak || 0),
          Date.now(),
          a.id
        );
        db.prepare('INSERT INTO nfa_bonus_log(nfa_account_id, amount, ok, message, ts) VALUES (?,?,?,?,?)').run(a.id, amt, 1, 'claimed', Date.now());
        claimed += 1;
        total += amt;
      } else {
        failures++;
        db.prepare('UPDATE nfa_accounts SET bonus_status=?, bonus_day=?, bonus_at=? WHERE id=?').run('claim-failed', today, Date.now(), a.id);
        db.prepare('INSERT INTO nfa_bonus_log(nfa_account_id, amount, ok, message, ts) VALUES (?,?,?,?,?)').run(
          a.id,
          0,
          0,
          res?.message || 'claim failed',
          Date.now()
        );
      }
      await sleep(160, undefined, { signal: client.signal });
    } catch (e) {
      client.signal?.throwIfAborted();
      failures++;
      if (e?.status === 401 || e?.status === 403) {
        db.prepare("UPDATE nfa_accounts SET token_invalid=1, last_error='Токен недействителен', bonus_status='token-invalid' WHERE id=?").run(a.id);
      } else {
        db.prepare('UPDATE nfa_accounts SET last_error=? WHERE id=?').run(String(e?.message || e).slice(0, 200), a.id);
      }
    }
  }
  const view = nfaBonusView(db);
  const ok = !failures && checked > 0;
  const partial = !ok && checked > 0 && claimed > 0;
  return { ...view, ok, error: ok ? undefined : partial ? 'sync_partial' : 'sync_failed', partial, claimed, total, lifetimeTotal: view.total };
}

// ---------- заказы, гарантия, возвраты, замена ----------
function toMs(v) {
  if (!v) return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
function parseMaybe(v) {
  if (v === undefined || v === null || v === '') return null;
  if (Array.isArray(v)) return v.length ? v : null;
  if (typeof v === 'object') return v;
  try {
    const x = JSON.parse(v);
    return x && (Array.isArray(x) ? x.length : Object.keys(x).length) ? x : null;
  } catch {
    return null;
  }
}
export function nfaOrdersView(db, visibleItem) {
  const { read } = orderFields(db);
  return {
    lastSuccess: Number(db.prepare("SELECT value FROM journal WHERE key='nfa-orders-sync'").get()?.value) || null,
    syncState: db.prepare("SELECT value FROM journal WHERE key='nfa-orders-status'").get()?.value ?? null,
    orders: db.prepare('SELECT id,nfa_account_id,order_id,status,total,created_at,updated_at FROM nfa_orders ORDER BY updated_at DESC, id DESC').all(),
    items: db
      .prepare(
        'SELECT id,nfa_account_id,order_id,item_id,account_id,persona,price,status,live_status,checked_at,login,password,account_key,refunded_at,warranty_at,warranty_notified_at,dead_notified_at,note FROM nfa_order_items ORDER BY id DESC'
      )
      .all()
      .map((row) => {
        if (visibleItem !== undefined && visibleItem !== row.id) {
          const { login, password, account_key, ...summary } = row;
          return { ...summary, hasSensitive: Boolean(login || password || account_key) };
        }
        try {
          return { ...row, login: read(row.login), password: read(row.password), account_key: read(row.account_key) };
        } catch {
          return { ...row, login: null, password: null, account_key: null, locked: true };
        }
      }),
    refunds: db.prepare('SELECT * FROM nfa_refunds ORDER BY id DESC LIMIT 200').all(),
  };
}
function upsertOrder(db, nfaId, o, detail) {
  const { protect } = orderFields(db);
  const od = (detail && (detail.order || detail)) || o || {};
  const orderId = od.id ?? o?.id;
  if (orderId === undefined || orderId === null) return 0;
  const items = Array.isArray(od.items) ? od.items : Array.isArray(detail?.items) ? detail.items : Array.isArray(o?.items) ? o.items : [];
  const ts = Date.now();
  const orderStatus = od.status ?? o?.status ?? null;
  const total = Number(od.total ?? o?.total ?? 0) || null;
  const createdAt = toMs(od.created_at ?? o?.created_at) ?? ts;
  db.prepare(
    'INSERT INTO nfa_orders(nfa_account_id,order_id,status,total,created_at,updated_at,raw) VALUES (?,?,?,?,?,?,?) ON CONFLICT(nfa_account_id,order_id) DO UPDATE SET status=excluded.status,total=excluded.total,updated_at=excluded.updated_at,raw=excluded.raw'
  ).run(nfaId, String(orderId), orderStatus, total, createdAt, ts, protect(JSON.stringify(od)));
  let n = 0;
  for (const it of items) {
    const itemId = it?.id ?? it?.item_id;
    if (itemId === undefined || itemId === null) continue;
    const warrantyAt = toMs(
      it?.warranty_expires_at ??
        it?.warranty_until ??
        it?.warranty_expires ??
        it?.warranty_end ??
        it?.guarantee_until ??
        od?.warranty_expires_at ??
        o?.warranty_expires_at ??
        null
    );
    db.prepare(
      'INSERT INTO nfa_order_items(nfa_account_id,order_id,item_id,account_id,persona,price,status,live_status,checked_at,login,password,account_key,refunded_at,warranty_at,note,raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(nfa_account_id,item_id) DO UPDATE SET order_id=excluded.order_id,account_id=excluded.account_id,persona=excluded.persona,price=excluded.price,status=excluded.status,live_status=excluded.live_status,checked_at=excluded.checked_at,login=COALESCE(excluded.login,nfa_order_items.login),password=COALESCE(excluded.password,nfa_order_items.password),account_key=COALESCE(excluded.account_key,nfa_order_items.account_key),refunded_at=excluded.refunded_at,warranty_at=COALESCE(excluded.warranty_at,nfa_order_items.warranty_at),raw=excluded.raw'
    ).run(
      nfaId,
      String(orderId),
      String(itemId),
      it?.account_id ?? null,
      String(it?.persona_name ?? it?.bought_game ?? it?.name ?? ''),
      Number(it?.price ?? 0) || null,
      it?.status ?? orderStatus,
      it?.live_status ?? it?.check_status ?? null,
      toMs(it?.checked_at) ?? null,
      protect(it?.login ?? it?.steam_login ?? null),
      protect(it?.password ?? it?.steam_password ?? null),
      protect(it?.account_key ?? it?.key ?? null),
      it?.refunded_at ?? null,
      warrantyAt,
      it?.note ?? null,
      protect(JSON.stringify(it || {}))
    );
    n += 1;
  }
  return n;
}
export async function syncNfaOrders(db, client, { details = true, log = () => {}, checkFailed = false } = {}) {
  let failed = checkFailed,
    fetched = 0,
    checked = 0;
  for (const a of db.prepare('SELECT * FROM nfa_accounts WHERE token_invalid=0').all()) {
    client.signal?.throwIfAborted();
    const token = revealToken(a.token);
    try {
      const list = [];
      for (let pg = 1; pg <= 50; pg += 1) {
        let payload;
        try {
          payload = await client.orders(token, { page: pg, limit: 1000 });
        } catch (e) {
          client.signal?.throwIfAborted();
          if ([401, 403].includes(e?.status)) throw e;
          if (pg === 1 && [400, 422].includes(e?.status)) payload = await client.orders(token);
          else {
            failed = true;
            break;
          }
        }
        const arr = Array.isArray(payload?.orders) ? payload.orders : Array.isArray(payload) ? payload : null;
        if (!arr || payload?.ok === false) {
          failed = true;
          break;
        }
        checked++;
        list.push(...arr);
        if (pg >= (Number(payload?.pages) || 1)) break;
        if (pg === 50) failed = true;
      }
      const sorted = [...list].sort((x, y) => Number(y.id || 0) - Number(x.id || 0));
      let detailCount = 0;
      for (const o of sorted) {
        client.signal?.throwIfAborted();
        if (o?.id == null) {
          failed = true;
          continue;
        }
        let detail = null;
        if (details && detailCount < 25) {
          try {
            detailCount++;
            detail = await client.orderDetail(token, o.id);
            if (!detail || typeof detail !== 'object' || detail.ok === false) {
              failed = true;
              detail = null;
            }
          } catch {
            client.signal?.throwIfAborted();
            failed = true;
          }
        }
        transaction(db, () => upsertOrder(db, a.id, o, detail));
        fetched += 1;
      }
    } catch (e) {
      client.signal?.throwIfAborted();
      failed = true;
      if (e?.status === 401 || e?.status === 403) {
        db.prepare("UPDATE nfa_accounts SET token_invalid=1, last_error='Токен недействителен' WHERE id=?").run(a.id);
      } else log('[orders] ' + (e?.message || e));
    }
  }
  checkWarrantyAlerts(db);
  const ok = !failed && checked > 0;
  const partial = !ok && checked > 0;
  const state = ok ? 'ok' : partial ? 'sync_partial' : 'sync_failed';
  const save = db.prepare('INSERT INTO journal(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  save.run('nfa-orders-status', state);
  if (ok) save.run('nfa-orders-sync', String(Date.now()));
  return { ok, partial, error: ok ? undefined : state, fetched, ...nfaOrdersView(db, null) };
}
function checkWarrantyAlerts(db) {
  const now = Date.now();
  const rows = db
    .prepare(
      "SELECT * FROM nfa_order_items WHERE warranty_at IS NOT NULL AND warranty_at > ? AND warranty_at <= ? AND warranty_notified_at IS NULL AND (live_status IS NULL OR live_status != 'dead')"
    )
    .all(now - 24 * 3600000, now + 3600000);
  for (const r of rows) {
    const expired = r.warranty_at <= now;
    const mins = Math.max(0, Math.round(Math.abs(r.warranty_at - now) / 60000));
    notify(
      db,
      'warranty',
      (expired ? 'Гарантия истекла: заказ #' : 'Гарантия заканчивается: заказ #') +
        r.order_id +
        ' · ' +
        (r.persona || '—') +
        ' · ' +
        (expired ? 'истекла ' + mins + ' мин назад' : 'осталось ' + mins + ' мин')
    );
    db.prepare('UPDATE nfa_order_items SET warranty_notified_at=? WHERE id=?').run(now, r.id);
  }
  return rows.length;
}
export function notify(db, kind, text, entity = null) {
  return Number(db.prepare('INSERT INTO events(kind,entity,ts,text) VALUES(?,?,?,?)').run(kind, entity, Date.now(), text).lastInsertRowid);
}
export async function checkNfaOrders(db, client, { timeoutMs = 75000 } = {}) {
  const accounts = db.prepare('SELECT * FROM nfa_accounts WHERE token_invalid=0').all();
  const pending = new Set();
  let checkFailed = false;
  for (const a of accounts) {
    try {
      const response = await client.startOrdersCheck(revealToken(a.token));
      if (response?.ok === false) throw Error('check_failed');
      pending.add(a);
    } catch (e) {
      client.signal?.throwIfAborted();
      checkFailed = true;
      if (e?.status === 401 || e?.status === 403) db.prepare('UPDATE nfa_accounts SET token_invalid=1 WHERE id=?').run(a.id);
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (pending.size && Date.now() < deadline) {
    for (const a of [...pending]) {
      try {
        const st = await client.ordersCheck(revealToken(a.token));
        if (typeof st?.running !== 'boolean') checkFailed = true;
        if (!st?.running) pending.delete(a);
      } catch {
        client.signal?.throwIfAborted();
        checkFailed = true;
        pending.delete(a);
      }
    }
    if (pending.size) await sleep(Math.min(2000, Math.max(1, deadline - Date.now())), undefined, { signal: client.signal });
  }
  return { ...(await syncNfaOrders(db, client, { checkFailed: checkFailed || pending.size > 0 })), accounts: accounts.length };
}
function orderItemToken(db, itemId) {
  const row = db.prepare('SELECT i.*, a.token FROM nfa_order_items i JOIN nfa_accounts a ON a.id=i.nfa_account_id WHERE i.id=?').get(Number(itemId));
  return row ? { ...row, plain: revealToken(row.token) } : null;
}
export async function refundNfaOrder(db, client, itemId) {
  const row = orderItemToken(db, itemId);
  if (!row) return { ok: false, error: 'missing' };
  if (row.refunded_at) return { ok: false, error: 'already_refunded', message: 'Возврат уже оформлен.' };
  const now = Date.now();
  try {
    const res = await client.refund(row.plain, row.item_id);
    db.prepare('INSERT INTO nfa_refunds(nfa_account_id,order_id,item_id,status,created_at,updated_at,error) VALUES (?,?,?,?,?,?,?)').run(
      row.nfa_account_id,
      String(row.order_id),
      String(row.item_id),
      'ok',
      now,
      now,
      ''
    );
    db.prepare('UPDATE nfa_order_items SET dead_notified_at=COALESCE(dead_notified_at,?) WHERE id=?').run(now, row.id);
    return { ok: true, result: res || null };
  } catch (e) {
    db.prepare('INSERT INTO nfa_refunds(nfa_account_id,order_id,item_id,status,created_at,updated_at,error) VALUES (?,?,?,?,?,?,?)').run(
      row.nfa_account_id,
      String(row.order_id),
      String(row.item_id),
      'failed',
      now,
      now,
      String(e?.message || e).slice(0, 300)
    );
    return { ok: false, error: 'site_error', message: e?.message || 'Сайт не принял запрос возврата' };
  }
}
export function normalizeCandidates(res) {
  const arr = Array.isArray(res) ? res : res?.accounts || res?.items || res?.candidates || res?.results || res?.data || [];
  return (Array.isArray(arr) ? arr : []).map((x) => ({
    accountId: x.account_id ?? x.accountId ?? x.id,
    persona: x.persona_name ?? x.persona ?? x.name ?? '',
    price: Number(x.price ?? 0),
    balance: Number(x.balance ?? x.wallet_balance ?? 0),
    level: x.level ?? null,
  }));
}
export async function replacementCandidates(db, client, itemId, search = '') {
  const row = orderItemToken(db, itemId);
  if (!row) return { ok: false, error: 'missing' };
  try {
    const res = await client.candidates(row.plain, row.item_id, search);
    return { ok: true, candidates: normalizeCandidates(res) };
  } catch (e) {
    return { ok: false, error: 'site_error', message: e?.message || 'Не удалось получить кандидатов' };
  }
}
export async function replaceNfaOrder(db, client, itemId, accountId, note = '') {
  const row = orderItemToken(db, itemId);
  if (!row) return { ok: false, error: 'missing' };
  try {
    const res = await client.replace(row.plain, row.item_id, Number(accountId), note);
    notify(db, 'order', 'Замена запрошена: позиция #' + row.item_id + ' · заказ #' + row.order_id);
    return { ok: true, result: res || null };
  } catch (e) {
    return { ok: false, error: 'site_error', message: e?.message || 'Сайт не принял замену' };
  }
}
export async function refreshNfaOrder(db, client, itemId) {
  const row = orderItemToken(db, itemId);
  if (!row) return { ok: false, error: 'missing' };
  try {
    const detail = await client.orderDetail(row.plain, row.order_id);
    transaction(db, () => upsertOrder(db, row.nfa_account_id, { id: row.order_id }, detail));
    checkWarrantyAlerts(db);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'site_error', message: e?.message || 'Не удалось обновить заказ' };
  }
}
export function setNfaOrderNote(db, itemId, note) {
  const row = db.prepare('SELECT id FROM nfa_order_items WHERE id=?').get(Number(itemId));
  check(row, 'missing', 404);
  db.prepare('UPDATE nfa_order_items SET note=? WHERE id=?').run(String(note || '').slice(0, 1000), row.id);
  return { ok: true };
}

// ---------- покупка через внутренний checkout ----------
function refundsToday(db) {
  const today = dayInTz(Date.now(), 'Europe/Moscow');
  const map = new Map();
  const set = new Set();
  for (const it of db.prepare('SELECT nfa_account_id,item_id,refunded_at FROM nfa_order_items WHERE refunded_at IS NOT NULL').all()) {
    const t = Date.parse(it.refunded_at);
    if (Number.isFinite(t) && dayInTz(t, 'Europe/Moscow') === today) {
      const k = it.nfa_account_id + ':' + it.item_id;
      if (!set.has(k)) {
        set.add(k);
        map.set(it.nfa_account_id, (map.get(it.nfa_account_id) || 0) + 1);
      }
    }
  }
  for (const q of db.prepare("SELECT nfa_account_id,item_id,created_at FROM nfa_refunds WHERE status IN ('ok','submitted')").all()) {
    if (dayInTz(q.created_at, 'Europe/Moscow') === today) {
      const k = q.nfa_account_id + ':' + q.item_id;
      if (!set.has(k)) {
        set.add(k);
        map.set(q.nfa_account_id, (map.get(q.nfa_account_id) || 0) + 1);
      }
    }
  }
  return map;
}
function rankBuyers(accounts, price, refunds) {
  return accounts
    .filter((a) => Number(a.balance) >= Number(price))
    .sort((a, b) => {
      const ra = refunds.get(a.id) || 0,
        rb = refunds.get(b.id) || 0;
      if (ra !== rb) return ra - rb;
      if (Number(a.priority) !== Number(b.priority)) return Number(a.priority) - Number(b.priority);
      if (Number(b.balance) !== Number(a.balance)) return Number(b.balance) - Number(a.balance);
      return (a.added_at || 0) - (b.added_at || 0);
    });
}
function rawForEntry(db, entryId) {
  const row = db.prepare('SELECT id,nfa FROM entries WHERE id=?').get(Number(entryId));
  if (!row?.nfa) return null;
  try {
    return JSON.parse(row.nfa);
  } catch {
    return null;
  }
}
export async function previewNfaBuyers(db, client, entryId) {
  const raw = rawForEntry(db, entryId);
  if (!raw || raw.__gone || (raw.status && raw.status !== 'available')) return { ok: false, error: 'not_found', message: 'Аккаунт уже недоступен в каталоге.' };
  const refreshed = await refreshNfaAccounts(db, client);
  if (!refreshed.ok) return { ok: false, error: refreshed.error };
  const accounts = listNfaAccounts(db).filter((a) => !a.token_invalid);
  if (!accounts.length) return { ok: false, error: 'no_buyer_accounts', message: 'Нет рабочих NFA-аккаунтов — добавьте user_token в разделе «Аккаунты».' };
  const price = Number(raw.price) || 0;
  const refunds = refundsToday(db);
  const ranked = rankBuyers(accounts, price, refunds);
  const choice = accounts
    .map((a) => ({ ...a, eligible: Number(a.balance) >= price, refundsToday: refunds.get(a.id) || 0 }))
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || Number(b.balance) - Number(a.balance));
  return { ok: true, entryId: Number(entryId), accountId: raw.id, price, choices: choice, autoBuyerId: ranked[0]?.id || null, noFunds: !ranked.length };
}
export async function buyNfaAccount(db, client, entryId, opts = {}) {
  const raw = rawForEntry(db, entryId);
  if (!raw || raw.__gone || (raw.status && raw.status !== 'available')) return { ok: false, error: 'not_found', message: 'Аккаунт уже недоступен в каталоге.' };
  const refreshed = await refreshNfaAccounts(db, client);
  if (!refreshed.ok) return { ok: false, error: refreshed.error };
  const accounts = listNfaAccounts(db).filter((a) => !a.token_invalid);
  if (!accounts.length) return { ok: false, error: 'no_buyer_accounts', message: 'Нет рабочих NFA-аккаунтов. Добавьте user_token в разделе «Аккаунты».' };
  const refunds = refundsToday(db);
  const ranked = rankBuyers(accounts, Number(raw.price), refunds);
  let buyer;
  if (opts.buyerAccountId != null) {
    buyer = accounts.find((a) => Number(a.id) === Number(opts.buyerAccountId));
    if (!buyer) return { ok: false, error: 'buyer_not_found', message: 'Выбранный NFA-аккаунт не найден или токен недействителен.' };
    if (Number(buyer.balance) < Number(raw.price)) return { ok: false, error: 'no_funds', message: 'На выбранном аккаунте не хватает баланса.' };
  } else if (!ranked.length) return { ok: false, error: 'no_funds', message: 'Ни на одном привязанном аккаунте не хватает баланса.' };
  else buyer = ranked[0];
  const plain = revealToken(buyer.token);
  const body = { account_ids: [Number(raw.id)], seen: { [raw.id]: raw } };
  if (opts.confirm) {
    body.confirm = true;
    if (opts.confirmationToken) body.confirmation_token = opts.confirmationToken;
  }
  try {
    const res = await client.createOrder(plain, body);
    const orderId = res?.order_id ?? res?.orderId ?? res?.id ?? null;
    if (!orderId || res?.ok === false) return { ok: false, error: 'unconfirmed' };
    if (orderId) {
      try {
        await syncNfaOrders(db, client, { details: false });
      } catch {
        /* заказ уже оформлен */
      }
    }
    return { ok: true, orderId, orderUrl: orderId ? nfaBaseUrl() + '/dashboard/orders/' + orderId : null, buyer: publicAccount(buyer) };
  } catch (e) {
    const d = e?.data || null;
    if (e?.status === 409 && d?.requires_confirmation) {
      return {
        ok: false,
        requiresConfirmation: true,
        confirmationToken: d.confirmation_token || d.confirmationToken || null,
        playing: d.playing || [],
        restricted: d.restricted || [],
        changed: d.changed || [],
        buyer: publicAccount(buyer),
      };
    }
    return siteError(e, 'Сайт не принял заказ');
  }
}

// ---------- уведомления по сохранённым поискам (как в NFA Hub 2.5) ----------
export function savedSearchAlerts(db, beforeIds) {
  let prefs;
  try {
    prefs = JSON.parse(db.prepare('SELECT payload FROM settings WHERE id=1').get().payload);
  } catch {
    return 0;
  }
  const searches = (Array.isArray(prefs.savedSearches) ? prefs.savedSearches : []).filter((s) => s && String(s.q || '').trim());
  if (!searches.length) return 0;
  const fresh = db
    .prepare('SELECT id,title,nfa FROM entries')
    .all()
    .filter((r) => !beforeIds.has(r.id));
  if (!fresh.length) return 0;
  const rows = fresh.map((r) => {
    let raw = {};
    try {
      raw = JSON.parse(r.nfa || '{}');
    } catch {
      /* ignore */
    }
    const text = [
      r.id,
      r.title,
      raw.persona_name || '',
      raw.country || '',
      raw.steam_guard || '',
      ...(Array.isArray(raw.games) ? raw.games : []).map((g) => g?.name || ''),
    ]
      .join(' ')
      .toLowerCase();
    return { id: r.id, text };
  });
  let sent = 0;
  for (const s of searches) {
    const q = String(s.q).trim().toLowerCase();
    const hits = rows.filter((r) => r.text.includes(q));
    if (!hits.length) continue;
    const label = String(s.label || s.q).slice(0, 120);
    notify(
      db,
      'search',
      'Сохранённый поиск: ' +
        label +
        ' · новых: ' +
        hits.length +
        ' · ' +
        hits
          .slice(0, 5)
          .map((h) => '#' + h.id)
          .join(', ') +
        (hits.length > 5 ? ' …' : '')
    );
    sent += 1;
  }
  return sent;
}
