export const widgets = ['summary', 'activity', 'alerts', 'actions', 'system'];
export const sections = [
  'overview',
  'matches',
  'catalog',
  'watchlist',
  'filters',
  'analytics',
  'orders',
  'accounts',
  'bonus',
  'notifications',
  'settings',
  'admin',
];
export const defaults = {
  lang: 'ru',
  tz: 'Europe/Moscow',
  startPage: 'overview',
  closeBehavior: 'tray',
  density: 'normal',
  motion: true,
  background: true,
  autoBackup: true,
  paused: false,
  popups: true,
  shortcuts: ['search', 'new', 'admin'],
  views: { catalog: 'list', watchlist: 'list', matches: 'list' },
  glass: true,
  collapsed: false,
  quietHours: false,
  snoozeUntil: 0,
  savedSearches: [],
  period: 7,
  layout: widgets.map((id, i) => ({ id, size: [12, 6, 6, 6, 6][i], visible: true })),
  presets: [{ name: 'Основной', q: '', min: null, max: null }],
  active: 0,
  welcome: true,
};
// Фильтры NFA-аккаунтов из NFA Hub 2.x, перенесённые в пресеты Lunverre.
export const filterNumbers = [
  'minBalanceUsd',
  'maxBalanceUsd',
  'minRubPerUsd',
  'maxRubPerUsd',
  'hotRubPerUsd',
  'minLevel',
  'maxLevel',
  'minHours',
  'maxHours',
  'minGameCount',
  'maxGameCount',
  'minDiscount',
  'minOfflineDays',
  'minInventoryValue',
  'maxInventoryValue',
  'minElo',
  'minMedals',
];
export const filterToggles = ['withBalance', 'noVac', 'noCommunityBan', 'noTradeBan', 'noLimited', 'cs2Prime', 'hasKnife', 'withInventory'];
export const filterLists = ['country', 'wallets', 'games', 'excludeGames'];
export const catalogSorts = ['recent', 'price', 'name'];
export const filterSorts = [
  ...catalogSorts,
  'value',
  'score',
  'price_asc',
  'price_desc',
  'balance_desc',
  'level_desc',
  'hours_desc',
  'discount_desc',
  'newest',
];
export function presetFromLegacy(name, f = {}) {
  const num = (x) => (Number.isFinite(x) ? x : null);
  return {
    name: String(name || 'Пресет'),
    q: String(f.q || ''),
    min: num(f.minPrice),
    max: num(f.maxPrice),
    ...Object.fromEntries(filterNumbers.map((k) => [k, num(f[k])])),
    ...Object.fromEntries(filterToggles.map((k) => [k, !!f[k]])),
    guard: f.guard === 'linked' || f.guard === 'unlinked' ? f.guard : null,
    hasPayment: f.hasPayment === true ? true : f.hasPayment === false ? false : null,
    country: Array.isArray(f.country) ? f.country.join(', ') : String(f.country || ''),
    wallets: Array.isArray(f.wallets) ? f.wallets.join(', ') : String(f.wallets || ''),
    games: Array.isArray(f.games) ? f.games.join(', ') : String(f.games || ''),
    excludeGames: Array.isArray(f.excludeGames) ? f.excludeGames.join(', ') : String(f.excludeGames || ''),
    sort: filterSorts.includes(f.sort) ? f.sort : 'recent',
  };
}

export function check(ok, code = 'invalid_input', status = 400) {
  if (!ok) throw Object.assign(new Error(code), { status, code });
}
export function validPrefs(p) {
  check(p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).every((k) => Object.hasOwn(defaults, k)));
  const v = { ...defaults, ...p };
  check(
    ['ru', 'en'].includes(v.lang) && sections.includes(v.startPage) && ['tray', 'exit'].includes(v.closeBehavior) && ['normal', 'compact'].includes(v.density)
  );
  check(typeof v.tz === 'string' && v.tz.length < 100);
  try {
    new Intl.DateTimeFormat('en', { timeZone: v.tz });
  } catch {
    check(false, 'timezone');
  }
  for (const k of ['motion', 'background', 'autoBackup', 'paused', 'popups', 'collapsed', 'glass', 'quietHours', 'welcome']) check(typeof v[k] === 'boolean');
  check(Number.isSafeInteger(v.snoozeUntil) && v.snoozeUntil >= 0 && [7, 30].includes(v.period));
  check(
    Array.isArray(v.shortcuts) &&
      v.shortcuts.length <= 6 &&
      new Set(v.shortcuts).size === v.shortcuts.length &&
      v.shortcuts.every((k) => [...sections, 'search', 'new'].includes(k))
  );
  const views = ['catalog', 'matches', 'watchlist'];
  check(v.views && Object.keys(v.views).length === 3 && views.every((k) => ['cards', 'list'].includes(v.views[k])));
  check(Array.isArray(v.layout) && v.layout.length === widgets.length && widgets.every((id) => v.layout.some((w) => w?.id === id)));
  v.layout = v.layout.map(({ id, size, visible }) => {
    check([4, 6, 12].includes(size) && typeof visible === 'boolean' && (id !== 'activity' || size >= 6));
    return { id, size, visible };
  });
  check(Array.isArray(v.savedSearches) && v.savedSearches.length <= 20);
  v.savedSearches = v.savedSearches.map((s) => {
    check(typeof s?.q === 'string' && s.q.length <= 200 && typeof s.label === 'string' && s.label.length <= 200);
    return { label: s.label, q: s.q, sort: filterSorts.includes(s.sort) ? s.sort : 'recent' };
  });
  check(Array.isArray(v.presets) && v.presets.length > 0 && v.presets.length <= 1000 && Number.isInteger(v.active) && !!v.presets[v.active]);
  v.presets = v.presets.map((preset) => {
    const { name, q, min, max } = preset;
    check(
      typeof name === 'string' &&
        name.trim() &&
        name.length <= 200 &&
        typeof q === 'string' &&
        q.length <= 200 &&
        [min, max].every((x) => x === null || (Number.isFinite(x) && x >= 0)) &&
        (min === null || max === null || min <= max),
      'invalid_preset'
    );
    const out = { name: name.trim(), q, min, max };
    for (const k of filterNumbers) {
      const x = preset[k] === undefined ? null : preset[k];
      check(x === null || (typeof x === 'number' && Number.isFinite(x) && x >= 0), 'invalid_preset');
      out[k] = x;
    }
    for (const k of filterToggles) {
      check(preset[k] === undefined || typeof preset[k] === 'boolean', 'invalid_preset');
      out[k] = preset[k] === true;
    }
    check(preset.guard === undefined || preset.guard === null || ['linked', 'unlinked'].includes(preset.guard), 'invalid_preset');
    out.guard = preset.guard || null;
    check(preset.hasPayment === undefined || preset.hasPayment === null || typeof preset.hasPayment === 'boolean', 'invalid_preset');
    out.hasPayment = preset.hasPayment === undefined ? null : preset.hasPayment;
    for (const k of filterLists) {
      const x = preset[k];
      check(x === undefined || (typeof x === 'string' && x.length <= 300), 'invalid_preset');
      out[k] = x ?? '';
    }
    check(preset.sort === undefined || filterSorts.includes(preset.sort), 'invalid_preset');
    out.sort = preset.sort ?? 'recent';
    return out;
  });
  return v;
}
export function relativePrice(price, median) {
  if (!Number.isFinite(price) || !Number.isFinite(median) || median <= 0) return null;
  const pct = ((price - median) * 100) / median;
  return pct === 0 ? '=' : (pct < 0 ? '−' : '+') + (Math.abs(pct) < 1 ? '<1' : Math.round(Math.abs(pct))) + '%';
}
