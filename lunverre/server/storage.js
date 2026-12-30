import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { isProtectedToken, protectToken, revealToken } from '../../src/secrets.js';
import { archiveCrypto } from '../../src/archive.js';
import { check } from '../shared.js';

const windows = process.platform === 'win32';
const header = Buffer.from('SQLite format 3\0');
const require = createRequire(import.meta.url);

export function isPlain(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.alloc(header.length);
    return fs.readSync(fd, bytes) === bytes.length && bytes.equals(header);
  } finally {
    fs.closeSync(fd);
  }
}

function profileKey(dir, create) {
  const file = path.join(dir, 'lunverre.key');
  if (!fs.existsSync(file)) {
    check(create, 'profile_key');
    const wrapped = protectToken(randomBytes(32).toString('hex'));
    check(isProtectedToken(wrapped), 'profile_key');
    const part = file + '.' + randomUUID() + '.part';
    try {
      fs.writeFileSync(part, wrapped, { flag: 'wx', flush: true });
      // On NTFS, publish the flushed key atomically without replacing an existing key.
      try {
        fs.linkSync(part, file);
      } catch (e) {
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL'].includes(e.code)) throw e;
        fs.writeFileSync(file, wrapped, { flag: 'wx', flush: true });
      }
    } finally {
      fs.rmSync(part, { force: true });
    }
  }
  const stored = fs.readFileSync(file, 'utf8').trim();
  check(isProtectedToken(stored), 'profile_key');
  const hex = revealToken(stored);
  check(/^[0-9a-f]{64}$/.test(hex), 'profile_key');
  return Buffer.from(hex, 'hex');
}

// Keep the owner lock and read-only legacy sources independent of the encrypted driver.
export function profileDatabase(file) {
  if (!windows) return new DatabaseSync(file);
  const CipherDatabase = require('better-sqlite3-multiple-ciphers/win32-' + process.arch);
  const create = !fs.existsSync(file) || !fs.statSync(file).size;
  const db = new CipherDatabase(file);
  try {
    const key = profileKey(path.dirname(file), create);
    try {
      db.pragma("cipher='chacha20'");
      check(db.key(key) === 0, 'profile_key');
    } finally {
      key.fill(0);
    }
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON');
    db.prepare('SELECT count(*) FROM sqlite_schema').get();
    return db;
  } catch (e) {
    db.close();
    if (e.code === 'SQLITE_NOTADB') throw new Error('profile_key', { cause: e });
    throw e;
  }
}

export function memorySnapshot(bytes) {
  check(bytes.length >= 100 && bytes.subarray(0, header.length).equals(header), 'bad_archive');
  // sqlite3_deserialize cannot use WAL. Only change the private, complete snapshot.
  // https://www.sqlite.org/c3ref/deserialize.html
  if (bytes[18] === 2 && bytes[19] === 2) bytes[18] = bytes[19] = 1;
  const db = new DatabaseSync(':memory:');
  try {
    db.deserialize(bytes);
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export function saveSnapshot(dir, db, kind, verify) {
  const folder = path.join(dir, 'lunverre-copies');
  fs.mkdirSync(folder, { recursive: true });
  const crypto = archiveCrypto(folder);
  const name = kind + '-' + Date.now() + '-' + randomUUID() + '.sqlite.enc';
  const target = path.join(folder, name);
  const tmp = target + '.part';
  const raw = Buffer.from(db.serialize());
  const source = memorySnapshot(raw);
  try {
    verify(source);
  } finally {
    source.close();
  }
  const encrypted = crypto.encryptBackup(raw);
  try {
    fs.writeFileSync(tmp, encrypted, { flag: 'wx', flush: true });
    check(crypto.decryptBackup(fs.readFileSync(tmp)).equals(raw), 'archive_check');
    fs.renameSync(tmp, target);
    return name;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
