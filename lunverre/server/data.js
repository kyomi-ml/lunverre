import { check, validPrefs, filterSorts } from '../shared.js';
import { transaction } from './profile.js';
import { deriveNfa, matchesNfa, hasNfaFilters, medianPrice, medianRubPerUsd, sortRows } from './nfa-match.js';
import { readNfaRates } from './nfa.js';
const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// Компактное представление NFA-лота для интерфейса (без тяжёлых игр и картинок).
export function publicLot(raw, rates) {
  if (!raw) return null;
  const d = deriveNfa(raw, rates);
  const n = numOrNull;
  return {
    usd: d.usd,
    rubPerUsd: d.rubPerUsd,
    currency: d.walletCurrency || null,
    walletBalance: d.walletBalance,
    level: n(raw.level),
    hours: n(raw.total_hours),
    gameCount: n(raw.game_count),
    discount: n(raw.discount_percent),
    inventoryValue: n(raw.inventory_value),
    inventoryCount: n(raw.inventory_count),
    elo: n(raw.cs2?.premier_rating),
    medals: n(raw.cs2?.medals),
    country: raw.country || null,
    guard: raw.steam_guard || null,
    payment: raw.has_payment_method === true,
    vac: !!raw.vac_banned,
    communityBan: !!raw.community_banned,
    tradeBan: raw.trade_ban === true,
    limited: !!raw.limited,
    cs2Prime: !!raw.cs2_prime,
    hasKnife: !!raw.has_knife,
    online: raw.last_online || null,
    gone: !!raw.__gone || (!!raw.status && raw.status !== 'available'),
    url: 'https://nfaaccounts.com/account/' + raw.id,
  };
}
export function preferences(db) {
  const { version, payload } = db.prepare('SELECT version,payload FROM settings WHERE id=1').get();
  return { version, prefs: validPrefs(JSON.parse(payload)) };
}
export function overview(db) {
  const { version, prefs } = preferences(db);
  const numbers = db
    .prepare(
      "SELECT count(*) total,count(*) FILTER (WHERE watched=1 AND target IS NOT NULL) targets,count(*) FILTER (WHERE watched=1 AND price<=target) reached,count(*) FILTER (WHERE watched=1) watched,count(*) FILTER (WHERE mark='favorite') favorites FROM entries"
    )
    .get();
  const tz = new Intl.DateTimeFormat('sv-SE', { timeZone: prefs.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = tz.format(Date.now());
  const days = Array.from({ length: prefs.period }, (_, i) => new Date(Date.parse(today) - (prefs.period - 1 - i) * 86400000).toISOString().slice(0, 10));
  const counts = new Map();
  for (const e of db.prepare('SELECT ts,kind FROM events WHERE ts>=?').iterate(Date.now() - 32 * 86400000)) {
    const day = tz.format(e.ts);
    counts.set(day, (counts.get(day) || 0) + Number(e.kind === 'created'));
  }
  counts.set(today, counts.get(today) || 0);
  return {
    version,
    prefs,
    ...numbers,
    unread: db.prepare('SELECT count(*) n FROM events WHERE seen IS NULL').get().n,
    recent: db.prepare('SELECT e.*,i.title FROM events e LEFT JOIN entries i ON e.entity=i.id ORDER BY e.id DESC LIMIT 5').all(),
    history: days.map((day) => ({ day, count: counts.get(day) ?? null })),
    imported: !!db.prepare("SELECT 1 FROM journal WHERE key='legacy'").get(),
  };
}
// One result set per live database. Re-read only the requested page, never retain notes or raw lot data.
const matchCache = new WeakMap();
function pageMatches(db, params, scope) {
  const { q = '', mark = '' } = params;
  const limit = Number(params.limit ?? 48);
  const pageNo = Number(params.page ?? 1);
  check(Number.isSafeInteger(limit) && limit > 0 && limit <= 120 && Number.isSafeInteger(pageNo) && pageNo >= 1 && pageNo <= 10000000 && q.length <= 200);
  const { prefs } = preferences(db);
  let f;
  if (scope === 'preview') {
    let draft = null;
    try {
      draft = JSON.parse(params.f || 'null');
    } catch {
      /* leave null */
    }
    check(draft && typeof draft === 'object' && !Array.isArray(draft), 'invalid_preset', 400);
    f = validPrefs({ ...prefs, presets: [draft], active: 0 }).presets[0];
  } else f = prefs.presets[prefs.active];
  const sort = params.sort || f.sort || 'recent';
  check(filterSorts.includes(sort), 'invalid_sort', 400);
  const rates = readNfaRates(db);
  const key = JSON.stringify([f, q, mark, sort, db.prepare('SELECT total_changes() AS writes, data_version FROM pragma_data_version').get()]);
  const cacheable = !(db.isTransaction ?? db.inTransaction) && f.minOfflineDays == null;
  let result = cacheable ? matchCache.get(db) : null;
  if (result?.key !== key) {
    result = { key, ...matchingIds(db, f, q, mark, sort, rates) };
    if (cacheable) matchCache.set(db, result);
  }
  const { ids, median } = result;
  const total = ids.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const pageIndex = Math.min(pageNo, pages);
  const read = db.prepare('SELECT * FROM entries WHERE id=?');
  const rows = ids.slice((pageIndex - 1) * limit, pageIndex * limit).map((id) => {
    const row = read.get(id);
    delete row.folded;
    return withLot(row, rates);
  });
  return { rows, limit, total, pages, page: pageIndex, median };
}
function matchingIds(db, f, q, mark, sort, rates) {
  const now = Date.now();
  const needNfa = hasNfaFilters(f);
  const conditions = [mark ? 'mark=?' : "(mark IS NULL OR mark!='hidden')"];
  const args = mark ? [mark] : [];
  if (q) {
    conditions.push('(instr(folded,?)>0 OR CAST(id AS TEXT)=?)');
    args.push(q.toLowerCase(), q);
  }
  if (needNfa) conditions.push('nfa IS NOT NULL');
  const sql = ' WHERE ' + conditions.join(' AND ');
  const all = db.prepare('SELECT id,title,price,ts,nfa FROM entries' + sql + ' ORDER BY id').iterate(...args);
  const found = [];
  for (const r of all) {
    let raw = null;
    if (r.nfa) {
      try {
        raw = JSON.parse(r.nfa);
      } catch {
        raw = null;
      }
    }
    if (raw) {
      if (!matchesNfa(raw, f, rates, now)) continue;
      found.push({ r, raw, d: deriveNfa(raw, rates) });
    } else {
      if (needNfa) continue;
      if (f.q && !r.title.toLowerCase().includes(String(f.q).toLowerCase())) continue;
      if (f.min !== null && !(r.price !== null && r.price >= f.min)) continue;
      if (f.max !== null && !(r.price !== null && r.price <= f.max)) continue;
      found.push({ r, raw: null, d: null });
    }
  }
  const median = medianPrice(found.map((x) => x.r));
  const sorted = sortRows(found, sort, medianRubPerUsd(found));
  return { ids: sorted.map((x) => x.r.id), median };
}
function withLot(row, rates) {
  let raw;
  try {
    raw = JSON.parse(row.nfa || 'null');
  } catch {
    raw = null;
  }
  row.lot = raw ? publicLot(raw, rates) : null;
  delete row.nfa;
  return row;
}
export function page(db, params, scope) {
  if (scope === 'matches' || scope === 'preview') return pageMatches(db, params, scope);
  const { q = '', sort = 'recent', mark = '' } = params,
    limit = Number(params.limit ?? 48),
    page = Number(params.page ?? 1);
  check(Number.isSafeInteger(limit) && limit > 0 && limit <= 120 && Number.isSafeInteger(page) && page >= 1 && page <= 10000000 && q.length <= 200);
  const order = { recent: 'ts DESC,id DESC', price: 'price IS NULL,price,id', name: 'folded,id' };
  check(Object.hasOwn(order, sort));
  const filters = [],
    values = [];
  if (scope === 'watchlist') filters.push('watched=1');
  if (q) {
    filters.push('(instr(folded,?)>0 OR CAST(id AS TEXT)=?)');
    values.push(q.toLowerCase(), q);
  }
  if (mark) {
    filters.push('mark=?');
    values.push(mark);
  }
  const from = ' FROM entries' + (filters.length ? ' WHERE ' + filters.join(' AND ') : '');
  const { total, priced } = db.prepare('SELECT count(*) total,count(price) priced' + from).get(...values);
  const pages = Math.max(1, Math.ceil(total / limit));
  const rows = db
    .prepare('SELECT id,title,price,mark,watched,note,target,ts,version,nfa' + from + ' ORDER BY ' + order[sort] + ' LIMIT ? OFFSET ?')
    .all(...values, limit, (Math.min(pages, page) - 1) * limit);
  const rates = readNfaRates(db);
  for (const row of rows) withLot(row, rates);
  const extra = filters.length ? ' AND ' : ' WHERE ';
  const median = priced
    ? db
        .prepare('SELECT avg(price) x FROM (SELECT price' + from + extra + 'price IS NOT NULL ORDER BY price LIMIT ? OFFSET ?)')
        .get(...values, 2 - (priced % 2), Math.floor((priced - 1) / 2)).x
    : null;
  if (scope === 'watchlist') {
    const series = db.prepare('SELECT price FROM prices WHERE id=? ORDER BY ts DESC,rowid DESC LIMIT 18');
    for (const row of rows)
      row.series = series
        .all(row.id)
        .reverse()
        .map((x) => x.price);
  }
  return { rows, limit, total, pages, page: Math.min(page, pages), median };
}
export function mutate(db, action, b) {
  return transaction(db, () => {
    if (action === 'entry' && b.operationId) {
      check(/^[0-9a-f-]{36}$/.test(b.operationId));
      const op = 'entry:' + b.operationId;
      const prior = db.prepare('SELECT value FROM journal WHERE key=?').get(op);
      if (prior) return { id: Number(prior.value), unchanged: true };
    }
    if (action === 'prefs') {
      const { prefs, version } = preferences(db);
      check(b.version === version, 'conflict', 409);
      const next = validPrefs({ ...prefs, ...b.patch });
      db.prepare('UPDATE settings SET version=version+1,payload=?').run(JSON.stringify(next));
      return preferences(db);
    }
    if (action === 'read' && b.upTo !== undefined) {
      check(!Object.hasOwn(b, 'ids') && Number.isSafeInteger(b.upTo) && b.upTo > 0);
      const changes = db.prepare('UPDATE events SET seen=? WHERE id<=? AND seen IS NULL').run(Date.now(), b.upTo).changes;
      return { changes };
    }
    if (action === 'read') {
      check(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.length <= 120 && b.ids.every(Number.isSafeInteger));
      const stmt = db.prepare('UPDATE events SET seen=? WHERE id=? AND seen IS NULL');
      for (const id of b.ids) stmt.run(Date.now(), id);
      return { ok: true };
    }
    check(action === 'entry', 'missing', 404);
    const old = b.id === undefined ? null : db.prepare('SELECT * FROM entries WHERE id=?').get(b.id);
    if (b.id !== undefined) check(old && old.version === b.version, 'conflict', 409);
    const { title, price = null, note = '', target = null, watched = 0, mark = null } = b;
    check(
      typeof title === 'string' &&
        title.trim() &&
        title.length <= 180 &&
        typeof note === 'string' &&
        note.length <= 4000 &&
        [price, target].every((x) => x === null || (Number.isFinite(x) && x >= 0 && x <= 1e12)) &&
        [0, 1].includes(watched) &&
        [null, 'favorite', 'hidden', 'bought'].includes(mark)
    );
    if (old && old.title === title.trim() && old.price === price && old.note === note && old.target === target && old.mark === mark && old.watched === watched)
      return { id: old.id, unchanged: true };
    const now = Date.now(),
      args = [title.trim(), title.trim().toLowerCase(), price, note, target, watched, mark, now];
    let id = old?.id;
    if (old) db.prepare('UPDATE entries SET title=?,folded=?,price=?,note=?,target=?,watched=?,mark=?,ts=?,version=version+1 WHERE id=?').run(...args, id);
    else id = db.prepare('INSERT INTO entries(title,folded,price,note,target,watched,mark,ts) VALUES(?,?,?,?,?,?,?,?)').run(...args).lastInsertRowid;
    if (price !== old?.price && (old || price !== null)) db.prepare('INSERT INTO prices VALUES(?,?,?)').run(id, now, price);
    db.prepare('INSERT INTO events(kind,entity,ts) VALUES(?,?,?)').run(
      !old ? 'created' : watched && target !== null && price !== null && price <= target && old.price !== null && old.price > target ? 'target' : 'updated',
      id,
      now
    );
    if (b.operationId) db.prepare('INSERT INTO journal VALUES(?,?)').run('entry:' + b.operationId, String(id));
    return { id };
  });
}
