import fs from 'node:fs';
import { openProfile, transaction } from '../server/profile.js';
import { serve } from '../server/index.js';
import { performance } from 'node:perf_hooks';
import { cpus, totalmem } from 'node:os';
import assert from 'node:assert/strict';
fs.mkdirSync('build', { recursive: true });
const dir = fs.mkdtempSync('build/perf-');
const db = openProfile(dir);
const now = Date.now();
db.exec("UPDATE settings SET payload=json_set(payload,'$.period',30,'$.autoBackup',json('false'))");
transaction(db, () => {
  const insert = db.prepare('INSERT INTO entries(title,folded,price,ts,watched) VALUES(?,?,?,?,?)');
  const event = db.prepare("INSERT INTO events(kind,entity,ts) VALUES('created',?,?)");
  for (let i = 0; i < 100000; i++) {
    const title = 'Запись №' + i + (i >= 99952 ? ' Я'.repeat(83) : '');
    insert.run(title, title.toLowerCase(), (i * 13) % 10000, now - i, Number(i % 100 === 0));
    if (i % 10 === 0) event.run(i + 1, now - (i % 31) * 86400000 - ((i / 10) % 24) * 3600000);
  }
});
db.close();
const s = await serve(dir);
try {
  const results = { node: process.version, cpu: cpus()[0].model, ramGiB: Math.round(totalmem() / 2 ** 30), rows: 100000, events: 10000 };
  const raw = {};
  const headers = { 'X-Lunverre': s.token, 'Content-Type': 'application/json' };
  for (const route of [
    'me',
    'catalog?limit=48',
    'catalog?limit=48&page=2083',
    'matches?page=50&limit=48',
    'watchlist',
    'catalog?q=9999',
    'detail',
    'detail?day=' + new Date(now - 86400000).toISOString().slice(0, 10),
    'detail?zoneChanged=1',
  ]) {
    if (route === 'detail?zoneChanged=1') {
      const { version } = await (await fetch(s.origin + '/api/me', { headers })).json();
      const r = await fetch(s.origin + '/api/prefs', { method: 'POST', headers, body: JSON.stringify({ version, patch: { tz: 'America/New_York' } }) });
      assert.equal(r.status, 200);
      assert.equal((await (await fetch(s.origin + '/api/me', { headers })).json()).prefs.tz, 'America/New_York');
    }
    const times = [];
    let size;
    for (let i = 0; i <= 100; i++) {
      const start = performance.now();
      const r = await fetch(s.origin + '/api/' + route, { headers: { 'X-Lunverre': s.token } });
      if (!r.ok) throw Error(route);
      size = (await r.arrayBuffer()).byteLength;
      if (i) times.push(performance.now() - start);
    }
    raw[route] = times.map((v) => +v.toFixed(3));
    times.sort((a, b) => a - b);
    const entry = { median: +times[49].toFixed(2), p95: +times[94].toFixed(2), max: +times[99].toFixed(2), bytes: size };
    results[route] = entry;
    console.log(route, entry);
  }
  fs.writeFileSync('build/lunverre-bench.json', JSON.stringify(results, null, 2));
  fs.writeFileSync('build/lunverre-samples.json', JSON.stringify(raw));
  for (const name of ['catalog?limit=48', 'catalog?limit=48&page=2083']) assert.ok(results[name].bytes < 150 * 1024);
} finally {
  await s.close();
}
