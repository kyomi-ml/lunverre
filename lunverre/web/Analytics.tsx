import { Clock3, ArrowUpRight, CalendarRange, TrendingUp, Layers } from 'lucide-react';
import { useApp, useData } from './core';
import { Graph } from './Overview';
export function Analytics() {
  const { data, t, go, when } = useApp();
  const day = new URLSearchParams(location.search).get('day') || '';
  const { wait, result: r } = useData('detail?day=' + encodeURIComponent(day));
  const active = data.history.filter((d: any) => d.count != null);
  const top = active.reduce((a: any, b: any) => (a.count > b.count ? a : b));
  const change = (v: string) => go('analytics', v && v !== day ? 'day=' + v : 'tab=analytics', true);
  const max = Math.max(1, ...(r?.hours || []));
  return (
    <>
      <div className="split dashboard">
        <section className="panel trend">
          <Graph day={day} select={change} />
        </section>
        <div className="panel indicators">
          {[
            [Layers, t('В библиотеке', 'In library'), data.total],
            [CalendarRange, t('Дней с данными', 'Days with data'), active.length + ' / ' + data.history.length],
            [TrendingUp, t('Пик за день', 'Busiest day'), top.count || '—'],
          ].map(([I, name, v]: any) => (
            <div key={name}>
              <span className="stamp">
                <I />
              </span>
              <div>
                <small>{name}</small>
                <strong>{v}</strong>
              </div>
            </div>
          ))}
        </div>
      </div>
      {wait || (
        <section className="panel">
          <div className="row">
            <h2>
              <Clock3 />
              {t('По часам', 'Hourly activity')}
            </h2>
            {day ? <button onClick={() => change('')}>{day} ×</button> : <small>{t('Весь период', 'Entire period')}</small>}
          </div>
          <div className="hours">
            {r.hours.map((n: number, i: number) => (
              <div key={i} title={i + ':00 · ' + n}>
                <small>{n || ' '}</small>
                <b style={{ opacity: 0.09 + (0.9 * n) / max }} />
                <small>{i % 3 === 0 ? i + ':00' : ''}</small>
              </div>
            ))}
          </div>
          {r.list.length === 0 ? (
            <p>{t('В этом интервале нет новых записей.', 'No new entries in this range.')}</p>
          ) : (
            <div className="timeline">
              {r.list.map((x: any, i: number) => (
                <button key={i} onClick={() => go('catalog', 'entry=' + x.entity)}>
                  <small>{when(x.ts)}</small>
                  <b>{x.title || '#' + x.entity}</b>
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          )}
          {r.list.length === 100 && <small>{t('Показаны 100 последних записей', 'Showing the latest 100 entries')}</small>}
        </section>
      )}
    </>
  );
}
