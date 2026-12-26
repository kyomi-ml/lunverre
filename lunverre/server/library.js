import { check, validPrefs } from '../shared.js';
import { transaction } from './profile.js';
import { preferences } from './data.js';

function startDay(date, tz, exclusive) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)));
  const time = Date.parse(date) + (exclusive ? 86400000 : 0);
  const target = new Date(time).toISOString().slice(0, 10);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  let l = time - 86400000,
    r = time + 86400000;
  while (l < r) {
    const mid = Math.floor((l + r) / 2);
    if (day.format(mid) < target) l = mid + 1;
    else r = mid;
  }
  return l;
}
export function addRecord(db, input) {
  const { kind, operationId, amount, date } = input;
  check(['orders', 'refund_requests', 'bonus_log', 'nfa_accounts'].includes(kind));
  check(typeof operationId === 'string' && /^[0-9a-f-]{36}$/.test(operationId));
  check(typeof input.ref === 'string' && typeof input.status === 'string');
  const ref = input.ref.trim(),
    status = input.status.trim();
  check(ref.length > 0 && ref.length <= 80 && status.length > 0 && status.length <= 60);
  check(!/[\0\r\n]/.test(ref + status));
  check(
    typeof date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date &&
      date >= '1900-01-01' &&
      date <= '2200-01-01'
  );
  check(
    kind === 'orders' || kind === 'bonus_log' ? Number.isFinite(amount) && Math.abs(amount) <= 1e12 && (kind === 'bonus_log' || amount >= 0) : amount === null
  );
  const ts = startDay(date, preferences(db).prefs.tz, false);
  const key = 'record:' + operationId;
  return transaction(db, () => {
    const previous = db.prepare('SELECT value FROM journal WHERE key=?').get(key);
    const value = JSON.stringify({ kind, ref, status, amount, date });
    if (previous) {
      check(previous.value === value, 'conflict', 409);
      return { unchanged: true };
    }
    check(!db.prepare('SELECT 1 FROM records WHERE kind=? AND ref=?').get(kind, ref), 'duplicate_record', 409);
    db.prepare('INSERT INTO records(kind,ref,status,total,ts) VALUES(?,?,?,?,?)').run(kind, ref, status, amount, ts);
    db.prepare('INSERT INTO journal(key,value) VALUES(?,?)').run(key, value);
    return { ok: true };
  });
}
export function records(db, q) {
  const { kind, term = '', status = '' } = q,
    offset = Number(q.offset || 0);
  check(
    ['orders', 'refund_requests', 'bonus_log', 'nfa_accounts'].includes(kind) &&
      Number.isSafeInteger(offset) &&
      offset >= 0 &&
      term.length <= 200 &&
      status.length <= 100
  );
  const args = [kind],
    conditions = ['kind=?'];
  if (term) {
    conditions.push('instr(ref,?)>0');
    args.push(term);
  }
  if (status) {
    conditions.push('status=?');
    args.push(status);
  }
  for (const k of ['from', 'until'])
    if (q[k]) {
      const n = q[k].includes('-') ? startDay(q[k], preferences(db).prefs.tz, k === 'until') : Number(q[k]);
      check(Number.isSafeInteger(n));
      conditions.push(k === 'from' ? 'ts>=?' : 'ts<?');
      args.push(n);
    }
  const from = ' FROM records WHERE ' + conditions.join(' AND ');
  const summary = db.prepare('SELECT count(*) total, sum(total) amount,max(ts) latest' + from).get(...args);
  const statuses = db
    .prepare('SELECT DISTINCT status FROM records WHERE kind=? AND status IS NOT NULL ORDER BY status')
    .all(kind)
    .map((x) => x.status);
  const rows = db.prepare('SELECT rowid AS id,*' + from + ' ORDER BY ts DESC,rowid DESC LIMIT 48 OFFSET ?').all(...args, offset);
  if (kind === 'orders') {
    const files = db.prepare('SELECT id,name,length(bytes) size FROM files WHERE ref=?');
    for (const r of rows) {
      r.files = files.all(r.ref);
      Object.assign(r, readNote(db, r.ref));
    }
  }
  return { ...summary, statuses, rows };
}
function readNote(db, ref) {
  return JSON.parse(db.prepare('SELECT value FROM journal WHERE key=?').get('note:' + ref)?.value || '{"note":"","version":0}');
}
export function orderEdit(db, b) {
  const ref = b.ref;
  check(typeof ref === 'string' && db.prepare("SELECT 1 FROM records WHERE kind='orders' AND ref=?").get(ref), 'missing', 404);
  return transaction(db, () => {
    if (b.action === 'note') {
      check(typeof b.note === 'string' && b.note.length <= 4000);
      const current = readNote(db, ref);
      check(b.version === current.version, 'conflict', 409);
      db.prepare('INSERT OR REPLACE INTO journal VALUES(?,?)').run('note:' + ref, JSON.stringify({ note: b.note, version: current.version + 1 }));
    } else if (b.action === 'remove') {
      check(Number.isSafeInteger(b.id));
      check(db.prepare('DELETE FROM files WHERE id=? AND ref=?').run(b.id, ref).changes, 'missing', 404);
    } else {
      check(
        b.action === 'attach' && typeof b.content === 'string' && typeof b.name === 'string' && b.name.length <= 220 && !/[\\/:*?"<>|\x00-\x1f]/.test(b.name)
      );
      const bytes = Buffer.from(b.content, 'base64');
      check(bytes.length <= 5 * 1024 * 1024, 'too_large', 413);
      const png =
        bytes.length >= 45 &&
        bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
        bytes.subarray(12, 16).toString() === 'IHDR' &&
        bytes.subarray(-8, -4).toString() === 'IEND';
      const jpg = bytes.length > 20 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9';
      check((png && /\.png$/i.test(b.name)) || (jpg && /\.jpe?g$/i.test(b.name)), 'invalid_image');
      db.prepare('INSERT INTO files(ref,name,mime,bytes) VALUES(?,?,?,?)').run(ref, b.name, png ? 'image/png' : 'image/jpeg', bytes);
    }
    return { ok: true };
  });
}

export function detail(db, q) {
  const { prefs } = preferences(db);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: prefs.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: prefs.tz, hour: '2-digit', hourCycle: 'h23' });
  const hours = Array(24).fill(0),
    list = [];
  const first = Date.parse(day.format(Date.now())) - (prefs.period - 1) * 86400000;
  for (const event of db
    .prepare("SELECT e.ts,e.entity,i.title FROM events e LEFT JOIN entries i ON i.id=e.entity WHERE e.kind='created' AND e.ts>=? ORDER BY e.ts DESC")
    .iterate(first - 86400000)) {
    const date = day.format(event.ts);
    if (Date.parse(date) < first) continue;
    if (q.day && date !== q.day) continue;
    hours[Number(hour.format(event.ts))]++;
    if (list.length < 100) list.push(event);
  }
  return { hours, list };
}

export function previewImport(db, b) {
  const current = preferences(db);
  check(b && typeof b === 'object');
  const legacy = b.app === 'nfa-hub' && !b.formatVersion;
  check(legacy || b.formatVersion === 1, 'unsupported_format');
  let patch = b.prefs;
  if (legacy) {
    check(Array.isArray(b.presets) && b.presets.length);
    patch = {
      presets: b.presets.map((x) => ({ name: x.name, q: x.filters?.q || '', min: x.filters?.minPrice ?? null, max: x.filters?.maxPrice ?? null })),
      active: Math.max(
        0,
        b.presets.findIndex((x) => x.active)
      ),
    };
  }
  check(patch && typeof patch === 'object' && !Array.isArray(patch));
  const prefs = validPrefs({ ...current.prefs, ...patch });
  const watch = legacy ? (b.watchlist ?? []) : (b.observations ?? []);
  check(Array.isArray(watch) && watch.length <= 20000);
  const added = [],
    present = [],
    seen = new Set();
  const exists = db.prepare('SELECT id FROM entries WHERE id=?');
  for (const row of watch) {
    const id = legacy ? row.account_id : row.id,
      title = legacy ? '#' + id : row.title,
      target = legacy ? row.target_price : row.target,
      note = row.note ?? '';
    check(
      Number.isSafeInteger(id) &&
        id > 0 &&
        !seen.has(id) &&
        typeof title === 'string' &&
        title.trim() &&
        title.length <= 180 &&
        typeof note === 'string' &&
        note.length <= 4000 &&
        (target == null || (Number.isFinite(target) && target >= 0))
    );
    seen.add(id);
    if (exists.get(id)) present.push(id);
    else added.push({ id, title, target: target ?? null, note });
  }
  return { prefs, added, present, legacy };
}
export function applyImport(db, b) {
  return transaction(db, () => {
    check(preferences(db).version === b.version, 'conflict', 409);
    const { prefs, added } = previewImport(db, b.content);
    db.prepare('UPDATE settings SET version=version+1,payload=?').run(JSON.stringify(prefs));
    const add = db.prepare('INSERT INTO entries(id,title,folded,watched,note,target,ts) VALUES(?,?,?,1,?,?,?)');
    for (const x of added) add.run(x.id, x.title, x.title.toLowerCase(), x.note, x.target, Date.now());
    return { ok: true };
  });
}
export function maintenance(db, write = false) {
  const now = Date.now(),
    tables = [
      ['events', 'seen IS NOT NULL AND ts<?', 90],
      ['prices', 'ts<?', 90],
    ];
  const report = {};
  for (const [table, condition, days] of tables) {
    const query = (write ? 'DELETE' : 'SELECT count(*) n') + ' FROM ' + table + ' WHERE ' + condition;
    const cutoff = now - days * 86400000;
    report[table] = write ? db.prepare(query).run(cutoff).changes : db.prepare(query).get(cutoff).n;
  }
  return report;
}
