import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { records, detail, addRecord, orderEdit, previewImport, applyImport, maintenance } from './library.js';
import { openProfile, resolveProfile, reserve, verify, transaction } from './profile.js';
import { archives } from './copies.js';
import { check } from '../shared.js';
import { overview, page, mutate, preferences } from './data.js';
import { clearSecrets } from '../../src/secrets.js';
import { needsOrderProtection, protectExistingOrders } from '../../src/archive.js';
import { scanNfa, refreshNfaDetails, missingNfaDetails, rateStatus } from './nfa.js';
import * as nfaHub from './nfa-account.js';

const web = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
async function body(req) {
  check(req.headers['content-type'] === 'application/json', 'content_type', 415);
  let size = 0;
  const bufs = [];
  for await (const b of req) {
    size += b.length;
    check(size <= (['/api/order', '/api/import', '/api/preview'].includes(req.url) ? 7 : 1) * 1024 * 1024, 'too_large', 413);
    bufs.push(b);
  }
  let v;
  try {
    v = JSON.parse(Buffer.concat(bufs).toString());
  } catch {
    check(false);
  }
  check(v && typeof v === 'object' && !Array.isArray(v));
  return v;
}
export async function serve(dir, port = 0, options = {}) {
  const release = reserve(dir),
    token = randomUUID(),
    instance = randomUUID();
  let db, copies;
  try {
    db = openProfile(dir, { stage: options.stage });
    copies = archives(dir, db);
    if (needsOrderProtection(db)) {
      await copies.save('restore');
      transaction(db, () => protectExistingOrders(db));
    }
  } catch (e) {
    db?.close();
    release();
    throw e;
  }
  let stopAfter,
    closing = false,
    closingTask,
    busy = false,
    revision = 1,
    origin,
    lastError = null;
  let activeNfa = null;
  const failedJobs = new Set();
  const queued = new Set();
  let nfaError = null;
  const configuredMinutes = Number(process.env.LUNVERRE_NFA_SCAN_INTERVAL_MIN);
  const interval = Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? configuredMinutes : 10;
  const nfaIntervalMs = options.scan ? Math.min(2147483647, Math.max(1000, Number(options.nfaIntervalMs) || interval * 60000)) : 0;
  const clients = new Set();
  function changed() {
    revision++;
    for (const c of clients) if (!c.write('id: ' + revision + '\ndata: ' + revision + '\n\n')) c.end();
  }
  async function exclusive(fn) {
    check(!busy && !activeNfa, 'busy', 409);
    busy = true;
    try {
      const x = await fn();
      lastError = null;
      changed();
      return x;
    } catch (e) {
      lastError = 'archive_error';
      throw e;
    } finally {
      busy = false;
      drain();
    }
  }
  const nfaAbort = new AbortController();
  async function withNfa(kind, fn) {
    check(!busy && !activeNfa, 'busy', 409);
    activeNfa = kind;
    if (kind === 'scan') changed();
    let result;
    try {
      result = await fn();
      const job = kind === 'orders-check' || kind === 'orders-sync' ? 'orders' : kind;
      if (result?.error === 'sync_partial' || result?.error === 'sync_failed') failedJobs.add(job);
      else if (result?.ok !== false) failedJobs.delete(job);
      return result;
    } finally {
      activeNfa = null;
      if (kind !== 'details' || result?.done) changed();
      drain();
    }
  }
  const nfaClient = nfaHub.nfaUserClient({ fetchImpl: options.nfaFetch, signal: nfaAbort.signal });
  async function nfaScanNow() {
    try {
      const beforeIds = new Set(
        db
          .prepare('SELECT id FROM entries')
          .all()
          .map((r) => r.id)
      );
      const result = await scanNfa(db, { fetchImpl: options.nfaFetch, signal: nfaAbort.signal, log: options.nfaLog || (() => {}) });
      try {
        nfaHub.savedSearchAlerts(db, beforeIds);
      } catch {
        /* поиск мог измениться */
      }
      nfaError = null;
      return result;
    } catch (e) {
      nfaError = e?.message || 'scan_failed';
      throw e;
    }
  }
  const app = http.createServer(async (req, res) => {
    const send = (obj, code = 200) => {
      if (closing) res.shouldKeepAlive = false;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'"
    );
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      check(!closing, 'stopping', 503);
      check(req.headers.host === origin.slice(7) && (!req.headers.origin || req.headers.origin === origin), 'denied', 403);
      const u = new URL(req.url, origin),
        p = u.pathname,
        q = Object.fromEntries(u.searchParams);
      if (!p.startsWith('/api/')) {
        const name = p === '/' ? 'index.html' : p.slice(1);
        const mime = types[path.extname(name)];
        check(req.method === 'GET' && mime && /^(index\.html|mark\.svg|assets\/[\w.-]+)$/.test(name) && fs.existsSync(path.join(web, name)), 'missing', 404);
        res.setHeader('Content-Type', mime);
        return fs
          .createReadStream(path.join(web, name))
          .on('error', () => res.destroy())
          .pipe(res);
      }
      if (p === '/api/health') return send({ ok: true, ready: true, appVersion: '3.3.0', apiVersion: 3, instanceId: instance });
      check(req.headers['x-lunverre'] === token, 'denied', 403);
      if (req.method === 'GET') {
        if (p === '/api/events') {
          check(clients.size < 16, 'busy', 429);
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          clearTimeout(stopAfter);
          clients.add(res);
          res.on('close', () => {
            clients.delete(res);
            if (options.stopWhenIdle && !closing && !clients.size) {
              clearTimeout(stopAfter);
              stopAfter = setTimeout(() => {
                if (!closing && !clients.size) server.close().then(options.stopWhenIdle);
              }, options.delay ?? 8000);
            }
          });
          res.write('data: ' + revision + '\n\n');
          return;
        }
        if (p === '/api/me') return send({ ...overview(db), revision, busy, lastError: lastError ?? (failedJobs.size ? 'sync_error' : null) });
        if (p === '/api/nfa') {
          if (q.view === 'accounts') return send(nfaHub.nfaAccountsView(db));
          if (q.view === 'orders') {
            if (q.item === undefined) return send({ ...nfaHub.nfaOrdersView(db, null), revision });
            check(q.revision === String(revision), 'snapshot_changed', 409);
            const id = Number(q.item);
            check(Number.isSafeInteger(id) && id > 0);
            const row = nfaHub.nfaOrdersView(db, id).items.find((item) => item.id === id);
            check(row, 'missing', 404);
            return send(row);
          }
          if (q.view === 'bonus') return send({ ...nfaHub.nfaBonusView(db), automatic: Boolean(nfaIntervalMs) && !preferences(db).prefs.paused });
          let last = null;
          try {
            last = JSON.parse(db.prepare("SELECT value FROM journal WHERE key='nfa-scan'").get()?.value || 'null');
          } catch {
            last = null;
          }
          const rates = rateStatus(db);
          return send({
            scanning: activeNfa === 'scan',
            rateUpdatedAt: rates.fetchedAt,
            rateStale: rates.stale,
            error: nfaError,
            count: db.prepare("SELECT count(*) n FROM journal WHERE key LIKE 'nfa:%'").get().n,
            intervalMinutes: nfaIntervalMs ? Math.round(nfaIntervalMs / 60000) : 0,
            last,
            detailsMissing: missingNfaDetails(db, 100000).length,
          });
        }
        if (p === '/api/copies') return send(copies.list());
        if (p === '/api/settings')
          return send({
            formatVersion: 1,
            exportedAt: new Date().toISOString(),
            ...preferences(db),
            observations: db.prepare('SELECT id,title,target,note FROM entries WHERE watched=1').all(),
          });
        if (p === '/api/entry') {
          const row = db.prepare('SELECT * FROM entries WHERE id=?').get(Number(q.id));
          check(row, 'missing', 404);
          return send(row);
        }
        if (p === '/api/detail') return send(detail(db, q));
        if (p === '/api/stats') {
          const bytes = db.prepare('SELECT page_size*page_count bytes FROM pragma_page_size,pragma_page_count').get().bytes;
          return send({
            bytes,
            encrypted: process.platform === 'win32',
            cleanup: maintenance(db),
            fileBytes: db.prepare('SELECT coalesce(sum(length(bytes)),0) n FROM files').get().n,
            free: fs.statfsSync(dir).bavail * fs.statfsSync(dir).bsize,
          });
        }
        if (['/api/catalog', '/api/matches', '/api/watchlist', '/api/preview'].includes(p)) {
          check(!q.revision || Number(q.revision) === revision, 'snapshot_changed', 409);
          return send({ ...page(db, q, p.slice(5)), revision });
        }
        if (p === '/api/history') return send(db.prepare('SELECT ts,price FROM prices WHERE id=? ORDER BY ts DESC LIMIT 240').all(Number(q.id)));
        if (p === '/api/notifications') {
          const after = Number(q.after || 0),
            before = Number(q.before || Number.MAX_SAFE_INTEGER),
            limit = Math.min(120, Number(q.limit || 30));
          check(Number.isSafeInteger(limit) && limit > 0 && Number.isSafeInteger(after) && Number.isSafeInteger(before));
          const rows = db
            .prepare(
              'SELECT events.*,(SELECT title FROM entries WHERE id=events.entity) title FROM events WHERE id>? AND id<? ' +
                (q.unread === '1' ? ' AND seen IS NULL ' : '') +
                ' ORDER BY id ' +
                (q.after !== undefined ? 'ASC' : 'DESC') +
                ' LIMIT ?'
            )
            .all(after, before, limit + 1);
          const items = rows.slice(0, limit);
          return send({ items, hasMore: rows.length > limit, nextCursor: items.at(-1)?.id ?? after });
        }
        if (p === '/api/records') {
          check(!q.revision || Number(q.revision) === revision, 'snapshot_changed', 409);
          return send({ ...records(db, q), revision });
        }
        if (p === '/api/file') {
          const f = db.prepare('SELECT bytes FROM files WHERE id=?').get(Number(q.id));
          check(f, 'missing', 404);
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(f.bytes);
        }
      } else if (req.method === 'POST') {
        check(!busy, 'busy', 409);
        const payload = await body(req);
        check(!closing, 'stopping', 503);
        check(!busy, 'busy', 409);
        if (p === '/api/verify') {
          verify(db);
          return send({ ok: true });
        }
        if (p === '/api/preview') {
          const { added, present, prefs, legacy } = previewImport(db, payload);
          return send({ added: added.length, present: present.length, presets: prefs.presets.length, legacy, version: preferences(db).version, revision });
        }
        if (p === '/api/import' || p === '/api/cleanup') {
          check(payload.revision === revision, 'conflict', 409);
          if (p === '/api/import') previewImport(db, payload.content);
          return send(
            await exclusive(async () => {
              await copies.save('restore');
              return p === '/api/import' ? applyImport(db, payload) : transaction(db, () => maintenance(db, true));
            })
          );
        }
        if (p === '/api/backup') return send({ name: await exclusive(() => copies.save()) });
        if (p === '/api/restore') {
          await exclusive(async () => {
            await copies.restore(payload.name);
            failedJobs.clear();
            nfaError = null;
          });
          return send({ ok: true });
        }
        if (p === '/api/nfa') {
          const action = payload.action;
          check(!activeNfa, 'busy', 409);
          if (action === 'scan') return send({ ok: true, ...(await withNfa('scan', nfaScanNow)) });
          const runNfa = (fn) => withNfa(action, fn);
          let result;
          if (action === 'account-add') result = await runNfa(() => nfaHub.addNfaAccount(db, payload.token, nfaClient));
          else if (action === 'accounts-refresh') result = await runNfa(() => nfaHub.refreshNfaAccounts(db, nfaClient));
          else if (action === 'account-priority') result = await runNfa(() => nfaHub.updateNfaAccountPriority(db, payload.id, payload.priority));
          else if (action === 'account-remove') result = await runNfa(() => nfaHub.removeNfaAccount(db, payload.id));
          else if (action === 'account-token') result = await runNfa(() => nfaHub.replaceNfaAccountToken(db, payload.id, payload.token, nfaClient));
          else if (action === 'bonus') result = await runNfa(() => nfaHub.runNfaBonus(db, nfaClient));
          else if (action === 'orders-sync') result = await runNfa(() => nfaHub.syncNfaOrders(db, nfaClient));
          else if (action === 'orders-check') result = await runNfa(() => nfaHub.checkNfaOrders(db, nfaClient));
          else if (action === 'order-refresh') result = await runNfa(() => nfaHub.refreshNfaOrder(db, nfaClient, payload.id));
          else if (action === 'order-note') result = await runNfa(() => nfaHub.setNfaOrderNote(db, payload.id, payload.note));
          else if (action === 'order-refund') result = await runNfa(() => nfaHub.refundNfaOrder(db, nfaClient, payload.id));
          else if (action === 'order-candidates') result = await runNfa(() => nfaHub.replacementCandidates(db, nfaClient, payload.id, payload.search || ''));
          else if (action === 'order-replace')
            result = await runNfa(() => nfaHub.replaceNfaOrder(db, nfaClient, payload.id, payload.accountId, payload.note || ''));
          else if (action === 'buy-preview') result = await runNfa(() => nfaHub.previewNfaBuyers(db, nfaClient, payload.id));
          else if (action === 'buy') result = await runNfa(() => nfaHub.buyNfaAccount(db, nfaClient, payload.id, payload));
          else if (action === 'details')
            result = await runNfa(async () => ({
              ok: true,
              done: await refreshNfaDetails(db, { limit: Math.min(60, Number(payload.limit) || 20), fetchImpl: options.nfaFetch, signal: nfaAbort.signal }),
            }));
          else check(false, 'missing', 404);
          return send(result ?? { ok: true });
        }
        const result = p === '/api/record' ? addRecord(db, payload) : p === '/api/order' ? orderEdit(db, payload) : mutate(db, p.slice(5), payload);
        changed();
        return send(result);
      }
      check(false, 'missing', 404);
    } catch (e) {
      if (!res.headersSent) send({ error: e.status ? e.code : 'operation_failed' }, e.status || 500);
    }
  });
  try {
    await new Promise((resolve, reject) => app.once('error', reject).listen(port, '127.0.0.1', resolve));
  } catch (e) {
    db.close();
    release();
    throw e;
  }
  origin = 'http://127.0.0.1:' + app.address().port;
  // Timers only mark a job due. A Set bounds the backlog to one request per job.
  let draining = false;
  async function drain() {
    if (draining || closing || busy || activeNfa || !queued.size) return;
    draining = true;
    try {
      while (!closing && !busy && !activeNfa && queued.size) {
        const kind = queued.values().next().value;
        queued.delete(kind);
        try {
          const prefs = preferences(db).prefs;
          if (prefs.paused) continue;
          if (kind === 'backup') {
            if (prefs.autoBackup && !copies.list().some((c) => c.name.startsWith('auto-') && Date.now() - c.ts < 86400000))
              await exclusive(() => copies.save('auto'));
          } else if (kind === 'scan') await withNfa(kind, nfaScanNow);
          else if (kind === 'details')
            await withNfa(kind, async () => ({ done: await refreshNfaDetails(db, { limit: 12, fetchImpl: options.nfaFetch, signal: nfaAbort.signal }) }));
          else if (db.prepare('SELECT 1 FROM nfa_accounts WHERE token_invalid=0 LIMIT 1').get()) {
            await withNfa(kind, () => (kind === 'bonus' ? nfaHub.runNfaBonus(db, nfaClient) : nfaHub.checkNfaOrders(db, nfaClient)));
          }
        } catch {
          if (!closing) {
            if (kind === 'backup') lastError = 'archive_error';
            else failedJobs.add(kind);
            changed();
          }
        }
      }
    } finally {
      draining = false;
    }
  }
  const enqueue = (...kinds) => {
    for (const kind of kinds) if (kind !== activeNfa) queued.add(kind);
    drain();
  };
  const timers = [setInterval(() => enqueue('backup'), 3600000), setTimeout(() => enqueue('backup'), 20000)];
  if (nfaIntervalMs)
    timers.push(
      setTimeout(() => enqueue('scan'), 1500),
      setInterval(() => enqueue('scan'), nfaIntervalMs),
      setInterval(() => enqueue('details'), 10000),
      setInterval(() => enqueue('bonus', 'orders'), options.hubIntervalMs ?? 30 * 60000)
    );
  for (const timer of timers) timer.unref();
  const server = {
    origin,
    token,
    instance,
    close() {
      if (closingTask) return closingTask;
      closing = true;
      for (const timer of timers) clearTimeout(timer);
      clearTimeout(stopAfter);
      queued.clear();
      nfaAbort.abort();
      closingTask = (async () => {
        for (const c of clients) c.end();
        await new Promise((resolve) => {
          app.close(resolve);
          app.closeIdleConnections();
        });
        while (busy || activeNfa || draining) await new Promise((r) => setTimeout(r, 50));
        try {
          db.close();
        } finally {
          release();
          clearSecrets();
        }
      })();
      return closingTask;
    },
  };
  return server;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const desktop = process.argv.includes('--desktop');
  try {
    const cfg = resolveProfile();
    const server = await serve(cfg.dir, cfg.port, {
      delay: cfg.delay,
      stopWhenIdle:
        !desktop && cfg.autoStop
          ? () => {
              process.exitCode = 0;
            }
          : null,
      stage: desktop ? (phase) => console.log('stage ' + phase) : undefined,
      scan: process.env.LUNVERRE_NFA_SCAN !== '0',
    });
    if (desktop) {
      console.log(server.origin + '#' + server.token + ' ' + server.instance);
      process.stdin.once('end', () => server.close());
      process.stdin.resume();
    } else {
      console.log('Lunverre 3.2 · ' + server.origin);
      if (process.platform === 'win32') {
        const { spawn } = await import('node:child_process');
        spawn('explorer.exe', [server.origin + '#' + server.token], { windowsHide: true });
      }
    }
    process.once('SIGINT', () => server.close());
  } catch (e) {
    const reason =
      [
        'disk_full',
        'incomplete_profile',
        'unknown_schema',
        'empty_profile',
        'legacy_schema',
        'ambiguous_profile',
        'profile_in_use',
        'profile_key',
        'source_changed',
        'invalid_port',
        'bad_archive',
        'EADDRINUSE',
        'EACCES',
        'ENOSPC',
      ].find((x) => x === e.code || x === e.message) || 'open_failed';
    console.log('error ' + reason);
    process.exitCode = 1;
  }
}
