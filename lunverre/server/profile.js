import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { defaults, validPrefs, check, presetFromLegacy } from '../shared.js';
import { isPlain, profileDatabase, saveSnapshot } from './storage.js';

export function resolveProfile(env = process.env) {
  const explicit = env.LUNVERRE_DATA;
  const base = path.join(env.LOCALAPPDATA || process.cwd(), 'NFAHub');
  const previous = path.resolve(env.LUNVERRE_OLD_ROOT || base);
  const config = path.join(env.NFA_CONFIG_DIR || path.join(env.APPDATA || base, 'NFAHub'), '.env');
  const settings = {};
  if (!explicit) {
    const file = fs.existsSync(config) ? config : path.join(previous, '.env');
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*(DATA_DIR|PORT|AUTO_STOP_ON_TAB_CLOSE|AUTO_STOP_GRACE_MS)\s*=\s*(.*)$/);
        if (m && settings[m[1]] === undefined) settings[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
      }
    }
  }
  const relative = env.DATA_DIR || settings.DATA_DIR;
  const dir = explicit ? path.resolve(explicit) : relative ? path.resolve(previous, relative) : path.join(base, 'data');
  if (!explicit && relative && !fs.existsSync(dir) && relative !== 'data' && relative !== './data') throw Error('DATA_DIR unavailable');
  const port = Number(env.LUNVERRE_PORT ?? (explicit ? 0 : env.PORT || settings.PORT || 0));
  check(Number.isSafeInteger(port) && port >= 0 && port <= 65535, 'invalid_port');
  const delay = Number(env.AUTO_STOP_GRACE_MS || settings.AUTO_STOP_GRACE_MS || 8000);
  return {
    dir,
    port,
    autoStop: (env.AUTO_STOP_ON_TAB_CLOSE ?? settings.AUTO_STOP_ON_TAB_CLOSE) !== '0',
    delay: Number.isFinite(delay) ? Math.max(1000, Math.min(delay, 600000)) : 8000,
  };
}
export const profile = (env = process.env) => resolveProfile(env).dir;

// A process crash releases this SQLite reservation automatically, without a stale PID file.
export function reserve(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const holder = new DatabaseSync(path.join(dir, 'lunverre-owner.sqlite'));
  try {
    holder.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch (e) {
    holder.close();
    if (e.errcode === 5) throw new Error('profile_in_use', { cause: e });
    throw e;
  }
  return () => holder.close();
}
export const schema = `
 CREATE TABLE settings(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,payload TEXT NOT NULL);
 CREATE TABLE entries(id INTEGER PRIMARY KEY,title TEXT NOT NULL,folded TEXT NOT NULL,price REAL,mark TEXT,watched INTEGER DEFAULT 0,note TEXT DEFAULT '',target REAL,ts INTEGER NOT NULL,version INTEGER DEFAULT 1,nfa TEXT);
 CREATE INDEX by_price ON entries(price,id);
 CREATE INDEX by_title ON entries(folded,id);
 CREATE INDEX recent_entries ON entries(ts DESC,id DESC);
 CREATE INDEX watched_entries ON entries(watched,ts);
 CREATE TABLE events(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,entity INTEGER,ts INTEGER NOT NULL,seen INTEGER,text TEXT);
 CREATE INDEX unread ON events(id) WHERE seen IS NULL;
 CREATE INDEX timeline ON events(kind,ts);
 CREATE TABLE prices(id INTEGER REFERENCES entries(id),ts INTEGER,price REAL);
 CREATE INDEX series ON prices(id,ts);
 CREATE TABLE records(kind TEXT,ref TEXT,status TEXT,total REAL,ts INTEGER);
 CREATE INDEX records_kind ON records(kind,ts);
 CREATE TABLE files(id INTEGER PRIMARY KEY,ref TEXT,name TEXT,mime TEXT,bytes BLOB);
 CREATE TABLE journal(key TEXT PRIMARY KEY,value TEXT);
 PRAGMA user_version=5;
`;
export const nfaTables = ['nfa_accounts', 'nfa_orders', 'nfa_order_items', 'nfa_refunds', 'nfa_bonus_log'];
export const nfaSchema = `
 CREATE TABLE IF NOT EXISTS nfa_accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,token TEXT NOT NULL,token_tail TEXT DEFAULT '',site_username TEXT DEFAULT '',site_email TEXT DEFAULT '',balance REAL DEFAULT 0,priority INTEGER DEFAULT 100,added_at INTEGER NOT NULL,last_check_at INTEGER,token_invalid INTEGER DEFAULT 0,last_error TEXT DEFAULT '',bonus_day TEXT,bonus_status TEXT,bonus_at INTEGER,bonus_streak INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS nfa_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,nfa_account_id INTEGER NOT NULL,order_id TEXT NOT NULL,status TEXT,total REAL,created_at INTEGER,updated_at INTEGER,raw TEXT,UNIQUE(nfa_account_id,order_id));
 CREATE TABLE IF NOT EXISTS nfa_order_items(id INTEGER PRIMARY KEY AUTOINCREMENT,nfa_account_id INTEGER,order_id TEXT,item_id TEXT,account_id INTEGER,persona TEXT,price REAL,status TEXT,live_status TEXT,checked_at INTEGER,login TEXT,password TEXT,account_key TEXT,refunded_at TEXT,warranty_at INTEGER,warranty_notified_at INTEGER,dead_notified_at INTEGER,note TEXT,raw TEXT,UNIQUE(nfa_account_id,item_id));
 CREATE TABLE IF NOT EXISTS nfa_refunds(id INTEGER PRIMARY KEY AUTOINCREMENT,nfa_account_id INTEGER,order_id TEXT,item_id TEXT,status TEXT,created_at INTEGER,updated_at INTEGER,error TEXT);
 CREATE TABLE IF NOT EXISTS nfa_bonus_log(id INTEGER PRIMARY KEY AUTOINCREMENT,nfa_account_id INTEGER,amount REAL,ok INTEGER,message TEXT,ts INTEGER);
 CREATE INDEX IF NOT EXISTS nfa_orders_updated ON nfa_orders(updated_at DESC);
 CREATE INDEX IF NOT EXISTS nfa_bonus_ts ON nfa_bonus_log(ts DESC);
`;
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function transfer(db, file, stage = () => {}) {
  const old = typeof file === 'string' ? new DatabaseSync(file, { readOnly: true }) : file;
  try {
    old.exec('PRAGMA trusted_schema=OFF; BEGIN');
    check(old.prepare('PRAGMA quick_check').get().quick_check === 'ok' && old.prepare('PRAGMA user_version').get().user_version === 2, 'legacy_schema');
    stage('snapshot');
    const tables = new Set(
      old
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((t) => t.name)
    );
    const person = old.prepare('SELECT id,tz,onboarded,active_preset_id FROM users ORDER BY id LIMIT 1').get();
    check(person && old.prepare('SELECT count(*) n FROM users').get().n === 1, 'ambiguous_profile');
    const previous = JSON.parse(old.prepare("SELECT value FROM meta WHERE key='ui_prefs'").get()?.value || '{}');
    const prefs = { ...defaults, tz: person.tz || defaults.tz, welcome: !person.onboarded };
    for (const k of ['lang', 'snoozeUntil', 'quietHours', 'savedSearches']) if (Object.hasOwn(previous, k)) prefs[k] = previous[k];
    const presets = old.prepare('SELECT id,name,filters FROM presets WHERE user_id=? ORDER BY id').all(person.id);
    if (presets.length) {
      prefs.presets = presets.map((p) => presetFromLegacy(p.name, JSON.parse(p.filters)));
      prefs.active = Math.max(
        0,
        presets.findIndex((p) => p.id === person.active_preset_id)
      );
    }
    const add = db.prepare('INSERT INTO entries(id,title,folded,price,mark,watched,note,target,ts) VALUES(?,?,?,?,?,?,?,?,?)');
    const readWatch = old.prepare('SELECT last_price,note,target_price,created_at FROM watchlist WHERE account_id=?');
    const readMark = old.prepare('SELECT state,updated_at FROM marks WHERE account_id=?');
    for (const w of old.prepare('SELECT account_id id FROM watchlist UNION SELECT account_id FROM marks').iterate()) {
      const watch = readWatch.get(w.id);
      const mark = readMark.get(w.id);
      add.run(
        w.id,
        '#' + w.id,
        '#' + w.id,
        watch?.last_price ?? null,
        mark?.state ?? null,
        Number(!!watch),
        watch?.note || '',
        watch?.target_price ?? null,
        watch?.created_at || mark?.updated_at || 0
      );
    }
    if (tables.has('price_history')) {
      const price = db.prepare('INSERT INTO prices VALUES(?,?,?)');
      for (const row of old
        .prepare('SELECT account_id,ts,price FROM price_history WHERE account_id IN (SELECT account_id FROM watchlist UNION SELECT account_id FROM marks)')
        .iterate())
        price.run(row.account_id, row.ts, row.price);
    }
    const archive = db.prepare('INSERT INTO records VALUES (?,?,?,?,?)');
    for (const [table, query] of Object.entries({
      orders: 'SELECT order_id ref,status,total,created_at ts FROM orders',
      refund_requests: 'SELECT order_id ref,status,NULL total,created_at ts FROM refund_requests',
      bonus_log: "SELECT id ref,CASE ok WHEN 1 THEN 'OK' ELSE '—' END status,amount total,ts FROM bonus_log",
      nfa_accounts: "SELECT id ref,CASE token_invalid WHEN 1 THEN '—' ELSE 'Архив' END status,NULL total,added_at ts FROM nfa_accounts",
    }))
      if (tables.has(table)) for (const r of old.prepare(query).iterate()) archive.run(table, String(r.ref), r.status, r.total, r.ts);
    if (
      tables.has('order_items') &&
      old
        .prepare('PRAGMA table_info(order_items)')
        .all()
        .some((x) => x.name === 'note')
    ) {
      for (const row of old
        .prepare("SELECT order_id,group_concat(note,char(10)) note FROM order_items WHERE note IS NOT NULL AND note<>'' GROUP BY order_id")
        .iterate()) {
        db.prepare('INSERT INTO journal VALUES(?,?)').run('note:' + row.order_id, JSON.stringify({ note: row.note, version: 1 }));
      }
    }
    if (tables.has('order_attachments')) {
      const insert = db.prepare('INSERT INTO files VALUES (?,?,?,?,?)');
      for (const f of old
        .prepare('SELECT a.id,o.order_id,a.name,a.mime,a.data FROM order_attachments a LEFT JOIN order_items o ON a.order_item_id=o.id')
        .iterate()) {
        check(f.order_id != null, 'orphan_attachment');
        insert.run(f.id, String(f.order_id), f.name, f.mime, f.data);
        const copy = db.prepare('SELECT ref,bytes FROM files WHERE id=?').get(f.id);
        const digest = (x) => createHash('sha256').update(x).digest('hex');
        check(copy.ref === String(f.order_id) && copy.bytes.length === f.data.length && digest(copy.bytes) === digest(f.data), 'attachment_mismatch');
      }
    }
    stage('transferred');
    const count = (d, sql) => d.prepare('SELECT count(*) n FROM ' + sql).get().n;
    check(count(db, 'entries') === count(old, '(SELECT account_id FROM watchlist UNION SELECT account_id FROM marks)'), 'entry_mismatch');
    check(count(db, 'entries WHERE watched=1') === count(old, 'watchlist'), 'watch_mismatch');
    for (const k of ['orders', 'refund_requests', 'bonus_log', 'nfa_accounts'])
      if (tables.has(k)) check(count(old, k) === db.prepare('SELECT count(*) n FROM records WHERE kind=?').get(k).n, 'records_mismatch');
    if (tables.has('order_attachments')) check(count(old, 'order_attachments') === count(db, 'files'), 'files_mismatch');
    db.prepare("INSERT INTO journal VALUES ('legacy',?)").run(String(Date.now()));
    return validPrefs(prefs);
  } finally {
    if (old !== file) old.close();
  }
}
export function verify(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  check(
    (version === 3 || version === 4 || version === 5) &&
      db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(),
    'bad_archive'
  );
  validPrefs(JSON.parse(db.prepare('SELECT payload FROM settings WHERE id=1').get().payload));
  for (const t of ['entries', 'events', 'prices', 'records', 'journal', 'files']) db.prepare('SELECT 1 FROM ' + t + ' LIMIT 1').get();
  if (version === 5) {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    for (const name of nfaTables) check(table.get(name), 'bad_archive');
    db.prepare('SELECT text FROM events LIMIT 0').get();
    db.prepare('SELECT nfa FROM entries LIMIT 0').get();
  }
}
// A read-only WAL connection can create an empty sidecar. Only nonempty files
// contribute to the snapshot identity. No contents or user paths are retained.
function sourceStamp(file) {
  return ['', '-wal', '-journal']
    .map((suffix) => {
      const info = fs.statSync(file + suffix, { bigint: true, throwIfNoEntry: false });
      return info && (suffix === '' || info.size) ? [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':') : '';
    })
    .join('|');
}
// v3 → v4: колонка nfa (сырой JSON лота) и возврат полных фильтров из старого NFA Hub, если он ещё рядом.
function migrateNfa(db, dir) {
  transaction(db, () => {
    if (
      !db
        .prepare('PRAGMA table_info(entries)')
        .all()
        .some((x) => x.name === 'nfa')
    )
      db.exec('ALTER TABLE entries ADD COLUMN nfa TEXT');
    try {
      const legacyFile = path.join(dir, 'nfa-hub.sqlite');
      if (fs.existsSync(legacyFile)) {
        const old = new DatabaseSync(legacyFile, { readOnly: true });
        let legacy = [];
        try {
          legacy = old
            .prepare('SELECT name, filters FROM presets')
            .all()
            .map((x) => ({ name: x.name, f: JSON.parse(x.filters || '{}') }));
        } finally {
          old.close();
        }
        const payload = JSON.parse(db.prepare('SELECT payload FROM settings WHERE id=1').get().payload);
        let touched = false;
        for (const pref of payload.presets || []) {
          if (pref && pref.sort === undefined && pref.minBalanceUsd === undefined && pref.country === undefined) {
            const hit = legacy.find((x) => x.name === pref.name);
            if (hit) {
              Object.assign(pref, presetFromLegacy(pref.name, hit.f));
              touched = true;
            }
          }
        }
        if (touched) db.prepare('UPDATE settings SET payload=? WHERE id=1').run(JSON.stringify(payload));
      }
    } catch {
      /* старый профиль может быть недоступен — не ломаем запуск */
    }
    db.exec('PRAGMA user_version=4');
  });
}

// v4 → v5: возвращённые возможности NFA Hub 2.5 (user_token, заказы, бонусы), текст событий.
function migrateNfaHub(db) {
  transaction(db, () => {
    db.exec(nfaSchema);
    const columns = db
      .prepare('PRAGMA table_info(events)')
      .all()
      .map((x) => x.name);
    if (!columns.includes('text')) db.exec('ALTER TABLE events ADD COLUMN text TEXT');
    db.exec('PRAGMA user_version=5');
  });
}

function snapshotTables(source) {
  const v5 = source.prepare('PRAGMA user_version').get().user_version === 5;
  const tables = ['entries', 'events', 'prices', 'records', 'files', 'settings', 'journal', ...(v5 ? nfaTables : [])];
  const objects = source.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND type != 'index'").all();
  check(objects.length === tables.length && objects.every((obj) => obj.type === 'table' && tables.includes(obj.name)), 'unknown_schema');
  return { v5, tables };
}

// Read data only, never SQL from the source. The target schema owns all identifiers.
export function copySnapshot(db, source) {
  const { v5, tables } = snapshotTables(source);
  if (v5) for (const table of [...nfaTables].reverse()) db.exec('DELETE FROM ' + table);
  for (const table of ['events', 'prices', 'entries', 'records', 'files', 'settings']) db.exec('DELETE FROM ' + table);
  const keep = "('nfa-order-key','nfa-orders-status','nfa-orders-sync')";
  db.exec('DELETE FROM journal' + (v5 ? '' : ' WHERE key NOT IN ' + keep));
  for (const table of tables) {
    const names = db
      .prepare('PRAGMA table_info(' + table + ')')
      .all()
      .map((column) => column.name);
    check(
      names.every((name) => /^[a-z_]+$/i.test(name)),
      'bad_archive'
    );
    const fields = source
      .prepare('PRAGMA table_info(' + table + ')')
      .all()
      .map((column) => column.name);
    check(
      fields.every((name) => names.includes(name)),
      'bad_archive'
    );
    const columns = names.map((name) => {
      if (fields.includes(name)) return name;
      if (table === 'entries' && name === 'folded') return "'' AS folded";
      check(!v5 && ((table === 'entries' && name === 'nfa') || (table === 'events' && name === 'text')), 'bad_archive');
      return 'NULL AS ' + name;
    });
    if (table === 'records' || table === 'prices') {
      columns.unshift('rowid');
      names.unshift('rowid');
    }
    const where = table === 'journal' && !v5 ? ' WHERE key NOT IN ' + keep : '';
    const rows = source.prepare('SELECT ' + columns.join(',') + ' FROM ' + table + where);
    const rebuildIndex = table === 'entries' && !fields.includes('folded');
    const insert = db.prepare('INSERT INTO ' + table + '(' + names.join(',') + ') VALUES(' + names.map(() => '?').join(',') + ')');
    for (const row of rows.iterate()) {
      if (rebuildIndex) row.folded = row.title.toLowerCase();
      insert.run(...names.map((name) => row[name]));
    }
  }
  if (v5 && source.prepare("SELECT 1 FROM sqlite_schema WHERE name='sqlite_sequence'").get()) {
    for (const name of nfaTables) {
      const seq = source.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(name)?.seq;
      if (seq == null) continue;
      check(Number.isSafeInteger(seq) && seq >= 0, 'bad_archive');
      if (!db.prepare('UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name=?').run(seq, name).changes)
        db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(name, seq);
    }
  }
}

function sealProfile(file, dir, stage, space) {
  const info = space(dir);
  check(info.bavail * info.bsize >= Math.max(4 * 1024 * 1024, fs.statSync(file).size * 3), 'disk_full');
  const draft = path.join(dir, 'lunverre-seal-' + crypto.randomUUID() + '.sqlite');
  const source = new DatabaseSync(file);
  let generation;
  try {
    source.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
    check([3, 4, 5].includes(source.prepare('PRAGMA user_version').get().user_version), 'unknown_schema');
    verify(source);
    const { tables } = snapshotTables(source);
    // Merge any committed WAL pages before replacing the main file. Refuse an active writer.
    check(source.prepare('PRAGMA journal_mode=DELETE').get().journal_mode === 'delete', 'profile_in_use');
    source.exec('BEGIN IMMEDIATE');
    generation = sourceStamp(file);
    stage('snapshot');
    saveSnapshot(dir, source, 'restore', verify);
    const dest = profileDatabase(draft);
    try {
      transaction(dest, () => {
        dest.exec(schema + nfaSchema);
        copySnapshot(dest, source);
        verify(dest);
      });
      if (source.prepare('PRAGMA user_version').get().user_version === 3) {
        migrateNfa(dest, dir);
        migrateNfaHub(dest);
      }
    } finally {
      dest.close();
    }
    check(!isPlain(draft), 'profile_key');
    const test = profileDatabase(draft);
    try {
      verify(test);
      for (const name of tables) {
        const sql = 'SELECT count(*) n FROM ' + name;
        check(test.prepare(sql).get().n === source.prepare(sql).get().n, 'bad_archive');
      }
    } finally {
      test.close();
    }
    source.close();
    stage('protected');
    check(generation === sourceStamp(file), 'source_changed');
    fs.renameSync(draft, file);
  } finally {
    if (source.isOpen) source.close();
    fs.rmSync(draft, { force: true });
  }
}

export function openProfile(dir, options = {}) {
  const { stage = () => {}, space = fs.statfsSync } = options;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'lunverre.sqlite'),
    legacy = path.join(dir, 'nfa-hub.sqlite');
  // Only a new profile is staged. Existing data always wins, even after an interrupted switch.
  if (!fs.existsSync(file)) {
    const info = space(dir),
      source = fs.existsSync(legacy) ? fs.statSync(legacy).size : 0;
    check(info.bavail * info.bsize >= Math.max(4 * 1024 * 1024, source * 2), 'disk_full');
    check(!['-wal', '-shm', '-journal'].some((x) => fs.existsSync(file + x)), 'incomplete_profile');
    stage('preflight');
    const draft = path.join(dir, 'lunverre-initial.sqlite');
    if (process.platform === 'win32') {
      check(fs.existsSync(draft) || !fs.existsSync(path.join(dir, 'lunverre.key')), 'incomplete_profile');
      if (fs.existsSync(draft) && isPlain(draft)) sealProfile(draft, dir, stage, space);
    }
    const generation = sourceStamp(legacy);
    let outdated = false;
    const temp = profileDatabase(draft);
    try {
      temp.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;PRAGMA journal_mode=DELETE');
      if ([3, 4, 5].includes(temp.prepare('PRAGMA user_version').get().user_version)) {
        verify(temp);
        check(temp.prepare("SELECT 1 FROM journal WHERE key='initial-generation'").get(), 'unrecognized_staging');
        const previous = temp.prepare("SELECT value FROM journal WHERE key='initial-source'").get();
        outdated = previous?.value !== generation;
        if (outdated && temp.prepare("SELECT 1 FROM journal WHERE key='legacy'").get()) check(fs.existsSync(legacy), 'source_changed');
      } else {
        check(!temp.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get(), 'unknown_schema');
        transaction(temp, () => {
          temp.exec(schema);
          temp.exec(nfaSchema);
          stage('schema');
          const prefs = fs.existsSync(legacy) ? transfer(temp, legacy, stage) : defaults;
          temp.prepare('INSERT INTO settings VALUES(1,1,?)').run(JSON.stringify(prefs));
          temp.prepare("INSERT INTO events(kind,ts) VALUES('start',?)").run(Date.now());
          temp.prepare("INSERT INTO journal VALUES('initial-generation',?)").run(String(Date.now()));
          temp.prepare("INSERT INTO journal VALUES('initial-source',?)").run(generation);
          verify(temp);
          stage('validated');
        });
      }
    } finally {
      temp.close();
    }
    if (outdated) {
      // Keep a draft present across the switch. An orphan key alone must never start a fresh profile.
      const previous = draft + '.' + crypto.randomUUID() + '.previous';
      fs.copyFileSync(draft, previous, fs.constants.COPYFILE_EXCL);
      check(fs.statSync(previous).size === fs.statSync(draft).size, 'incomplete_profile');
      fs.writeFileSync(previous + '.empty', '', { flag: 'wx' });
      fs.renameSync(previous + '.empty', draft);
      return openProfile(dir, options);
    }
    stage('prepared');
    check(sourceStamp(legacy) === generation, 'source_changed');
    check(!fs.existsSync(file), 'profile_in_use');
    fs.renameSync(draft, file);
    stage('switched');
  }
  check(fs.statSync(file).size > 0, 'empty_profile');
  if (process.platform === 'win32' && isPlain(file)) sealProfile(file, dir, stage, space);
  const db = profileDatabase(file);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2500');
    const schemaVersion = db.prepare('pragma user_version').get().user_version;
    check(schemaVersion === 3 || schemaVersion === 4 || schemaVersion === 5, 'unknown_schema');
    verify(db);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    if (
      !db
        .prepare('PRAGMA table_info(entries)')
        .all()
        .some((x) => x.name === 'folded')
    )
      transaction(db, () => {
        db.exec(
          "ALTER TABLE entries ADD COLUMN folded TEXT NOT NULL DEFAULT '';CREATE INDEX by_title ON entries(folded,id);CREATE INDEX by_price ON entries(price,id)"
        );
        const stmt = db.prepare('UPDATE entries SET folded=? WHERE id=?');
        for (const r of db.prepare('SELECT id,title FROM entries').all()) stmt.run(r.title.toLowerCase(), r.id);
      });
    if (schemaVersion === 3) migrateNfa(db, dir);
    else if (
      !db
        .prepare('PRAGMA table_info(entries)')
        .all()
        .some((x) => x.name === 'nfa')
    )
      transaction(db, () => db.exec('ALTER TABLE entries ADD COLUMN nfa TEXT'));
    if (schemaVersion < 5) migrateNfaHub(db);
    verify(db);
    stage('reopened');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
