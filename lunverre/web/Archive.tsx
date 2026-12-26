import { useState, useEffect } from 'react';
import { Paperclip, FileText, Download, ChevronRight, ChevronLeft, UserRound, Trash2, ArrowDownLeft, Search, ReceiptText, Gift, Inbox } from 'lucide-react';
import { useApp, useData, Dialog, download, api, headers, Segment, MiniLine } from './core';

function Order({ row: x, close }: any) {
  const { t, when, busy, run, notify, p } = useApp();
  const [note, set] = useState(x.note),
    [remove, ask] = useState<number | null>(null),
    [confirm, discard] = useState(false);
  const act = (action: string, args: any) => run('order', { action, ref: x.ref, ...args });
  async function attach(file?: File) {
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024 || !/\.(jpe?g|png)$/i.test(file.name)) throw Error();
      const reader = new FileReader();
      const content = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await act('attach', { name: file.name, content });
    } catch {
      notify(t('Выберите PNG или JPEG до 5 МБ', 'Select a PNG or JPEG up to 5 MB'));
    }
  }
  async function retrieve(f: any) {
    try {
      const res = await fetch('/api/file?id=' + f.id, { headers });
      if (!res.ok) throw Error();
      download(await res.blob(), /\.(jpe?g|png)$/i.test(f.name) ? f.name : f.name + '.bin');
    } catch {
      notify(t('Файл недоступен', 'File unavailable'));
    }
  }
  return (
    <Dialog title={t('Заказ №', 'Order #') + x.ref} kind="sheet" close={() => (note === x.note ? close() : discard(true))}>
      <div className="row">
        <small>{when(x.ts)}</small>
        <span className="chip">{x.status || '—'}</span>
      </div>
      <strong className="measure">{x.total != null ? x.total.toLocaleString(p.lang) + ' ₽' : '—'}</strong>
      <label>
        {t('Заметка о заказе', 'Order note')}
        <textarea value={note} maxLength={4000} onChange={(e) => set(e.target.value)} />
      </label>
      <button
        className="primary"
        disabled={busy || note === x.note}
        onClick={async () => {
          if (await act('note', { note, version: x.version })) close();
        }}
      >
        {t('Сохранить заметку', 'Save note')}
      </button>
      <h2>
        <Paperclip />
        {t('Вложения', 'Attachments')} · {x.files.length}
      </h2>
      {x.files.map((f: any) => (
        <div key={f.id} className="row">
          <button onClick={() => retrieve(f)}>
            <Download />
            {f.name} · {Math.ceil(f.size / 1024)} KB
          </button>
          <button aria-label={t('Удалить вложение', 'Remove attachment')} onClick={() => ask(f.id)}>
            <Trash2 />
          </button>
        </div>
      ))}
      <label className="button">
        <Paperclip />
        {t('Прикрепить изображение', 'Attach image')}
        <input
          type="file"
          className="sr-only"
          disabled={busy}
          accept="image/png,image/jpeg"
          onChange={(e) => {
            attach(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      <small>PNG / JPEG · 5 MB</small>
      {remove != null && (
        <Dialog title={t('Удалить вложение?', 'Remove attachment?')} close={() => ask(null)}>
          <button
            onClick={async () => {
              if (await act('remove', { id: remove })) ask(null);
            }}
          >
            {t('Удалить', 'Delete')}
          </button>
        </Dialog>
      )}
      {confirm && (
        <Dialog title={t('Закрыть без сохранения?', 'Discard note?')} close={() => discard(false)}>
          <button onClick={close}>{t('Отбросить', 'Discard')}</button>
        </Dialog>
      )}
    </Dialog>
  );
}
function RecordEditor({ kind, close, complete }: any) {
  const { t, p, run, busy } = useApp();
  const [operationId] = useState(() => crypto.randomUUID());
  const bonus = kind === 'bonus_log',
    accounts = kind === 'nfa_accounts';
  const amount = kind === 'orders' || bonus;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: p.tz }).format(Date.now());
  const title = accounts ? t('Название профиля', 'Profile name') : bonus ? t('Операция', 'Reference') : t('Номер заказа', 'Order number');
  return (
    <Dialog
      title={t('Добавить в архив', 'Add to archive')}
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="archive-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          if (
            await run('record', {
              operationId,
              kind,
              ref: form.get('ref'),
              status: accounts ? t('Архив', 'Archived') : form.get('status'),
              amount: amount ? Number(form.get('amount')) : null,
              date: form.get('date'),
            })
          )
            complete();
        }}
      >
        <label>
          {title}
          <input name="ref" maxLength={80} required />
        </label>
        {accounts ? (
          <small>{t('Укажите только название. Не вводите логин или пароль.', 'Enter a display name only. Never include sign-in details.')}</small>
        ) : (
          <label>
            {t('Статус', 'Status')}
            <input name="status" required maxLength={60} defaultValue={t('Завершён', 'Complete')} />
          </label>
        )}
        {amount && (
          <label>
            {bonus ? t('Изменение баллов', 'Points change') : t('Сумма · ₽', 'Amount · ₽')}
            <input name="amount" type="number" step="0.01" required min={bonus ? undefined : 0} />
          </label>
        )}
        <label>
          {t('Дата', 'Date')}
          <input type="date" name="date" required min="1900-01-01" max="2200-01-01" defaultValue={today} />
        </label>
        <button className="primary" type="submit" disabled={busy}>
          {t('Сохранить', 'Save')}
        </button>
      </form>
    </Dialog>
  );
}
function csvCell(value: unknown) {
  const s = typeof value === 'number' ? String(value) : String(value ?? '').replace(/^\s*[=+\-@]/, "'$&");
  return '"' + s.replaceAll('"', '""') + '"';
}
export function Archive({ section }: any) {
  const { t, when, p, go, notify } = useApp();
  const orders = section === 'orders',
    bonus = section === 'bonus',
    accounts = section === 'accounts';
  const params = new URLSearchParams(location.search);
  const refund = params.get('refund') === '1';
  const kind = orders ? (refund ? 'refund_requests' : 'orders') : bonus ? 'bonus_log' : 'nfa_accounts';
  const offset = Number(params.get('offset')) || 0;
  const [adding, add] = useState(false);
  const [id, open] = useState<number | null>(null),
    [exporting, working] = useState(false);
  const filter = (patch: any) => {
    for (const [k, v] of Object.entries({ offset: 0, ...patch })) v ? params.set(k, String(v)) : params.delete(k);
    go(section, params.toString(), true);
  };
  const options = new URLSearchParams({ kind, term: params.get('term') || '', status: params.get('status') || '' });
  for (const k of ['from', 'until']) if (params.get(k)) options.set(k, params.get(k)!);
  const url = 'records?' + options;
  const { result: r, wait } = useData(url + '&offset=' + offset);
  const active = r?.rows.find((x: any) => x.id === id);
  const format = (v: number) => (v == null ? '—' : v.toLocaleString(p.lang) + (bonus ? '' : ' ₽'));
  async function csv() {
    working(true);
    try {
      const rows = ['ID,Status,Amount,Date'];
      for (let off = 0; off < r.total; off += 48) {
        const page = await api(url + '&offset=' + off + '&revision=' + r.revision);
        for (const x of page.rows) rows.push([x.ref, x.status, x.total, x.ts ? new Date(x.ts).toISOString() : ''].map(csvCell).join(','));
      }
      download(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), kind + '.csv');
    } catch {
      notify(t('Не удалось выгрузить архив. Повторите экспорт.', 'Could not save this archive. Retry export.'));
    } finally {
      working(false);
    }
  }
  return (
    <>
      <div className="row">
        {orders ? (
          <Segment
            value={refund ? '1' : '0'}
            title={t('Тип', 'Type')}
            choose={(v: string) => filter({ refund: v, status: '', term: '' })}
            options={[
              ['0', t('Заказы', 'Orders')],
              ['1', t('Возвраты', 'Refunds')],
            ]}
          />
        ) : (
          <h2>{t('Локальный архив', 'Local archive')}</h2>
        )}
        <div className="wrap">
          <button disabled={exporting || !r?.total} onClick={csv}>
            <Download />
            {exporting ? t('Сохранение…', 'Saving…') : t('Экспорт CSV', 'Export CSV')}
          </button>
          <button className="primary" onClick={() => add(true)}>
            {t('Добавить в архив', 'Add to archive')}
          </button>
        </div>
      </div>
      {adding && (
        <RecordEditor
          kind={kind}
          close={() => add(false)}
          complete={() => {
            add(false);
            filter({ term: '', from: '', until: '', status: '' });
          }}
        />
      )}
      {bonus && r && (
        <section className="panel rewards">
          <div>
            <div className="kicker">
              <Gift />
              {t('Сумма за период', 'Total in period')}
            </div>
            <strong>{format(r.amount)}</strong>
            <small>
              {t('Операций', 'Transactions')} · {r.total}
            </small>
          </div>
          {r.rows.length > 1 && (
            <div>
              <MiniLine values={r.rows.map((x: any) => x.total).reverse()} />
              <small>{t('Динамика на странице', 'On this page')}</small>
            </div>
          )}
        </section>
      )}
      <div className="wrap tools">
        <label className="search">
          <Search />
          <input
            aria-label={t('Номер', 'Number')}
            placeholder={t('Поиск по номеру', 'Search by number')}
            maxLength={200}
            value={options.get('term')!}
            onChange={(e) => filter({ term: e.target.value })}
          />
        </label>
        {!accounts && (
          <select aria-label={t('Статус', 'Status')} value={options.get('status')!} onChange={(e) => filter({ status: e.target.value })}>
            <option value="">{t('Все статусы', 'All statuses')}</option>
            {(r?.statuses || [options.get('status')]).filter(Boolean).map((s: string) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {['from', 'until'].map((k) => (
          <label key={k} className="line">
            <small>{k === 'from' ? t('С', 'From') : t('По', 'To')}</small>
            <input type="date" value={options.get(k) || ''} onChange={(e) => filter({ [k]: e.target.value })} />
          </label>
        ))}
        {!!Array.from(options.values()).slice(1).filter(Boolean).length && (
          <button onClick={() => filter({ from: '', until: '', status: '', term: '' })}>{t('Сбросить', 'Reset')}</button>
        )}
      </div>
      {wait || (
        <>
          <div className="row pagination">
            <small>
              {t('Записей', 'Records')} · {r.total}
              {r.latest ? '   /   ' + t('Последняя', 'Latest') + ' · ' + when(r.latest) : ''}
            </small>
            {r.total > 48 && (
              <div className="wrap">
                <button disabled={offset < 48} onClick={() => filter({ offset: offset - 48 })} aria-label={t('Назад', 'Back')}>
                  <ChevronLeft />
                </button>
                <small>
                  {offset / 48 + 1} / {Math.ceil(r.total / 48)}
                </small>
                <button aria-label={t('Дальше', 'Next')} disabled={offset + 48 >= r.total} onClick={() => filter({ offset: offset + 48 })}>
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
          {!r.rows.length ? (
            <section className="panel empty">
              <Inbox />
              <h2>{t('Записей нет', 'No records')}</h2>
              <p>{t('Здесь отображается история из локального архива.', 'Your local archive history appears here.')}</p>
            </section>
          ) : accounts ? (
            <div className="cards">
              {r.rows.map((x: any) => (
                <article className="panel identity" key={x.id}>
                  <span className="stamp">
                    <UserRound />
                  </span>
                  <div>
                    <h2>#{x.ref}</h2>
                    <small>{when(x.ts)}</small>
                  </div>
                  <span className="chip">{t('Архив', 'Archived')}</span>
                </article>
              ))}
            </div>
          ) : (
            <div className="panel ledger">
              {r.rows.map((x: any) => {
                const Tag = x.files ? 'button' : 'div',
                  Icon = bonus ? Gift : refund ? ArrowDownLeft : ReceiptText;
                return (
                  <Tag key={x.id} className="archive-row" onClick={x.files ? () => open(x.id) : undefined}>
                    <span className="stamp">
                      <Icon />
                    </span>
                    <span className="number">
                      <b>#{x.ref}</b>
                      <small>{when(x.ts)}</small>
                    </span>
                    <span className="extras">
                      {x.note && <FileText />}
                      {!!x.files?.length && (
                        <>
                          <Paperclip />
                          {x.files.length}
                        </>
                      )}
                    </span>
                    <span className="chip">{x.status || '—'}</span>
                    {!refund && (
                      <strong>
                        {bonus && x.total > 0 ? '+' : ''}
                        {format(x.total)}
                      </strong>
                    )}
                    {x.files && <ChevronRight />}
                  </Tag>
                );
              })}
            </div>
          )}
          {active && <Order key={id} row={active} close={() => open(null)} />}
        </>
      )}
    </>
  );
}
