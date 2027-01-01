import { useEffect, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Plus,
  Star,
  Search,
  Check,
  Columns2,
  Rows3,
  LayoutGrid,
  SlidersHorizontal,
  Target,
  ListFilter,
  NotebookPen,
  ArrowDownRight,
  Archive,
  RefreshCw,
  ShoppingCart,
  ExternalLink,
  Copy,
} from 'lucide-react';
import { useApp, useData, Dialog, MiniLine, api } from './core';
import { BuyDialog } from './Nfa';
import { relativePrice, filterNumbers, catalogSorts, filterSorts } from '../shared';
const num = (v: string) => (v.trim() === '' ? null : Number(v));
function History({ id }: any) {
  const { t, when } = useApp();
  const { result, wait } = useData('history?id=' + id);
  return (
    wait || (
      <section className="history">
        <div className="row">
          <small>{t('Динамика', 'Price trend')}</small>
          <strong>{result[0]?.price != null ? result[0].price + ' ₽' : '—'}</strong>
        </div>
        {result.length ? <MiniLine values={result.map((r: any) => r.price).reverse()} /> : <p>{t('Ещё нет цен', 'No price samples yet')}</p>}
        <details>
          <summary>
            {t('История цен', 'Price history')} ({result.length})
          </summary>
          {result.map((r: any, i: number) => (
            <p key={i}>
              {when(r.ts)} · {r.price == null ? '—' : r.price + ' ₽'}
            </p>
          ))}
        </details>
      </section>
    )
  );
}
function Editor({ entry, close }: any) {
  const { t, run } = useApp();
  const [draft, set] = useState<any>(entry);
  const [base, rebase] = useState(entry);
  const [operationId] = useState(() => crypto.randomUUID());
  const [discard, ask] = useState(false);
  const [incoming, changed] = useState<any>(null);
  const { data } = useApp();
  useEffect(() => {
    if (!entry.id) return;
    const c = new AbortController();
    api('entry?id=' + entry.id, undefined, c.signal)
      .then((row) => {
        if (!c.signal.aborted && row.version !== draft.version) changed(row);
      })
      .catch(() => {});
    return () => c.abort();
  }, [data.revision]);
  const cancel = () => {
    if (JSON.stringify(base) === JSON.stringify(draft)) close();
    else ask(true);
  };
  return (
    <Dialog kind="sheet" title={entry.id ? t('Запись №', 'Entry #') + entry.id : t('Добавить запись', 'New entry')} close={cancel}>
      {incoming && (
        <div role="alert">
          <p>{t('Запись была изменена в другом окне.', 'This entry changed in another window.')}</p>
          <div className="wrap">
            <button
              onClick={() => {
                set(incoming);
                rebase(incoming);
                changed(null);
              }}
            >
              {t('Загрузить новую версию', 'Load latest')}
            </button>
            <button
              onClick={() => {
                set({ ...draft, version: incoming.version });
                rebase(incoming);
                changed(null);
              }}
            >
              {t('Оставить мой вариант', 'Keep my draft')}
            </button>
          </div>
        </div>
      )}
      {discard && (
        <Dialog title={t('Закрыть без сохранения?', 'Discard changes?')} close={() => ask(false)}>
          <button onClick={() => ask(false)}>{t('Продолжить правку', 'Keep editing')}</button>
          <button onClick={close}>{t('Отбросить', 'Discard')}</button>
        </Dialog>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run('entry', { ...draft, operationId, price: num(String(draft.price ?? '')), target: num(String(draft.target ?? '')) })) close();
        }}
      >
        <label>
          {t('Название', 'Title')}
          <input autoFocus required maxLength={180} value={draft.title || ''} onChange={(e) => set({ ...draft, title: e.target.value })} />
        </label>
        <div className="pair">
          {['price', 'target'].map((k) => (
            <label key={k}>
              {k === 'price' ? t('Цена', 'Price') : t('Цель', 'Target')} · ₽
              <input type="number" step="0.01" min="0" value={draft[k] ?? ''} onChange={(e) => set({ ...draft, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        <label>
          {t('Заметка', 'Note')}
          <textarea maxLength={4000} value={draft.note ?? ''} onChange={(e) => set({ ...draft, note: e.target.value })} />
        </label>
        <div className="wrap">
          <label className="line">
            <input type="checkbox" checked={!!draft.watched} onChange={(e) => set({ ...draft, watched: +e.target.checked })} />
            {t('Наблюдать', 'Watch')}
          </label>
          <select aria-label={t('Метка', 'Mark')} value={draft.mark || ''} onChange={(e) => set({ ...draft, mark: e.target.value || null })}>
            <option value="">{t('Без метки', 'No mark')}</option>
            <option value="favorite">{t('Избранное', 'Favorite')}</option>
            <option value="hidden">{t('Скрыто', 'Hidden')}</option>
            <option value="bought">{t('Куплено', 'Purchased')}</option>
          </select>
        </div>
        {entry.id && <History id={entry.id} />}
        <button type="submit" disabled={!!incoming} className="primary">
          {t('Сохранить', 'Save')}
        </button>
      </form>
    </Dialog>
  );
}
export function Catalog({ section }: any) {
  const { t, p, save, run, compare, setCompare, go, when, notify, data, busy } = useApp();
  const { result: scanner } = useData('nfa');
  const [buy, setBuy] = useState<any>(null);
  const query = new URLSearchParams(location.search);
  const [q, setQ] = useState(query.get('q') || '');
  const urlQuery = query.get('q') || '';
  useEffect(() => setQ(urlQuery), [urlQuery]);
  const [editing, edit] = useState<any>(query.has('new') ? {} : null);
  const [show, setShow] = useState(false);
  const [replace, setReplace] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const update = (patch: any) => {
    const next = new URLSearchParams(location.search);
    next.delete('new');
    for (const [k, v] of Object.entries({ page: 1, ...patch })) v ? next.set(k, String(v)) : next.delete(k);
    go(section, next.toString(), true);
  };
  useEffect(() => {
    const id = setTimeout(() => {
      if (q !== (query.get('q') || '')) update({ q });
    }, 200);
    return () => clearTimeout(id);
  }, [q]);
  const { wait, result: r } = useData(section + '?' + query.toString());
  const view = p.views[section];
  const watch = section === 'watchlist',
    matches = section === 'matches';
  const preset = p.presets[p.active];
  const sort = query.get('sort') || (matches ? preset.sort || 'recent' : 'recent');
  const [undo, offer] = useState<any>(null);
  useEffect(() => {
    if (undo) {
      const id = setTimeout(() => offer(null), 10000);
      return () => clearTimeout(id);
    }
  }, [undo]);
  const entryId = query.get('entry');
  useEffect(() => {
    if (!entryId) return;
    const c = new AbortController();
    api('entry?id=' + encodeURIComponent(entryId), undefined, c.signal)
      .then((x) => {
        if (!c.signal.aborted) edit(x);
      })
      .catch(() => {
        if (!c.signal.aborted) notify(t('Запись недоступна', 'Entry unavailable'));
      });
    return () => c.abort();
  }, [entryId]);
  useEffect(() => {
    if (!compare.length) return;
    const c = new AbortController();
    Promise.all(compare.map((x: any) => api('entry?id=' + x.id, undefined, c.signal).catch(() => null))).then((rows) => {
      if (!c.signal.aborted) setCompare((current: any[]) => current.map((x) => rows.find((y) => y?.id === x.id) ?? x));
    });
    return () => c.abort();
  }, [data.revision]);
  async function act(key: string, x: any, on: boolean) {
    if (key === 'compare') return toggle(x);
    const patch = key === 'watch' ? { watched: +!on } : { mark: on ? null : 'favorite' };
    if ((await run('entry', { ...x, ...patch })) && key === 'watch' && on) offer({ ...x, version: x.version + 1 });
  }
  async function copyLink(url: string, title: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify(t('Ссылка скопирована', 'Link copied') + ' · ' + title);
    } catch {
      notify(t('Не удалось скопировать ссылку', 'Could not copy the link'));
    }
  }
  const money = (x: any) => (x == null ? '—' : x.toLocaleString(p.lang) + ' ₽');
  const floor = Math.min(...compare.filter((x: any) => x.price != null).map((x: any) => x.price));
  const selected = (x: any) => compare.some((c: any) => c.id === x.id);
  function toggle(x: any) {
    if (selected(x)) setCompare(compare.filter((c: any) => c.id !== x.id));
    else if (compare.length === 3) setReplace(x);
    else setCompare([...compare, x]);
  }
  return (
    <>
      {matches && (
        <section className="panel strip">
          <span className="stamp">
            <ListFilter />
          </span>
          <div>
            <small>{t('Активный пресет', 'Active preset')}</small>
            <h2>{preset.name}</h2>
          </div>
          <div className="wrap">
            {preset.q && <span className="chip">{preset.q}</span>}
            <span className="chip">
              {preset.min == null && preset.max == null ? t('Любая цена', 'All prices') : money(preset.min) + ' – ' + money(preset.max)}
            </span>
          </div>
          <button onClick={() => go('filters')}>
            <SlidersHorizontal />
            {t('Изменить', 'Edit')}
          </button>
        </section>
      )}
      {watch && (
        <div className="watchSummary">
          {[
            [Bookmark, t('Отслеживается', 'Watched'), data.watched],
            [Target, t('С целью', 'With target'), data.targets],
            [ArrowDownRight, t('Цель достигнута', 'At target'), data.reached],
          ].map(([I, name, v]: any) => (
            <div key={name}>
              <I />
              <span>{name}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
      <div className="wrap tools">
        <label className="search">
          <Search />
          <input
            aria-label={t('Поиск по названию или ID', 'Search by title or ID')}
            placeholder={t('Название или ID', 'Title or ID')}
            maxLength={200}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <select aria-label={t('Сортировка', 'Sort')} value={sort} onChange={(e) => update({ sort: e.target.value })}>
          {(matches ? filterSorts : catalogSorts).map((s) => (
            <option key={s} value={s}>
              {t(...SORT_LABELS[s])}
            </option>
          ))}
        </select>
        <select aria-label={t('Метки', 'Marks')} value={query.get('mark') || ''} onChange={(e) => update({ mark: e.target.value })}>
          <option value="">{t('Все метки', 'All marks')}</option>
          <option value="favorite">{t('Избранное', 'Favorites')}</option>
          <option value="hidden">{t('Скрытые', 'Hidden')}</option>
          <option value="bought">{t('Куплено', 'Purchased')}</option>
        </select>
        <div className="segment">
          {[
            ['list', Rows3, t('Список', 'List')],
            ['cards', LayoutGrid, t('Карточки', 'Cards')],
          ].map(([mode, I, name]: any) => (
            <button
              key={mode}
              title={name}
              aria-label={name}
              aria-pressed={mode === view}
              className={view === mode ? 'active' : ''}
              onClick={() => save({ views: { ...p.views, [section]: mode } })}
            >
              <I />
            </button>
          ))}
        </div>
        <button className="primary" onClick={() => edit(watch ? { watched: 1 } : {})}>
          <Plus />
          {t('Добавить', 'Add')}
        </button>
        {(matches || section === 'catalog') && scanner && (
          <button disabled={busy || scanner.scanning} onClick={() => run('nfa', { action: 'scan' })}>
            <RefreshCw />
            {scanner.scanning ? t('Идёт поиск…', 'Scanning…') : t('Проверить сейчас', 'Check now')}
          </button>
        )}
      </div>
      {matches && scanner && (scanner.detailsMissing > 0 || scanner.last) && (
        <small className="lotscan">
          {scanner.last?.at ? t('Последний обход', 'Last scan') + ': ' + when(scanner.last.at) : ''}
          {scanner.detailsMissing ? ' · ' + t('догружаю детали', 'loading details') + ': ' + scanner.detailsMissing : ''}
        </small>
      )}
      {scanner?.last && !scanner.last.complete && (
        <small role="status">{t('Неполный обход. Статус пропущенных лотов сохранён.', 'Incomplete scan. Missing listings kept their previous status.')}</small>
      )}
      {scanner?.rateStale && scanner?.count > 0 && (
        <small role="status">
          {scanner.rateUpdatedAt
            ? t('Курсы устарели. Последнее обновление ', 'Rates are stale. Last update ') + when(scanner.rateUpdatedAt)
            : t('Нет курсов для пересчёта в доллары.', 'Exchange rates are unavailable.')}
        </small>
      )}
      <div className="wrap saved">
        {p.savedSearches.map((s: any, i: number) => (
          <div className="wrap" key={i}>
            <button
              onClick={() => {
                if (!matches && !catalogSorts.includes(s.sort)) {
                  go('matches', new URLSearchParams({ q: s.q, sort: s.sort }).toString());
                  return;
                }
                setQ(s.q);
                update({ q: s.q, sort: s.sort });
              }}
            >
              {s.label}
            </button>
            <button
              aria-label={t('Удалить поиск', 'Remove search')}
              onClick={() => save({ savedSearches: p.savedSearches.filter((_: any, j: number) => i !== j) })}
            >
              ×
            </button>
          </div>
        ))}
        {q && (
          <button
            disabled={p.savedSearches.length >= 20}
            onClick={() => {
              setName(q);
              setSaving(true);
            }}
          >
            {t('Сохранить поиск', 'Save search')} · {p.savedSearches.length}/20
          </button>
        )}
        {compare.length > 0 && (
          <button onClick={() => setShow(true)}>
            <Columns2 />
            {t('Сравнить', 'Compare')} · {compare.length}/3
          </button>
        )}
      </div>
      {wait || (
        <>
          <div className="row tools pagination">
            <small>
              {r.total ? (r.page - 1) * r.limit + 1 : 0}–{Math.min(r.page * r.limit, r.total)} / {r.total} · {t('Медиана', 'Median')} {money(r.median)}
            </small>
            <div className="wrap">
              <select aria-label={t('На странице', 'Page size')} value={r.limit} onChange={(e) => update({ limit: e.target.value })}>
                {[24, 48, 96].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <button aria-label={t('Предыдущая страница', 'Previous page')} disabled={r.page <= 1} onClick={() => update({ page: r.page - 1 })}>
                <ChevronLeft />
              </button>
              <small>
                {r.page} / {r.pages}
              </small>
              <button aria-label={t('Следующая страница', 'Next page')} disabled={r.page >= r.pages} onClick={() => update({ page: r.page + 1 })}>
                <ChevronRight />
              </button>
            </div>
          </div>
          {!r.total && (
            <div className="panel empty">
              <Bookmark />
              <h2>{t('Здесь пока нет записей', 'No entries here')}</h2>
              <p>{t('Добавьте свою запись или измените фильтры.', 'Add an entry or adjust the filters.')}</p>
              <button
                onClick={() => {
                  setQ('');
                  update({ mark: null, q: null });
                }}
              >
                {t('Сбросить поиск', 'Clear search')}
              </button>
            </div>
          )}
          <div className={view + ' inventory'}>
            {view === 'list' && !!r.total && (
              <div className="columns">
                <span>{t('Запись', 'Entry')}</span>
                <span>{watch ? t('Динамика', 'History') : t('Изменено', 'Modified')}</span>
                <span>{t('Цена · к медиане', 'Price · vs median')}</span>
                <span>{t('Действия', 'Actions')}</span>
              </div>
            )}
            {r.rows.map((x: any) => (
              <article key={x.id} className="panel entry">
                <span className="stamp">
                  {x.mark === 'bought' ? (
                    <Archive />
                  ) : x.mark === 'favorite' ? (
                    <Star />
                  ) : x.watched ? (
                    <Bookmark />
                  ) : (
                    <span>{x.title.slice(0, 1).toUpperCase()}</span>
                  )}
                </span>
                <button className="title" onClick={() => edit(x)}>
                  <b>
                    {x.title}
                    {x.note && <NotebookPen aria-label={t('С заметкой', 'Note')} />}
                  </b>
                  <small>
                    #{x.id} {x.mark === 'hidden' ? t('Скрыто', 'Hidden') : x.mark === 'bought' ? t('Куплено', 'Purchased') : ''}{' '}
                    {x.target !== null ? ' · ' + t('Цель', 'Target') + ' ' + money(x.target) : ''}
                  </small>
                  {x.lot && (
                    <span className="lotmeta">
                      {x.lot.gone && <span className="sold">{t('снят с продажи', 'no longer available')}</span>}
                      <b>{x.lot.usd != null ? '$' + x.lot.usd.toFixed(2) : '—'}</b>
                      {x.lot.currency && (
                        <span title={t('Валюта аккаунта', 'Account currency')}>
                          {x.lot.currency}
                          {x.lot.walletBalance != null ? ' ' + x.lot.walletBalance : ''}
                        </span>
                      )}
                      <span>{x.lot.rubPerUsd != null ? x.lot.rubPerUsd.toFixed(1) + ' ₽/$1' : '—'}</span>
                      {matches && preset.hotRubPerUsd != null && x.lot.rubPerUsd != null && x.lot.rubPerUsd <= preset.hotRubPerUsd && (
                        <span className="chip">{t('Очень выгодно', 'Below threshold')}</span>
                      )}
                      {x.lot.level != null && (
                        <span>
                          {t('ур.', 'lvl')} {x.lot.level}
                        </span>
                      )}
                      {x.lot.hours != null && (
                        <span>
                          {Math.round(x.lot.hours)} {t('ч', 'h')}
                        </span>
                      )}
                      {x.lot.gameCount != null && (
                        <span>
                          {x.lot.gameCount} {t('игр', 'games')}
                        </span>
                      )}
                      {x.lot.country && <span>{x.lot.country}</span>}
                      {x.lot.guard && <span>guard {x.lot.guard}</span>}
                      {x.lot.vac && <span>VAC</span>}
                      {x.lot.communityBan && <span>{t('комм. бан', 'community ban')}</span>}
                      {x.lot.tradeBan && <span>trade ban</span>}
                      {x.lot.limited && <span>limited</span>}
                      {x.lot.cs2Prime && <span>CS2 Prime</span>}
                      {x.lot.hasKnife && <span>{t('нож', 'knife')}</span>}
                    </span>
                  )}
                </button>
                {watch ? (
                  <div className="rowmeta">
                    {x.series.length > 1 ? (
                      <MiniLine values={x.series} />
                    ) : (
                      <small>
                        {x.target != null && x.price != null
                          ? x.price <= x.target
                            ? t('Достигнута', 'Reached')
                            : '+' + money(+(x.price - x.target).toFixed(2))
                          : '—'}
                      </small>
                    )}
                  </div>
                ) : (
                  <small className="rowmeta">{when(x.ts)}</small>
                )}
                <div className="price">
                  {money(x.price)}
                  <small>{relativePrice(x.price, r.median) ?? '—'}</small>
                </div>
                <div className="wrap">
                  {[
                    ['favorite', Star, x.mark === 'favorite', t('Избранное', 'Favorite')],
                    ['watch', Bookmark, !!x.watched, t('Наблюдать', 'Watch')],
                    ['compare', Columns2, selected(x), t('Сравнить', 'Compare')],
                  ].map(([key, I, on, actionLabel]: any) => (
                    <button
                      key={key}
                      aria-label={actionLabel + ' · ' + x.title}
                      title={actionLabel}
                      aria-pressed={on}
                      className={on ? 'active' : ''}
                      onClick={() => act(key, x, on)}
                    >
                      <I fill={on && key !== 'compare' ? 'currentColor' : 'none'} />
                    </button>
                  ))}
                  {x.lot && !x.lot.gone && (
                    <button title={t('Купить', 'Buy')} aria-label={t('Купить', 'Buy') + ' · ' + x.title} onClick={() => setBuy(x)}>
                      <ShoppingCart />
                    </button>
                  )}
                  {x.lot && (
                    <button
                      title={t('Скопировать ссылку', 'Copy link')}
                      aria-label={t('Скопировать ссылку', 'Copy link') + ' · ' + x.title}
                      onClick={() => copyLink(x.lot.url, x.title)}
                    >
                      <Copy />
                    </button>
                  )}
                  {x.lot && (
                    <a
                      href={x.lot.url}
                      target="_blank"
                      rel="noreferrer"
                      title={t('Открыть на сайте', 'Open on site')}
                      aria-label={t('Открыть на сайте', 'Open on site')}
                    >
                      <ExternalLink />
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {undo && (
        <div className="toast wrap">
          {t('Наблюдение отключено', 'Watch removed')}
          <button
            onClick={async () => {
              if (await run('entry', undo)) offer(null);
            }}
          >
            {t('Вернуть', 'Undo')}
          </button>
        </div>
      )}
      {editing && (
        <Editor
          entry={editing}
          close={() => {
            edit(null);
            if (query.has('new') || entryId) {
              query.delete('entry');
              query.delete('new');
              go(section, query.toString(), true);
            }
          }}
        />
      )}
      {saving && (
        <Dialog title={t('Сохранить поиск', 'Save search')} close={() => setSaving(false)}>
          <input aria-label={t('Название поиска', 'Search name')} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <button
            className="primary"
            disabled={!name.trim()}
            onClick={async () => {
              if (await save({ savedSearches: [...p.savedSearches, { q, label: name, sort }] })) setSaving(false);
            }}
          >
            {t('Сохранить', 'Save')}
          </button>
        </Dialog>
      )}
      {(show || replace) && (
        <Dialog
          kind="compare-sheet"
          title={replace ? t('Что заменить?', 'Replace which entry?') : t('Сравнение', 'Compare')}
          close={() => {
            setShow(false);
            setReplace(null);
          }}
        >
          {replace && (
            <p>
              {t('Новая запись', 'New entry')} · {replace.title}
            </p>
          )}
          <div className="compare-grid">
            {compare.map((x: any) => (
              <section className="panel" key={x.id}>
                <small>
                  #{x.id} · {when(x.ts)}
                </small>
                <h2>{x.title}</h2>
                <strong className="measure">{money(x.price)}</strong>
                <small>
                  {x.price == null || compare.length < 2
                    ? '—'
                    : x.price === floor
                      ? t('Минимальная цена', 'Lowest price')
                      : '+' + money(+(x.price - floor).toFixed(2))}
                </small>
                <div className="row">
                  <small>{t('Цель', 'Target')}</small>
                  <b>{money(x.target)}</b>
                </div>
                <p>{x.note || t('Нет заметки', 'No note')}</p>
                <button
                  onClick={() => {
                    if (replace) {
                      setCompare(compare.map((c: any) => (c.id === x.id ? replace : c)));
                      setReplace(null);
                    } else {
                      toggle(x);
                      if (compare.length === 1) setShow(false);
                    }
                  }}
                >
                  {replace ? t('Заменить', 'Replace') : t('Убрать', 'Remove')}
                </button>
              </section>
            ))}
          </div>
        </Dialog>
      )}
      {buy && <BuyDialog entry={buy} close={() => setBuy(null)} />}
    </>
  );
}

const NFA_NUM_FIELDS: [string, string, string][] = [
  ['minBalanceUsd', 'Баланс от, $', 'Min balance, $'],
  ['maxBalanceUsd', 'Баланс до, $', 'Max balance, $'],
  ['minRubPerUsd', 'Цена за $1 от', 'Min per $1'],
  ['maxRubPerUsd', 'Цена за $1 до', 'Max per $1'],
  ['hotRubPerUsd', '«Очень выгодно» до ₽/$1', 'Hot threshold ₽/$1'],
  ['minLevel', 'Уровень от', 'Min level'],
  ['maxLevel', 'Уровень до', 'Max level'],
  ['minHours', 'Часов от', 'Min hours'],
  ['maxHours', 'Часов до', 'Max hours'],
  ['minGameCount', 'Игр от', 'Min games'],
  ['maxGameCount', 'Игр до', 'Max games'],
  ['minDiscount', 'Скидка от, %', 'Min discount, %'],
  ['minOfflineDays', 'Офлайн от, дней', 'Offline at least, days'],
  ['minInventoryValue', 'Инвентарь от, ₽', 'Min inventory, ₽'],
  ['maxInventoryValue', 'Инвентарь до, ₽', 'Max inventory, ₽'],
  ['minElo', 'CS2 Elo от', 'CS2 Elo from'],
  ['minMedals', 'Медалей от', 'Min medals'],
];
const NFA_TOGGLES: [string, string, string][] = [
  ['withBalance', 'Только с балансом', 'With balance only'],
  ['noVac', 'Без VAC', 'No VAC'],
  ['noCommunityBan', 'Без комм. бана', 'No community ban'],
  ['noTradeBan', 'Без trade ban', 'No trade ban'],
  ['noLimited', 'Без limited', 'No limited'],
  ['cs2Prime', 'Только CS2 Prime', 'CS2 Prime only'],
  ['hasKnife', 'Только с ножом', 'Has a knife'],
  ['withInventory', 'Только с инвентарём', 'With inventory only'],
];
const NFA_LISTS: [string, string, string][] = [
  ['wallets', 'Валюты баланса (через запятую)', 'Wallet currencies (comma separated)'],
  ['country', 'Страны (коды через запятую)', 'Countries (codes, comma separated)'],
  ['games', 'Игры включая (через запятую)', 'Games included (comma separated)'],
  ['excludeGames', 'Игры исключая', 'Games excluded (comma separated)'],
];
const SORT_LABELS: Record<string, [string, string]> = {
  recent: ['Сначала новые', 'Recent'],
  name: ['По названию', 'Title'],
  price: ['По цене', 'Price'],
  value: ['По выгоде ₽/$1', 'Best ₽ per $1'],
  score: ['По скорингу', 'By score'],
  price_asc: ['Дешевле', 'Cheaper'],
  price_desc: ['Дороже', 'More expensive'],
  balance_desc: ['Больше баланс', 'Bigger balance'],
  level_desc: ['Выше уровень', 'Higher level'],
  hours_desc: ['Больше часов', 'More hours'],
  discount_desc: ['Больше скидка', 'Bigger discount'],
  newest: ['Новые лоты', 'Newest lots'],
};

export function Filters() {
  const { p, t, save, go } = useApp();
  const [d, set] = useState(() => {
    try {
      const cached = JSON.parse(sessionStorage.getItem('preset-draft') || 'null');
      if (cached && cached.active === p.active && cached.base === JSON.stringify(p.presets[p.active])) return cached.draft;
    } catch {}
    return p.presets[p.active];
  });
  const [pending, setPending] = useState<number | null>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(p.presets[p.active]);
  useEffect(() => {
    if (dirty) sessionStorage.setItem('preset-draft', JSON.stringify({ active: p.active, base: JSON.stringify(p.presets[p.active]), draft: d }));
    else sessionStorage.removeItem('preset-draft');
  }, [d]);
  async function choose(index: number) {
    if (await save({ active: index })) {
      set(p.presets[index]);
      setPending(null);
    }
  }
  const [del, ask] = useState(false);
  const toNum = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
  const item: any = { ...d, name: String(d.name ?? '').trim(), q: String(d.q ?? '') };
  item.min = toNum(d.min);
  item.max = toNum(d.max);
  for (const k of filterNumbers) item[k] = toNum(d[k]);
  const invalid =
    !item.name ||
    ['min', 'max', ...filterNumbers].some((k) => item[k] !== null && !(Number.isFinite(item[k]) && item[k] >= 0)) ||
    (item.min !== null && item.max !== null && item.min > item.max);
  async function apply(add: boolean) {
    if (invalid) return;
    if (
      await save({
        presets: add ? [...p.presets, item] : p.presets.map((x: any, i: number) => (i === p.active ? item : x)),
        active: add ? p.presets.length : p.active,
      })
    ) {
      sessionStorage.removeItem('preset-draft');
      go('matches');
    }
  }
  const preview = useData('preview?' + new URLSearchParams({ f: JSON.stringify(item), limit: '1' }));
  return (
    <div className="split presets">
      <section className="panel stack">
        <div className="row">
          <h2>{t('Пресеты', 'Presets')}</h2>
          <small>{p.presets.length}</small>
        </div>
        {p.presets.map((x: any, i: number) => (
          <button
            className={i === p.active ? 'active' : ''}
            key={i}
            onClick={() => {
              if (dirty) setPending(i);
              else choose(i);
            }}
          >
            <ListFilter />
            {x.name}
            {i === p.active && <Check />}
          </button>
        ))}
      </section>
      <section className="panel">
        <div className="row">
          <h2>{t('Условия подбора', 'Matching criteria')}</h2>
          <span className="chip">
            {invalid ? t('Проверьте диапазон', 'Check values') : t('Совпадений', 'Matches') + ' · ' + (preview.result?.total ?? '…')}
          </span>
        </div>
        <form
          className="filterform"
          onSubmit={(e) => {
            e.preventDefault();
            apply(false);
          }}
        >
          {Object.entries({
            name: t('Название пресета', 'Preset name'),
            q: t('Текст', 'Search'),
            min: t('Цена от', 'Min price'),
            max: t('Цена до', 'Max price'),
          }).map(([k, l]: any) => (
            <label key={k} className={['name', 'q'].includes(k) ? 'wide' : ''}>
              {l}
              <input
                type={['min', 'max'].includes(k) ? 'number' : 'text'}
                step="any"
                min={0}
                maxLength={200}
                required={k === 'name'}
                value={d[k] ?? ''}
                onChange={(e) => set({ ...d, [k]: e.target.value })}
              />
            </label>
          ))}
          <div className="wide">
            <h3>{t('Деньги и выгода', 'Money and value')}</h3>
          </div>
          {NFA_NUM_FIELDS.slice(0, 5).map(([k, ru, en]: any) => (
            <label key={k}>
              {t(ru, en)}
              <input type="number" step="any" min={0} value={d[k] ?? ''} onChange={(e) => set({ ...d, [k]: e.target.value })} />
            </label>
          ))}
          <div className="wide">
            <h3>{t('Аккаунт', 'Account')}</h3>
          </div>
          {NFA_NUM_FIELDS.slice(5).map(([k, ru, en]: any) => (
            <label key={k}>
              {t(ru, en)}
              <input type="number" step="any" min={0} value={d[k] ?? ''} onChange={(e) => set({ ...d, [k]: e.target.value })} />
            </label>
          ))}
          <div className="wide">
            {NFA_TOGGLES.map(([k, ru, en]: any) => (
              <label key={k}>
                <input type="checkbox" checked={!!d[k]} onChange={(e) => set({ ...d, [k]: e.target.checked })} />
                {t(ru, en)}
              </label>
            ))}
          </div>
          <label>
            {t('Steam Guard', 'Steam Guard')}
            <select value={d.guard || ''} onChange={(e) => set({ ...d, guard: e.target.value || null })}>
              <option value="">{t('Любой', 'Any')}</option>
              <option value="linked">{t('Привязан', 'Linked')}</option>
              <option value="unlinked">{t('Не привязан', 'Unlinked')}</option>
            </select>
          </label>
          <label>
            {t('Есть способ оплаты', 'Payment method')}
            <select
              value={d.hasPayment === true ? 'yes' : d.hasPayment === false ? 'no' : 'any'}
              onChange={(e) => set({ ...d, hasPayment: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null })}
            >
              <option value="any">{t('Не важно', 'Any')}</option>
              <option value="yes">{t('Только с оплатой', 'With payment')}</option>
              <option value="no">{t('Только без оплаты', 'Without payment')}</option>
            </select>
          </label>
          {NFA_LISTS.map(([k, ru, en]: any) => (
            <label key={k}>
              {t(ru, en)}
              <input maxLength={300} value={d[k] ?? ''} onChange={(e) => set({ ...d, [k]: e.target.value })} />
            </label>
          ))}
          <label>
            {t('Сортировка', 'Sort')}
            <select value={d.sort || 'recent'} onChange={(e) => set({ ...d, sort: e.target.value })}>
              {filterSorts.map((s: string) => (
                <option key={s} value={s}>
                  {t(SORT_LABELS[s][0], SORT_LABELS[s][1])}
                </option>
              ))}
            </select>
          </label>
          <div className="wrap wide">
            <button disabled={invalid} className="primary">
              {t('Применить', 'Apply')}
            </button>
            <button type="button" disabled={invalid} onClick={() => apply(true)}>
              {t('Сохранить как новый', 'Save as new')}
            </button>
            <button type="button" onClick={() => set(p.presets[p.active])}>
              {t('Отмена', 'Cancel')}
            </button>
            <button type="button" disabled={p.presets.length === 1} onClick={() => ask(true)}>
              {t('Удалить', 'Delete')}
            </button>
          </div>
        </form>
        {pending !== null && (
          <Dialog title={t('Есть несохранённые изменения', 'Unsaved changes')} close={() => setPending(null)}>
            <button onClick={() => setPending(null)}>{t('Продолжить правку', 'Keep editing')}</button>
            <button onClick={() => choose(pending)}>{t('Отбросить и перейти', 'Discard and continue')}</button>
          </Dialog>
        )}
        {del && (
          <Dialog title={t('Удалить текущий пресет?', 'Delete current preset?')} close={() => ask(false)}>
            <button
              onClick={async () => {
                const presets = p.presets.filter((_: any, i: number) => i !== p.active);
                if (await save({ presets, active: 0 })) {
                  ask(false);
                  set(presets[0]);
                }
              }}
            >
              {t('Удалить и выбрать первый', 'Delete and activate first')}
            </button>
          </Dialog>
        )}
      </section>
    </div>
  );
}
