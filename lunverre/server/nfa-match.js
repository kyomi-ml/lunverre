// Сопоставление NFA-лота с полным набором фильтров NFA Hub 2.x.
// Поля списков в пресете Lunverre хранятся строками через запятую.
import { filterNumbers, filterToggles } from '../shared.js';

export function splitFilterList(value) {
  return String(value || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

export function deriveNfa(raw, rates) {
  const price = raw.price == null || raw.price === '' || Number(raw.price) < 0 ? NaN : Number(raw.price);
  const cur = raw.wallet_currency ? String(raw.wallet_currency).toUpperCase() : null;
  const bal = raw.wallet_balance === null || raw.wallet_balance === undefined || raw.wallet_balance === '' ? null : Number(raw.wallet_balance);
  const rate = cur ? Number(rates?.[cur]) : NaN;
  const usd = bal !== null && Number.isFinite(bal) && Number.isFinite(rate) && rate > 0 ? bal / rate : cur === 'USD' && Number.isFinite(bal) ? bal : null;
  const rubPerUsd = usd !== null && usd > 0 && Number.isFinite(price) ? price / usd : null;
  return { price, usd, rubPerUsd, walletCurrency: cur, walletBalance: bal };
}

function gameNames(raw) {
  return Array.isArray(raw.games) ? raw.games.map((g) => String(g?.name || '').toLowerCase()).filter(Boolean) : [];
}
function hasGame(raw, needle) {
  const n = String(needle).trim().toLowerCase();
  if (!n) return false;
  return (Array.isArray(raw.games) ? raw.games : []).some(
    (g) =>
      String(g.appid) === n ||
      String(g.name || '')
        .toLowerCase()
        .includes(n)
  );
}
function ageDays(iso, now) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (now - t) / 86400000 : null;
}

// Активен ли хоть один фильтр, которому нужны поля NFA-лота.
export function hasNfaFilters(f) {
  for (const k of filterNumbers) if (f[k] !== null && f[k] !== undefined) return true;
  for (const k of filterToggles) if (f[k]) return true;
  if (f.guard) return true;
  if (f.hasPayment !== null && f.hasPayment !== undefined) return true;
  for (const k of ['country', 'wallets', 'games', 'excludeGames']) if (splitFilterList(f[k]).length) return true;
  return false;
}

export function matchesNfa(raw, f, rates, now = Date.now()) {
  // Купленные и снятые с продажи лоты не должны попадать в «Подходящие».
  if (raw?.__gone || (raw?.status && raw.status !== 'available')) return false;
  const d = deriveNfa(raw, rates);
  const g = (x) => x !== null && x !== undefined && Number.isFinite(Number(x));
  const country = splitFilterList(f.country).map((x) => x.toUpperCase());
  const wallets = splitFilterList(f.wallets).map((x) => x.toUpperCase());
  const games = splitFilterList(f.games);
  const excludeGames = splitFilterList(f.excludeGames);
  if (f.withBalance && !(d.usd !== null && d.usd > 0)) return false;
  if (g(f.min) && !(d.price >= f.min)) return false;
  if (g(f.max) && !(d.price <= f.max)) return false;
  if (g(f.minBalanceUsd) && !(d.usd !== null && d.usd >= f.minBalanceUsd)) return false;
  if (g(f.maxBalanceUsd) && !(d.usd !== null && d.usd <= f.maxBalanceUsd)) return false;
  if (g(f.maxRubPerUsd) && !(d.rubPerUsd !== null && d.rubPerUsd <= f.maxRubPerUsd)) return false;
  if (g(f.minRubPerUsd) && !(d.rubPerUsd !== null && d.rubPerUsd >= f.minRubPerUsd)) return false;
  if (g(f.minLevel) && !(Number(raw.level) >= f.minLevel)) return false;
  if (g(f.maxLevel) && !(Number(raw.level) <= f.maxLevel)) return false;
  if (g(f.minHours) && !(Number(raw.total_hours) >= f.minHours)) return false;
  if (g(f.maxHours) && !(Number(raw.total_hours) <= f.maxHours)) return false;
  if (g(f.minGameCount) && !(Number(raw.game_count) >= f.minGameCount)) return false;
  if (g(f.maxGameCount) && !(Number(raw.game_count) <= f.maxGameCount)) return false;
  if (g(f.minInventoryValue) && !(Number(raw.inventory_value) >= f.minInventoryValue)) return false;
  if (g(f.maxInventoryValue) && !(Number(raw.inventory_value) <= f.maxInventoryValue)) return false;
  if (g(f.minDiscount) && !(Number(raw.discount_percent) >= f.minDiscount)) return false;
  if (g(f.minElo) && !(Number(raw.cs2?.premier_rating) >= f.minElo)) return false;
  if (g(f.minMedals) && !(Number(raw.cs2?.medals) >= f.minMedals)) return false;
  if (g(f.minOfflineDays)) {
    const days = ageDays(raw.last_online, now);
    if (days === null || days < f.minOfflineDays) return false;
  }
  if (f.noVac && raw.vac_banned) return false;
  if (f.noCommunityBan && raw.community_banned) return false;
  if (f.noTradeBan && raw.trade_ban) return false;
  if (f.noLimited && raw.limited) return false;
  if (f.cs2Prime && !raw.cs2_prime) return false;
  if (f.hasKnife && !raw.has_knife) return false;
  if (f.withInventory && !(Number(raw.inventory_count) > 0 || Number(raw.inventory_value) > 0)) return false;
  if (f.hasPayment === true && !raw.has_payment_method) return false;
  if (f.hasPayment === false && raw.has_payment_method) return false;
  if (wallets.length && !(d.walletCurrency && wallets.includes(d.walletCurrency))) return false;
  if (f.guard) {
    const gv = raw.steam_guard;
    if (!gv) return false; // детали ещё не загружены
    const linked = gv !== 'email' && gv !== 'none';
    if (f.guard === 'linked' && !linked) return false;
    if (f.guard === 'unlinked' && linked) return false;
  }
  if (country.length && !(raw.country && country.includes(String(raw.country).toUpperCase()))) return false;
  if (games.length && !games.some((x) => hasGame(raw, x))) return false;
  if (excludeGames.length && excludeGames.some((x) => hasGame(raw, x))) return false;
  if (f.q) {
    const s = f.q.toLowerCase();
    const hay = [String(raw.id), raw.persona_name || '', raw.country || '', raw.steam_guard || '', ...gameNames(raw)].join(' ').toLowerCase();
    if (!hay.includes(s)) return false;
  }
  return true;
}

export function medianPrice(rows) {
  const prices = rows
    .map((r) => r.price)
    .filter((x) => x !== null && Number.isFinite(x))
    .sort((a, b) => a - b);
  if (!prices.length) return null;
  const m = Math.floor(prices.length / 2);
  return prices.length % 2 ? prices[m] : (prices[m - 1] + prices[m]) / 2;
}

// Сортировка строк-кандидатов (_d уже посчитан, для ручных записей null).
export function sortRows(items, sort, median) {
  const out = [...items];
  function cmp(get, descending) {
    return (a, b) => {
      const x = get(a);
      const y = get(b);
      if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
      if (y === null || y === undefined) return -1;
      return descending ? y - x : x - y;
    };
  }
  const rawNum = (x, k) => (x.raw ? (Number.isFinite(Number(x.raw[k])) ? Number(x.raw[k]) : null) : null);
  if (sort === 'recent') out.sort((a, b) => b.r.ts - a.r.ts || b.r.id - a.r.id);
  else if (sort === 'price') out.sort(cmp((x) => x.r.price, false));
  else if (sort === 'name') out.sort((a, b) => a.r.title.toLowerCase().localeCompare(b.r.title.toLowerCase()) || a.r.id - b.r.id);
  else if (sort === 'price_asc') out.sort(cmp((x) => x.r.price, false));
  else if (sort === 'price_desc') out.sort(cmp((x) => x.r.price, true));
  else if (sort === 'balance_desc') out.sort(cmp((x) => x.d?.usd ?? null, true));
  else if (sort === 'level_desc') out.sort(cmp((x) => rawNum(x, 'level'), true));
  else if (sort === 'hours_desc') out.sort(cmp((x) => rawNum(x, 'total_hours'), true));
  else if (sort === 'discount_desc') out.sort(cmp((x) => rawNum(x, 'discount_percent'), true));
  else if (sort === 'newest') out.sort(cmp((x) => rawNum(x, 'id'), true));
  else if (sort === 'score') out.sort(cmp((x) => (x.d ? score(x, median) : null), true));
  else out.sort(cmp((x) => x.d?.rubPerUsd ?? null, false));
  return out;
}

function score(item, median) {
  const d = item.d;
  if (!d || !median || d.rubPerUsd == null) return -1e9;
  const gap = ((median - d.rubPerUsd) / median) * 100;
  const raw = item.raw || {};
  return gap + (Number(raw.level) || 0) * 0.25 - (raw.vac_banned ? 15 : 0) - (raw.community_banned ? 10 : 0) + (raw.cs2_prime ? 1 : 0);
}
export function medianRubPerUsd(items) {
  const vals = items
    .map((x) => x.d?.rubPerUsd)
    .filter((v) => v !== null && v !== undefined && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (!vals.length) return null;
  const m = Math.floor(vals.length / 2);
  return vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
}
