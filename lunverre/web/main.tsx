import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bar, Controls } from './Frame';
import { LoaderCircle } from 'lucide-react';
import { MIRROR, prepareGlass } from '../../web/src/components/liquid-glass/engine';
import { GlassStyles } from '../../web/src/components/liquid-glass';
import { sections } from '../shared';
import { Local, api, headers, names, icons } from './core';
import { Overview } from './Overview';
import { Catalog, Filters } from './Catalog';
import { Archive, Settings, System, Notifications } from './Personal';
import './theme.css';
import './workbench.css';
import { Palette } from './Palette';
import { Analytics } from './Analytics';
import { NfaAccounts, NfaBonus, NfaOrders } from './Nfa';

// The chrome is neutral and the view already fades as a whole. A separate mirror
// crossfade would synchronously read pixels back from the GPU on each scene change.
MIRROR.fade = 0;
const host = (window as any).chrome?.webview;
const current = () => new URLSearchParams(location.search).get('tab') || '';
function App() {
  const [glassReady, prepared] = useState(false);

  const lastEvent = useRef<number | null>(null);
  const [startup, setStartup] = useState<boolean | null>(null);
  const [data, set] = useState<any>(null),
    [tab, route] = useState(current),
    [offline, down] = useState(false),
    [busy, loading] = useState(false);
  const [menu, toggle] = useState(false),
    [palette, search] = useState(false);
  const [compare, setCompare] = useState<any[]>([]),
    [message, notify] = useState('');
  const lock = useRef(false),
    main = useRef<HTMLElement>(null),
    previous = useRef(0),
    start = useRef(false);
  const p = data?.prefs,
    lang = p?.lang === 'en' ? 1 : 0;
  const collapsed = !!p?.collapsed;
  useEffect(() => {
    if (!p?.glass || matchMedia('(prefers-reduced-transparency: reduce)').matches) return;
    let active = true;
    const prepare = () => {
      prepareGlass({ singleSurface: true }).then((ok) => {
        if (active) prepared(ok);
      });
    };
    const idle = window.requestIdleCallback?.(prepare, { timeout: 850 });
    const timer = idle === undefined ? setTimeout(prepare, 220) : undefined;
    return () => {
      active = false;
      clearTimeout(timer);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [p?.glass]);
  const t = (ru: string, en: string) => (lang ? en : ru),
    label = (s: string) => names[s]?.[lang] ?? s;
  const clock = React.useMemo(
    () => new Intl.DateTimeFormat(p?.lang ?? 'ru', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: p?.tz }),
    [p?.lang, p?.tz]
  );
  const when = (ts: number) => (ts ? clock.format(ts) : '—');
  function go(next: string, params = '', replace = false) {
    if (next !== tab && tab) {
      const old = new URLSearchParams(location.search);
      old.delete('new');
      old.delete('entry');
      sessionStorage.setItem('nav:' + tab, old.toString());
    }
    if (!params && next === tab) params = location.search;
    if (!params && next !== tab) params = sessionStorage.getItem('nav:' + next) || '';
    const u = new URLSearchParams(params);
    u.set('tab', next);
    if (next === tab && params && new URLSearchParams(location.search).get('page') !== u.get('page')) main.current?.scrollTo(0, 0);
    if (main.current && next !== tab) sessionStorage.setItem('pos:' + tab, String(main.current.scrollTop));
    if (!replace && (next !== tab || params)) history.pushState(null, '', '?' + u);
    else history.replaceState(null, '', '?' + u);
    route(next);
    toggle(false);
    search(false);
    rerender((v) => v + 1);
  }
  const [, rerender] = useState(0);
  async function refresh() {
    const ticket = ++previous.current;
    try {
      const b = await api('me');
      if (previous.current !== ticket) return;
      if (!start.current) {
        start.current = true;
        const first = current() || b.prefs.startPage;
        go(sections.includes(first) ? first : 'overview', location.search, true);
      }
      set(b);
      down(false);
      document.documentElement.lang = b.prefs.lang;
      host?.postMessage(b.prefs.closeBehavior);
      host?.postMessage(b.prefs.paused ? 'background:paused' : 'background:running');
      const latest = b.recent[0];
      if (
        !b.prefs.paused &&
        b.prefs.popups &&
        host &&
        latest &&
        lastEvent.current !== null &&
        latest.id > lastEvent.current &&
        !latest.seen &&
        Date.now() >= b.prefs.snoozeUntil
      ) {
        const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: b.prefs.tz }).format(Date.now()));
        if (!b.prefs.quietHours || (h >= 8 && h < 23)) host.postMessage('notice');
      }
      lastEvent.current = latest?.id ?? 0;
    } catch {
      if (ticket === previous.current) down(true);
    }
  }
  useEffect(() => {
    const cancel = new AbortController();
    let timer: any;
    async function events() {
      try {
        const r = await fetch('/api/events', { headers, signal: cancel.signal });
        if (!r.ok || !r.body) throw Error();
        const reader = r.body.getReader();
        while (!cancel.signal.aborted) {
          if ((await reader.read()).done) break;
          clearTimeout(timer);
          timer = setTimeout(refresh, 100);
        }
      } catch {}
      if (!cancel.signal.aborted) {
        down(true);
        timer = setTimeout(events, 2000);
      }
    }
    events();
    refresh();
    const protect = (e: BeforeUnloadEvent) => {
      if (document.querySelector('dialog[open] form,dialog[open] textarea,dialog[open] input[type=password],.editing') || lock.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', protect);
    const resume = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', resume);
    const minute = setInterval(() => {
      const now = Date.now(),
        prefs = recentPrefs.current;
      if (!prefs || document.hidden) return;
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: prefs.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
      if (day.format(now) !== recentDay.current) refresh();
    }, 60000);
    const receive = (e: MessageEvent) => {
      if (e.data === 'startup:on' || e.data === 'startup:off') setStartup(e.data === 'startup:on');
      if (e.data === 'external:error') notify(recentPrefs.current?.lang === 'en' ? 'Could not open the browser.' : 'Не удалось открыть браузер.');
      if (e.data === 'startup:error')
        notify(recentPrefs.current?.lang === 'en' ? 'Windows · Could not change startup' : 'Windows · Не удалось изменить автозапуск');
      if (e.data === 'notifications') latestGo.current('notifications');
      if (e.data === 'pause' || e.data === 'toggle-background') latestPause.current(e.data);
      if (e.data === 'settings') latestGo.current('settings');
    };
    host?.addEventListener('message', receive);
    host?.postMessage('startup:read');
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k') && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        search(true);
      }
      if (e.key === 'Escape') toggle(false);
    };
    const pop = () => {
      search(false);
      route(sections.includes(current()) ? current() : 'overview');
      rerender((v) => v + 1);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('beforeunload', protect);
      document.removeEventListener('visibilitychange', resume);
      clearInterval(minute);
      host?.removeEventListener('message', receive);
      clearTimeout(timer);
      cancel.abort();
      window.removeEventListener('keydown', key);
      window.removeEventListener('popstate', pop);
    };
  }, []);
  const recentPrefs = useRef(p),
    recentDay = useRef('');
  recentPrefs.current = p;
  recentDay.current = data?.history.at(-1)?.day ?? '';
  const latestGo = useRef(go),
    latestPause = useRef((_kind: string) => {});
  latestGo.current = go;
  latestPause.current = (kind) => {
    if (data) run('prefs', { version: data.version, patch: kind === 'toggle-background' ? { paused: !p.paused } : { snoozeUntil: Date.now() + 3600000 } });
  };
  const ready = !!data;
  const prevButton = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = main.current;
    if (!el) return;
    const top = +(sessionStorage.getItem('pos:' + tab) || 0);
    el.scrollTop = top;
    const active = document.querySelector<HTMLElement>('aside [aria-current=page]');
    const old = prevButton.current;
    if (active && old && active !== old && p?.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const a = active.getBoundingClientRect(),
        b = old.getBoundingClientRect();
      const lens = document.querySelector<HTMLElement>('.nav-lens');
      if (lens && a.width > 0) {
        const y = lens.getAnimations().length ? lens.getBoundingClientRect().top : b.top;
        lens.style.visibility = 'visible';
        lens.getAnimations().forEach((x) => x.cancel());
        lens.style.top = active.offsetTop + 'px';
        const tween = lens.animate(
          [
            { transform: 'translateY(' + (y - a.top) + 'px) scaleY(.88)', opacity: 0.43 },
            { transform: 'translateY(0) scaleY(1)', opacity: 1 },
          ],
          { duration: 245, easing: 'cubic-bezier(.22,.85,.25,1)' }
        );
        tween.onfinish = () => {
          lens.style.visibility = 'hidden';
        };
      }
    }
    prevButton.current = active;
    if (!top || el.scrollTop >= top - 1) return;
    const observer = new ResizeObserver(() => {
      el.scrollTop = top;
      if (el.scrollTop >= top - 1) stop();
    });
    const stop = () => observer.disconnect();
    observer.observe(el.querySelector('.content')!);
    const timer = setTimeout(stop, 2400);
    el.addEventListener('wheel', stop);
    el.addEventListener('pointerdown', stop);
    return () => {
      stop();
      clearTimeout(timer);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('pointerdown', stop);
    };
  }, [tab, ready]);
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => notify(''), 5000);
      return () => clearTimeout(id);
    }
  }, [message]);
  async function run(path: string, payload: any) {
    if (lock.current || offline) return false;
    lock.current = true;
    loading(true);
    try {
      await api(path, payload);
      await refresh();
      notify('');
      return true;
    } catch (e: any) {
      notify(
        e.message === 'duplicate_record'
          ? t('Этот номер уже есть в разделе. Выберите другой.', 'This reference already exists in this section. Choose another.')
          : e.message === 'too_large'
            ? t('Файл слишком большой', 'File too large')
            : e.message === 'invalid_image'
              ? t('Выберите PNG или JPEG', 'Select a PNG or JPEG')
              : e.message === 'busy'
                ? t('Дождитесь завершения операции', 'Wait until the current operation finishes')
                : e.message === 'conflict'
                  ? t('Данные изменились в другом окне. Проверьте изменения.', 'Changed in another window. Review before retrying.')
                  : t('Не удалось сохранить. Проверьте данные и повторите.', 'Could not save. Check the data and retry.')
      );
      await refresh();
      return false;
    } finally {
      lock.current = false;
      loading(false);
    }
  }
  if (!data)
    return (
      <div className="empty">
        <img width={64} src="/mark.svg" />
        <h1>Lunverre</h1>
        {offline ? <button onClick={refresh}>Повторить подключение</button> : <LoaderCircle />}
      </div>
    );
  const save = (patch: any) => run('prefs', { version: data.version, patch });
  const openSearch = () => {
    search(true);
  };
  const nav = (s: string) => {
    const Icon = icons[sections.indexOf(s)];
    return (
      <button key={s} title={label(s)} aria-label={label(s)} aria-current={tab === s ? 'page' : undefined} onClick={() => go(s)}>
        <Icon />
        <span>{label(s)}</span>
        {s === 'watchlist' && !!data.watched && <small>{data.watched}</small>}
      </button>
    );
  };
  return (
    <Local.Provider
      value={{
        data,
        glassReady: glassReady && p.glass,
        p,
        save,
        t,
        label,
        when,
        go,
        run,
        refresh,
        notify,
        openSearch,
        compare,
        setCompare,
        busy,
        message,
        startup,
        changeStartup: (enabled: boolean) => host?.postMessage(enabled ? 'startup:on' : 'startup:off'),
      }}
    >
      <GlassStyles />
      <div
        className={
          'shell ' +
          (host ? 'native ' : '') +
          (collapsed ? 'collapsed ' : '') +
          p.density +
          (p.motion ? '' : ' still') +
          (p.glass ? '' : ' solid') +
          (menu ? ' open' : '')
        }
      >
        {menu && <button className="scrim" onClick={() => toggle(false)} aria-label="Close" />}
        <aside>
          <div className="nav-lens" aria-hidden="true" />
          <div className="brand">
            <Controls />
            <img src="/mark.svg" width="36" height="36" />
            <b>Lunverre</b>
          </div>
          <nav>
            {nav('overview')}
            <small>{t('Библиотека', 'Library')}</small>
            {sections.slice(1, 6).map(nav)}
            <small>{t('Личное', 'Personal')}</small>
            {sections.slice(6, 9).map(nav)}
          </nav>
          <footer>
            {nav('settings')}
            {nav('admin')}
            <div>
              <i className="dot fresh" />
              <span>{t('Локально', 'Local')} · 3.2.0</span>
            </div>
          </footer>
        </aside>
        <main ref={main}>
          <Bar tab={tab} toggle={toggle} collapsed={collapsed} setCollapsed={(v: boolean) => save({ collapsed: v })} />
          <div className="content" key={tab} data-page={tab}>
            {offline && <div role="alert">{t('Нет соединения с локальным сервером. Восстанавливаем…', 'Reconnecting to local server…')}</div>}
            {tab !== 'overview' && <h1>{label(tab)}</h1>}
            {tab === 'overview' ? (
              <Overview />
            ) : tab === 'analytics' ? (
              <Analytics />
            ) : tab === 'settings' ? (
              <Settings />
            ) : tab === 'admin' ? (
              <System />
            ) : tab === 'notifications' ? (
              <Notifications />
            ) : tab === 'filters' ? (
              <Filters />
            ) : ['catalog', 'matches', 'watchlist'].includes(tab) ? (
              <Catalog key={tab + ':' + (current() === tab ? new URLSearchParams(location.search).get('new') || '' : '')} section={tab} />
            ) : tab === 'accounts' ? (
              <NfaAccounts />
            ) : tab === 'bonus' ? (
              <NfaBonus />
            ) : tab === 'orders' ? (
              <NfaOrders />
            ) : (
              <Archive key={tab} section={tab} />
            )}
          </div>
        </main>
        {palette && <Palette close={() => search(false)} />}
        {message && (
          <div role="alert" className="toast">
            {message}
          </div>
        )}
        {busy && (
          <div className="progress" role="status">
            {t('Сохранение…', 'Saving…')}
          </div>
        )}
      </div>
    </Local.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
