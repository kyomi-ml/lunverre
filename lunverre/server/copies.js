import { DatabaseSync, backup } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { archiveCrypto } from '../../src/archive.js';
import { verify, transaction, transfer } from './profile.js';
import { check } from '../shared.js';

export function archives(dir, db) {
  const folder = path.join(dir, 'lunverre-copies');
  fs.mkdirSync(folder, { recursive: true });
  const crypto = archiveCrypto(folder);
  const older = path.join(dir, 'backups');
  function list() {
    const legacy = fs.existsSync(older)
      ? fs
          .readdirSync(older, { withFileTypes: true })
          .filter((x) => x.isFile() && /^nfa-hub-\d[\dTZ.a-f-]+\.sqlite\.enc$/.test(x.name))
          .map(({ name }) => {
            const s = fs.statSync(path.join(older, name));
            return { name, legacy: true, ts: s.mtimeMs, size: s.size };
          })
      : [];
    return fs
      .readdirSync(folder)
      .filter((n) => /^(manual|auto|restore)-[\d-]+[a-f0-9-]+\.sqlite\.enc$/.test(n))
      .map((name) => {
        const s = fs.statSync(path.join(folder, name));
        return { name, ts: s.mtimeMs, size: s.size };
      })
      .concat(legacy)
      .sort((a, b) => b.ts - a.ts);
  }
  async function save(kind = 'manual') {
    const name = kind + '-' + Date.now() + '-' + randomUUID() + '.sqlite.enc';
    const target = path.join(folder, name),
      tmp = target + '.part';
    try {
      await backup(db, tmp);
      const test = new DatabaseSync(tmp, { readOnly: true });
      try {
        verify(test);
      } finally {
        test.close();
      }
      const raw = fs.readFileSync(tmp);
      const encrypted = crypto.encryptBackup(raw);
      check(crypto.decryptBackup(encrypted).equals(raw), 'archive_check');
      fs.writeFileSync(tmp, encrypted, { flush: true });
      fs.renameSync(tmp, target);
      if (kind === 'auto')
        for (const entry of list()
          .filter((e) => e.name.startsWith('auto-'))
          .slice(14))
          fs.unlinkSync(path.join(folder, entry.name));
      return name;
    } finally {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmp + suffix, { force: true });
    }
  }
  async function restore(name) {
    check(
      list().some((x) => x.name === name),
      'missing',
      404
    );
    const legacy = name.startsWith('nfa-hub-');
    const temp = path.join(folder, randomUUID() + '.restore');
    try {
      const key = legacy ? archiveCrypto(dir) : crypto;
      fs.writeFileSync(temp, key.decryptBackup(fs.readFileSync(path.join(legacy ? older : folder, name))), { flag: 'wx' });
      if (legacy) {
        await save('restore');
        transaction(db, () => {
          for (const table of ['events', 'prices', 'entries', 'records', 'files', 'journal']) db.exec('DELETE FROM main.' + table);
          const settings = transfer(db, temp);
          db.prepare('UPDATE settings SET version=version+1,payload=?').run(JSON.stringify(settings));
          db.prepare("INSERT INTO events(kind,ts) VALUES ('restore',?)").run(Date.now());
          verify(db);
        });
        return;
      }
      const source = new DatabaseSync(temp, { readOnly: true });
      try {
        source.exec('PRAGMA trusted_schema=OFF');
        verify(source);
      } finally {
        source.close();
      }
      await save('restore');
      db.prepare('ATTACH DATABASE ? AS prior').run(temp);
      try {
        transaction(db, () => {
          const version = db.prepare('SELECT version FROM settings').get().version;
          for (const table of ['events', 'prices', 'entries', 'records', 'files', 'journal', 'settings']) db.exec('DELETE FROM main.' + table);
          const columns = db
            .prepare('PRAGMA prior.table_info(entries)')
            .all()
            .map((r) => r.name);
          const fields = 'id,title,price,mark,watched,note,target,ts,version' + (columns.includes('nfa') ? ',nfa' : '');
          db.exec(
            'INSERT INTO main.entries(' + fields + ',folded) SELECT ' + fields + ',' + (columns.includes('folded') ? 'folded' : "''") + ' FROM prior.entries'
          );
          if (!columns.includes('folded')) {
            const update = db.prepare('UPDATE main.entries SET folded=? WHERE id=?');
            for (const r of db.prepare('SELECT id,title FROM prior.entries').iterate()) update.run(r.title.toLowerCase(), r.id);
          }
          for (const table of ['events', 'prices', 'records', 'files', 'journal', 'settings'])
            db.exec('INSERT INTO main.' + table + ' SELECT * FROM prior.' + table);
          db.prepare('UPDATE settings SET version=?').run(version + 1);
          db.prepare("INSERT INTO events(kind,ts) VALUES ('restore',?)").run(Date.now());
          verify(db);
        });
      } finally {
        db.exec('DETACH DATABASE prior');
      }
    } finally {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(temp + suffix, { force: true });
    }
  }
  return { list, save, restore };
}
