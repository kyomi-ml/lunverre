import { useEffect, useState } from 'react';
import {
  DatabaseBackup,
  Download,
  RefreshCw,
  PanelsTopLeft,
  Settings2,
  Bell,
  ArchiveRestore,
  HardDrive,
  ShieldCheck,
  CheckCheck,
  Globe2,
  CloudMoon,
  FolderClock,
  CalendarClock,
  Import,
  Monitor,
  Layers3,
  Trash2,
} from 'lucide-react';
import { sections } from '../shared';
import { useApp, useData, Dialog, EventList, download, api, Segment } from './core';
import { Wave } from './Frame';
export { Archive } from './Archive';

function Pause() {
  const { t, p, save, when } = useApp();
  const [, tick] = useState(0);
  const left = p.snoozeUntil - Date.now();
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => tick((x) => x + 1), Math.min(2147483647, left + 1));
    return () => clearTimeout(id);
  }, [p.snoozeUntil]);
  return (
    <button onClick={() => save({ snoozeUntil: left > 0 ? 0 : Date.now() + 3600000 })}>
      <CloudMoon />
      {left > 0 ? t('Возобновить', 'Resume') + ' · ' + when(p.snoozeUntil) : t('Тишина на час', 'Mute for an hour')}
    </button>
  );
}
export function Notifications() {
  const { t, p, run, go, data } = useApp();
  const unread = new URLSearchParams(location.search).get('unread') === '1';
  const [cursor, set] = useState<number[]>([]);
  const { result: r, wait } = useData('notifications?unread=' + +unread + '&before=' + (cursor.at(-1) || Number.MAX_SAFE_INTEGER));
  const groups = new Map<string, any[]>();
  const date = new Intl.DateTimeFormat(p.lang, { dateStyle: 'long', timeZone: p.tz });
  for (const x of r?.items || []) {
    const key = date.format(x.ts);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(x);
  }
  const unseen = r?.items.filter((x: any) => !x.seen).map((x: any) => x.id) || [];
  function jump(a: number[]) {
    set(a);
    document.querySelector('main')?.scrollTo(0, 0);
  }
  return (
    <>
      <div className="row">
        <Segment
          title={t('Тип событий', 'Filter events')}
          value={unread ? '1' : '0'}
          options={[
            ['0', t('Все', 'All')],
            ['1', t('Новые', 'New') + ' · ' + data.unread],
          ]}
          choose={(v: string) => {
            jump([]);
            go('notifications', 'unread=' + v, true);
          }}
        />
        <Pause />
      </div>
      <div className="row">
        <div className="wrap">
          <button disabled={!unseen.length} onClick={() => run('read', { ids: unseen })}>
            <CheckCheck />
            {t('Прочитать показанные', 'Mark displayed as read')}
          </button>
          <button disabled={!data.unread} onClick={() => run('read', { upTo: data.recent[0].id })}>
            {t('Прочитать все', 'Mark all as read')}
          </button>
        </div>
        <div className="wrap">
          <button disabled={!cursor.length} onClick={() => jump(cursor.slice(0, -1))} aria-label={t('Назад', 'Back')}>
            ←
          </button>
          <small>{cursor.length + 1}</small>
          <button aria-label={t('Далее', 'Next')} disabled={!r?.hasMore} onClick={() => jump([...cursor, r.nextCursor])}>
            →
          </button>
        </div>
      </div>
      {wait ||
        (!groups.size ? (
          <div className="panel empty">
            <Bell />
            <h2>{t('Новых событий нет', 'No new events')}</h2>
          </div>
        ) : (
          Array.from(groups).map(([k, items]) => (
            <section className="panel" key={k}>
              <h2>{k}</h2>
              <EventList items={items} />
            </section>
          ))
        ))}
    </>
  );
}

function Transfer() {
  const { t, run, notify } = useApp();
  const [draft, set] = useState<any>(null);
  async function upload(f?: File) {
    if (!f) return;
    try {
      if (f.size > 7 * 1024 * 1024) throw Error();
      const content = JSON.parse(await f.text());
      const summary = await api('preview', content);
      set({ ...summary, content });
    } catch {
      notify(t('Проверьте формат JSON и размер файла до 7 МБ', 'Check the JSON format and 7 MB size limit'));
    }
  }
  return (
    <div className="panel">
      <h2>
        <ArchiveRestore />
        {t('Перенос настроек', 'Transfer preferences')}
      </h2>
      <p>
        {t(
          'В файл попадут настройки, пресеты, запросы и заметки наблюдения. Храните его в безопасном месте.',
          'This file contains settings, presets, searches and watch notes. Keep it private.'
        )}
      </p>
      <div className="wrap">
        <button
          onClick={async () => {
            try {
              download(new Blob([JSON.stringify(await api('settings'))], { type: 'application/json' }), 'Lunverre.json');
            } catch {
              notify(t('Ошибка экспорта', 'Export failed'));
            }
          }}
        >
          <Download />
          {t('Экспорт JSON', 'Export JSON')}
        </button>
        <label className="button">
          <Import />
          {t('Импорт', 'Import')}
          <input
            className="sr-only"
            type="file"
            accept=".json"
            onChange={(e) => {
              upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {draft && (
        <Dialog title={t('Применить настройки из файла?', 'Import settings?')} close={() => set(null)}>
          <p>{draft.legacy ? 'NFA Hub 2.5' : 'Lunverre 3.2'}</p>
          <p>
            {t('Пресетов', 'Presets')} · {draft.presets}
            <br />
            {t('Новые наблюдения', 'New watch items')} · {draft.added}
            <br />
            {t('Уже есть, без изменений', 'Existing, unchanged')} · {draft.present}
          </p>
          <small>
            {t('Настройки и пресеты заменятся. Сначала будет создана резервная копия.', 'Preferences and presets will be replaced after creating a backup.')}
          </small>
          <button
            className="primary"
            onClick={async () => {
              if (await run('import', draft)) set(null);
            }}
          >
            {t('Применить', 'Apply')}
          </button>
        </Dialog>
      )}
    </div>
  );
}
export function Settings() {
  const { t, p, save, label, startup, changeStartup, go, busy } = useApp();
  const [draft, preview] = useState<any>({});
  async function update(k: string, value: any) {
    if (busy) return;
    preview({ [k]: value });
    try {
      await save({ [k]: value });
    } finally {
      preview({});
    }
  }
  const pages: any[] = [
    ['general', Settings2, t('Основные', 'General')],
    ['look', PanelsTopLeft, t('Оформление', 'Appearance')],
    ['alerts', Bell, label('notifications')],
    ['storage', HardDrive, t('Данные', 'Data')],
  ];
  const current = pages.find((x) => x[0] === new URLSearchParams(location.search).get('pane')) || pages[0];
  const pane = current[0];
  const flags: any = {
    lang: [
      t('Язык', 'Language'),
      [
        ['ru', 'Русский'],
        ['en', 'English'],
      ],
    ],
    startPage: [t('Стартовая страница', 'Start page'), sections.map((s) => [s, label(s)])],
    closeBehavior: [
      t('При закрытии окна', 'On close'),
      [
        ['tray', t('В системный трей', 'Hide to tray')],
        ['exit', t('Завершить приложение', 'Quit')],
      ],
    ],
    tz: [t('Часовой пояс', 'Time zone'), Array.from(new Set([p.tz, 'UTC', ...Intl.supportedValuesOf('timeZone')])).map((v) => [v, v])],
    density: [
      t('Плотность', 'Density'),
      [
        ['normal', t('Обычная', 'Normal')],
        ['compact', t('Компактная', 'Compact')],
      ],
    ],
    motion: [t('Анимации', 'Motion')],
    background: [t('Движение фона', 'Background motion')],
    glass: ['Liquid Glass'],
    quietHours: [t('Тихие часы · 23:00–08:00', 'Quiet hours · 23:00–08:00')],
    popups: [t('Уведомления Windows в трее', 'Windows tray notifications')],
    paused: [t('Пауза фоновых задач и оповещений', 'Pause background tasks and popups')],
    autoBackup: [t('Ежедневные резервные копии', 'Daily backups')],
  };
  function fields(...keys: string[]) {
    return (
      <div>
        {keys.map((k) => {
          const [name, opts] = flags[k];
          return (
            <label key={k} className="row setting">
              {name}
              {opts ? (
                <select aria-label={name} value={draft[k] ?? p[k]} disabled={busy} onChange={(e) => update(k, e.target.value)}>
                  {opts.map(([key, l]: any) => (
                    <option key={key} value={key}>
                      {l}
                    </option>
                  ))}
                </select>
              ) : (
                <input type="checkbox" checked={draft[k] ?? p[k]} disabled={busy} onChange={(e) => update(k, e.target.checked)} />
              )}
            </label>
          );
        })}
      </div>
    );
  }
  return (
    <div className="split presets preferences">
      <div className="panel stack">
        <div className="app-id">
          <img src="/mark.svg" alt="" width="44" />
          <div>
            <h2>Lunverre</h2>
            <small>Windows · 3.3.0</small>
          </div>
        </div>
        {pages.map(([s, I, name]) => (
          <button key={s} onClick={() => go('settings', 'pane=' + s)} className={pane === s ? 'active' : ''}>
            <I />
            {name}
          </button>
        ))}
      </div>
      <div key={pane} className="settings-body">
        {pane === 'general' ? (
          <>
            <section className="panel">
              <h2>
                <Monitor />
                {t('Приложение', 'Application')}
              </h2>
              {fields('startPage', 'closeBehavior')}
              {startup !== null && (
                <label className="row setting">
                  {t('Запускать при входе в Windows', 'Start when signing in to Windows')}
                  <input type="checkbox" checked={startup} onChange={(e) => changeStartup(e.target.checked)} />
                </label>
              )}
            </section>
            <section className="panel">
              <h2>
                <Globe2 />
                {t('Язык и регион', 'Language and region')}
              </h2>
              {fields('lang', 'tz')}
            </section>
            <div className="panel">
              <h2>{t('Сочетания клавиш', 'Keyboard shortcuts')}</h2>
              {[
                [t('Быстрый переход', 'Quick access'), 'Ctrl K'],
                [t('Закрыть диалог', 'Close dialog'), 'Esc'],
                [t('Назад', 'Back'), 'Alt ←'],
              ].map(([n, k]) => (
                <div key={k} className="row">
                  <span>{n}</span>
                  <kbd>{k}</kbd>
                </div>
              ))}
            </div>
          </>
        ) : pane === 'look' ? (
          <>
            <div className="hero">
              <Wave />
              <div className="planet">
                <img src="/mark.svg" alt="" />
              </div>
              <div>
                <small>Lunverre</small>
                <h2>{t('Серебро и графит', 'Silver and graphite')}</h2>
              </div>
            </div>
            <section className="panel">
              <h2>{current[2]}</h2>
              {fields('density', 'glass', 'motion', 'background')}
              <button onClick={() => go('overview')}>{t('Перейти к виджетам', 'Go to widgets')}</button>
            </section>
          </>
        ) : pane === 'alerts' ? (
          <section className="panel">
            <h2>{current[2]}</h2>
            {fields('popups', 'quietHours')}
            <small>{p.tz}</small>
            <div className="wrap">
              <Pause />
            </div>
          </section>
        ) : (
          <>
            <section className="panel">
              <h2>
                <FolderClock />
                {t('Хранение', 'Storage')}
              </h2>
              {fields('autoBackup', 'paused')}
              <p>{t('При работе приложения сохраняются 14 последних автоматических копий.', 'The app keeps the 14 latest automatic backups while running.')}</p>
              <button onClick={() => go('admin')}>{t('Управление копиями', 'Manage backups')}</button>
            </section>
            <Transfer />
          </>
        )}
      </div>
    </div>
  );
}
function size(n: number) {
  return n < 1048576 ? Math.ceil(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(1) + ' GB';
}
export function System() {
  const { t, data, run, when, busy, notify, setCompare } = useApp();
  const { result, wait } = useData('copies'),
    { result: s, wait: status } = useData('stats'),
    { result: scanner, wait: scannerWait } = useData('nfa');
  const [copy, set] = useState<any>(null),
    [clean, ask] = useState<any>(null);
  const names: any = { manual: t('Вручную', 'Manual'), auto: t('Автоматически', 'Automatic'), restore: t('До изменения', 'Before change') };
  const sum = result?.reduce((a: number, c: any) => a + c.size, 0) || 0;
  return (
    <>
      <section className="panel">
        <div className="row">
          <h2>
            <ShieldCheck />
            {t('Локальный профиль', 'Local profile')}
          </h2>
          <button
            disabled={busy}
            onClick={async () => {
              if (await run('verify', {})) notify(t('Проверка базы пройдена', 'Database check passed'));
            }}
          >
            {t('Проверить базу', 'Check database')}
          </button>
        </div>
        {status || (
          <>
            <div className="watchSummary">
              {[
                [HardDrive, t('База', 'Database'), s.bytes],
                [FolderClock, t('Копии', 'Backups'), sum],
                [Layers3, t('Свободно', 'Free disk'), s.free],
              ].map(([I, name, n]: any) => (
                <div key={name}>
                  <I />
                  <span>{name}</span>
                  <b>{size(n)}</b>
                </div>
              ))}
            </div>
            <div className="row">
              <small>
                SQLite · {data.imported ? '2.5.0 → 3.3.0' : '3.3.0'} ·{' '}
                {s.encrypted ? t('База зашифрована', 'Database encrypted') : t('Без шифрования', 'Unencrypted')} · {t('Вложения', 'Attachments')}{' '}
                {size(s.fileBytes)}
              </small>
              <button onClick={() => ask({ ...s.cleanup, revision: data.revision })}>
                <Trash2 />
                {t('Очистка истории', 'Clean up history')}
              </button>
            </div>
          </>
        )}
      </section>
      <section className="panel">
        <div className="row">
          <h2>
            <Globe2 />
            {t('NFA-аккаунты', 'NFA accounts')}
          </h2>
          <button className="primary" disabled={busy || scanner?.scanning} onClick={() => run('nfa', { action: 'scan' })}>
            <RefreshCw />
            {scanner?.scanning ? t('Сканирую…', 'Scanning…') : t('Сканировать сейчас', 'Scan now')}
          </button>
        </div>
        {scannerWait ||
          (scanner && (
            <>
              <p>
                {t(
                  'Сканер забирает выдачу nfaaccounts.com в «Каталог»: название, цена и заметка с балансом и параметрами аккаунта.',
                  'The scanner imports nfaaccounts.com listings into Catalog: title, price and a note with balance and account details.'
                )}
              </p>
              <div className="wrap">
                <span className="chip">
                  {t('Аккаунтов', 'Accounts')} · {scanner.count}
                </span>
                <span className="chip">
                  {t('Последний скан', 'Last scan')} · {when(scanner.last?.at)}
                </span>
                {scanner.last && (
                  <span className="chip">
                    +{scanner.last.added} · {t('обновлено', 'updated')} {scanner.last.updated}
                  </span>
                )}
              </div>
              <small>
                {scanner.intervalMinutes
                  ? t('Автоскан каждые ' + scanner.intervalMinutes + ' мин', 'Auto-scan every ' + scanner.intervalMinutes + ' min')
                  : t('Автоскан выключен', 'Auto-scan is off')}
              </small>
              <p>
                {t('Курсы валют', 'Exchange rates')} ·{' '}
                {scanner.rateUpdatedAt ? when(scanner.rateUpdatedAt) : t('нет данных, пересчёт недоступен', 'unavailable, conversion disabled')}
                {scanner.rateUpdatedAt && scanner.rateStale ? t(' · устарели', ' · stale') : ''}
              </p>
              {scanner.error && (
                <p role="alert">
                  {t('Сканирование не удалось', 'Scan failed')}: {scanner.error}
                </p>
              )}
              {scanner.last && !scanner.last.complete && (
                <p>
                  {t(
                    'Получена только часть каталога. Статус отсутствующих лотов сохранён.',
                    'The scan was incomplete. Missing listings kept their previous status.'
                  )}
                </p>
              )}
            </>
          ))}
      </section>
      <section className="panel">
        <div className="row">
          <h2>
            <CalendarClock />
            {t('Резервные копии', 'Backups')}
          </h2>
          <button className="primary" disabled={busy} onClick={() => run('backup', {})}>
            <DatabaseBackup />
            {t('Создать копию', 'Back up')}
          </button>
        </div>
        <small>{t('Копии защищены ключом текущего пользователя Windows.', 'Backups use the current Windows user key.')}</small>
        {data.lastError && (
          <p role="alert">
            {data.lastError === 'archive_error'
              ? t('Ошибка операции с архивом', 'Archive operation failed')
              : t('Сбой фоновой синхронизации', 'Background sync failed')}
          </p>
        )}
        {wait ||
          (!result.length ? (
            <div className="empty">
              <DatabaseBackup />
              {t('Копий пока нет', 'No backups yet')}
            </div>
          ) : (
            <div>
              {result.map((r: any) => (
                <div className="row setting" key={r.name}>
                  <div>
                    {when(r.ts)}:{new Date(r.ts).getSeconds().toString().padStart(2, '0')}{' '}
                    <small>
                      {' '}
                      · {size(r.size)} · {r.legacy ? 'NFA Hub 2.5' : names[r.name.split('-')[0]]}
                    </small>
                  </div>
                  <button onClick={() => set(r)}>
                    <RefreshCw />
                    {t('Восстановить', 'Restore')}
                  </button>
                </div>
              ))}
            </div>
          ))}
      </section>
      {copy && (
        <Dialog title={t('Восстановить профиль?', 'Restore profile?')} close={() => set(null)}>
          <p>
            {copy.legacy &&
              t(
                'Из 2.5 переносятся только локальные настройки, наблюдения, метки и архив. Каталог Lunverre будет заменён. ',
                'Only local settings, watches, marks and archive transfer from 2.5. This replaces the Lunverre catalog. '
              )}
            {when(copy.ts)} · {t('Перед заменой текущие данные сохранятся отдельной копией.', 'The current data will be backed up first.')}
          </p>
          <button
            disabled={busy}
            onClick={async () => {
              if (await run('restore', { name: copy.name })) {
                sessionStorage.removeItem('preset-draft');
                setCompare([]);
                set(null);
                notify(t('Копия восстановлена', 'Backup restored'));
              }
            }}
          >
            {t('Восстановить', 'Restore')}
          </button>
        </Dialog>
      )}
      {clean && (
        <Dialog title={t('История старше 90 дней', 'History older than 90 days')} close={() => ask(null)}>
          <p>
            {t('Прочитанные события', 'Read events')} · {clean.events}
            <br />
            {t('Замеры цен', 'Price samples')} · {clean.prices}
          </p>
          <small>
            {t(
              'Перед очисткой будет создана копия. Записи каталога и непрочитанные события сохранятся.',
              'A backup is taken first. Catalog items and unread events stay intact.'
            )}
          </small>
          <button
            disabled={busy || !(clean.events + clean.prices)}
            onClick={async () => {
              if (await run('cleanup', { revision: clean.revision })) ask(null);
            }}
          >
            {t('Очистить', 'Clean up')}
          </button>
        </Dialog>
      )}
    </>
  );
}
