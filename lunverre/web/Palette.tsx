import { useEffect, useState } from 'react';
import { api, Dialog, useApp, icons } from './core';
import { sections, catalogSorts } from '../shared';
import { Search, ArrowUpRight, Bookmark, FileText } from 'lucide-react';
export function Palette({ close }: any) {
  const { t, label, go, p } = useApp();
  const [raw, set] = useState(''),
    [index, pick] = useState(0),
    [hits, list] = useState<any[]>([]);
  const q = raw.toLowerCase().trim();
  useEffect(() => {
    const c = new AbortController();
    if (!q) return;
    const timer = setTimeout(
      () =>
        api('catalog?limit=5&q=' + encodeURIComponent(q), undefined, c.signal)
          .then((r) => {
            if (!c.signal.aborted) list(r.rows);
          })
          .catch(() => {}),
      110
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [q]);
  const options = [
    ...sections.flatMap((s, i) => (label(s).toLowerCase().includes(q) ? [[icons[i], label(s), () => go(s)]] : [])),
    ...p.savedSearches
      .filter((s: any) => s.label.toLowerCase().includes(q))
      .map((s: any) => [
        Bookmark,
        s.label,
        () => go(catalogSorts.includes(s.sort) ? 'catalog' : 'matches', new URLSearchParams({ q: s.q, sort: s.sort }).toString()),
      ]),
    ...hits.map((s) => [FileText, s.title + ' · #' + s.id, () => go('catalog', 'entry=' + s.id)]),
    ...(q ? [[Search, label('catalog') + ' · ' + raw, () => go('catalog', 'q=' + encodeURIComponent(q))]] : []),
  ];
  return (
    <Dialog title={t('Быстрый переход', 'Quick access')} close={close} kind="palette">
      <label className="search">
        <Search />
        <input
          aria-label={t('Быстрый переход', 'Quick access')}
          placeholder={t('Раздел, запись или поиск', 'Page, entry or search')}
          maxLength={200}
          value={raw}
          onChange={(e) => {
            set(e.target.value);
            pick(0);
            list([]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              options[index]?.[2]();
              return;
            }
            if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
            e.preventDefault();
            const i = (index + options.length + (e.key === 'ArrowDown' ? 1 : -1)) % options.length;
            pick(i);
            document.getElementById('opt' + i)?.scrollIntoView({ block: 'nearest' });
          }}
        />
      </label>
      <div className="commands">
        {options.map(([I, title, open]: any, i) => (
          <button key={i} id={'opt' + i} className={i === index ? 'active' : ''} onClick={open}>
            <I />
            {title}
            <ArrowUpRight />
          </button>
        ))}
      </div>
    </Dialog>
  );
}
