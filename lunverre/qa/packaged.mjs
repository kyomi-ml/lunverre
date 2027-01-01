import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { profileDatabase, isPlain } from '../server/storage.js';
import { createHash, randomUUID } from 'node:crypto';
import { previous } from './fixture.mjs';

assert.equal(process.platform, 'win32');
const exe = path.resolve('dist/Lunverre-3.3.0-Portable.exe');
const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const id = randomUUID().replaceAll('-', '');
const folder = path.join(os.tmpdir(), 'Lunverre-QA-' + id);
fs.mkdirSync(folder);
const data = path.join(folder, 'data');
fs.mkdirSync(data);
const old = previous(data);
const before = digest(old);
const active = path.join(data, 'lunverre.sqlite');
const open = () => {
  const processInfo = spawnSync(exe, ['--verify', '--probe'], { windowsHide: true, timeout: 60000, env: { ...process.env, LUNVERRE_QA_ID: id } });
  assert.equal(processInfo.status, 0);
  assert.equal(digest(old), before);
  assert.equal(isPlain(active), false);
  const db = profileDatabase(active);
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(db.prepare('SELECT note FROM entries WHERE id=11').get().note, 'заметка');
    assert.equal(db.prepare("SELECT hex(bytes) AS value FROM files WHERE ref='r1'").get().value, '012345');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entries').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files').get().n, 1);
  } finally {
    db.close();
  }
};
open();
const app = path.join(folder, 'app');
const versions = fs.readdirSync(app);
assert.equal(versions.length, 1);
assert.match(versions[0], /^3\.2\.0-[A-F0-9]{20}$/);
const base = path.join(app, versions[0]);
const page = path.join(base, 'lunverre', 'dist', 'index.html');
for (const asset of fs.readdirSync('lunverre/dist/assets')) {
  assert.equal(digest(path.join(base, 'lunverre/dist/assets', asset)), digest(path.join('lunverre/dist/assets', asset)));
}
assert.equal(digest(path.join(base, 'build.json')), digest('build/lunverre-input.json'));
const hash = digest(page);
const db = profileDatabase(active);
db.exec("UPDATE entries SET title='Правка 3.0' WHERE id=11");
db.close();
// Damage only this test run's private, freshly extracted HTML.
assert.ok(fs.realpathSync(page).startsWith(fs.realpathSync(folder) + path.sep));
fs.writeFileSync(page, '');
open();
assert.equal(digest(page), hash);
assert.ok(fs.readdirSync(app).some((v) => v.endsWith('.previous')));
const again = profileDatabase(active);
try {
  assert.equal(again.prepare('SELECT title FROM entries WHERE id=11').get().title, 'Правка 3.0');
} finally {
  again.close();
}
const times = fs
  .readFileSync(path.join(folder, 'metrics.txt'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((x) => Number(x.split(' ')[1]));
assert.equal(times.length, 2);
assert.ok(times.every((x) => Number.isFinite(x) && x > 0));
fs.mkdirSync('build/validation', { recursive: true });
const result = {
  sha256: digest(exe),
  migrationMs: times[0],
  repairMs: times[1],
  sourceUnchanged: true,
  attachmentVerified: true,
  retainedEdit: true,
  matchedUiBundle: true,
  encryptedDatabase: true,
};
fs.writeFileSync('build/validation/migration.json', JSON.stringify(result, null, 2));
console.log(result);
