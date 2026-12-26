import { Wave } from './Frame';
import { useState, useMemo, useLayoutEffect, useRef } from 'react';
import {
  ArrowUpRight,
  ArrowDown,
  ArrowUp,
  GripVertical,
  Plus,
  Clock3,
  Bookmark,
  Layers3,
  Bell,
  Star,
  Settings2,
  Eye,
  EyeOff,
  ShieldCheck,
  DatabaseBackup,
  Search,
} from 'lucide-react';
import { GlassLayer } from '../../web/src/components/liquid-glass';
import { defaults, sections } from '../shared';
import { useApp, EventList, Segment, icons } from './core';

export function Graph({ select, day }: any) {
  const { data, p, t, save, label, go } = useApp(),
    days = data.history;
  const [hover, inspect] = useState<any>(null);
  const total = days.reduce((a: number, d: any) => a + (d.count || 0), 0),
    max = Math.max(1, ...days.map((d: any) => d.count || 0));
  const formatter = useMemo(() => new Intl.DateTimeFormat(p.lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }), [p.lang]);
  const fmt = (day: string) => formatter.format(Date.parse(day + 'T12:00Z'));
  return (
    <>
      <div className="row">
        <h2>{label('activity')}</h2>
        <Segment
          title={t('Период', 'Period')}
          value={String(p.period)}
          choose={(s: string) => {
            inspect(null);
            select?.('');
            save({ period: +s });
          }}
          options={[7, 30].map((i) => [String(i), i + t(' дн.', ' d')])}
        />
      </div>
      {!total && !data.total ? (
        <div className="zero">
          <span className="stamp">
            <Layers3 />
          </span>
          <b>{t('Библиотека пока пуста', 'Your library is empty')}</b>
          <p>{t('Добавьте первую запись, чтобы увидеть статистику по дням.', 'Add your first entry to see daily activity.')}</p>
          <button onClick={() => go('catalog', 'new=1')}>
            <Plus />
            {t('Создать запись', 'Create entry')}
          </button>
        </div>
      ) : (
        <>
          <div className="row">
            <strong className="measure">
              {total} <small>{t('новых записей', 'new entries')}</small>
            </strong>
            <small>{hover ? fmt(hover.day) + ' · ' + (hover.count ?? t('нет данных', 'no data')) : fmt(days[0].day) + ' — ' + fmt(days.at(-1).day)}</small>
          </div>
          <div className="chart" key={p.period} onMouseLeave={() => inspect(null)}>
            {days.map((d: any, i: number) => (
              <button
                key={d.day}
                aria-pressed={day === d.day}
                onClick={() => (select ? select(d.day) : go('analytics', 'day=' + d.day))}
                onMouseEnter={() => inspect(d)}
                onFocus={() => inspect(d)}
                onBlur={() => inspect(null)}
                aria-label={fmt(d.day) + ' · ' + (d.count ?? t('нет данных', 'no data'))}
              >
                <b style={{ height: d.count === null ? '0%' : Math.max(3, (95 * d.count) / max) + '%' }} />
                <small>{days.length < 10 || i % 5 === 0 ? d.day.slice(8) : ''}</small>
              </button>
            ))}
          </div>
          <small>
            {t('Пробелы — дни без наблюдений', 'Gaps indicate days without observations')} · {p.tz}
          </small>
        </>
      )}
    </>
  );
}
export function Overview() {
  const { t, p, label, data, go, save, openSearch, glassReady } = useApp();
  const [draft, setDraft] = useState<any[] | null>(null);
  const [shortcuts, customize] = useState<string[]>(p.shortcuts);
  const box = useRef<HTMLDivElement>(null),
    positions = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    if (!draft || !p.motion || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const changes = Array.from(box.current?.children ?? []).map((el) => [el, positions.current.get(el.className), el.getBoundingClientRect()] as const);
    for (const [el, b, a] of changes)
      if (b) {
        el.getAnimations().forEach((x) => x.cancel());
        el.animate([{ transform: 'translate(' + (b.left - a.left) + 'px,' + (b.top - a.top) + 'px)' }, { transform: 'none' }], {
          duration: 245,
          easing: 'cubic-bezier(.2,.8,.25,1)',
        });
      }
    positions.current.clear();
  }, [draft]);
  const [drag, setDrag] = useState(-1);
  function move(a: number, b: number) {
    if (!draft || a < 0 || b < 0 || b >= draft.length) return;
    for (const el of Array.from(box.current?.children ?? [])) positions.current.set(el.className, el.getBoundingClientRect());
    const next = [...draft];
    next.splice(b, 0, ...next.splice(a, 1));
    setDraft(next);
  }
  const layout = draft || p.layout;
  const quick = (s: string) => (s === 'search' ? t('Найти', 'Find') : s === 'new' ? t('Запись', 'Entry') : label(s));
  const cards: any = {
    summary: (
      <div className="stats">
        {[
          [Layers3, 'catalog', data.total, ''],
          [Bookmark, 'watchlist', data.watched, ''],
          [Star, 'catalog', data.favorites, 'favorite'],
          [Bell, 'notifications', data.unread, ''],
        ].map(([I, key, value, filter]: any) => (
          <button key={key + filter} onClick={() => go(key, filter ? 'mark=favorite' : key === 'notifications' ? 'unread=1' : 'page=1')}>
            <div>
              <I />
              {filter ? t('Избранное', 'Favorites') : key === 'notifications' ? t('Не прочитано', 'Unread') : label(key)}
            </div>
            <strong>{value.toLocaleString(p.lang)}</strong>
            <ArrowUpRight />
          </button>
        ))}
      </div>
    ),
    activity: <Graph />,
    alerts: (
      <>
        <div className="row">
          <h2>{label('alerts')}</h2>
          <button onClick={() => go('notifications')}>
            {t('Все', 'All')} <ArrowUpRight />
          </button>
        </div>
        <EventList compact items={data.recent} />
      </>
    ),
    actions: (
      <>
        <h2>{label('actions')}</h2>
        <div className="wrap">
          {p.shortcuts.map((s: string) => {
            const I = s === 'search' ? Search : s === 'new' ? Plus : icons[sections.indexOf(s)];
            return (
              <button key={s} onClick={() => (s === 'search' ? openSearch() : s === 'new' ? go('catalog', 'new=1') : go(s))}>
                <I />
                {quick(s)}
              </button>
            );
          })}
        </div>
      </>
    ),
    system: (
      <>
        <h2>{label('system')}</h2>
        <div className="wrap">
          <ShieldCheck className="green" />
          {t('Локальные данные', 'Local data')}
          <small>SQLite · {data.imported ? '2.5 → 3.0' : '3.0'}</small>
        </div>
        {data.lastError && <p role="alert">{t('Ошибка резервирования', 'Backup failed')}</p>}
      </>
    ),
  };
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === 'Escape') setDraft(null);
      }}
    >
      <div className="hero">
        <Wave />
        <div className="planet" aria-hidden="true">
          <img src="/mark.svg" alt="" />
        </div>
        <div>
          <div className="kicker">
            <Clock3 />
            {new Date().toLocaleDateString(p.lang, { weekday: 'long', month: 'long', day: 'numeric', timeZone: p.tz })}
          </div>
          <h1>{p.welcome ? t('Добро пожаловать', 'Welcome') : label('overview')}</h1>
          {p.welcome ? (
            <>
              <p>{t('Записи, настройки и история хранятся на этом компьютере.', 'Your entries, settings and history stay on this computer.')}</p>
              <div className="wrap">
                <button className="primary" onClick={() => save({ welcome: false })}>
                  {t('Продолжить', 'Continue')} <ArrowUpRight />
                </button>
                <button onClick={() => save({ lang: p.lang === 'en' ? 'ru' : 'en' })}>{p.lang === 'en' ? 'Русский' : 'English'}</button>
              </div>
            </>
          ) : (
            <div className="wrap">
              {draft ? (
                <>
                  <button
                    className="primary"
                    onClick={async () => {
                      if (await save({ layout: draft, shortcuts })) setDraft(null);
                    }}
                  >
                    {t('Сохранить', 'Save')}
                  </button>
                  <button onClick={() => setDraft(null)}>{t('Отмена', 'Cancel')}</button>
                  <button
                    onClick={() => {
                      setDraft(defaults.layout);
                      customize(defaults.shortcuts);
                    }}
                  >
                    {t('По умолчанию', 'Defaults')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="optical"
                    onClick={() => {
                      setDraft(p.layout);
                      customize(p.shortcuts);
                    }}
                  >
                    {glassReady && <GlassLayer backdrop=".hero" tint={0.3} blur={6} swell={p.motion} />}
                    <Settings2 />
                    <span>{t('Настроить', 'Customize')}</span>
                  </button>
                  <button onClick={() => go('catalog', 'new=1')}>
                    <Plus />
                    {t('Добавить запись', 'New entry')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {draft && (
        <section className="panel customize">
          <div className="row">
            <h2>{label('actions')}</h2>
            <small>{shortcuts.length} / 6</small>
          </div>
          <div className="wrap">
            {['search', 'new', ...sections.slice(1)].map((s) => {
              const on = shortcuts.includes(s);
              return (
                <button
                  key={s}
                  aria-pressed={on}
                  className={on ? 'active' : ''}
                  disabled={!on && shortcuts.length >= 6}
                  onClick={() => customize(on ? shortcuts.filter((k) => s !== k) : [...shortcuts, s])}
                >
                  {on && <span>{shortcuts.indexOf(s) + 1}</span>}
                  {quick(s)}
                </button>
              );
            })}
          </div>
        </section>
      )}
      <div className="widgets" ref={box}>
        {!layout.some((w: any) => w.visible) && !draft && (
          <button style={{ gridColumn: 'span 12' }} onClick={() => save({ layout: defaults.layout })}>
            {t('Вернуть виджеты', 'Restore widgets')}
          </button>
        )}
        {layout.map((w: any, i: number) =>
          !draft && !w.visible ? null : (
            <section
              key={w.id}
              className={'panel widget ' + w.id + (draft ? ' editing' : '')}
              style={{ '--size': w.size } as any}
              draggable={!!draft}
              onDragStart={() => setDrag(i)}
              onDragEnd={() => setDrag(-1)}
              onDragOver={(e) => draft && e.preventDefault()}
              onDrop={() => move(drag, i)}
            >
              {draft ? (
                <>
                  <div className="wrap">
                    <GripVertical />
                    <h2>{label(w.id)}</h2>
                  </div>
                  <div className="wrap">
                    <button aria-label={t('Выше', 'Up')} disabled={!i} onClick={() => move(i, i - 1)}>
                      <ArrowUp />
                    </button>
                    <button aria-label={t('Ниже', 'Down')} disabled={i === layout.length - 1} onClick={() => move(i, i + 1)}>
                      <ArrowDown />
                    </button>
                    <select
                      aria-label={t('Размер', 'Size')}
                      value={w.size}
                      onChange={(e) => setDraft(layout.map((x: any) => (x === w ? { ...x, size: +e.target.value } : x)))}
                    >
                      {w.id !== 'activity' && <option value={4}>S</option>}
                      <option value={6}>M</option>
                      <option value={12}>L</option>
                    </select>
                    <button onClick={() => setDraft(layout.map((x: any) => (x === w ? { ...x, visible: !x.visible } : x)))}>
                      {w.visible ? <Eye /> : <EyeOff />}
                      {w.visible ? t('Скрыть', 'Hide') : t('Показать', 'Show')}
                    </button>
                  </div>
                </>
              ) : (
                cards[w.id]
              )}
            </section>
          )
        )}
      </div>
    </div>
  );
}
