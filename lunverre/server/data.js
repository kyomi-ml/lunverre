import { check, validPrefs } from '../shared.js';
import { transaction } from './profile.js';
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
export function page(db, params, scope) {
  const { q = '', sort = 'recent', mark = '' } = params,
    limit = Number(params.limit ?? 48),
    page = Number(params.page ?? 1);
  check(Number.isSafeInteger(limit) && limit > 0 && limit <= 120 && Number.isSafeInteger(page) && page >= 1 && page <= 10000000 && q.length <= 200);
  const order = { recent: 'ts DESC,id DESC', price: 'price IS NULL,price,id', name: 'folded,id' };
  check(Object.hasOwn(order, sort));
  const filters = [],
    values = [];
  if (scope === 'watchlist') filters.push('watched=1');
  if (scope === 'matches' || scope === 'preview') {
    const { prefs } = preferences(db),
      f =
        scope === 'preview' ? { min: params.min ? Number(params.min) : null, max: params.max ? Number(params.max) : null, q: '' } : prefs.presets[prefs.active];
    if (f.min !== null) {
      filters.push('price>=?');
      values.push(f.min);
    }
    if (f.max !== null) {
      filters.push('price<=?');
      values.push(f.max);
    }
    if (f.q) {
      filters.push('instr(folded,?)>0');
      values.push(f.q.toLowerCase());
    }
  }
  if (q) {
    filters.push('(instr(folded,?)>0 OR CAST(id AS TEXT)=?)');
    values.push(q.toLowerCase(), q);
  }
  if (mark) {
    filters.push('mark=?');
    values.push(mark);
  } else if (scope === 'matches' || scope === 'preview') filters.push("mark IS NOT 'hidden'");
  const from = ' FROM entries' + (filters.length ? ' WHERE ' + filters.join(' AND ') : '');
  const { total, priced } = db.prepare('SELECT count(*) total,count(price) priced' + from).get(...values);
  const pages = Math.max(1, Math.ceil(total / limit));
  const rows = db
    .prepare('SELECT id,title,price,mark,watched,note,target,ts,version' + from + ' ORDER BY ' + order[sort] + ' LIMIT ? OFFSET ?')
    .all(...values, limit, (Math.min(pages, page) - 1) * limit);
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
