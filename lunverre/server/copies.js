import { memorySnapshot, saveSnapshot } from './storage.js';
import path from 'node:path';
import fs from 'node:fs';
import { archiveCrypto, protectExistingOrders } from '../../src/archive.js';
import { verify, transaction, transfer, copySnapshot } from './profile.js';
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
    const name = saveSnapshot(dir, db, kind, verify);
    if (kind === 'auto')
      for (const entry of list()
        .filter((e) => e.name.startsWith('auto-'))
        .slice(14))
        fs.unlinkSync(path.join(folder, entry.name));
    return name;
  }
  // Invalidate editors that were open before the restore, even when IDs coincide.
  function invalidateEntries(previousMax) {
    db.prepare('UPDATE entries SET version=version+?').run(previousMax + 1);
  }
  const maxVersion = () => db.prepare('SELECT coalesce(max(version),0) AS v FROM entries').get().v;
  async function restore(name) {
    check(
      list().some((x) => x.name === name),
      'missing',
      404
    );
    const legacy = name.startsWith('nfa-hub-');
    const key = legacy ? archiveCrypto(dir) : crypto;
    const source = memorySnapshot(key.decryptBackup(fs.readFileSync(path.join(legacy ? older : folder, name))));
    try {
      if (!legacy) verify(source);
      await save('restore');
      transaction(db, () => {
        const previousMax = maxVersion();
        const version = db.prepare('SELECT version FROM settings').get().version;
        if (legacy) {
          for (const table of ['events', 'prices', 'entries', 'records', 'files']) db.exec('DELETE FROM main.' + table);
          db.exec("DELETE FROM main.journal WHERE key NOT IN ('nfa-order-key','nfa-orders-status','nfa-orders-sync')");
          const settings = transfer(db, source);
          db.prepare('UPDATE settings SET payload=?').run(JSON.stringify(settings));
        } else {
          copySnapshot(db, source);
          protectExistingOrders(db);
        }
        invalidateEntries(previousMax);
        db.prepare('UPDATE settings SET version=?').run(version + 1);
        db.prepare("INSERT INTO events(kind,ts) VALUES ('restore',?)").run(Date.now());
        verify(db);
      });
    } finally {
      source.close();
    }
  }
  return { list, save, restore };
}
