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
  X,
} from 'lucide-react';
import { useApp, useData, Dialog, MiniLine, api } from './core';
import { relativePrice } from '../shared';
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
  const { t, p, save, run, compare, setCompare, go, when, notify, data } = useApp();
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
  const sort = query.get('sort') || 'recent';
  const view = p.views[section];
  const watch = section === 'watchlist',
    matches = section === 'matches';
  const preset = p.presets[p.active];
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
          <option value="recent">{t('Сначала новые', 'Recent')}</option>
          <option value="price">{t('По цене', 'Price')}</option>
          <option value="name">{t('По названию', 'Title')}</option>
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
      </div>
      <div className="wrap saved">
        {p.savedSearches.map((s: any, i: number) => (
          <div className="wrap" key={i}>
            <button
              onClick={() => {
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
    </>
  );
}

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
  async function apply(add: boolean) {
    const item = { ...d, min: num(String(d.min ?? '')), max: num(String(d.max ?? '')) };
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
  const invalid =
    !d.name.trim() || [d.min, d.max].some((x) => x != null && +x < 0) || (d.min !== '' && d.max !== '' && d.min != null && d.max != null && +d.min > +d.max);
  const preview = useData('preview?' + new URLSearchParams({ q: d.q, min: d.min ?? '', max: d.max ?? '', limit: '1' }));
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
