import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  ListFilter,
  Library,
  Bookmark,
  SlidersHorizontal,
  ChartNoAxesCombined,
  ReceiptText,
  Users,
  Gift,
  Bell,
  Settings2,
  HardDrive,
  X,
  CirclePlus,
  PencilLine,
  Target,
  Check,
} from 'lucide-react';
const token = location.hash.slice(1) || sessionStorage.getItem('access') || '';
if (location.hash) {
  sessionStorage.setItem('access', token);
  history.replaceState(null, '', location.pathname + location.search);
}
export const headers = { 'X-Lunverre': token };
export async function api(path: string, body?: unknown, signal?: AbortSignal) {
  const r = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!r.ok) throw Error((await r.json()).error || 'operation_failed');
  return r.json();
}
export const names: Record<string, string[]> = {
  overview: ['Обзор', 'Overview'],
  matches: ['Подходящие', 'Matches'],
  catalog: ['Каталог', 'Catalog'],
  watchlist: ['Наблюдение', 'Watchlist'],
  filters: ['Фильтры', 'Filters'],
  analytics: ['Аналитика', 'Analytics'],
  orders: ['Заказы', 'Orders'],
  accounts: ['Аккаунты', 'Accounts'],
  bonus: ['Бонусы', 'Bonuses'],
  notifications: ['Уведомления', 'Notifications'],
  settings: ['Настройки', 'Settings'],
  admin: ['Система', 'System'],
  summary: ['Сводка', 'Summary'],
  activity: ['Активность', 'Activity'],
  alerts: ['Последние события', 'Recent activity'],
  actions: ['Быстрые действия', 'Shortcuts'],
  system: ['Состояние', 'Status'],
  start: ['Профиль готов', 'Profile ready'],
  created: ['Добавлена запись', 'Entry created'],
  target: ['Цель достигнута', 'Target reached'],
  updated: ['Запись обновлена', 'Entry updated'],
  restore: ['Копия восстановлена', 'Backup restored'],
  match: ['Новый подходящий аккаунт', 'New matching account'],
  watch: ['Наблюдение', 'Watchlist'],
  warranty: ['Гарантия', 'Warranty'],
  order: ['Заказ', 'Order'],
  reward: ['Награда', 'Reward'],
  scanner: ['Сканер', 'Scanner'],
  search: ['Сохранённый поиск', 'Saved search'],
  details: ['Детали лота', 'Lot details'],
};
export const icons = [
  LayoutDashboard,
  ListFilter,
  Library,
  Bookmark,
  SlidersHorizontal,
  ChartNoAxesCombined,
  ReceiptText,
  Users,
  Gift,
  Bell,
  Settings2,
  HardDrive,
];
export const Local = React.createContext<any>(null);
export const useApp = () => React.useContext(Local);
export function Dialog({ title, close, children, kind = '' }: any) {
  const { message } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    const trigger = document.activeElement;
    d.showModal();
    d.querySelector<HTMLElement>('input:not([type=hidden])')?.focus();
    const opener = trigger;
    return () => {
      d.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      className={kind}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="row">
        <h2>{title}</h2>
        <button aria-label="Закрыть / Close" onClick={close}>
          <X />
        </button>
      </div>
      {message && <div role="alert">{message}</div>}
      {children}
    </dialog>
  );
}
export function useData(route: string) {
  const { data, t } = useApp();
  const [state, set] = useState<any>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    api(route, undefined, c.signal)
      .then((result) => {
        if (!c.signal.aborted) set({ route, result });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ route, error: true, reason: e.message });
      });
    return () => c.abort();
  }, [route, data.revision, attempt]);
  if (state.route !== route || !state.result)
    return {
      wait: (
        <p role="status">
          {state.route === route && state.error ? (
            <>
              {state.reason === 'busy'
                ? t('Другая операция ещё выполняется.', 'Another operation is in progress.')
                : state.reason === 'denied'
                  ? t('Сеанс завершён. Откройте приложение заново.', 'Session expired. Reopen the app.')
                  : state.reason === 'invalid_sort'
                    ? t('Выберите другую сортировку.', 'Choose a different sort order.')
                    : t('Не удалось загрузить данные. Проверьте соединение.', 'Could not load data. Check your connection.')}{' '}
              <button onClick={() => retry((x) => x + 1)}>{t('Повторить', 'Retry')}</button>
            </>
          ) : (
            t('Загрузка…', 'Loading…')
          )}
        </p>
      ),
    };
  return state;
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function EventList({ items, compact = false }: any) {
  const { t, label, when, run, go } = useApp();
  return (
    <div className={'events' + (compact ? ' brief' : '')}>
      {items.map((item: any) => {
        const Icon = item.kind === 'created' ? CirclePlus : item.kind === 'target' ? Target : item.kind === 'updated' ? PencilLine : Bell;
        return (
          <div key={item.id} className={'eventrow' + (item.seen ? ' seen' : '')}>
            <button
              className="story"
              onClick={() => {
                if (!item.seen) run('read', { ids: [item.id] });
                if (item.entity) go('catalog', 'entry=' + item.entity);
              }}
            >
              <span className="stamp">
                <Icon />
                {!item.seen && <i className="dot fresh" />}
              </span>
              <span>
                <b>{item.title || label(item.kind)}</b>
                {item.text && <small className="eventtext">{item.text}</small>}
                {item.entity && (
                  <small>
                    {label(item.kind)} · #{item.entity}
                  </small>
                )}
              </span>
              <small>{when(item.ts)}</small>
            </button>
            {!compact &&
              (!item.seen ? (
                <button title={t('Прочитано', 'Mark read')} onClick={() => run('read', { ids: [item.id] })}>
                  <Check />
                </button>
              ) : (
                <Check aria-label={t('Прочитано', 'Read')} />
              ))}
          </div>
        );
      })}
    </div>
  );
}

export function Segment({ value, choose, options, title }: any) {
  const { p, glassReady } = useApp();
  if (p.motion && p.glass && !matchMedia('(prefers-reduced-motion: reduce)').matches && !matchMedia('(prefers-reduced-transparency: reduce)').matches)
    return (
      <GlassTabs
        lensReady={glassReady}
        size="sm"
        aria-label={title}
        value={value}
        onValueChange={choose}
        options={options.map(([value, label]: any) => ({ value, label }))}
      />
    );
  return (
    <div role="group" aria-label={title} className="segment">
      {options.map(([k, v]: any) => (
        <button key={k} aria-pressed={value === k} className={value === k ? 'active' : ''} onClick={() => choose(k)}>
          {v}
        </button>
      ))}
    </div>
  );
}
import { GlassTabs } from '../../web/src/components/liquid-glass';
export function MiniLine({ values }: { values: (number | null)[] }) {
  const nums = values.filter((x): x is number => x != null);
  const min = Math.min(...nums),
    span = Math.max(...nums) - min;
  const points = values.map((v, i) =>
    v === null ? null : [values.length === 1 ? 98 : 2 + (i * 96) / (values.length - 1), span ? 28 - ((v - min) * 24) / span : 16]
  );
  return (
    <svg className="spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path stroke="currentColor" opacity=".23" strokeDasharray="2 3" d="M0 16H100" />
      <path
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        d={points.map((a, i) => (a ? (points[i - 1] ? 'L' : 'M') + a.join(' ') : '')).join(' ')}
      />
      {points.map((a, i) => (a && (!points[i + 1] || !points[i - 1]) ? <circle key={i} cx={a[0]} cy={a[1]} r="1.6" fill="currentColor" /> : null))}
    </svg>
  );
}
