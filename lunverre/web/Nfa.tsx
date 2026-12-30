import { useEffect, useState } from 'react';
import { RefreshCw, ShoppingCart, ExternalLink, Gift, KeyRound, Trash2, UserRound, ReceiptText } from 'lucide-react';
import { useApp, useData, Dialog, api } from './core';
import { Archive } from './Archive';

type Translate = (ru: string, en: string) => string;
type Failure = { ok: false; error?: string; message?: string };
type Preview =
  | Failure
  | {
      ok: true;
      choices: { id: number; eligible: boolean; balance: number; priority: number; site_username: string; refundsToday: number }[];
      price: number;
      noFunds: boolean;
      autoBuyerId: number | null;
    };
function failure(r: { error?: string; message?: string }, t: Translate) {
  if (r.error === 'token_invalid' || r.error === 'denied')
    return t('Доступ отклонён. Операция не подтверждена.', 'Access denied. The operation was not confirmed.');
  if (r.error === 'unconfirmed') return t('Статус неизвестен. Проверьте заказы перед повтором.', 'Status unknown. Check your orders before retrying.');
  if (r.error === 'sync_partial') return t('Данные обновлены частично. Повторите синхронизацию.', 'Some data could not be updated. Retry sync.');
  if (r.error === 'sync_failed')
    return t('Обновить данные не удалось. Проверьте подключение и привязку аккаунта.', 'Update failed. Check your connection and account link.');
  if (r.error === 'no_buyer_accounts') return t('Нет доступных привязанных аккаунтов.', 'No linked accounts are available.');
  if (r.error === 'busy') return t('Дождитесь завершения операции и повторите.', 'Wait for the current operation to finish and retry.');
  if (r.error === 'not_found') return t('Лот недоступен.', 'Listing is unavailable.');
  return (
    r?.message ||
    (r?.error === 'invalid_token' ? t('Неверный user_token', 'Invalid user_token') : t('Не удалось выполнить действие', 'Could not complete the action'))
  );
}

export function BuyDialog({ entry, close }: any) {
  const { t, notify, refresh, p } = useApp();
  const [preview, setPreview] = useState<Preview | null>(null),
    [chosen, choose] = useState<number | null>(null),
    [busy, loading] = useState(false),
    [result, set] = useState<any>(null),
    [message, say] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api('nfa', { action: 'buy-preview', id: entry.id }, controller.signal)
      .then((r: Preview) => {
        if (controller.signal.aborted) return;
        setPreview(r);
        if (!r.ok) return;
        if (r.autoBuyerId) choose(r.autoBuyerId);
        else if (r.choices?.length) choose(r.choices.find((c) => c.eligible)?.id ?? null);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setPreview({ ok: false, error: e.message });
      });
    return () => controller.abort();
  }, [entry.id]);
  async function buy(confirm = false) {
    loading(true);
    say('');
    try {
      const r = await api('nfa', {
        action: 'buy',
        id: entry.id,
        buyerAccountId: chosen,
        ...(confirm ? { confirm: true, confirmationToken: result?.confirmationToken } : {}),
      });
      if (r.requiresConfirmation) {
        set(r);
        say(t('Сайт просит подтвердить покупку.', 'The site asks to confirm the purchase.'));
      } else if (r.ok) {
        set(r);
        notify(t('Заказ создан', 'Order created'));
        await refresh();
      } else say(failure(r, t));
    } catch (e: any) {
      say(e.message);
    } finally {
      loading(false);
    }
  }
  const ready = result?.ok;
  return (
    <Dialog title={t('Купить на nfaaccounts.com', 'Buy on nfaaccounts.com')} close={close}>
      <h2>{entry.title}</h2>
      <strong className="measure">{(preview?.ok ? preview.price : (entry.price ?? 0)).toLocaleString(p.lang)} ₽</strong>
      {!preview ? (
        <p>{t('Проверяю привязанные NFA-аккаунты…', 'Checking linked NFA accounts…')}</p>
      ) : !preview.ok ? (
        <p role="alert">{failure(preview, t)}</p>
      ) : (
        <>
          {preview.noFunds && (
            <p role="alert">
              {t(
                'Ни на одном привязанном аккаунте не хватает баланса. Пополните баланс на сайте или выберите другой аккаунт.',
                'No linked account has enough balance. Top up the account or pick another.'
              )}
            </p>
          )}
          <fieldset className="buyers">
            <legend>{t('Кто оплачивает', 'Who pays')}</legend>
            {preview.choices.map((a) => (
              <label key={a.id} className="row">
                <input
                  type="radio"
                  checked={chosen === a.id}
                  disabled={busy || ready || !a.eligible}
                  onChange={() => {
                    choose(a.id);
                    set(null);
                    say('');
                  }}
                />
                <span>
                  {a.site_username || 'NFA-' + a.id} · {Math.round(a.balance || 0)} ₽ · {t('приоритет', 'priority')} {a.priority} ·{' '}
                  {t('возвратов сегодня', 'refunds today')} {a.refundsToday}
                </span>
              </label>
            ))}
          </fieldset>
          {ready ? (
            <p>
              {t('Заказ', 'Order')} #{result.orderId}{' '}
              {result.orderUrl && (
                <a href={result.orderUrl} target="_blank" rel="noreferrer">
                  {t('Открыть на сайте', 'Open on site')} <ExternalLink />
                </a>
              )}
            </p>
          ) : (
            <>
              {message && <p role="alert">{message}</p>}
              <button className="primary" disabled={busy || !chosen} onClick={() => buy(!!result?.requiresConfirmation)}>
                <ShoppingCart />
                {busy ? t('Оформляю…', 'Placing…') : result?.requiresConfirmation ? t('Подтвердить покупку', 'Confirm purchase') : t('Купить', 'Buy')}
              </button>
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

export function NfaAccounts() {
  const { t, notify, refresh, p, busy } = useApp();
  const { result: view, wait } = useData('nfa?view=accounts');
  const [token, setToken] = useState(''),
    [busyAction, load] = useState(''),
    [replacing, replace] = useState<any>(null),
    [next, setNext] = useState('');
  async function act(payload: any) {
    load(payload.action ?? 'x');
    try {
      const r = await api('nfa', payload);
      await refresh();
      if (r?.ok === false) notify(failure(r, t));
      return r;
    } catch (e: any) {
      notify(e.message === 'busy' ? t('Дождитесь завершения операции', 'Wait for the current operation') : e.message);
      return null;
    } finally {
      load('');
    }
  }
  async function add() {
    const r = await act({ action: 'account-add', token });
    if (r?.ok) setToken('');
  }
  return (
    <>
      <section className="panel">
        <div className="row">
          <h2>
            <KeyRound />
            {t('NFA-аккаунты · user_token', 'NFA accounts · user_token')}
          </h2>
          <button disabled={!!busyAction || busy} onClick={() => act({ action: 'accounts-refresh' })}>
            <RefreshCw />
            {t('Обновить балансы', 'Refresh balances')}
          </button>
        </div>
        <p>
          {t(
            'user_token — бесплатный токен личного кабинета nfaaccounts.com. Войдите на сайт → F12 → Application → Local Storage → nfaaccounts.com → user_token. Ключ API за 1000 ₽ не нужен.',
            'user_token is the free token of your nfaaccounts.com account. Sign in → F12 → Application → Local Storage → nfaaccounts.com → user_token.'
          )}
        </p>
        <div className="wrap">
          <input
            type="password"
            autoComplete="off"
            aria-label="user_token"
            maxLength={500}
            value={token}
            placeholder="user_token"
            onChange={(e) => setToken(e.target.value)}
          />
          <button className="primary" disabled={!token.trim() || !!busyAction} onClick={add}>
            {t('Привязать', 'Link')}
          </button>
        </div>
        <small>
          {t(
            'Токен хранится зашифрованным для текущего пользователя Windows. В ответах API он не показывается.',
            'The token is stored encrypted for the current Windows user and is never shown by the API.'
          )}
        </small>
      </section>
      {wait ||
        (!view.accounts.length ? (
          <section className="panel empty">
            <UserRound />
            <h2>{t('NFA-аккаунт не привязан', 'No NFA account linked')}</h2>
            <p>
              {t(
                'Подбор и сканирование работают без него. Для покупки, бонусов и возвратов нужен user_token.',
                'Matching and scanning work without it. Buying, bonuses, and refunds need a user_token.'
              )}
            </p>
          </section>
        ) : (
          <div className="cards">
            {view.accounts.map((a: any) => (
              <article className="panel identity" key={a.id}>
                <span className="stamp">
                  <UserRound />
                </span>
                <div>
                  <h2>{a.site_username || 'NFA-' + a.id}</h2>
                  <small>
                    {t('Баланс', 'Balance')}: <b>{(Number(a.balance) || 0).toLocaleString(p.lang)} ₽</b> · {t('токен', 'token')} …{a.token_tail}
                    {a.token_invalid ? ' · ' + t('токен недействителен', 'token invalid') : ''}
                  </small>
                  {a.last_error && <small role="alert">{a.last_error}</small>}
                </div>
                <label className="line">
                  <small>{t('Приоритет', 'Priority')}</small>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    defaultValue={a.priority}
                    disabled={!!busyAction}
                    onBlur={(e) => Number(e.target.value) !== a.priority && act({ action: 'account-priority', id: a.id, priority: Number(e.target.value) })}
                  />
                </label>
                <div className="wrap">
                  <button
                    onClick={() => {
                      setNext('');
                      replace(a);
                    }}
                  >
                    {t('Заменить токен', 'Replace token')}
                  </button>
                  <button
                    aria-label={t('Удалить аккаунт', 'Remove account')}
                    onClick={() => window.confirm(t('Удалить привязку?', 'Remove the link?')) && act({ action: 'account-remove', id: a.id })}
                  >
                    <Trash2 />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ))}
      {replacing && (
        <Dialog title={t('Новый user_token', 'New user_token')} close={() => replace(null)}>
          <input type="password" autoComplete="off" aria-label="user_token" maxLength={500} value={next} onChange={(e) => setNext(e.target.value)} />
          <button
            className="primary"
            disabled={!next.trim() || !!busyAction}
            onClick={async () => {
              if ((await act({ action: 'account-token', id: replacing.id, token: next }))?.ok) replace(null);
            }}
          >
            {t('Сохранить', 'Save')}
          </button>
        </Dialog>
      )}
      {!wait && (
        <small>
          {t('Всего на балансах:', 'Total balance:')} <b>{Math.round(view.totalBalance || 0).toLocaleString(p.lang)} ₽</b> · {t('рабочих', 'valid')}{' '}
          {view.valid} · {t('недействительных', 'invalid')} {view.invalid}
        </small>
      )}
      <section className="panel">
        <h2>{t('Архив аккаунтов', 'Account archive')}</h2>
        <Archive section="accounts" />
      </section>
    </>
  );
}

export function NfaBonus() {
  const { t, refresh, p, notify } = useApp();
  const { result: view, wait } = useData('nfa?view=bonus');
  const [busyAction, load] = useState(false);
  async function collect() {
    load(true);
    try {
      const r = await api('nfa', { action: 'bonus' });
      await refresh();
      if (r?.ok === false) notify(failure(r, t));
      else notify(t('Бонусы: начислено ' + Math.round(r.total || 0) + ' ₽', 'Bonus claimed: ' + Math.round(r.total || 0) + ' ₽'));
    } catch (e: any) {
      notify(e.message);
    } finally {
      load(false);
    }
  }
  const stamp = (x: any) => (x ? new Date(x).toLocaleString(p.lang) : '—');
  return (
    <>
      <section className="panel rewards">
        <div>
          <div className="kicker">
            <Gift />
            {t('Бонусы за всё время', 'Bonuses all time')}
          </div>
          <strong>{Math.round(view?.total || 0).toLocaleString(p.lang)} ₽</strong>
          <small>
            {t('Начислений', 'Claims')} · {view?.claims ?? 0}
          </small>
        </div>
        <div className="wrap">
          <button className="primary" disabled={busyAction || !view?.accounts?.length} onClick={collect}>
            <Gift />
            {busyAction ? t('Собираю…', 'Collecting…') : t('Собрать бонусы сейчас', 'Claim bonuses now')}
          </button>
          <small>
            {view?.automatic
              ? t('Автосбор каждые 30 минут, пока приложение запущено.', 'Auto-collected every 30 min while the app is running.')
              : t('Автосбор выключен или приостановлен.', 'Auto-collection is off or paused.')}
          </small>
        </div>
      </section>
      {wait ||
        (!view.accounts.length ? (
          <section className="panel empty">
            <Gift />
            <h2>{t('Сначала привяжите NFA-аккаунт', 'Link an NFA account first')}</h2>
          </section>
        ) : (
          <div className="cards">
            {view.accounts.map((a: any) => (
              <article className="panel identity" key={a.id}>
                <span className="stamp">
                  <Gift />
                </span>
                <div>
                  <h2>{a.site_username || 'NFA-' + a.id}</h2>
                  <small>
                    {t('Статус', 'Status')} · {a.bonus_status || '—'} · {t('серия', 'streak')} {a.bonus_streak || 0} · {stamp(a.bonus_at)}
                  </small>
                </div>
              </article>
            ))}
          </div>
        ))}
      {!!view?.logs?.length && (
        <section className="panel ledger">
          {view.logs.slice(0, 80).map((x: any) => (
            <div className="archive-row" key={x.id}>
              <span className="stamp">
                <Gift />
              </span>
              <span className="number">
                <b>{x.message || '—'}</b>
                <small>{stamp(x.ts)}</small>
              </span>
              <strong>{x.ok ? '+' + Math.round(x.amount || 0) + ' ₽' : '—'}</strong>
            </div>
          ))}
        </section>
      )}
      <section className="panel">
        <h2>{t('Архив бонусов', 'Bonus archive')}</h2>
        <Archive section="bonus" />
      </section>
    </>
  );
}

function SensitiveFields({ item, revision }: { item: { id: number; hasSensitive: boolean }; revision: number }) {
  const { t } = useApp();
  const [shown, reveal] = useState(false);
  const [values, setValues] = useState<{ login?: string; password?: string; account_key?: string; locked?: boolean } | null>(null);
  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    const hide = () => {
      controller.abort();
      setValues(null);
      reveal(false);
    };
    const timer = window.setTimeout(hide, 30000);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    api('nfa?view=orders&item=' + item.id + '&revision=' + revision, undefined, controller.signal)
      .then(({ login, password, account_key, locked }) => {
        if (!controller.signal.aborted) setValues({ login, password, account_key, locked });
      })
      .catch(() => {
        if (!controller.signal.aborted) setValues({ locked: true });
      });
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [shown, item.id, revision]);
  const fields = [
    [t('Логин', 'Login'), values?.login],
    [t('Пароль', 'Password'), values?.password],
    [t('Ключ лоадера', 'Loader key'), values?.account_key],
  ];
  if (!item.hasSensitive) return null;
  return (
    <div>
      <button
        aria-expanded={shown}
        onClick={() => {
          setValues(null);
          reveal(!shown);
        }}
      >
        {shown ? t('Скрыть данные', 'Hide sensitive data') : t('Показать данные', 'Show sensitive data')}
      </button>
      {shown && !values && <span role="status">{t('Загрузка…', 'Loading…')}</span>}
      {shown && values?.locked && (
        <p role="alert">
          {t('Данные недоступны. Обновите список и проверьте профиль Windows.', 'Data unavailable. Refresh the list and check the Windows profile.')}
        </p>
      )}
      {shown &&
        fields.map(([name, value]) =>
          value ? (
            <div key={name} className="cred-box">
              <span>{name}</span> <code>{value}</code>
            </div>
          ) : null
        )}
    </div>
  );
}

function warranty(it: any, t: Translate) {
  if (!it.warranty_at) return '';
  const left = Number(it.warranty_at) - Date.now();
  if (left <= 0) return t('гарантия истекла', 'Warranty expired');
  const d = Math.floor(left / 86400000),
    h = Math.floor((left % 86400000) / 3600000),
    m = Math.floor((left % 3600000) / 60000);
  return t('гарантия ', 'Warranty ') + (d ? d + t('д ', 'd ') : '') + (h ? h + t('ч ', 'h ') : '') + m + t('м', 'm');
}

export function NfaOrders() {
  const { t, refresh, p, go, when } = useApp();
  const { result: view, wait } = useData('nfa?view=orders');
  const accounts = useData('nfa?view=accounts');
  const [busyAction, load] = useState(''),
    [message, say] = useState(''),
    [candidates, setCandidates] = useState<any>(null);
  async function act(payload: any) {
    load(payload.action);
    say('');
    try {
      const r = await api('nfa', payload);
      await refresh();
      if (r?.ok === false) say(failure(r, t));
      return r;
    } catch (e: any) {
      say(e.message);
      return null;
    } finally {
      load('');
    }
  }
  async function loadCandidates(it: any) {
    load('candidates');
    const r = await api('nfa', { action: 'order-candidates', id: it.id }).catch((e) => ({ ok: false, message: e.message }));
    await refresh();
    load('');
    if (r?.ok) setCandidates({ item: it, list: r.candidates || [] });
    else say(failure(r, t));
  }
  return (
    <>
      <div className="row">
        <div>
          <h2>
            <ReceiptText />
            {t('Заказы и возвраты', 'Orders and refunds')}
          </h2>
          <small>
            {t(
              'Статусы обновляются кнопкой проверки — тем же действием, что «перепроверить» на сайте.',
              'Use the check button to refresh statuses from the site.'
            )}
          </small>
        </div>
        <div className="wrap">
          <button className="primary" disabled={!!busyAction || !accounts.result?.accounts?.length} onClick={() => act({ action: 'orders-check' })}>
            <RefreshCw />
            {busyAction === 'orders-check' ? t('Проверяю…', 'Checking…') : t('Проверить статусы', 'Check statuses')}
          </button>
          <button disabled={!!busyAction} onClick={() => act({ action: 'orders-sync' })}>
            {t('Синхронизировать', 'Sync')}
          </button>
          <a href="https://nfaaccounts.com/dashboard/orders" target="_blank" rel="noreferrer">
            {t('Заказы на сайте', 'Orders on site')} <ExternalLink />
          </a>
        </div>
      </div>
      {view?.lastSuccess && (
        <small>
          {t('Последняя успешная синхронизация', 'Last successful sync')} · {when(view.lastSuccess)}
        </small>
      )}
      {!message && view?.syncState && view.syncState !== 'ok' && <p role="alert">{failure({ error: view.syncState }, t)}</p>}
      {message && (
        <p role="alert" className="chip">
          {message}
        </p>
      )}
      {!accounts.result?.accounts?.length && (
        <section className="panel">
          <p>{t('Привяжите NFA-аккаунт, чтобы видеть заказы.', 'Link an NFA account to see orders.')}</p>
          <button onClick={() => go('accounts')}>{t('Привязать аккаунт', 'Link an account')}</button>
        </section>
      )}
      {wait ||
        (!view.items.length ? (
          <section className="panel empty">
            <ReceiptText />
            <h2>{t('Заказов пока нет', 'No orders yet')}</h2>
            <p>{t('Нажмите «Проверить статусы», чтобы получить заказы с сайта.', 'Press "Check statuses" to load orders from the site.')}</p>
          </section>
        ) : (
          <div className="cards">
            {view.items.map((it: any) => (
              <article className="panel identity order-item" key={it.id}>
                <span className="stamp">
                  <ReceiptText />
                </span>
                <div>
                  <h2>
                    #{it.order_id} / {it.item_id}
                  </h2>
                  <small>
                    {it.persona || '—'} · {(Number(it.price) || 0).toLocaleString(p.lang)} ₽ · {it.live_status || it.status || '—'}
                    {it.checked_at ? ' · ' + new Date(it.checked_at).toLocaleString(p.lang) : ''}
                  </small>
                  {it.locked ? (
                    <p role="alert">{t('Данные недоступны. Откройте исходный профиль Windows.', 'Data unavailable. Open the original Windows profile.')}</p>
                  ) : (
                    <SensitiveFields key={view.revision} item={it} revision={view.revision} />
                  )}
                  {it.note && (
                    <small>
                      {t('Заметка', 'Note')}: {it.note}
                    </small>
                  )}
                  <div className="wrap">
                    {it.live_status === 'dead' && !it.refunded_at && (
                      <button
                        className="primary"
                        disabled={!!busyAction}
                        onClick={() => window.confirm(t('Отправить запрос возврата?', 'Send a refund request?')) && act({ action: 'order-refund', id: it.id })}
                      >
                        {t('Запросить возврат', 'Request refund')}
                      </button>
                    )}
                    {it.live_status === 'dead' && !it.refunded_at && (
                      <button disabled={!!busyAction} onClick={() => loadCandidates(it)}>
                        {t('Заменить', 'Replace')}
                      </button>
                    )}
                    <button disabled={!!busyAction} onClick={() => act({ action: 'order-refresh', id: it.id })}>
                      {busyAction === 'order-refresh' ? t('Обновляю…', 'Refreshing…') : t('Обновить', 'Refresh')}
                    </button>
                    <button
                      onClick={() => {
                        const n = window.prompt(t('Заметка к позиции (локально)', 'Item note (local)'), it.note || '');
                        if (n !== null) act({ action: 'order-note', id: it.id, note: n });
                      }}
                    >
                      {t('Заметка', 'Note')}
                    </button>
                    <a href={'https://nfaaccounts.com/dashboard/orders/' + it.order_id} target="_blank" rel="noreferrer">
                      {t('Открыть заказ', 'Open order')}
                    </a>
                  </div>
                  {it.warranty_at ? <span className="chip">{warranty(it, t)}</span> : null}
                  {it.refunded_at ? <span className="chip">{t('возврат', 'refunded')}</span> : null}
                </div>
              </article>
            ))}
          </div>
        ))}
      {candidates && (
        <Dialog title={t('Выберите замену', 'Choose a replacement')} close={() => setCandidates(null)}>
          {!candidates.list.length ? (
            <p>{t('Кандидатов нет', 'No candidates')}</p>
          ) : (
            candidates.list.map((c: any) => (
              <div className="row" key={c.accountId}>
                <span>
                  #{c.accountId} · {c.persona || '—'} · {c.price} ₽ · {c.balance} USD · {t('ур.', 'lvl')} {c.level ?? '—'}
                </span>
                <button
                  className="primary"
                  disabled={!!busyAction}
                  onClick={async () => {
                    if ((await act({ action: 'order-replace', id: candidates.item.id, accountId: c.accountId }))?.ok) setCandidates(null);
                  }}
                >
                  {t('Заменить', 'Replace')}
                </button>
              </div>
            ))
          )}
        </Dialog>
      )}
      <section className="panel">
        <h2>{t('Локальный архив', 'Local archive')}</h2>
        <Archive section="orders" />
      </section>
    </>
  );
}
