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
import { scanNfa, refreshNfaDetails, missingNfaDetails } from './nfa.js';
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
  let nfaScanning = false;
  let nfaError = null;
  const nfaIntervalMs = options.scan ? Math.max(1000, Number(options.nfaIntervalMs) || (Number(process.env.LUNVERRE_NFA_SCAN_INTERVAL_MIN) || 10) * 60000) : 0;
  const clients = new Set();
  function changed() {
    revision++;
    for (const c of clients) if (!c.write('id: ' + revision + '\ndata: ' + revision + '\n\n')) c.end();
  }
  async function exclusive(fn) {
    check(!busy && !nfaScanning, 'busy', 409);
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
    }
  }
  const nfaAbort = new AbortController();
  let nfaHubBusy = false;
  const nfaClient = nfaHub.nfaUserClient({ fetchImpl: options.nfaFetch, signal: nfaAbort.signal });
  async function nfaScanNow() {
    check(!nfaScanning, 'busy', 409);
    nfaScanning = true;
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
    } finally {
      nfaScanning = false;
      changed();
    }
  }
  const app = http.createServer(async (req, res) => {
    const send = (obj, code = 200) => {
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
      if (p === '/api/health') return send({ ok: true, ready: true, appVersion: '3.0.0', apiVersion: 3, instanceId: instance });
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
        if (p === '/api/me') return send({ ...overview(db), revision, busy, lastError });
        if (p === '/api/nfa') {
          if (q.view === 'accounts') return send(nfaHub.nfaAccountsView(db));
          if (q.view === 'orders') return send(nfaHub.nfaOrdersView(db));
          if (q.view === 'bonus') return send(nfaHub.nfaBonusView(db));
          let last = null;
          try {
            last = JSON.parse(db.prepare("SELECT value FROM journal WHERE key='nfa-scan'").get()?.value || 'null');
          } catch {
            last = null;
          }
          return send({
            scanning: nfaScanning,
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
          await exclusive(() => copies.restore(payload.name));
          return send({ ok: true });
        }
        if (p === '/api/nfa') {
          const action = payload.action;
          if (action === 'scan') {
            check(!busy, 'busy', 409);
            return send({ ok: true, ...(await nfaScanNow()) });
          }
          const withNfa = async (fn) => {
            check(!nfaHubBusy, 'busy', 409);
            nfaHubBusy = true;
            try {
              return await fn();
            } finally {
              nfaHubBusy = false;
              changed();
            }
          };
          let result;
          if (action === 'account-add') result = await withNfa(() => nfaHub.addNfaAccount(db, payload.token, nfaClient));
          else if (action === 'accounts-refresh') result = await withNfa(async () => ({ ok: true, ...(await nfaHub.refreshNfaAccounts(db, nfaClient)) }));
          else if (action === 'account-priority') result = nfaHub.updateNfaAccountPriority(db, payload.id, payload.priority);
          else if (action === 'account-remove') result = nfaHub.removeNfaAccount(db, payload.id);
          else if (action === 'account-token') result = await withNfa(() => nfaHub.replaceNfaAccountToken(db, payload.id, payload.token, nfaClient));
          else if (action === 'bonus') result = await withNfa(() => nfaHub.runNfaBonus(db, nfaClient));
          else if (action === 'orders-sync') result = await withNfa(() => nfaHub.syncNfaOrders(db, nfaClient));
          else if (action === 'orders-check') result = await withNfa(() => nfaHub.checkNfaOrders(db, nfaClient));
          else if (action === 'order-refresh') result = await withNfa(() => nfaHub.refreshNfaOrder(db, nfaClient, payload.id));
          else if (action === 'order-note') result = nfaHub.setNfaOrderNote(db, payload.id, payload.note);
          else if (action === 'order-refund') result = await withNfa(() => nfaHub.refundNfaOrder(db, nfaClient, payload.id));
          else if (action === 'order-candidates') result = await withNfa(() => nfaHub.replacementCandidates(db, nfaClient, payload.id, payload.search || ''));
          else if (action === 'order-replace')
            result = await withNfa(() => nfaHub.replaceNfaOrder(db, nfaClient, payload.id, payload.accountId, payload.note || ''));
          else if (action === 'buy-preview') result = await withNfa(() => nfaHub.previewNfaBuyers(db, nfaClient, payload.id));
          else if (action === 'buy') result = await withNfa(() => nfaHub.buyNfaAccount(db, nfaClient, payload.id, payload));
          else if (action === 'details')
            result = await withNfa(async () => ({
              ok: true,
              done: await refreshNfaDetails(db, { limit: Math.min(60, Number(payload.limit) || 20), fetchImpl: options.nfaFetch }),
            }));
          else check(false, 'missing', 404);
          changed();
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
  function auto() {
    try {
      if (
        !closing &&
        !busy &&
        !nfaScanning &&
        !preferences(db).prefs.paused &&
        preferences(db).prefs.autoBackup &&
        !copies.list().some((c) => c.name.startsWith('auto-') && Date.now() - c.ts < 86400000)
      )
        exclusive(() => copies.save('auto')).catch(() => {});
    } catch {
      lastError = 'archive_error';
    }
  }
  const timer = setInterval(auto, 3600000),
    first = setTimeout(auto, 20000);
  async function autoNfa() {
    try {
      if (closing || busy || nfaScanning || preferences(db).prefs.paused) return;
      await nfaScanNow();
    } catch {
      /* ошибка уже в nfaError */
    }
  }
  const nfaFirst = nfaIntervalMs ? setTimeout(autoNfa, 1500) : null;
  const nfaTimer = nfaIntervalMs ? setInterval(autoNfa, nfaIntervalMs) : null;
  let detailsBusy = false;
  async function autoDetails() {
    try {
      if (closing || busy || nfaScanning || detailsBusy || preferences(db).prefs.paused) return;
      detailsBusy = true;
      const done = await refreshNfaDetails(db, { limit: 12, fetchImpl: options.nfaFetch, signal: nfaAbort.signal });
      if (done) changed();
    } catch {
      /* детали догрузятся в следующий раз */
    } finally {
      detailsBusy = false;
    }
  }
  const detailsTimer = nfaIntervalMs ? setInterval(autoDetails, 10000) : null;
  let hubAutoBusy = false;
  async function autoHub(kind) {
    try {
      if (closing || busy || nfaScanning || nfaHubBusy || hubAutoBusy || preferences(db).prefs.paused) return;
      if (!db.prepare('SELECT 1 FROM nfa_accounts LIMIT 1').get()) return;
      hubAutoBusy = true;
      if (kind === 'bonus') await nfaHub.runNfaBonus(db, nfaClient);
      else await nfaHub.checkNfaOrders(db, nfaClient);
      changed();
    } catch {
      /* повторим через интервал */
    } finally {
      hubAutoBusy = false;
    }
  }
  const bonusTimer = nfaIntervalMs ? setInterval(() => autoHub('bonus'), 30 * 60000) : null;
  const hubOrdersTimer = nfaIntervalMs ? setInterval(() => autoHub('orders'), 30 * 60000) : null;
  nfaFirst?.unref?.();
  nfaTimer?.unref?.();
  detailsTimer?.unref?.();
  bonusTimer?.unref?.();
  hubOrdersTimer?.unref?.();
  const server = {
    origin,
    token,
    instance,
    close() {
      if (closingTask) return closingTask;
      closing = true;
      clearTimeout(first);
      clearInterval(timer);
      clearTimeout(stopAfter);
      if (nfaFirst) clearTimeout(nfaFirst);
      if (nfaTimer) clearInterval(nfaTimer);
      if (detailsTimer) clearInterval(detailsTimer);
      if (bonusTimer) clearInterval(bonusTimer);
      if (hubOrdersTimer) clearInterval(hubOrdersTimer);
      nfaAbort.abort();
      closingTask = (async () => {
        for (const c of clients) c.end();
        await new Promise((resolve) => {
          app.close(resolve);
          app.closeIdleConnections();
        });
        while (busy || nfaScanning) await new Promise((r) => setTimeout(r, 50));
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
      console.log('Lunverre 3.0 · ' + server.origin);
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
