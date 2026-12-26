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
    return { label: s.label, q: s.q, sort: ['name', 'recent', 'price'].includes(s.sort) ? s.sort : 'recent' };
  });
  check(Array.isArray(v.presets) && v.presets.length > 0 && v.presets.length <= 1000 && Number.isInteger(v.active) && !!v.presets[v.active]);
  v.presets = v.presets.map(({ name, q, min, max }) => {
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
    return { name: name.trim(), q, min, max };
  });
  return v;
}
export function relativePrice(price, median) {
  if (!Number.isFinite(price) || !Number.isFinite(median) || median <= 0) return null;
  const pct = ((price - median) * 100) / median;
  return pct === 0 ? '=' : (pct < 0 ? '−' : '+') + (Math.abs(pct) < 1 ? '<1' : Math.round(Math.abs(pct))) + '%';
}
