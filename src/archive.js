import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { protectToken, revealToken } from './secrets.js';

export function archiveCrypto(directory) {
  const KEY_FILE = path.join(directory, 'backup.key');

  // Читает существующий ключ. Файл есть, но не расшифровался — это ошибка, а не повод создать новый ключ:
  // иначе старые .sqlite.enc навсегда перестанут открываться.
  function loadKey() {
    let stored;
    try {
      stored = fs.readFileSync(KEY_FILE, 'utf8').trim();
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw new Error('Не удалось прочитать ключ бэкапов: ' + (e.message || e), { cause: e });
    }
    const h = revealToken(stored);
    if (!/^[0-9a-f]{64}$/i.test(h)) {
      throw new Error(
        'Не удалось расшифровать data/backup.key. Файл оставлен без изменений: новые бэкапы не создаются, старые ещё можно открыть с исходным ключом.'
      );
    }
    return Buffer.from(h, 'hex');
  }

  function getKey() {
    const existing = loadKey();
    if (existing) return existing;
    const key = randomBytes(32);
    try {
      fs.writeFileSync(KEY_FILE, protectToken(key.toString('hex')), { flag: 'wx' });
    } catch (e) {
      // Параллельный процесс успел создать ключ — читаем его, а не перезаписываем.
      if (e.code === 'EEXIST') {
        const raced = loadKey();
        if (raced) return raced;
      }
      throw new Error('Не удалось сохранить новый ключ бэкапов: ' + (e.message || e), { cause: e });
    }
    return key;
  }

  return encryptedBuffers(getKey, loadKey);
}

function encryptedBuffers(getKey, loadKey) {
  const MAGIC = Buffer.from('NFABK1');
  function encryptBackup(buffer) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
    const enc = Buffer.concat([cipher.update(buffer), cipher.final()]);
    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), enc]);
  }

  function decryptBackup(buffer) {
    if (!buffer || buffer.length < 6 + 12 + 16 || !buffer.subarray(0, 6).equals(MAGIC)) throw new Error('Не формат зашифрованного бэкапа');
    const iv = buffer.subarray(6, 18);
    const tag = buffer.subarray(18, 34);
    const enc = buffer.subarray(34);
    const key = loadKey();
    if (!key) throw new Error('Нет ключа бэкапов (data/backup.key) — расшифровать нельзя');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]);
  }

  return { encryptBackup, decryptBackup };
}

// Order fields have their own DPAPI-wrapped key in the SQLite snapshot. They
// remain readable independently of the external key used for backup files.
const orderPrefix = 'lv-order1:';
const privateColumns = new Map([
  ['nfa_orders', ['raw']],
  ['nfa_order_items', ['raw', 'login', 'password', 'account_key']],
]);
export function orderFields(db) {
  // A codec is scoped to one synchronous read, write or migration transaction.
  let keyBytes;
  const key = () => {
    if (keyBytes) return keyBytes;
    const stored = db.prepare("SELECT value FROM journal WHERE key='nfa-order-key'").get()?.value;
    if (!stored || !String(stored).startsWith('dpapi1:')) {
      throw Error('order_key_unavailable');
    }
    const raw = revealToken(stored);
    if (!/^[a-f0-9]{64}$/.test(raw)) throw Error('order_key_unavailable');
    keyBytes = Buffer.from(raw, 'hex');
    return keyBytes;
  };
  const cipher = encryptedBuffers(() => {
    if (!keyBytes && !db.prepare("SELECT 1 FROM journal WHERE key='nfa-order-key'").get()) {
      const wrapped = protectToken(randomBytes(32).toString('hex'));
      db.prepare("INSERT INTO journal VALUES('nfa-order-key',?)").run(wrapped);
    }
    return key();
  }, key);
  return {
    protect(value) {
      if (value == null || process.platform !== 'win32') return value;
      return orderPrefix + cipher.encryptBackup(Buffer.from(String(value))).toString('base64');
    },
    read(value) {
      if (!value?.startsWith(orderPrefix)) return value;
      return cipher.decryptBackup(Buffer.from(value.slice(orderPrefix.length), 'base64')).toString('utf8');
    },
  };
}
export function needsOrderProtection(db) {
  if (process.platform !== 'win32') return false;
  for (const [table, cols] of privateColumns) {
    const condition = cols.map((c) => `${c} IS NOT NULL AND ${c} NOT GLOB '${orderPrefix}*'`).join(' OR ');
    if (db.prepare('SELECT 1 FROM ' + table + ' WHERE ' + condition + ' LIMIT 1').get()) return true;
  }
  return false;
}
// Caller owns the transaction and the recovery snapshot.
export function protectExistingOrders(db) {
  if (process.platform !== 'win32') return;
  const fields = orderFields(db);
  for (const [table, cols] of privateColumns) {
    const update = db.prepare('UPDATE ' + table + ' SET ' + cols.map((c) => c + '=?').join(',') + ' WHERE id=?');
    const list = db.prepare('SELECT id,' + cols.join(',') + ' FROM ' + table + ' WHERE id>? ORDER BY id LIMIT 100');
    let last = 0;
    for (;;) {
      const rows = list.all(last);
      if (!rows.length) break;
      for (const row of rows) {
        last = row.id;
        const protectedValues = cols.map((c) => {
          const value = row[c];
          if (value == null) return null;
          if (value.startsWith(orderPrefix)) {
            fields.read(value);
            return value;
          }
          const sealed = fields.protect(value);
          if (fields.read(sealed) !== value) throw Error('order_protection_failed');
          return sealed;
        });
        if (cols.some((c, i) => row[c] !== protectedValues[i])) update.run(...protectedValues, last);
      }
    }
  }
}
