/* TripSplit v11 — vanilla JS SPA (no build step). Strings live in i18n.js → t(key).
   Design: one question per screen, bottom bar inside a group, 3-step "add bill", line icons. */
'use strict';

// ---------------- state & utils ----------------
const S = { me: null, cfg: {}, trips: [], data: null, tripId: null, tab: 'bills', planDay: null, es: null, draft: null, view: '', claimBill: null, showOthers: false, queue: [] };
const app = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

class ApiError extends Error {
  constructor(code, detail) {
    const key = `err.${code}`;
    super(D[key] ? t(key, { detail: detail ?? '' }) : (detail ? `${code}: ${detail}` : code));
    this.code = code; this.detail = detail;
  }
}
async function api(method, url, body) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  let j = {};
  try { j = await r.json(); } catch { /* empty */ }
  if (!r.ok) {
    if (r.status === 401 && !url.startsWith('/auth')) { S.me = null; go('#/login'); }
    const code = j.error || ([502, 503, 504, 520, 522, 524].includes(r.status) ? 'gateway' : r.status === 413 ? 'too_large' : `HTTP ${r.status}`);
    throw new ApiError(code, j.detail ?? (code === 'gateway' ? String(r.status) : undefined));
  }
  return j;
}
const errText = code => (D[`err.${code}`] ? t(`err.${code}`) : code);

let toastT;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2600);
}
const go = h => { if (location.hash === h) route(); else location.hash = h; };

const CUR = {
  NOK: 'kr', JPY: '¥', THB: '฿', EUR: '€', USD: '$', SEK: 'kr', DKK: 'kr', GBP: '£', KRW: '₩', CNY: '¥',
  SGD: 'S$', CHF: 'CHF', PLN: 'zł', HKD: 'HK$', AUD: 'A$', ISK: 'kr', CZK: 'Kč', HUF: 'Ft', TRY: '₺', IDR: 'Rp', MYR: 'RM', PHP: '₱', BRL: 'R$',
};
const ZERO_DEC = new Set(['JPY', 'KRW', 'ISK', 'HUF', 'IDR']);
const SUFFIX = new Set(['NOK', 'SEK', 'DKK', 'ISK', 'CHF', 'PLN', 'CZK', 'HUF']);
function fmt(minor, cur = 'NOK') {
  const v = Math.abs(minor) / 100;
  const d = ZERO_DEC.has(cur) ? 0 : (Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2);
  const n = v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sym = CUR[cur] || cur;
  return (minor < 0 ? '−' : '') + (SUFFIX.has(cur) ? `${n} ${sym}` : `${sym}${n}`);
}
const tripCur = () => S.data?.trip.currency || 'NOK';
const money = m => fmt(m, tripCur());
function nok(m) {
  const tr = S.data?.trip;
  if (!tr || tr.currency === 'NOK' || !tr.rate_nok) return '';
  return '≈ ' + fmt(Math.round(m * tr.rate_nok), 'NOK');
}
const toMajor = m => (m == null ? '' : String(m / 100));
const toMinor = v => Math.round(Number(String(v ?? '').replace(',', '.') || 0) * 100);
const num = v => Number(String(v ?? '').replace(',', '.'));
const priceTxt = minor => (minor / 100).toFixed(2).replace('.', ',');

const pad = n => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const longDay = s => parseDay(s).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const shortDay = s => parseDay(s).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const monthName = ym => parseDay(`${ym}-01`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
const dateRange = (a, b) => (!a ? '' : b && b !== a ? `${shortDay(a)} – ${shortDay(b)}` : shortDay(a));
const ago = iso => {
  const d = new Date(iso.includes('T') || iso.includes('Z') ? iso : iso.replace(' ', 'T') + 'Z');
  const s = (Date.now() - d) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (s < 60) return rtf.format(0, 'second');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 7 * 86400) return rtf.format(-Math.round(s / 86400), 'day');
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
};

const memberById = id => S.data?.members.find(m => m.id === +id);
const dispName = m => (m ? (m.nickname || (m.name || '').split(' ')[0] || '?') : '?');
const whoName = id => (+id === S.me?.id ? t('n.You') : dispName(memberById(id)));
const avatar = (m, cls = '') => `<span class="av ${cls}" style="background:${esc(m?.color || '#8A929D')}" title="${esc(dispName(m))}">${esc([...dispName(m)][0] || '?')}</span>`;
const kindOf = tr => tr?.kind || 'trip';
const isTrip = () => kindOf(S.data?.trip) === 'trip';

// ---------------- icons (line, 24px grid) ----------------
const svg = (d, w = 22) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const P = {
  back: '<path d="m15 18-6-6 6-6"/>', chev: '<path d="m9 18 6-6-6-6"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 7H6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8H8M16 12H8M13 16H8"/>',
  transfer: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  map: '<path d="M9 3 3 6v15l6-3 6 3 6-3V3l-6 3z"/><path d="M9 3v15M15 6v15"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  divide: '<circle cx="12" cy="6" r="1.5"/><path d="M5 12h14"/><circle cx="12" cy="18" r="1.5"/>',
  listc: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  house: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  // categories
  food: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  drink: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
  shop: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
  transport: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2.7-3.6A2 2 0 0 0 13.7 6H6.3a2 2 0 0 0-1.6.8L2 10.5V16c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M9 17h6"/>',
  stay: '<path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"/>',
  fun: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 17v2M13 11v2"/>',
};
const ic = (k, w) => svg(P[k] || P.receipt, w);
const CATS = ['food', 'drink', 'shop', 'transport', 'stay', 'fun', 'home', 'other'];
const catKey = c => (CATS.includes(c) ? c : 'other');
const catIcon = (c, cls = '') => { const k = catKey(c); return `<span class="cat ${k} ${cls}">${ic(k === 'home' ? 'house' : k === 'other' ? 'receipt' : k)}</span>`; };
const KIND_ICON = { trip: 'plane', home: 'house', group: 'users' };
const KIND_EMOJI = { trip: '✈️', home: '🏠', group: '👥' };
const EMOJIS = ['✈️', '🏔️', '🏝️', '🏙️', '🚗', '🎿', '⛺', '🏠', '👥', '🍕', '🍻', '🛒', '💑', '🎉', '⚽', '🎓'];
const CURRENCIES = ['NOK', 'EUR', 'USD', 'SEK', 'DKK', 'GBP', 'JPY', 'THB', 'KRW', 'CNY', 'SGD', 'HKD', 'CHF', 'PLN', 'ISK', 'CZK', 'AUD', 'IDR', 'MYR', 'PHP', 'TRY', 'BRL'];
const COLORS = ['#1F5EFF', '#E0703A', '#0F9D7A', '#C2417F', '#8B5CF6', '#D99A00', '#1F8FD6', '#D2382B', '#4F6BED', '#6B7684'];

const langSwitch = () => `<div class="lang-switch" role="group" aria-label="${esc(t('profile.lang'))}">${Object.entries(LANGS).map(([k, l]) =>
  `<button type="button" class="${LANG === k ? 'on' : ''}" data-act="lang" data-lang="${k}">${l}</button>`).join('')}</div>`;

// ---------------- split math (mirror of server split.js) ----------------
function evenSplit(amount, ids) {
  const out = {}; if (!ids.length) return out;
  const sorted = [...ids].sort((a, b) => a - b);
  const sign = amount < 0 ? -1 : 1, abs = Math.abs(amount);
  const base = Math.floor(abs / sorted.length); let rest = abs - base * sorted.length;
  for (const id of sorted) { out[id] = sign * (base + (rest > 0 ? 1 : 0)); if (rest > 0) rest--; }
  return out;
}
function scaleTo(map, target) {
  const ids = Object.keys(map); const sum = ids.reduce((s, k) => s + map[k], 0);
  if (sum === target || sum === 0) return { ...map };
  const raw = ids.map(k => ({ k, v: (map[k] * target) / sum })); const out = {}; let acc = 0;
  for (const r of raw) { out[r.k] = Math.floor(r.v); acc += out[r.k]; }
  let diff = target - acc; raw.sort((a, b) => (b.v - Math.floor(b.v)) - (a.v - Math.floor(a.v)));
  for (let i = 0; diff > 0 && i < raw.length * 2; i++, diff--) out[raw[i % raw.length].k] += 1;
  return out;
}
function itemSplit(price, shares, fixed) {
  const out = {}; let used = 0;
  for (const u of shares) if (fixed && fixed[u] != null) { out[u] = fixed[u]; used += fixed[u]; }
  const rest = shares.filter(u => out[u] == null);
  return rest.length ? { ...out, ...evenSplit(price - used, rest) } : out;
}
function billShares(items, total) {
  const acc = {};
  for (const it of items) {
    if (!it.shares?.length) continue;
    for (const [u, v] of Object.entries(itemSplit(it.price, it.shares, it.fixed))) acc[u] = (acc[u] || 0) + v;
  }
  return scaleTo(acc, total);
}
function shareFor(b, items, memberIds) {
  const mode = b.split_mode || 'items', cfg = b.split;
  const valid = id => memberIds.includes(+id);
  if (mode === 'equal') {
    const ids = (Array.isArray(cfg) && cfg.length ? cfg : memberIds).map(Number).filter(valid);
    return evenSplit(b.total, ids.length ? ids : memberIds);
  }
  if (mode === 'shares' || mode === 'percent' || mode === 'exact') {
    const map = {};
    for (const [u, v] of Object.entries(cfg || {})) if (valid(u) && Number(v) > 0) map[u] = mode === 'exact' ? Math.round(Number(v)) : Math.round(Number(v) * 1e6);
    if (!Object.keys(map).length) return evenSplit(b.total, memberIds);
    return mode === 'exact' ? map : scaleTo(map, b.total);
  }
  return billShares(items.map(it => ({ ...it, shares: it.shares?.length ? it.shares : (b.claim_open ? memberIds : []) })), b.total);
}

// ---------------- sheets ----------------
function openSheet(html, onMount) {
  sheetRoot.innerHTML = `<div class="sheet-wrap" data-act="sheet-bg"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  document.body.style.overflow = 'hidden';
  onMount && onMount(sheetRoot.querySelector('.sheet'));
}
function closeSheet() { sheetRoot.innerHTML = ''; document.body.style.overflow = ''; S.openBill = null; }

// ---------------- router ----------------
window.addEventListener('hashchange', route);
async function route() {
  closeSheet(); closeViewer();
  const h = location.hash.replace(/^#/, '') || '/';
  const [pathPart, query] = h.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const qs = new URLSearchParams(query || '');

  if (parts[0] === 'join') return renderJoin(parts[1]);
  if (!S.me) return renderLogin(qs.get('error'));
  if (parts[0] === 'login') return go('#/');
  if (qs.get('linked')) { toast(t('profile.linkedOk')); history.replaceState(null, '', '#/'); }
  if (qs.get('linkerr')) { toast(t('profile.linkTaken')); history.replaceState(null, '', '#/'); }

  if (parts[0] === 't' && parts[1]) {
    const id = +parts[1];
    if (S.tripId !== id || !S.data) { S.tripId = id; S.data = null; S.planDay = null; S.tab = 'bills'; }
    connectSSE(id);
    if (!S.data) {
      try { await loadTrip(); } catch { toast(t('toast.notFound')); return go('#/'); }
    }
    if (parts[2] === 'bill') return renderBillEditor(parts[3] === 'new' ? null : +parts[3]);
    if (parts[2] === 'claim') return renderClaim(+parts[3]);
    const tab = qs.get('tab');
    if (tab) S.tab = tab === 'balance' ? 'settle' : tab;
    renderTrip();
    if (qs.get('bill')) billSheet(+qs.get('bill'));
    return;
  }
  disconnectSSE(); S.tripId = null; S.data = null;
  return renderHome();
}

async function loadTrip() { S.data = await api('GET', `/api/trips/${S.tripId}`); S.loadedAt = Date.now(); }
async function refresh() {
  await loadTrip();
  if (S.view === 'trip') renderTrip();
  else if (S.view === 'claim') renderClaim(S.claimBill);
}
function rerender() {
  if (S.view === 'trip') renderTrip();
  else if (S.view === 'bill' && S.draft) renderBillEditor(S.draft.id);
  else if (S.view === 'claim') renderClaim(S.claimBill);
  else route();
}

function connectSSE(id) {
  if (S.es && S.es._trip === id) return;
  disconnectSSE();
  const es = new EventSource(`/api/trips/${id}/events`);
  es._trip = id;
  es.onmessage = async e => {
    const msg = JSON.parse(e.data);
    if (msg.by === S.me?.id) return;
    await loadTrip().catch(() => {});
    if (S.view === 'trip') {
      const openBill = S.openBill;
      renderTrip(); toast(t('toast.update'));
      if (openBill) billSheet(openBill);
    } else if (S.view === 'claim') renderClaim(S.claimBill);
  };
  S.es = es;
}
function disconnectSSE() { if (S.es) { S.es.close(); S.es = null; } }

// ---------------- login ----------------
function renderLogin(error, next = '/') {
  S.view = 'login';
  S.loginNext = next;
  const nextQ = encodeURIComponent(next);
  const prov = S.cfg.providers || [];
  const reg = S.loginMode === 'new';
  app.innerHTML = `
  <div class="login">
    <div>
      <div class="between"><img src="/icon.svg" class="mark" alt="">${langSwitch()}</div>
      <h2 style="margin-top:22px">${esc(t('login.title1'))}<br><em>${esc(t('login.title2'))}</em></h2>
      <p>${esc(t('login.sub'))}</p>
    </div>
    <div class="stack">
      ${error ? `<div class="err">${esc(errText(error))}</div>` : ''}
      <div class="seg">
        <button type="button" data-act="login-mode" data-mode="in" class="${reg ? '' : 'on'}">${esc(t('login.tabIn'))}</button>
        <button type="button" data-act="login-mode" data-mode="new" class="${reg ? 'on' : ''}">${esc(t('login.tabNew'))}</button>
      </div>
      <form id="pin-login" class="stack">
        ${reg ? `<label class="f"><span>${esc(t('login.name'))}</span><input class="input" name="name" required maxlength="40" autocomplete="name"></label>` : ''}
        <label class="f"><span>${esc(t('login.phone'))}</span><input class="input num" name="phone" type="tel" required maxlength="20" autocomplete="username"></label>
        <label class="f"><span>${esc(t(reg ? 'login.pinNew' : 'login.pin'))}</span>${pinInput(reg ? 'new-password' : 'current-password')}</label>
        <div class="err" id="pin-err" hidden></div>
        <button class="btn main block">${esc(t(reg ? 'login.create' : 'login.tabIn'))}</button>
      </form>
      ${prov.length ? `<div class="tiny" style="text-align:center">${esc(t('login.or'))}</div>` : ''}
      ${prov.includes('google') ? `<a class="btn google block" href="/auth/google/login?next=${nextQ}">${GOOGLE} ${esc(t('login.google'))}</a>` : ''}
      ${prov.includes('vipps') ? `<a class="btn vipps block" href="/auth/vipps/login?next=${nextQ}">${esc(t('login.vipps'))}</a>` : ''}
      ${prov.includes('google') ? `<div class="tiny" style="text-align:center">${esc(t('login.oldUser'))}</div>` : ''}
      ${S.cfg.devLogin ? `
        <form id="dev-login" class="panel">
          <div class="tiny">${esc(t('login.devNote'))}</div>
          <input class="input" name="name" placeholder="${esc(t('login.devName'))}" required maxlength="40">
          <input class="input" name="phone" placeholder="${esc(t('login.devPhone'))}" maxlength="20">
          <button class="btn main block">${esc(t('login.devBtn'))}</button>
        </form>` : ''}
    </div>
    <ul class="feature-list">
      <li><span class="ico">${ic('camera')}</span> ${esc(t('login.f1'))}</li>
      <li><span class="ico">${ic('users')}</span> ${esc(t('login.f2'))}</li>
      <li><span class="ico">${ic('transfer')}</span> ${esc(t('login.f3'))}</li>
      <li><span class="ico">${ic('repeat')}</span> ${esc(t('kind.homeSub'))}</li>
    </ul>
  </div>`;
  const enter = async () => { await loadMe(); go(next !== '/' ? next.replace(/^\/?#?/, '#') : '#/'); };
  const pf = document.getElementById('pin-login');
  pf.onsubmit = async e => {
    e.preventDefault();
    const btn = pf.querySelector('button.main'), box = pf.querySelector('#pin-err');
    btn.disabled = true; box.hidden = true;
    try {
      await api('POST', reg ? '/api/register' : '/api/login', { ...Object.fromEntries(new FormData(pf)), lang: LANG });
      S.loginMode = 'in';
      await enter();
    } catch (err) { box.textContent = errText(err.code); box.hidden = false; btn.disabled = false; }
  };
  const f = document.getElementById('dev-login');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f);
    try {
      await api('POST', '/auth/dev-login', { name: fd.get('name'), phone: fd.get('phone') });
      await enter();
    } catch (err) { toast(err.message); }
  };
}
const pinInput = (auto, name = 'pin') => `<input class="input num" name="${name}" type="password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" required autocomplete="${auto}" placeholder="••••••">`;
const GOOGLE = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

// ---------------- join ----------------
async function renderJoin(code) {
  S.view = 'join';
  let inv;
  try { inv = await api('GET', `/api/invite/${encodeURIComponent(code)}`); }
  catch {
    app.innerHTML = `<div class="login"><div class="empty">${ic('link')}<div>${esc(t('join.dead'))}</div></div><a class="btn block" href="#/">${esc(t('join.home'))}</a></div>`;
    return;
  }
  if (inv.joined) return go(`#/t/${inv.trip.id}`);
  const tr = inv.trip;
  if (!S.me) {
    renderLogin(null, `/#/join/${code}`);
    app.querySelector('.login > div').insertAdjacentHTML('afterend',
      `<div class="list"><div class="row"><span class="tile">${esc(tr.emoji)}</span><span class="grow"><span class="s">${esc(t('join.invited'))}</span><span class="t">${esc(tr.name)}</span></span></div></div>`);
    return;
  }
  app.innerHTML = `
  <div class="login">
    <div class="panel" style="text-align:center;justify-items:center;padding:28px 16px">
      <div style="font-size:48px;line-height:1">${esc(tr.emoji)}</div>
      <div class="q" style="margin:0">${esc(tr.name)}</div>
      <div class="muted">${esc(dateRange(tr.start_date, tr.end_date))}</div>
      <div class="avs">${inv.members.map(m => avatar(m)).join('')}</div>
      <div class="tiny">${inv.members.map(m => esc(dispName(m))).join(', ')}</div>
    </div>
    <button class="btn main block" data-act="join" data-code="${esc(code)}">${esc(t('join.btn'))}</button>
    <a class="btn ghost block" href="#/">${esc(t('join.later'))}</a>
  </div>`;
}

const phoneNudge = () => (S.me && !S.me.phone
  ? `<button class="note" data-act="profile">${ic('wallet')}<span class="grow">${esc(t('nudge'))}</span>${ic('chev', 18)}</button>`
  : '');

// ---------------- shared pieces ----------------
// The one thing you need to know: do you get money back or owe money?
function statusCard(v, cur, label, action) {
  const cls = v > 0 ? 'get' : v < 0 ? 'owe' : 'even';
  return `<div class="status ${cls}">
    <span class="lbl">${esc(label)}</span>
    <span class="big">${cls === 'even' ? esc(t('n.even')) + ' ✓' : `${cls === 'get' ? '+' : '−'}${fmt(Math.abs(v), cur)}`}</span>
    <span class="lbl">${esc(t(cls === 'get' ? 'n.getSub' : cls === 'owe' ? 'n.oweSub' : 'n.evenSub'))}</span>
    ${action && cls !== 'even' ? `<button class="go" data-act="tab" data-tab="settle">${esc(action)} ${ic('chev')}</button>` : ''}
  </div>`;
}
const topBar = (title, left, right = '') => `<div class="top">${left || ''}<h1>${title}</h1>${right}</div>`;
const backBtn = href => `<a class="round" href="${href}" aria-label="${esc(t('back'))}">${ic('back')}</a>`;

// ---------------- home ----------------
async function renderHome() {
  S.view = 'home';
  try { S.trips = (await api('GET', '/api/trips')).trips; } catch { return; }
  const active = S.trips.filter(x => !x.archived), archived = S.trips.filter(x => x.archived);
  const byCur = {};
  for (const tr of active) byCur[tr.currency] = (byCur[tr.currency] || 0) + (tr.my_net || 0);
  const curs = Object.keys(byCur).sort((a, b) => Math.abs(byCur[b]) - Math.abs(byCur[a]));
  const main = curs[0] || 'NOK';
  const pickN = active.reduce((s, x) => s + (x.unclaimed || 0), 0);
  const row = tr => {
    const v = tr.my_net || 0, kind = kindOf(tr);
    const sub = kind === 'trip' ? (dateRange(tr.start_date, tr.end_date) || t('kind.trip')) : t('kind.' + kind);
    return `<a class="row" href="#/t/${tr.id}">
      <span class="tile">${esc(tr.emoji)}</span>
      <span class="grow"><span class="t">${esc(tr.name)}</span><span class="s">${esc(sub)} · ${esc(t('n.people', { n: tr.member_count }))}</span></span>
      <span class="amt"><b class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v ? (v > 0 ? '+' : '') + fmt(v, tr.currency) : '✓'}</b><span class="s">${esc(t(v > 0 ? 'n.rowGet' : v < 0 ? 'n.rowOwe' : 'n.rowEven'))}</span></span>
    </a>`;
  };
  app.innerHTML = `
  ${topBar(esc(t('n.hello', { name: dispName(S.me) })), '', `<button class="round" data-act="profile" aria-label="${esc(t('n.profile'))}">${avatar(S.me, 'sm')}</button>`)}
  ${active.length ? statusCard(byCur[main] || 0, main, t('n.allGroups')) : ''}
  ${curs.slice(1).filter(c => byCur[c]).map(c => `<div class="tiny" style="margin:6px 4px 0">${byCur[c] > 0 ? '+' : ''}${fmt(byCur[c], c)}</div>`).join('')}
  ${pickN ? `<div class="note">${ic('hand')}<span>${esc(t('home.pick', { n: pickN }))}</span></div>` : ''}
  ${phoneNudge()}
  <div class="h2">${esc(t('home.myGroups'))} <small>${esc(t('n.nGroups', { n: active.length }))}</small></div>
  ${active.length ? `<div class="list">${active.map(row).join('')}</div>` : `<div class="empty">${ic('users')}<p>${t('home.empty')}</p></div>`}
  <button class="btn ghost block" style="margin-top:14px" data-act="new-trip">${ic('plus')} ${esc(t('home.newGroup'))}</button>
  ${archived.length ? `<details class="archived"><summary class="h2">${esc(t('home.archived'))} <small>${archived.length}</small></summary><div class="list">${archived.map(row).join('')}</div></details>` : ''}`;
}

function tripForm(tr = {}) {
  const cur = tr.currency || 'NOK';
  const kind = kindOf(tr);
  return `
  <form id="trip-form" class="stack">
    <div class="kind-pick">${['trip', 'home', 'group'].map(k => `<button type="button" class="${kind === k ? 'on' : ''}" data-kind="${k}">
      ${ic(KIND_ICON[k])}<b>${esc(t('kind.' + k))}</b><small>${esc(t('kind.' + k + 'Sub'))}</small></button>`).join('')}</div>
    <input type="hidden" name="kind" value="${kind}">
    <label class="f"><span>${esc(t('trip.name'))}</span><input class="input" name="name" value="${esc(tr.name || '')}" placeholder="${esc(t('trip.namePh'))}" required maxlength="80"></label>
    <div class="stack" style="gap:6px"><span class="tiny">${esc(t('trip.icon'))}</span>
      <div class="emoji-pick">${EMOJIS.map(e => `<button type="button" class="${(tr.emoji || KIND_EMOJI[kind]) === e ? 'on' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div>
      <input type="hidden" name="emoji" value="${esc(tr.emoji || KIND_EMOJI[kind])}"></div>
    <div class="grid2">
      <label class="f"><span>${esc(t('trip.currency'))}</span><select class="input" name="currency">${CURRENCIES.map(c => `<option ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="f trip-only"><span>${esc(t('trip.budget'))}</span><input class="input num" name="budget" inputmode="decimal" value="${esc(toMajor(tr.budget))}" placeholder="40000"></label>
    </div>
    <label class="f" id="rate-wrap" ${cur === 'NOK' ? 'hidden' : ''}><span><span id="rate-label">${esc(t('trip.rate', { cur }))}</span> · <button type="button" class="link" id="fetch-rate">${esc(t('trip.fetchRate'))}</button></span>
      <input class="input num" name="rate_nok" inputmode="decimal" value="${esc(tr.rate_nok ?? '')}" placeholder="${esc(t('trip.ratePh'))}"></label>
    <div class="grid2 trip-only">
      <label class="f"><span>${esc(t('trip.start'))}</span><input class="input" type="date" name="start_date" value="${esc(tr.start_date || '')}"></label>
      <label class="f"><span>${esc(t('trip.end'))}</span><input class="input" type="date" name="end_date" value="${esc(tr.end_date || '')}"></label>
    </div>
    <button class="btn main block">${esc(tr.id ? t('save') : t('trip.create'))}</button>
  </form>`;
}
function bindTripForm(sheet, onSubmit) {
  const f = sheet.querySelector('#trip-form'), el = f.elements;
  const showKind = () => f.querySelectorAll('.trip-only').forEach(x => { x.hidden = el.kind.value !== 'trip'; });
  f.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => {
    f.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('on', x === b));
    const was = el.kind.value; el.kind.value = b.dataset.kind; showKind();
    if (el.emoji.value === KIND_EMOJI[was]) {
      el.emoji.value = KIND_EMOJI[b.dataset.kind];
      f.querySelectorAll('[data-emoji]').forEach(x => x.classList.toggle('on', x.dataset.emoji === el.emoji.value));
    }
  });
  showKind();
  f.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => {
    f.querySelectorAll('[data-emoji]').forEach(x => x.classList.toggle('on', x === b));
    el.emoji.value = b.dataset.emoji;
  });
  const fetchRate = async () => {
    const c = el.currency.value;
    if (c === 'NOK') return;
    try {
      const r = await api('GET', `/api/rate?from=${c}`);
      el.rate_nok.value = +r.rate.toFixed(5);
      toast(t('rate.ok', { date: r.date || t('rate.latest'), cur: c, rate: r.rate.toFixed(4) }));
    } catch { toast(t('rate.fail')); }
  };
  el.currency.onchange = () => {
    sheet.querySelector('#rate-wrap').hidden = el.currency.value === 'NOK';
    sheet.querySelector('#rate-label').textContent = t('trip.rate', { cur: el.currency.value });
    el.rate_nok.value = ''; fetchRate();
  };
  sheet.querySelector('#fetch-rate').onclick = e => { e.preventDefault(); fetchRate(); };
  if (!el.rate_nok.value && el.currency.value !== 'NOK') fetchRate();
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    fd.rate_nok = fd.rate_nok ? num(fd.rate_nok) : null;
    fd.budget = fd.budget && fd.kind === 'trip' ? num(fd.budget) : null;
    if (fd.kind !== 'trip') { fd.start_date = null; fd.end_date = null; }
    try { await onSubmit(fd); } catch (err) { toast(err.message); }
  };
}

// ---------------- group page ----------------
const BAR_TABS = ['bills', 'settle', 'shop', 'more'];
function renderTrip() {
  S.view = 'trip'; S.draft = null; S.queue = [];
  const d = S.data, tr = d.trip;
  const allowed = [...BAR_TABS, 'stats', isTrip() ? 'plan' : 'monthly'];
  if (!allowed.includes(S.tab)) S.tab = 'bills';
  const sub = ['plan', 'monthly', 'stats'].includes(S.tab);
  const body = { bills: billsTab, settle: settleTab, stats: statsTab, more: moreTab, plan: planTab, shop: shopTab, monthly: recurringTab }[S.tab]();
  const barTab = sub ? 'more' : S.tab;
  const tabBtn = (k, icon) => `<button class="${barTab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${ic(icon, 24)}${esc(t('n.tab.' + k))}</button>`;
  app.innerHTML = `
  ${topBar(`${esc(tr.emoji)} ${esc(tr.name)}`, sub ? `<button class="round" data-act="tab" data-tab="more" aria-label="${esc(t('back'))}">${ic('back')}</button>` : backBtn('#/'))}
  ${body}
  ${S.tab === 'plan' ? `<button class="btn main fab" style="bottom:calc(96px + var(--safe-b))" data-act="new-plan">${ic('plus')} ${esc(t('fab.plan'))}</button>` : ''}
  ${S.tab === 'shop' ? `<button class="btn main fab" style="bottom:calc(96px + var(--safe-b))" data-act="new-shop">${ic('plus')} ${esc(t('fab.shop'))}</button>` : ''}
  ${S.tab === 'monthly' ? `<button class="btn main fab" style="bottom:calc(96px + var(--safe-b))" data-act="new-rec">${ic('plus')} ${esc(t('fab.rec'))}</button>` : ''}
  <nav class="bar"><div class="in">
    ${tabBtn('bills', 'receipt')}${tabBtn('settle', 'transfer')}
    <a href="#/t/${tr.id}/bill/new" aria-label="${esc(t('n.addBill'))}"><span class="cam">${ic('camera')}</span><span class="camlbl">${esc(t('n.addBill'))}</span></a>
    ${tabBtn('shop', 'cart')}${tabBtn('more', 'more')}
  </div></nav>`;
}

function billsTab() {
  const d = S.data, tr = d.trip, me = S.me.id;
  let budget = '';
  if (isTrip() && tr.budget) {
    const spent = d.bills.reduce((s, b) => s + b.total, 0);
    const left = tr.budget - spent;
    budget = `<div class="budget"><div class="between small"><b>${esc(t('n.budget'))}</b><span class="muted num">${esc(t(left >= 0 ? 'hero.left' : 'hero.over', { amt: money(Math.abs(left)) }))} · ${money(tr.budget)}</span></div>
      <div class="track ${left < 0 ? 'over' : ''}"><i style="width:${Math.min(100, (spent / tr.budget) * 100)}%"></i></div></div>`;
  }
  const claims = d.bills.filter(b => b.claim_open);
  const byDay = {};
  for (const b of d.bills) (byDay[b.bill_at.slice(0, 10)] ||= []).push(b);
  return `
    ${statusCard(d.net[me] || 0, tr.currency, t('n.inGroup'), t('n.seeWho'))}
    ${budget}
    ${claims.map(b => `<a class="note" href="#/t/${tr.id}/claim/${b.id}">${ic('hand')}<span class="grow">${esc(t('sheet.claimOpen'))}: <b>${esc(b.title)}</b></span>${ic('chev', 18)}</a>`).join('')}
    ${phoneNudge()}
    <div class="h2">${esc(t('n.tab.bills'))} <small>${esc(t('n.nBills', { n: d.bills.length }))}</small></div>
    ${d.bills.length ? Object.entries(byDay).map(([day, bills]) => `
      <div class="day"><span>${esc(longDay(day))}</span><span class="num">${money(bills.reduce((s, b) => s + b.total, 0))}</span></div>
      <div class="list">${bills.map(b => {
        const mine = b.shares[me] || 0;
        const payers = Object.keys(b.payers);
        const payer = payers.length > 1 ? payers.map(u => whoName(u)).join(' + ') : whoName(b.paid_by);
        const tags = [b.claim_open ? `<span class="tag warn">${ic('hand')}${esc(t('sheet.claimOpen'))}</span>` : '', b.recurring_id ? `<span class="tag">${ic('repeat')}${esc(t('sheet.recurring'))}</span>` : '', b.comments ? `<span class="tag">${ic('chat')}${b.comments}</span>` : ''].join('');
        return `<button class="row" data-act="bill" data-id="${b.id}">
          ${catIcon(b.category)}
          <span class="grow"><span class="t">${esc(b.title)}</span><span class="s">${esc(t(mine ? 'n.paidYour' : 'n.paidNotIn', { name: payer, amt: money(mine) }))}</span>${tags ? `<span class="tags">${tags}</span>` : ''}</span>
          <span class="amt"><b>${money(b.total)}</b></span>
        </button>`;
      }).join('')}</div>`).join('')
    : `<div class="empty">${ic('receipt')}<p>${t('bills.empty')}</p></div>`}`;
}

// Shown when a payment no longer matches what the app suggests (new bills arrived): list the current suggestions first.
function staleSheet(detail, body) {
  let cur = []; try { cur = JSON.parse(detail) || []; } catch { /* keep empty */ }
  const list = cur.length ? cur.map(x => `<div class="row">${avatar(memberById(x.from), 'sm')}
      <span class="grow"><span class="s">${esc(t('n.pays', { from: whoName(x.from), to: whoName(x.to) }))}</span></span>
      <span class="amt"><b>${money(x.amount)}</b></span></div>`).join('') : `<p class="qsub">${esc(t('pay.staleNone'))}</p>`;
  openSheet(`<h2>${esc(t('pay.staleTitle'))}</h2><p class="qsub">${esc(t('pay.staleBody'))}</p>
    <div class="list">${list}</div>
    <div class="stack" style="margin-top:14px">
      <button class="btn main block" id="st-ref">${esc(t('pay.staleRefresh'))}</button>
      <button class="btn soft block" id="st-force">${esc(t('pay.staleForce'))}</button>
    </div>`, sheet => {
    sheet.querySelector('#st-ref').onclick = async () => { closeSheet(); try { await refresh(); } catch (e) { toast(e.message); } };
    sheet.querySelector('#st-force').onclick = async () => {
      try { await api('POST', `/api/trips/${S.tripId}/payments`, { ...body, force: true }); closeSheet(); await refresh(); toast(t('toast.payment')); } catch (e) { toast(e.message); }
    };
  });
}

function settleTab() {
  const d = S.data, me = S.me.id;
  const pays = d.transfers.map(x => {
    const from = memberById(x.from), to = memberById(x.to);
    const nokAmt = d.trip.currency !== 'NOK' && d.trip.rate_nok ? Math.round(x.amount * d.trip.rate_nok) : null;
    const cls = x.to === me ? 'pos' : x.from === me ? 'neg' : '';
    return `<div class="pay ${x.from === me || x.to === me ? 'mine' : ''}">
      <div class="who">${avatar(from)}${ic('chev')}${avatar(to)}<span class="grow">${t('n.pays', { from: `<b>${esc(whoName(x.from))}</b>`, to: `<b>${esc(whoName(x.to))}</b>` })}</span></div>
      <div><div class="sum ${cls}">${money(x.amount)}</div>${nokAmt != null ? `<div class="alt num">≈ ${fmt(nokAmt, 'NOK')}</div>` : ''}</div>
      ${to.phone ? `<div class="phone-chip">${esc(t('n.vipps'))} <b class="num">${esc(to.phone)}</b><button class="btn sm soft" data-act="copy" data-text="${esc(to.phone)}">${ic('copy', 16)} ${esc(t('copy'))}</button></div>` : `<div class="tiny">${esc(t('bal.noPhone'))}</div>`}
      ${x.from === me && to.phone ? `<button class="btn vipps block" data-act="open-vipps" data-phone="${esc(to.phone)}" data-amount="${esc(toMajor(nokAmt ?? x.amount))}">${esc(t('bal.openVipps'))}</button>` : ''}
      <div class="acts">
        ${x.to === me ? `<button class="btn soft" data-act="remind" data-id="${x.from}">${ic('bell')} ${esc(t('bal.remind'))}</button>` : `<button class="btn soft" data-act="copy" data-text="${esc(toMajor(nokAmt ?? x.amount))}">${ic('copy')} ${esc(t('bal.copyAmt'))}</button>`}
        <button class="btn main" data-act="settle" data-from="${x.from}" data-to="${x.to}" data-amount="${x.amount}">${ic('check')} ${esc(t('n.markPaid'))}</button>
      </div>
    </div>`;
  }).join('');
  const people = d.members.map(m => {
    const n = d.net[m.id] || 0;
    return `<div class="row">${avatar(m)}<span class="grow"><span class="t">${esc(whoName(m.id))}</span><span class="s num">${esc(t('bal.paidSpent', { paid: money(d.paid[m.id] || 0), spent: money(d.spent[m.id] || 0) }))}</span></span>
      <span class="amt"><b class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n ? money(n) : '0'}</b></span></div>`;
  }).join('');
  const hist = d.payments.map(p => `<div class="row">${avatar(memberById(p.from_user), 'sm')}
    <span class="grow"><span class="s">${esc(t('n.pays', { from: whoName(p.from_user), to: whoName(p.to_user) }))}</span><span class="tiny">${esc(ago(p.created_at))}${p.note ? ' · ' + esc(p.note) : ''}</span></span>
    <span class="amt"><b>${money(p.amount)}</b>${p.created_by === me ? `<button class="link small" data-act="del-payment" data-id="${p.id}">${esc(t('del'))}</button>` : ''}</span></div>`).join('');
  return `
    <p class="q">${esc(t('n.settleTitle'))}</p><p class="qsub">${esc(t('n.settleSub'))} · ${esc(t('n.updated', { time: new Date(S.loadedAt || Date.now()).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }))}</p>
    ${pays || statusCard(0, tripCur(), t('n.inGroup'))}
    <div class="h2">${esc(t('n.balances'))}</div>
    <div class="list">${people}</div>
    ${hist ? `<div class="h2">${esc(t('bal.history'))}</div><div class="list">${hist}</div>` : ''}`;
}

function statsTab() {
  const d = S.data;
  if (!d.bills.length) return `<div class="empty">${ic('chart')}<p>${esc(t('stats.empty'))}</p></div>`;
  const total = d.bills.reduce((s, b) => s + b.total, 0);
  const byCat = {};
  for (const b of d.bills) byCat[catKey(b.category)] = (byCat[catKey(b.category)] || 0) + b.total;
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const cmax = cats[0][1];
  const pMax = Math.max(1, ...d.members.map(m => Math.max(d.paid[m.id] || 0, d.spent[m.id] || 0)));
  const byMonth = {};
  for (const b of d.bills) byMonth[b.bill_at.slice(0, 7)] = (byMonth[b.bill_at.slice(0, 7)] || 0) + b.total;
  const months = Object.entries(byMonth).sort((a, b) => b[0].localeCompare(a[0]));
  const mMax = Math.max(...months.map(x => x[1]));
  const top5 = [...d.bills].sort((a, b) => b.total - a.total).slice(0, 5);
  let avg = '';
  if (isTrip()) { const days = new Set(d.bills.map(b => b.bill_at.slice(0, 10))).size; if (days > 1) avg = t('stats.avgDay', { amt: money(Math.round(total / days)) }); }
  return `
    <p class="q">${esc(t('n.spentTotal'))}</p>
    <p class="big-total">${money(total)}</p>${avg || nok(total) ? `<div class="tiny">${esc(avg)} ${esc(nok(total))}</div>` : ''}
    <div class="h2">${esc(t('stats.byCat'))}</div>
    <div class="list bars">${cats.map(([c, v]) => `<div class="bline">
      <div class="top2"><span>${catIcon(c, 'sm')}${esc(t('cat.' + c))}</span><b class="num">${money(v)} <span class="tiny">${Math.round((v / total) * 100)}%</span></b></div>
      <div class="track"><i style="width:${(v / cmax) * 100}%;background:var(--c-${c})"></i></div></div>`).join('')}</div>
    <div class="h2">${esc(t('stats.byPerson'))}</div>
    <div class="list bars">${d.members.map(m => `<div class="bline">
      <div class="top2"><span>${avatar(m, 'sm')}<b>${esc(whoName(m.id))}</b></span></div>
      <div class="pair"><span>${esc(t('stats.paid'))}</span><div class="track"><i style="width:${((d.paid[m.id] || 0) / pMax) * 100}%;background:${esc(m.color)}"></i></div><span class="num">${money(d.paid[m.id] || 0)}</span></div>
      <div class="pair"><span>${esc(t('stats.used'))}</span><div class="track"><i style="width:${((d.spent[m.id] || 0) / pMax) * 100}%;background:var(--ink-3)"></i></div><span class="num">${money(d.spent[m.id] || 0)}</span></div>
    </div>`).join('')}</div>
    ${months.length > 1 ? `<div class="h2">${esc(t('stats.byMonth'))}</div><div class="list bars">${months.map(([ym, v]) => `<div class="bline">
      <div class="top2"><span>${esc(monthName(ym))}</span><b class="num">${money(v)}</b></div><div class="track"><i style="width:${(v / mMax) * 100}%"></i></div></div>`).join('')}</div>` : ''}
    <div class="h2">${esc(t('stats.top'))}</div>
    <div class="list">${top5.map(b => `<button class="row" data-act="bill" data-id="${b.id}">${catIcon(b.category)}<span class="grow"><span class="t">${esc(b.title)}</span><span class="s">${esc(longDay(b.bill_at.slice(0, 10)))}</span></span><span class="amt"><b>${money(b.total)}</b></span></button>`).join('')}</div>
    <a class="btn ghost block" style="margin-top:16px" href="/api/trips/${d.trip.id}/export.csv" download>${ic('download')} ${esc(t('stats.export'))}</a>`;
}

function moreTab() {
  const d = S.data, tr = d.trip, owner = tr.created_by === S.me.id;
  const r = (act, icon, title, sub, extra = '') => `<button class="row" data-act="${act}" ${extra}><span class="ico">${ic(icon)}</span><span class="grow"><span class="t">${esc(title)}</span><span class="s">${esc(sub)}</span></span>${ic('chev', 18)}</button>`;
  return `
    <div class="list">
      ${r('members', 'users', t('n.members'), d.members.map(m => dispName(m)).join(', '))}
      ${r('invite', 'link', t('invite.title'), t('n.inviteSub'))}
    </div>
    <div class="list">
      ${r('tab', 'chart', t('n.tab.stats'), t('n.statsSub'), 'data-tab="stats"')}
      ${isTrip() ? r('tab', 'map', t('n.plan'), t('n.planSub'), 'data-tab="plan"') : r('tab', 'repeat', t('n.monthly'), (d.recurring || []).filter(x => x.active).map(x => x.title).join(', ') || t('n.monthlySub'), 'data-tab="monthly"')}
      ${r('activity', 'clock', t('act.title'), t('n.activitySub'))}
    </div>
    <div class="list">
      ${r('trip-settings', 'sliders', t('settings.title'), t('n.groupSettings'))}
      ${r('profile', 'user', t('n.profile'), t('n.profileSub'))}
    </div>
    <a class="btn ghost block" style="margin-top:16px" href="/api/trips/${tr.id}/export.csv" download>${ic('download')} ${esc(t('stats.export'))}</a>
    <button class="btn ghost block" style="margin-top:10px" data-act="archive">${ic('archive')} ${esc(t(tr.archived ? 'trip.unarchive' : 'trip.archive'))}</button>
    ${owner ? `<button class="btn danger block" style="margin-top:10px" data-act="del-trip">${ic('trash')} ${esc(t('settings.delTrip'))}</button>` : ''}`;
}

// ---------------- monthly (recurring) ----------------
function recurringTab() {
  const d = S.data, list = d.recurring || [];
  const ids = d.members.map(m => m.id);
  return `
    <p class="q">${esc(t('rec.title'))}</p><p class="qsub">${esc(t('rec.sub'))}</p>
    ${list.length ? `<div class="list">${list.map(r => {
      const mine = shareFor({ total: r.total, split_mode: r.split_mode, split: r.split }, [], ids)[S.me.id] || 0;
      return `<button class="row" data-act="edit-rec" data-id="${r.id}">
        ${catIcon(r.category)}
        <span class="grow"><span class="t">${esc(r.title)}</span><span class="s">${r.active ? esc(t('rec.next', { date: shortDay(r.next_date) })) : esc(t('rec.paused'))} · ${esc(t(r.every === 'week' ? 'rec.week' : 'rec.month'))}</span></span>
        <span class="amt"><b>${money(r.total)}</b><span class="s">${esc(mine ? t('bills.mine', { amt: money(mine) }) : t('bills.notIn'))}</span></span>
      </button>`;
    }).join('')}</div>` : `<div class="empty">${ic('repeat')}<p>${esc(t('rec.empty'))}</p></div>`}`;
}
function splitInputs(mode, split, prefix) {
  const m = S.data.members;
  if (mode === 'equal') {
    const on = Array.isArray(split) && split.length ? split.map(Number) : m.map(x => x.id);
    return `<div class="chips">${m.map(x => `<button type="button" class="chip ${on.includes(x.id) ? 'on' : ''}" data-act="${prefix}-eq" data-id="${x.id}">${avatar(x, 'sm')} ${esc(dispName(x))}</button>`).join('')}</div>`;
  }
  const vals = split && !Array.isArray(split) ? split : {};
  return `<div class="split-grid">${m.map(x => `<label class="split-line">${avatar(x, 'sm')}<span class="grow">${esc(dispName(x))}</span>
    <input class="input num" data-${prefix}="${x.id}" inputmode="decimal" value="${esc(vals[x.id] ?? '')}" placeholder="${mode === 'shares' ? '1' : '0'}"><span class="unit">${mode === 'percent' ? '%' : mode === 'shares' ? '×' : ''}</span></label>`).join('')}</div>`;
}
function recSheet(r = null) {
  const m = S.data.members;
  const st = r ? { ...r, total: toMajor(r.total), split: r.split } : { title: '', total: '', category: 'home', paid_by: S.me.id, split_mode: 'equal', split: m.map(x => x.id), every: 'month', next_date: dayKey(new Date()), active: 1 };
  const draw = () => {
    openSheet(`
      <h2>${esc(t(r ? 'rec.edit' : 'rec.add'))}</h2>
      <form id="rec-form" class="stack">
        <label class="f"><span>${esc(t('ed.title'))}</span><input class="input" name="title" value="${esc(st.title)}" required maxlength="100" placeholder="Husleie, strøm, Netflix…"></label>
        <label class="f"><span>${esc(t('n.amount'))} (${esc(tripCur())})</span><input class="input num big" name="total" inputmode="decimal" value="${esc(st.total)}" required></label>
        <div class="stack" style="gap:6px"><span class="tiny">${esc(t('ed.payer'))}</span>
          <div class="chips">${m.map(x => `<button type="button" class="chip ${st.paid_by === x.id ? 'on' : ''}" data-act="rec-payer" data-id="${x.id}">${avatar(x, 'sm')} ${esc(dispName(x))}</button>`).join('')}</div></div>
        <div class="stack" style="gap:8px"><span class="tiny">${esc(t('split.title'))}</span>
          <div class="seg">${['equal', 'shares', 'percent'].map(k => `<button type="button" class="${st.split_mode === k ? 'on' : ''}" data-act="rec-mode" data-mode="${k}">${esc(t('split.' + k))}</button>`).join('')}</div>
          ${splitInputs(st.split_mode, st.split, 'rs')}</div>
        <div class="grid2">
          <label class="f"><span>${esc(t('rec.every'))}</span><select class="input" name="every"><option value="month" ${st.every === 'month' ? 'selected' : ''}>${esc(t('rec.month'))}</option><option value="week" ${st.every === 'week' ? 'selected' : ''}>${esc(t('rec.week'))}</option></select></label>
          <label class="f"><span>${esc(t('rec.first'))}</span><input class="input" type="date" name="next_date" value="${esc(st.next_date)}" required></label>
        </div>
        <div class="stack" style="gap:6px"><span class="tiny">${esc(t('ed.cat'))}</span>
          <div class="chips">${CATS.map(k => `<button type="button" class="chip ${st.category === k ? 'on' : ''}" data-act="rec-cat" data-cat="${k}">${catIcon(k)} ${esc(t('cat.' + k))}</button>`).join('')}</div></div>
        <label class="toggle"><input type="checkbox" name="active" ${st.active ? 'checked' : ''}> <span>${esc(t('rec.active'))}</span></label>
        <button class="btn main block">${esc(t('save'))}</button>
        ${r ? `<button type="button" class="btn danger block" data-act="del-rec" data-id="${r.id}">${esc(t('rec.del'))}</button>` : ''}
      </form>`, sheet => {
      const f = sheet.querySelector('#rec-form'), el = f.elements;
      const sync = () => {
        st.title = el.title.value; st.total = el.total.value; st.every = el.every.value; st.next_date = el.next_date.value; st.active = el.active.checked ? 1 : 0;
        if (st.split_mode !== 'equal') { st.split = {}; f.querySelectorAll('[data-rs]').forEach(i => { if (i.value) st.split[i.dataset.rs] = i.value; }); }
      };
      sheet._sync = sync; sheet._st = st; sheet._redraw = () => draw();   // callers sync first
      f.onsubmit = async e => {
        e.preventDefault(); sync();
        const body = { ...st, total: num(st.total), split: st.split_mode === 'equal' ? st.split : Object.fromEntries(Object.entries(st.split).map(([k, v]) => [k, num(v)])) };
        try {
          if (r) await api('PUT', `/api/recurring/${r.id}`, body); else await api('POST', `/api/trips/${S.tripId}/recurring`, body);
          closeSheet(); await refresh(); toast(t('toast.savedGeneric'));
        } catch (err) { toast(err.message); }
      };
    });
  };
  draw();
}

// ---------------- shopping list ----------------
function shopTab() {
  const list = S.data.shopping || [];
  if (!list.length) return `<div class="empty">${ic('cart')}<p>${esc(t('shop.empty'))}</p></div>`;
  const groups = new Map();
  for (const it of list) { const k = it.store || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  const keys = [...groups.keys()].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
  const who = id => { const m = S.data.members.find(x => x.id === id); return m ? dispName(m) : ''; };
  return `<p class="q">${esc(t('n.shop'))}</p>` + keys.map(k => {
    const items = groups.get(k), open = items.filter(i => !i.done), done = items.filter(i => i.done);
    const qtyLabel = q => (/^\d+([.,]\d+)?$/.test(q) ? '×' + q : q);
    const row = i => `<div class="row" style="${i.done ? 'opacity:.55' : ''}">
        <button class="chk" data-act="shop-tick" data-id="${i.id}" aria-label="${esc(t(i.done ? 'shop.untick' : 'shop.tick'))}" aria-pressed="${i.done ? 'true' : 'false'}"><span>${i.done ? ic('check') : ''}</span></button>
        <span class="grow" data-act="edit-shop" data-id="${i.id}" role="button" tabindex="0"><span class="t" style="white-space:normal;overflow-wrap:anywhere;${i.done ? 'text-decoration:line-through' : ''}">${esc(i.name)}</span>
          ${i.qty || i.note || (i.done && i.done_by) ? `<span class="s">${i.qty ? `<span class="qty">${esc(qtyLabel(i.qty))}</span>` : ''}${esc([i.note, i.done && i.done_by ? t('shop.boughtBy', { who: who(i.done_by) }) : ''].filter(Boolean).join(' · '))}</span>` : ''}</span>
        ${i.price != null ? `<span class="price num" data-act="edit-shop" data-id="${i.id}">${esc(money(i.price))}</span>` : ''}</div>`;
    const sum = items.reduce((a, i) => a + (i.price || 0), 0);
    return `<div class="h2">${esc(k || t('shop.noStore'))}${sum ? `<span class="num">${esc(money(sum))}</span>` : ''}</div>
      <div class="list">${open.map(row).join('')}${done.map(row).join('')}</div>
      ${done.length ? `<button class="btn soft block sm" style="margin-top:8px" data-act="shop-to-bill" data-store="${esc(k)}">${ic('receipt')} ${esc(t('shop.toBill', { n: done.length }))}</button>` : ''}`;
  }).join('');
}
function shopSheet(it = {}) {
  const stores = [...new Set((S.data.shopping || []).map(x => x.store).filter(Boolean))];
  openSheet(`
    <h2>${esc(t(it.id ? 'shop.edit' : 'shop.add'))}</h2>
    <form id="shop-form" class="stack">
      <label class="f"><span>${esc(t('shop.what'))}</span><input class="input" name="name" value="${esc(it.name || '')}" required maxlength="120" placeholder="${esc(t('shop.whatPh'))}"></label>
      <div class="grid2">
        <label class="f"><span>${esc(t('shop.qty'))}</span><input class="input" name="qty" value="${esc(it.qty || '')}" maxlength="30"></label>
        <label class="f"><span>${esc(t('shop.store'))}</span><input class="input" name="store" list="shop-stores" value="${esc(it.store || '')}" maxlength="60" placeholder="${esc(t('shop.storePh'))}"><datalist id="shop-stores">${stores.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
      </div>
      <label class="f"><span>${esc(t('shop.price', { cur: tripCur() }))}</span><input class="input num" name="price" inputmode="decimal" value="${esc(toMajor(it.price))}" placeholder="${esc(t('shop.pricePh'))}"></label>
      <label class="f"><span>${esc(t('plan.note'))}</span><input class="input" name="note" value="${esc(it.note || '')}" maxlength="300"></label>
      <button class="btn main block" type="submit">${esc(t('save'))}</button>
      ${it.id && it.created_by === S.me.id ? `<button type="button" class="btn danger block" id="del-shop">${esc(t('shop.del'))}</button>` : ''}
    </form>`, sheet => {
    const f = sheet.querySelector('#shop-form');
    f.onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      try { if (it.id) await api('PUT', `/api/shopping/${it.id}`, fd); else await api('POST', `/api/trips/${S.tripId}/shopping`, fd); closeSheet(); await refresh(); } catch (err) { toast(err.message); }
    };
    const del = sheet.querySelector('#del-shop');
    if (del) del.onclick = async () => {
      if (!confirmTwice(del, t('confirm.again'))) return;
      try { await api('DELETE', `/api/shopping/${it.id}`); closeSheet(); await refresh(); } catch (err) { toast(err.message); }
    };
  });
}

// ---------------- plan (trips) ----------------
function tripDays() {
  const d = S.data, tr = d.trip;
  const set = new Set();
  if (tr.start_date && tr.end_date) {
    // step by calendar day (setDate handles DST), compare as YYYY-MM-DD strings
    for (const x = parseDay(tr.start_date); dayKey(x) <= tr.end_date && set.size < 60; x.setDate(x.getDate() + 1)) set.add(dayKey(x));
  } else if (tr.start_date) set.add(tr.start_date);
  d.plans.forEach(p => set.add(p.day));
  d.bills.forEach(b => set.add(b.bill_at.slice(0, 10)));
  if (!set.size) set.add(dayKey(new Date()));
  return [...set].sort();
}
function planTab() {
  const d = S.data, days = tripDays();
  const today = dayKey(new Date());
  if (!S.planDay || !days.includes(S.planDay)) S.planDay = days.includes(today) ? today : days[0];
  const day = S.planDay;
  const plans = d.plans.filter(p => p.day === day).map(p => ({ kind: 'plan', time: p.time || '', p }));
  const bills = d.bills.filter(b => b.bill_at.slice(0, 10) === day).map(b => ({ kind: 'bill', time: b.bill_at.slice(11), b }));
  const all = [...plans, ...bills].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const est = plans.reduce((s, x) => s + (x.p.est_cost || 0), 0);
  const real = bills.reduce((s, x) => s + x.b.total, 0);
  return `
    <p class="q">${esc(t('n.plan'))}</p>
    <div class="day-chips">${days.map((k, i) => `<button class="${k === day ? 'on' : ''}" data-act="plan-day" data-day="${k}">${esc(t('plan.day', { n: i + 1 }))}<small>${esc(shortDay(k))}</small></button>`).join('')}</div>
    <div class="day"><span>${esc(longDay(day))}</span><span class="num">${esc(t('plan.planned', { amt: money(est) }))} · ${esc(t('plan.actual', { amt: money(real) }))}</span></div>
    ${all.length ? `<div class="tl">${all.map(x => x.kind === 'plan' ? `
      <div class="tl-item" data-act="edit-plan" data-id="${x.p.id}" role="button" tabindex="0">
        <span class="tl-time">${esc(x.time || '—')}</span>
        <div class="between"><b class="grow">${esc(x.p.title)}</b>${x.p.est_cost ? `<span class="num small">${money(x.p.est_cost)}</span>` : ''}</div>
        ${x.p.note ? `<div class="small muted">${esc(x.p.note)}</div>` : ''}
      </div>` : `
      <div class="tl-item bill" data-act="bill" data-id="${x.b.id}" role="button" tabindex="0">
        <span class="tl-time">${esc(x.time)}</span>
        <div class="between"><b class="grow">${esc(x.b.title)}</b><span class="num small">${money(x.b.total)}</span></div>
        <div class="small muted">${esc(t('bills.paidBy', { name: whoName(x.b.paid_by) }))}</div>
      </div>`).join('')}</div>`
    : `<div class="empty">${ic('map')}<p>${esc(t('plan.empty'))}</p></div>`}`;
}
function planSheet(p = {}) {
  const days = tripDays();
  openSheet(`
    <h2>${esc(t(p.id ? 'plan.edit' : 'plan.add'))}</h2>
    <form id="plan-form" class="stack">
      <label class="f"><span>${esc(t('plan.what'))}</span><input class="input" name="title" value="${esc(p.title || '')}" required maxlength="120" placeholder="${esc(t('plan.whatPh'))}"></label>
      <div class="grid2">
        <label class="f"><span>${esc(t('plan.date'))}</span><input class="input" type="date" name="day" value="${esc(p.day || S.planDay || days[0])}" required></label>
        <label class="f"><span>${esc(t('plan.time'))}</span><input class="input" type="time" name="time" value="${esc(p.time || '')}"></label>
      </div>
      <label class="f"><span>${esc(t('plan.cost', { cur: tripCur() }))}</span><input class="input num" name="est_cost" inputmode="decimal" value="${esc(toMajor(p.est_cost))}"></label>
      <label class="f"><span>${esc(t('plan.note'))}</span><textarea class="input" name="note" maxlength="500" placeholder="${esc(t('plan.notePh'))}">${esc(p.note || '')}</textarea></label>
      <button class="btn main block">${esc(t('save'))}</button>
      ${p.id && p.created_by === S.me.id ? `<button type="button" class="btn danger block" id="del-plan">${esc(t('plan.del'))}</button>` : ''}
    </form>`, sheet => {
    const f = sheet.querySelector('#plan-form');
    f.onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      fd.est_cost = fd.est_cost ? num(fd.est_cost) : null;
      try {
        if (p.id) await api('PUT', `/api/plans/${p.id}`, fd); else await api('POST', `/api/trips/${S.tripId}/plans`, fd);
        S.planDay = fd.day; closeSheet(); await refresh();
      } catch (err) { toast(err.message); }
    };
    const del = sheet.querySelector('#del-plan');
    if (del) del.onclick = async () => {
      if (!confirmTwice(del, t('confirm.again'))) return;
      try { await api('DELETE', `/api/plans/${p.id}`); closeSheet(); await refresh(); } catch (err) { toast(err.message); }
    };
  });
}

// Two-tap confirm instead of window.confirm (works nicely on mobile)
function confirmTwice(btn, label) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1'; const old = btn.innerHTML; btn.textContent = label;
  setTimeout(() => { delete btn.dataset.armed; btn.innerHTML = old; }, 3000);
  return false;
}

// ---------------- bill sheet ----------------
function billSheet(id) {
  const b = S.data.bills.find(x => x.id === id); if (!b) return;
  S.openBill = id;
  const payerIds = Object.keys(b.payers).map(Number);
  const payerName = payerIds.length > 1 ? payerIds.map(u => whoName(u)).join(' + ') : whoName(b.paid_by);
  const modeTxt = b.claim_open ? t('n.clT') : b.split_mode && b.split_mode !== 'items' ? t('split.mode.' + b.split_mode) : t('n.itT');
  const canClaim = (b.split_mode || 'items') === 'items' && b.items.length > 1;
  const showItems = b.items.length > 1 || (b.items[0] && b.items[0].name !== b.title);
  openSheet(`
    <div class="flex">${catIcon(b.category, 'sm')}<span class="tiny">${esc(longDay(b.bill_at.slice(0, 10)))} · ${esc(b.bill_at.slice(11))}${b.place && b.place !== b.title ? ' · ' + esc(b.place) : ''}</span></div>
    <p class="q" style="margin:8px 0 0">${esc(b.title)}</p>
    <div class="num" style="font-size:36px;font-weight:700;line-height:1.2">${money(b.total)}</div>
    <div class="muted small">${esc(t('bills.paidBy', { name: payerName }))} · ${esc(modeTxt)}${b.orig_currency ? ' · ' + esc(t('sheet.orig', { amt: fmt(b.orig_total, b.orig_currency) })) : ''}${nok(b.total) ? ' · ' + nok(b.total) : ''}</div>
    ${b.claim_open ? `<a class="note" href="#/t/${S.tripId}/claim/${b.id}">${ic('hand')}<span class="grow">${esc(t('sheet.claimOpen'))}</span><b>${esc(t('sheet.claimBtn'))}</b></a>` : ''}
    <div class="h2">${esc(t('n.whoPays'))}</div>
    <div class="list">${Object.entries(b.shares).sort((a, c) => c[1] - a[1]).map(([u, v]) => {
      const paidHere = b.payers[u] || 0;
      return `<div class="row">${avatar(memberById(u))}<span class="grow"><span class="t">${esc(whoName(u))}</span><span class="s ${paidHere ? 'pos' : ''}">${esc(paidHere ? t('n.payerThis') : t('n.owesTo', { name: payerName }))}</span></span><span class="amt"><b>${money(v)}</b></span></div>`;
    }).join('')}
      ${payerIds.filter(u => !b.shares[u]).map(u => `<div class="row">${avatar(memberById(u))}<span class="grow"><span class="t">${esc(whoName(u))}</span><span class="s pos">${esc(t('sheet.payerOnly'))}</span></span></div>`).join('')}
    </div>
    ${showItems ? `<details class="extra"><summary>${esc(t('n.itemsIn', { n: b.items.length }))}</summary><div class="rcpt">
      ${b.items.map(i => `<div class="line ${i.price < 0 ? 'minus' : ''}"><span>${esc(i.name_th || i.name)}${(b.split_mode || 'items') === 'items' && i.shares.length && i.shares.length < S.data.members.length ? ` <span class="avs" style="display:inline-flex;vertical-align:middle">${i.shares.map(u => avatar(memberById(u), 'sm')).join('')}</span>` : ''}${i.fixed ? `<span class="tiny" style="display:block">${esc(Object.entries(itemSplit(i.price, i.shares, i.fixed)).map(([u, v]) => `${whoName(u)} ${priceTxt(v)}`).join(' · '))}</span>` : ''}</span><span class="num">${priceTxt(i.price)}</span></div>`).join('')}
    </div></details>` : ''}
    ${b.note ? `<p class="small muted">${esc(b.note)}</p>` : ''}
    <div class="btns" style="margin-top:16px">
      ${b.photos?.length ? `<button class="btn" data-act="view-photo" data-bill="${b.id}" data-i="0">${ic('image')} ${esc(t('n.photo'))}${b.photos.length > 1 ? ` (${b.photos.length})` : ''}</button>` : ''}
      <a class="btn" href="#/t/${S.tripId}/bill/${b.id}" ${b.photos?.length ? '' : 'style="grid-column:1/-1"'}>${ic('pencil')} ${esc(t('edit'))}</a>
    </div>
    ${canClaim && !b.claim_open ? `<button class="btn ghost block" style="margin-top:10px" data-act="claim-open" data-id="${b.id}">${ic('hand')} ${esc(t('sheet.claimStart'))}</button>` : ''}
    ${b.created_by === S.me.id ? `<button class="btn ghost block danger-txt" style="margin-top:10px" data-act="del-bill" data-id="${b.id}">${ic('trash')} ${esc(t('ed.del'))}</button>` : ''}
    <div class="h2">${esc(t('sheet.comments'))}</div>
    <div class="panel" id="comments"><span class="spinner"></span></div>
    <form id="com-form" class="flex" style="margin-top:10px"><input class="input grow" name="text" maxlength="500" placeholder="${esc(t('sheet.commentPh'))}"><button class="btn main sm" style="min-height:50px">${esc(t('sheet.send'))}</button></form>`,
  sheet => {
    loadComments(b.id);
    const f = sheet.querySelector('#com-form');
    f.onsubmit = async e => {
      e.preventDefault();
      const text = f.elements.text.value.trim(); if (!text) return;
      try { await api('POST', `/api/bills/${b.id}/comments`, { text }); f.elements.text.value = ''; b.comments++; loadComments(b.id); }
      catch (err) { toast(err.message); }
    };
  });
}
async function loadComments(billId) {
  const el = document.getElementById('comments'); if (!el) return;
  try {
    const { comments } = await api('GET', `/api/bills/${billId}/comments`);
    if (S.openBill !== billId) return;
    el.innerHTML = comments.length ? comments.map(c => `<div class="comment ${c.user_id === S.me.id ? 'me' : ''}">${avatar(memberById(c.user_id), 'sm')}
      <div class="bubble"><div class="tiny">${esc(dispName(memberById(c.user_id)))} · ${esc(ago(c.created_at))}${c.user_id === S.me.id ? ` · <button class="link tiny" data-act="del-comment" data-id="${c.id}" data-bill="${billId}">${esc(t('del'))}</button>` : ''}</div>${esc(c.text)}</div></div>`).join('')
      : `<div class="tiny">${esc(t('none'))}</div>`;
  } catch { el.innerHTML = ''; }
}

// ---------------- activity ----------------
async function activitySheet(before) {
  let list;
  try { list = (await api('GET', `/api/trips/${S.tripId}/activity${before ? `?before=${before}` : ''}`)).activity; } catch (e) { return toast(e.message); }
  const all = [...(before ? (sheetRoot._acts || []) : []), ...list];
  sheetRoot._acts = all;
  const linkable = a => a.ref_id && (a.kind.startsWith('bill') || a.kind === 'comment' || a.kind.startsWith('claim') || a.kind === 'recurring_bill');
  openSheet(`<h2>${esc(t('act.title'))}</h2>
    ${all.length ? `<div class="list">${all.map(a => {
      const who = a.user_id ? whoName(a.user_id) : t('act.system');
      const key = `act.${a.kind}`;
      const inner = `${a.user_id ? avatar(memberById(a.user_id), 'sm') : `<span class="av sm sys">${ic('repeat', 14)}</span>`}
        <span class="grow"><span style="display:block">${esc(D[key] ? t(key, { who, text: a.text || '' }) : a.kind)}</span><span class="tiny">${esc(ago(a.created_at))}</span></span>
        ${a.amount ? `<span class="num small">${money(a.amount)}</span>` : ''}`;
      return linkable(a) ? `<button class="act-row" data-act="bill" data-id="${a.ref_id}">${inner}</button>` : `<div class="act-row">${inner}</div>`;
    }).join('')}</div>
    ${list.length === 60 ? `<button class="btn ghost block" style="margin-top:12px" data-act="act-more" data-before="${all[all.length - 1].id}">${esc(t('act.more'))}</button>` : ''}`
    : `<div class="empty">${esc(t('act.empty'))}</div>`}`);
}

// ---------------- claim view: everyone picks their own items ----------------
function renderClaim(billId) {
  S.view = 'claim'; S.claimBill = billId;
  const b = S.data.bills.find(x => x.id === billId);
  if (!b) return go(`#/t/${S.tripId}`);
  const me = S.me.id, ids = S.data.members.map(m => m.id);
  const left = b.items.filter(i => !i.shares.length).length;
  const shares = shareFor({ ...b, claim_open: 0 }, b.items, ids);
  const canFinish = b.claim_open && (b.created_by === me || b.paid_by === me);
  app.innerHTML = `
    ${topBar(esc(t('claim.title')), backBtn(`#/t/${S.tripId}`))}
    <div class="rcpt">
      <div class="between"><span class="flex">${catIcon(b.category, 'sm')}<b>${esc(b.title)}</b></span><span class="tag ${left ? 'warn' : 'ok'}">${esc(left ? t('claim.left', { n: left }) : t('claim.allDone'))}</span></div>
      <div class="total">${money(b.total)}</div>
      <p class="small muted" style="margin:4px 0 8px">${esc(t('claim.sub'))}</p>
      <label class="toggle small"><input type="checkbox" data-act="claim-others" ${S.showOthers ? 'checked' : ''}> <span>${esc(t('claim.others'))}</span></label>
    </div>
    <div style="margin-top:12px">${b.items.map(it => {
      const mine = it.shares.includes(me);
      return `<div class="claim-item ${mine ? 'on' : ''} ${it.shares.length ? '' : 'free'}">
        <button class="claim-main" data-act="claim" data-id="${it.id}" data-on="${mine ? 0 : 1}">
          <span class="tick">${mine ? ic('check') : ''}</span>
          <span class="grow"><span class="nm">${esc(it.name_th || it.name)}</span></span>
          <span class="num">${priceTxt(it.price)}</span>
        </button>
        ${it.shares.length || S.showOthers ? `<div class="claim-sub">
          <span class="avs">${it.shares.map(u => avatar(memberById(u), 'sm')).join('')}</span>
          ${it.shares.length > 1 ? `<span class="tiny num">${money(Math.round(it.price / it.shares.length))} × ${it.shares.length}</span>` : ''}
        </div>` : ''}
        ${S.showOthers ? `<div class="chips" style="padding:0 14px 14px 52px">${S.data.members.map(x => `<button class="chip ${it.shares.includes(x.id) ? 'on' : ''}" data-act="claim" data-id="${it.id}" data-user="${x.id}" data-on="${it.shares.includes(x.id) ? 0 : 1}">${avatar(x, 'sm')} ${esc(dispName(x))}</button>`).join('')}</div>` : ''}
      </div>`;
    }).join('')}</div>
    <div class="result" style="bottom:calc(16px + var(--safe-b))">
      <div class="between"><span class="lbl">${esc(t('claim.myTotal'))}</span><b class="num" style="font-size:22px">${money(shares[me] || 0)}</b></div>
      <div class="ppl">${Object.entries(shares).map(([u, v]) => `<span class="p">${avatar(memberById(u), 'sm')}<span class="num">${money(v)}</span></span>`).join('')}</div>
      ${canFinish ? `<button class="btn main block" data-act="claim-finish" data-id="${b.id}" ${left ? 'disabled' : ''}>${esc(left ? t('claim.left', { n: left }) : t('claim.finish'))}</button>` : ''}
    </div>`;
}

// ---------------- bill editor: 3 steps (photo → check → split) ----------------
function newDraft() {
  return {
    id: null, step: 'photo', photos: [], keepPhotos: [], title: '', place: '', category: isTrip() ? 'food' : 'shop', paid_by: S.me.id, bill_at: localNow(), total: '', items: [],
    mode: 'equal', split: null, multiPay: false, payers: {}, currency: tripCur(), fx: '', scan_id: null, check: false, note: '', scanned: false, editLines: false, showAll: false,
  };
}
function draftFromBill(b) {
  const mode = b.claim_open ? 'claim' : (b.split_mode || 'items');
  let split = b.split;
  if (mode === 'exact' && split) split = Object.fromEntries(Object.entries(split).map(([k, v]) => [k, toMajor(v)]));
  const payerIds = Object.keys(b.payers || {});
  const items = b.items.map(i => ({ name: i.name, name_th: i.name_th || '', price: toMajor(i.price), shares: [...i.shares],
    fixed: Object.fromEntries(Object.entries(i.fixed || {}).map(([u, v]) => [u, toMajor(v)])), amtOpen: !!i.fixed }));
  const single = items.length === 1 && items[0].name === b.title;
  const sum = items.reduce((a, i) => a + toMinor(i.price), 0);
  const followLines = !single && items.length > 0;   // total = sum of lines unless the person chooses otherwise
  return {
    ...newDraft(), id: b.id, created_by: b.created_by, step: 'check', keepPhotos: [...(b.photos || [])], title: b.title, place: b.place || '', category: b.category, paid_by: b.paid_by, bill_at: b.bill_at,
    total: followLines ? '' : toMajor(b.total), conflict: followLines && b.total !== sum ? { read: b.total, saved: true } : null,
    items: single ? [] : items, mode: single && mode === 'items' ? 'equal' : mode, split, note: b.note || '',
    multiPay: payerIds.length > 1, payers: payerIds.length > 1 ? Object.fromEntries(payerIds.map(u => [u, toMajor(b.payers[u])])) : {},
    scanned: !single && items.length > 0,
  };
}
const allIds = () => S.data.members.map(m => m.id);

function renderBillEditor(id) {
  S.view = 'bill';
  if (!S.draft || S.draft._for !== (id || 'new')) {
    const b = id && S.data.bills.find(x => x.id === id);
    if (id && !b) return go(`#/t/${S.tripId}`);
    S.draft = b ? draftFromBill(b) : newDraft();
    if (!b && S.pendingBill) {          // came from the shopping list: skip the photo step, lines are prefilled (prices left empty)
      const pb = S.pendingBill; S.pendingBill = null;
      Object.assign(S.draft, { step: 'check', category: 'shop', title: pb.store || t('shop.billTitle'), place: pb.store || '',
        items: pb.items.map(i => ({ name: i.name, name_th: '', price: i.price, shares: allIds() })), editLines: true });
    }
    S.draft._for = id || 'new';
  }
  const dr = S.draft;
  const stepNo = { photo: 1, scanning: 1, check: 2, split: 3 }[dr.step];
  const q = dr._q ? ` · ${t('ed.queue', { i: dr._q.i, n: dr._q.n })}` : '';
  const head = `${topBar(esc(t(dr.id ? 'ed.edit' : 'n.addBill')) + `<span class="sub" style="display:block;font:500 14px var(--f-body)">${esc(t('n.step', { i: stepNo }) + q)}</span>`,
    `<a class="round" href="#/t/${S.tripId}" data-act="leave-editor" aria-label="${esc(t('n.cancel'))}">${ic('x')}</a>`)}
    <div class="steps">${[1, 2, 3].map(n => `<i class="${n <= stepNo ? 'on' : ''}"></i>`).join('')}</div>`;

  if (dr.step === 'scanning') {
    app.innerHTML = head + `<div class="reading"><span class="spin"></span><b>${esc(t('n.reading'))}</b><span>${esc(t('n.readingSub'))}</span></div>`;
    return;
  }
  if (dr.step === 'photo') {
    app.innerHTML = head + `
      <p class="q">${esc(t('n.shootQ'))}</p><p class="qsub">${esc(t('n.shootSub'))}</p>
      ${dr.photos.length ? `<div class="photos">
          ${dr.photos.map((p, i) => `<div class="photo"><img src="${p}" alt=""><button class="x" data-act="rm-photo" data-i="${i}" aria-label="${esc(t('ed.removePhoto'))}">${ic('x')}</button><span class="n">${i + 1}</span></div>`).join('')}
          ${dr.photos.length < 6 ? `<button class="photo-add" data-act="add-photo" aria-label="${esc(t('ed.addNext'))}">${ic('plus')}</button>` : ''}
        </div>`
      : `<button class="shoot" data-act="add-photo">${ic('camera')}<b>${esc(t('n.tapShoot'))}</b><span>${esc(t('n.orAlbum'))}</span></button>`}
      <input type="file" id="file-in" accept="image/*" multiple hidden>
      ${!S.cfg.ai ? `<div class="note">${esc(t('ed.noAi'))}</div>` : ''}
      ${dr.photos.length ? `<button class="btn main block" style="margin-top:16px" data-act="scan" ${!S.cfg.ai ? 'disabled' : ''}>${ic('receipt')} ${esc(t('n.readBtn'))}</button>` : ''}
      <button class="link center" data-act="manual">${esc(t('n.noReceipt'))}</button>`;
    bindFileInput(dr);
    return;
  }
  if (dr.step === 'check') { app.innerHTML = head + checkStep(dr); bindCheck(dr); return; }
  app.innerHTML = head + splitStep(dr); bindSplit(dr); updateResult();
}

function itemSum(dr) { return dr.items.reduce((s, i) => s + toMinor(i.price), 0); }
function draftTotal(dr) { return dr.total === '' ? itemSum(dr) : toMinor(dr.total); }

function checkStep(dr) {
  const m = S.data.members;
  const hasItems = dr.items.length > 0;
  const total = draftTotal(dr), sum = itemSum(dr);
  const matches = dr.scanned && hasItems && !dr.check && total === sum;
  const otherCur = dr.currency !== tripCur();
  const list = dr.showAll || dr.editLines ? dr.items : dr.items.slice(0, 6);
  const catChips = `<div class="chips">${CATS.map(k => `<button class="chip ${dr.category === k ? 'on' : ''}" data-act="cat" data-cat="${k}">${catIcon(k)} ${esc(t('cat.' + k))}</button>`).join('')}</div>`;
  const card = hasItems ? `
    <div class="rcpt">
      <div class="head"><div class="grow"><div class="store">${esc(dr.title || dr.place || t('scan.defaultTitle'))}</div><div class="tiny">${esc(longDay(dr.bill_at.slice(0, 10)))} · ${esc(dr.bill_at.slice(11))}</div></div>
        ${matches ? `<span class="tag ok">${ic('check')}${esc(t('n.matches'))}</span>` : ''}</div>
      <div class="total" id="total-big">${fmt(total, dr.currency)}</div>
      <div class="tiny" id="fx-line"></div>
      ${dr.editLines ? `
        <div style="margin-top:10px">${dr.items.map((it, i) => `<div class="eline">
          <input class="input mono" data-item-f="name" data-i="${i}" value="${esc(it.name_th || it.name)}" placeholder="${esc(t('ed.itemPh'))}">
          <input class="input p num" data-item-f="price" data-i="${i}" value="${esc(it.price)}" inputmode="decimal" placeholder="0">
          <button class="rm sign ${toMinor(it.price) < 0 ? 'on' : ''}" data-act="neg-item" data-i="${i}" aria-label="${esc(t('ed.neg'))}" title="${esc(t('ed.neg'))}">±</button>
          <button class="rm" data-act="rm-item" data-i="${i}" aria-label="${esc(t('del'))}">${ic('trash')}</button></div>`).join('')}</div>
        <button class="btn soft block sm" style="margin-top:8px" data-act="add-item">${ic('plus')} ${esc(t('n.addLine'))}</button>
        <label class="f" style="margin-top:12px"><span>${esc(t('ed.total', { cur: dr.currency }))}</span><input class="input num" data-f="total" inputmode="decimal" value="${esc(dr.total)}" placeholder="${esc(toMajor(sum))}"></label>
        <div class="tiny" id="sum-info" style="margin-top:6px"></div>`
      : `<div style="margin-top:8px">${list.map(it => { const p = toMinor(it.price); return `<div class="line ${p < 0 ? 'minus' : ''}"><span>${esc(it.name_th || it.name)}</span><span class="num">${priceTxt(p)}</span></div>`; }).join('')}</div>`}
      <div class="rcpt-acts">
        ${!dr.editLines && dr.items.length > 6 ? `<button class="link" data-act="show-all">${esc(dr.showAll ? t('n.less') : t('n.seeAll', { n: dr.items.length }))}</button>` : '<span></span>'}
        <button class="link" data-act="edit-lines">${esc(t(dr.editLines ? 'n.doneLines' : 'n.editLines'))}</button>
      </div>
    </div>`
  : `
    <div class="panel">
      <label class="f"><span>${esc(t('n.amount'))} (${esc(dr.currency)})</span><input class="input num big" data-f="total" inputmode="decimal" value="${esc(dr.total)}" placeholder="0" id="amount-in"></label>
      <label class="f"><span>${esc(t('n.titleOpt'))}</span><input class="input" data-f="title" value="${esc(dr.title)}" maxlength="100" placeholder="${esc(t('n.titlePh'))}"></label>
      ${catChips}
      <div class="tiny" id="fx-line"></div>
    </div>`;
  return `
    <p class="q">${esc(t(dr.id ? 'n.editQ' : hasItems ? 'n.checkQ' : 'n.manualQ'))}</p>
    ${hasItems && !dr.id ? `<p class="qsub">${esc(t('n.checkSub'))}</p>` : ''}
    ${dr.check && !(dr.conflict && hasItems) ? `<div class="note" style="margin:0 0 12px">${ic('receipt')}<span>${esc(t('ed.check'))}</span></div>` : ''}
    ${dr.conflict && hasItems ? conflictBox(dr) : ''}
    ${card}
    <div class="h2">${esc(t('n.whoPaid'))}</div>
    ${dr.multiPay
      ? `<div class="panel"><div class="tiny" id="pay-info"></div><div class="split-grid">${m.map(x => `<label class="split-line">${avatar(x, 'sm')}<span class="grow">${esc(dispName(x))}</span><input class="input num" data-pay="${x.id}" inputmode="decimal" value="${esc(dr.payers[x.id] ?? '')}" placeholder="0"></label>`).join('')}</div></div>`
      : `<div class="chips">${m.map(x => `<button class="chip ${dr.paid_by === x.id ? 'on' : ''}" data-act="payer" data-id="${x.id}">${avatar(x, 'sm')} ${esc(x.id === S.me.id ? t('n.me') : dispName(x))}</button>`).join('')}</div>`}
    <details class="extra" ${dr._openExtra ? 'open' : ''} data-extra><summary>${esc(t('n.moreDetails'))}</summary>
      <div class="panel">
        ${hasItems ? `<label class="f"><span>${esc(t('ed.title'))}</span><input class="input" data-f="title" value="${esc(dr.title)}" maxlength="100" placeholder="${esc(t('ed.titlePh'))}"></label>` : ''}
        <label class="f"><span>${esc(t('ed.when'))}</span><input class="input" type="datetime-local" data-f="bill_at" value="${esc(dr.bill_at)}"></label>
        ${hasItems ? `<div class="stack" style="gap:6px"><span class="tiny">${esc(t('ed.cat'))}</span>${catChips}</div>` : ''}
        <div class="grid2">
          <label class="f"><span>${esc(t('ed.currency'))}</span><select class="input" data-act-change="currency">${[...new Set([tripCur(), ...CURRENCIES])].map(c => `<option ${c === dr.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
          ${otherCur ? `<label class="f"><span>${esc(t('ed.fx', { a: dr.currency, b: tripCur() }))}</span><input class="input num" data-f="fx" inputmode="decimal" value="${esc(dr.fx)}"></label>` : '<span></span>'}
        </div>
        <label class="toggle"><input type="checkbox" data-act="multi-pay" ${dr.multiPay ? 'checked' : ''}> <span>${esc(t('ed.multiPay'))}</span></label>
        <label class="f"><span>${esc(t('ed.note'))}</span><input class="input" data-f="note" value="${esc(dr.note || '')}" maxlength="500"></label>
        <div class="stack" style="gap:6px"><span class="tiny">${esc(t('ed.photos'))}</span>
          <div class="photos">
            ${dr.keepPhotos.map((pid, i) => `<div class="photo"><img src="/api/photos/${pid}" alt=""><button class="x" data-act="rm-keep" data-i="${i}" aria-label="${esc(t('ed.removePhoto'))}">${ic('x')}</button></div>`).join('')}
            ${dr.photos.map((p, i) => `<div class="photo"><img src="${p}" alt=""><button class="x" data-act="rm-photo" data-i="${i}" aria-label="${esc(t('ed.removePhoto'))}">${ic('x')}</button></div>`).join('')}
            ${dr.keepPhotos.length + dr.photos.length < 6 ? `<button class="photo-add" data-act="add-photo" aria-label="${esc(t('ed.addPhoto'))}">${ic('plus')}</button>` : ''}
          </div></div>
        ${dr.id && dr.created_by === S.me.id ? `<button class="btn danger block" data-act="del-bill" data-id="${dr.id}">${ic('trash')} ${esc(t('ed.del'))}</button>` : ''}
      </div>
      <input type="file" id="file-in" accept="image/*" multiple hidden>
    </details>
    ${dr._q ? `<button class="link center" data-act="skip-bill">${esc(t('ed.skip'))}</button>` : ''}
    <div class="wizbar"><div class="in">
      ${dr.id || (!dr.photos.length && !dr.scanned) ? `<a class="btn" href="#/t/${S.tripId}" data-act="leave-editor">${esc(t('n.cancel'))}</a>` : `<button class="btn" data-act="step" data-step="photo">${ic('back')} ${esc(t('n.back'))}</button>`}
      <button class="btn main" data-act="step" data-step="split" id="next-btn">${esc(t('n.next'))} ${ic('chev')}</button>
    </div></div>`;
}
// The AI's total and the sum of the lines disagree: the person picks one before going on
function conflictBox(dr) {
  const c = dr.conflict, sum = itemSum(dr);
  return `<div class="note conflict" id="tot-conflict" style="margin:0 0 12px"><div class="grow">
    <b>${esc(t(c.saved ? 'ed.conflictSaved' : 'ed.conflict', { read: fmt(c.read, dr.currency), sum: fmt(sum, dr.currency) }))}</b>
    <span class="tiny" style="display:block;margin-top:4px">${esc(t(c.saved ? 'ed.savedWhy' : c.seen ? 'ed.conflictWhy' : 'ed.notSeen'))}</span>
    <div class="conf-btns"><button class="btn sm main" data-act="tot-sum">${esc(t('ed.useSum', { amt: fmt(sum, dr.currency) }))}</button>
      <button class="btn sm soft" data-act="tot-read">${esc(t(c.saved ? 'ed.keepSaved' : c.seen ? 'ed.useRead' : 'ed.useReadAnyway', { amt: fmt(c.read, dr.currency) }))}</button></div></div></div>`;
}
function checkProblem(dr) {
  if (dr.conflict && dr.items.length) return t('ed.conflictPick');
  const total = draftTotal(dr);
  if (total <= 0) return t('err.total_positive');
  if (dr.currency !== tripCur() && !(num(dr.fx) > 0)) return t('err.fx_required');
  if (dr.multiPay) {
    const ps = Object.values(dr.payers).reduce((a, v) => a + toMinor(v), 0);
    if (ps !== total) return t('ed.payHint', { left: fmt(total - ps, dr.currency) });
  }
  return '';
}
function refreshCheck(dr) {
  const total = draftTotal(dr);
  const big = document.getElementById('total-big'); if (big) big.textContent = fmt(total, dr.currency);
  const fx = document.getElementById('fx-line');
  if (fx) fx.textContent = dr.currency !== tripCur() && num(dr.fx) > 0 ? t('ed.fxInfo', { amt: money(Math.round(total * num(dr.fx))), cur: tripCur() }) : '';
  const si = document.getElementById('sum-info');
  if (si) { const sum = itemSum(dr); si.textContent = t('ed.sumItems', { amt: fmt(sum, dr.currency) }) + (dr.total !== '' && total !== sum ? ' · ' + t('ed.diff', { amt: fmt(total - sum, dr.currency) }) : ''); }
  const pi = document.getElementById('pay-info');
  if (pi) { const ps = Object.values(dr.payers).reduce((a, v) => a + toMinor(v), 0); pi.textContent = t('ed.payHint', { left: fmt(total - ps, dr.currency) }); }
  if (dr.conflict) {
    if (itemSum(dr) === dr.conflict.read) { dr.conflict = null; document.getElementById('tot-conflict')?.remove(); }
    else { const box = document.getElementById('tot-conflict'); if (box) box.outerHTML = conflictBox(dr); }
  }
  const nb = document.getElementById('next-btn');
  if (nb) { const p = checkProblem(dr); nb.disabled = !!p; nb.title = p; }
}
function bindCheck(dr) {
  bindFileInput(dr);
  app.querySelectorAll('[data-f]').forEach(inp => inp.oninput = () => {
    dr[inp.dataset.f] = inp.value;
    if (inp.dataset.f === 'total' && inp.value !== '' && dr.conflict) { dr.conflict = null; document.getElementById('tot-conflict')?.remove(); }
    refreshCheck(dr);
  });
  app.querySelectorAll('[data-item-f]').forEach(inp => inp.oninput = () => {
    const it = dr.items[+inp.dataset.i];
    if (inp.dataset.itemF === 'name') { if (it.name_th) it.name_th = inp.value; else it.name = inp.value; } else it.price = inp.value;
    refreshCheck(dr);
  });
  app.querySelectorAll('[data-pay]').forEach(inp => inp.oninput = () => {
    if (inp.value === '') delete dr.payers[inp.dataset.pay]; else dr.payers[inp.dataset.pay] = inp.value;
    refreshCheck(dr);
  });
  const ex = app.querySelector('[data-extra]'); if (ex) ex.ontoggle = () => { dr._openExtra = ex.open; };
  const cur = app.querySelector('[data-act-change="currency"]');
  if (cur) cur.onchange = async () => {
    dr.currency = cur.value; dr.fx = '';
    if (dr.currency !== tripCur()) { try { const r = await api('GET', `/api/rate?from=${dr.currency}&to=${tripCur()}`); dr.fx = String(+r.rate.toFixed(6)); } catch { toast(t('rate.fail')); } }
    keepScroll(() => renderBillEditor(dr.id));
  };
  refreshCheck(dr);
  const amt = document.getElementById('amount-in'); if (amt && !dr.total) amt.focus();
}

function splitStep(dr) {
  const m = S.data.members;
  const many = dr.items.length > 1;
  const opt = (k, icon, title, sub) => `<button class="opt ${dr.mode === k ? 'on' : ''}" data-act="mode" data-mode="${k}"><span class="ico">${ic(icon)}</span><span><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="radio"></span></button>`;
  const other = ['shares', 'percent', 'exact'].includes(dr.mode);
  let extra = '';
  if (dr.mode === 'equal') extra = splitInputs('equal', dr.split, 'es');
  if (dr.mode === 'items') extra = `<div class="rcpt"><div class="tiny" style="margin-bottom:4px">${esc(t('n.tapWho'))}</div>${dr.items.map((it, i) => `<div class="it">
      <span class="nm">${esc(it.name_th || it.name)}</span><span class="num">${priceTxt(toMinor(it.price))}</span>
      <span class="who">${m.map(x => `<button class="mini ${it.shares.includes(x.id) ? 'on' : ''}" style="background:${esc(x.color)}" data-act="share" data-i="${i}" data-id="${x.id}" aria-label="${esc(dispName(x))}" aria-pressed="${it.shares.includes(x.id)}">${esc([...dispName(x)][0])}</button>`).join('')}
      ${it.shares.length > 1 && toMinor(it.price) > 0 && !it.amtOpen ? `<button class="link amt-link" data-act="item-amt" data-i="${i}">${esc(t('n.setAmt'))}</button>` : ''}</span>
      ${it.amtOpen && it.shares.length && toMinor(it.price) > 0 ? itemAmtRows(it, i) : ''}</div>`).join('')}</div>`;
  if (dr.mode === 'claim') extra = `<div class="note info">${ic('bell')}<span>${esc(t('n.claimNote'))}</span></div>`;
  if (other) extra = `<div class="panel"><div class="seg">${['shares', 'percent', 'exact'].map(k => `<button class="${dr.mode === k ? 'on' : ''}" data-act="mode" data-mode="${k}">${esc(t('split.' + k))}</button>`).join('')}</div>
    ${splitInputs(dr.mode, dr.split, 'es')}${dr.mode === 'exact' && !dr.multiPay ? `<div class="tiny">${esc(t('n.exactAuto', { name: whoName(dr.paid_by) }))}</div>` : ''}<div class="tiny" id="split-info"></div></div>`;
  return `
    <p class="q">${esc(t('n.splitQ'))}</p><p class="qsub">${esc(t('n.splitSub'))}</p>
    ${opt('equal', 'divide', t('n.eqT'), t('n.eqS'))}
    ${many ? opt('items', 'listc', t('n.itT'), t('n.itS')) : ''}
    ${many ? opt('claim', 'hand', t('n.clT'), t('n.clS')) : ''}
    ${!other ? `<button class="link center" data-act="mode" data-mode="shares">${esc(t('n.otherWays'))}</button>` : ''}
    <div style="margin-top:14px">${extra}</div>
    <div class="result" id="result"></div>
    <div class="wizbar"><div class="in">
      <button class="btn" data-act="step" data-step="check">${ic('back')} ${esc(t('n.back'))}</button>
      <button class="btn main" data-act="save-bill" id="save-btn">${ic('check')} ${esc(t('n.save'))}</button>
    </div></div>`;
}
// "N pays only 50 of this item": one input per ticked person; empty = share of the rest
function itemAmtRows(it, i) {
  return `<div class="amts" data-amts="${i}">${it.shares.map(u => `<label class="amt-row">${avatar(memberById(u), 'sm')}<span class="grow">${esc(whoName(u))}</span>
    <input class="input num" inputmode="decimal" data-fx="${i}:${u}" value="${esc(it.fixed?.[u] ?? '')}"></label>`).join('')}
    <div class="tiny">${esc(t('n.amtHint'))}</div>
    <button class="link" data-act="item-amt-clear" data-i="${i}">${esc(t('n.amtClear'))}</button></div>`;
}
// placeholders show what each person without a typed amount ends up paying for this item
function fillAmtPlaceholders(i) {
  const it = S.draft.items[i], f = fixedMinor(it) || {};
  const used = Object.values(f).reduce((a, b) => a + b, 0), rest = it.shares.filter(u => f[u] == null);
  const auto = rest.length ? evenSplit(toMinor(it.price) - used, rest) : {};
  app.querySelectorAll(`[data-fx^="${i}:"]`).forEach(inp => { const u = inp.dataset.fx.split(':')[1]; inp.placeholder = auto[u] != null ? toMajor(auto[u]) : ''; });
}
function bindSplit() {
  const dr = S.draft;
  app.querySelectorAll('[data-amts]').forEach(el => fillAmtPlaceholders(+el.dataset.amts));
  app.querySelectorAll('[data-fx]').forEach(inp => inp.oninput = () => {
    const [i, u] = inp.dataset.fx.split(':'), it = dr.items[+i];
    it.fixed = it.fixed || {};
    if (inp.value.trim() === '') delete it.fixed[u]; else it.fixed[u] = inp.value.trim();
    fillAmtPlaceholders(+i); updateResult();
  });
  app.querySelectorAll('[data-es]').forEach(inp => inp.oninput = () => {
    dr.split = dr.split && !Array.isArray(dr.split) ? dr.split : {};
    if (inp.value === '') delete dr.split[inp.dataset.es]; else dr.split[inp.dataset.es] = inp.value;
    // exact amounts: the payer's box takes whatever is left, until the payer types in it themselves
    const payer = String(dr.paid_by);
    if (dr.mode === 'exact' && !dr.multiPay) {
      if (inp.dataset.es === payer) dr.exactManual = true;
      else if (!dr.exactManual) {
        const others = Object.entries(dr.split).filter(([u]) => u !== payer).reduce((s, [, v]) => s + toMinor(v), 0);
        const left = Math.max(0, draftTotal(dr) - others);
        dr.split[payer] = toMajor(left);
        const pin = app.querySelector(`[data-es="${payer}"]`); if (pin) pin.value = dr.split[payer];
      }
    }
    updateResult();
  });
}

// What the editor would save, in the bill's own currency (minor units)
function draftBill() {
  const dr = S.draft, ids = allIds();
  const total = draftTotal(dr);
  const items = dr.items.map(it => ({ price: toMinor(it.price), shares: it.shares, fixed: dr.mode === 'items' ? fixedMinor(it) : null }));
  const split_mode = dr.mode === 'claim' ? 'items' : dr.mode;
  let split = dr.split;
  if (split_mode === 'equal') split = Array.isArray(split) && split.length ? split : (Array.isArray(split) ? [] : ids);
  if (split_mode === 'exact') split = Object.fromEntries(Object.entries(split || {}).map(([k, v]) => [k, toMinor(v)]));
  if (split_mode === 'shares' || split_mode === 'percent') split = Object.fromEntries(Object.entries(split || {}).map(([k, v]) => [k, num(v)]));
  const shares = shareFor({ total, split_mode, split, claim_open: dr.mode === 'claim' }, dr.mode === 'claim' ? items.map(i => ({ ...i, shares: [] })) : items, ids);
  return { total, split, split_mode, shares };
}
// fixed amounts typed for one item, only for people still ticked: {userId: minor}
function fixedMinor(it) {
  const out = {};
  for (const u of it.shares) { const v = it.fixed?.[u]; if (v !== '' && v != null && !isNaN(num(v))) out[u] = toMinor(v); }
  return Object.keys(out).length ? out : null;
}
function itemFixedProblem(it) {
  const f = fixedMinor(it); if (!f) return null;
  const price = toMinor(it.price), used = Object.values(f).reduce((a, b) => a + b, 0);
  const all = it.shares.every(u => f[u] != null);
  if (Object.values(f).some(v => v < 0) || used > price || (all && used !== price)) return t('err.item_fixed', { detail: it.name_th || it.name });
  return null;
}
function splitProblem(dr, split, total) {
  if (dr.mode === 'percent') { const p = Object.values(split || {}).reduce((a, b) => a + b, 0); if (Math.abs(p - 100) > 0.01) return t('split.percentHint', { n: Math.round(p * 100) / 100 }); }
  if (dr.mode === 'exact') { const s = Object.values(split || {}).reduce((a, b) => a + b, 0); if (s !== total) return t('split.exactHint', { left: fmt(total - s, dr.currency) }); }
  if (dr.mode === 'shares' && !Object.values(split || {}).some(v => v > 0)) return t('err.split_people');
  if (dr.mode === 'equal' && Array.isArray(split) && !split.length) return t('err.split_people');
  if (dr.mode === 'items') {
    const n = dr.items.filter(i => !i.shares.length).length; if (n) return t('ed.pickMore', { n });
    for (const it of dr.items) { const p = itemFixedProblem(it); if (p) return p; }
  }
  return checkProblem(dr);
}
function updateResult() {
  const dr = S.draft; if (!dr) return;
  const { total, split, shares } = draftBill();
  const problem = splitProblem(dr, split, total);
  const info = document.getElementById('split-info');
  if (info) info.textContent = dr.mode === 'percent' ? t('split.percentHint', { n: Math.round(Object.values(split || {}).reduce((a, b) => a + b, 0) * 100) / 100 })
    : dr.mode === 'exact' ? t('split.exactHint', { left: fmt(total - Object.values(split || {}).reduce((a, b) => a + b, 0), dr.currency) }) : t('split.sharesHint');
  const payer = dr.multiPay ? Object.keys(dr.payers).map(u => whoName(u)).join(' + ') : whoName(dr.paid_by);
  const el = document.getElementById('result');
  if (el) el.innerHTML = `<span class="lbl">${esc(t('n.resultLbl', { name: payer, amt: fmt(total, dr.currency) }))}</span>
    <div class="ppl">${Object.entries(shares).map(([u, v]) => `<span class="p">${avatar(memberById(u), 'sm')}<span class="num">${fmt(v, dr.currency)}</span></span>`).join('')}</div>
    ${problem ? `<span class="prob">${esc(problem)}</span>` : ''}`;
  const sb = document.getElementById('save-btn'); if (sb) sb.disabled = !!problem;
}

// Resize photo to max 1600px JPEG so uploads are small and fast
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1600, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject; img.src = url;
  });
}

// One scanned receipt → one draft (step 2). Items keep the names exactly as printed.
function draftFromReceipt(rc, base) {
  const ids = allIds();
  const own = (rc.photos || []).map(n => base.photos[n - 1]).filter(Boolean);
  const d = { ...newDraft(), step: 'check', scanned: true, photos: own.length ? own : [...base.photos], paid_by: base.paid_by, _for: 'new' };
  d.items = (rc.items || []).map(i => ({ name: i.name || '', name_th: '', price: String(i.price), shares: [...ids] }));
  d.title = rc.store || t('scan.defaultTitle');
  d.place = rc.store || '';
  if (rc.category) d.category = rc.category;
  if (rc.date && /^\d{4}-\d{2}-\d{2}$/.test(rc.date)) d.bill_at = `${rc.date}T${/^\d{2}:\d{2}$/.test(rc.time || '') ? rc.time : base.bill_at.slice(11)}`;
  else d.bill_at = base.bill_at;
  // Never put a total that disagrees with the lines into "amount actually paid" silently: ask (see conflictBox)
  const sumMinor = d.items.reduce((a, i) => a + toMinor(i.price), 0);
  if (rc.total != null) {
    if (d.items.length && toMinor(rc.total) !== sumMinor) d.conflict = { read: toMinor(rc.total), seen: rc.total_seen !== false };
    // equal to the lines → leave the box empty so the total keeps following the lines
  }
  if (rc.total_read != null && d.items.length && toMinor(rc.total_read) !== sumMinor) d.conflict = { read: toMinor(rc.total_read), seen: false };
  d.scan_id = rc.scan_id || null;
  d.check = !!rc.check;
  if (rc.currency && /^[A-Z]{3}$/.test(rc.currency) && rc.currency !== tripCur()) d.currency = rc.currency;
  if (!d.items.length) { d.scanned = false; d.check = true; }
  return d;
}
async function ensureFx(d) {
  if (d.currency === tripCur() || d.fx) return;
  try { const r = await api('GET', `/api/rate?from=${d.currency}&to=${tripCur()}`); d.fx = String(+r.rate.toFixed(6)); } catch { /* user types it */ }
}
async function doScan() {
  const dr = S.draft; const id = dr.id;
  dr.step = 'scanning'; renderBillEditor(id);
  try {
    const r = await api('POST', '/api/scan', { images: dr.photos, currency: tripCur(), lang: LANG });
    const receipts = Array.isArray(r.receipts) ? (r.receipts.length ? r.receipts : [{}]) : [r];
    const drafts = receipts.map(rc => draftFromReceipt(rc, dr));
    if (drafts.length > 1) { drafts.forEach((d, i) => { d._q = { i: i + 1, n: drafts.length }; }); toast(t('scan.multiFound', { n: drafts.length })); }
    await Promise.all(drafts.map(ensureFx));
    S.draft = drafts[0];
    S.queue = drafts.slice(1);
    window.scrollTo(0, 0);
    return renderBillEditor(id);
  } catch (e) { toast(e.message); dr.step = 'photo'; }
  renderBillEditor(id);
}
function nextInQueue(saved) {
  if (S.queue?.length) {
    S.draft = S.queue.shift();
    toast(saved ? t('toast.savedNext', { i: S.draft._q.i, n: S.draft._q.n }) : t('ed.queue', { i: S.draft._q.i, n: S.draft._q.n }));
    window.scrollTo(0, 0);
    renderBillEditor(null);
    return true;
  }
  return false;
}

async function saveBill(btn) {
  const dr = S.draft;
  const { total, split } = draftBill();
  if (splitProblem(dr, split, total)) return updateResult();
  const split_mode = dr.mode === 'claim' ? 'items' : dr.mode;
  btn.classList.add('loading'); btn.innerHTML = '<span class="spinner"></span>';
  const body = {
    title: dr.title.trim() || dr.place.trim() || t(dr.items.length ? 'scan.defaultTitle' : 'cat.' + catKey(dr.category)), place: dr.place, category: dr.category, paid_by: dr.paid_by, bill_at: dr.bill_at,
    total: dr.total === '' ? '' : num(dr.total), note: dr.note || '',
    items: dr.items.map(i => ({ name: i.name || i.name_th || t('item.default'), name_th: i.name_th, price: num(i.price) || 0, shares: dr.mode === 'items' ? i.shares : [],
      fixed: dr.mode === 'items' ? Object.fromEntries(Object.entries(fixedMinor(i) || {}).map(([u, v]) => [u, v / 100])) : undefined })),
    split_mode, split: split_mode === 'items' ? null : (split_mode === 'exact' ? Object.fromEntries(Object.entries(dr.split || {}).map(([k, v]) => [k, num(v)])) : split),
    claim_open: dr.mode === 'claim',
    payers: dr.multiPay ? Object.fromEntries(Object.entries(dr.payers).map(([k, v]) => [k, num(v)])) : undefined,
    currency: dr.currency, fx: dr.currency !== tripCur() ? num(dr.fx) : undefined,
    scan_id: dr.scan_id || undefined,
    photos_new: dr.photos, photos_keep: dr.keepPhotos || [],
  };
  try {
    let id = dr.id;
    if (dr.id) await api('PUT', `/api/bills/${dr.id}`, body); else id = (await api('POST', `/api/trips/${S.tripId}/bills`, body)).id;
    await loadTrip();
    if (nextInQueue(true)) return;
    S.draft = null; S.queue = []; S.tab = 'bills';
    toast(t('toast.saved'));
    go(body.claim_open && !dr.id ? `#/t/${S.tripId}/claim/${id}` : `#/t/${S.tripId}`);
  } catch (e) { toast(e.message); btn.classList.remove('loading'); btn.innerHTML = `${ic('check')} ${esc(t('n.save'))}`; }
}

function bindFileInput(dr) {
  const inp = document.getElementById('file-in');
  if (!inp) return;
  inp.onchange = async e => {
    const room = 6 - dr.photos.length - (dr.keepPhotos?.length || 0);
    for (const f of [...e.target.files].slice(0, room)) { try { dr.photos.push(await shrink(f)); } catch { toast(t('ed.photoErr')); } }
    keepScroll(() => renderBillEditor(dr.id));
  };
}
function keepScroll(fn) { const y = window.scrollY; fn(); window.scrollTo(0, y); }

// ---------------- photo viewer ----------------
function openViewer(ids, idx) {
  closeViewer();
  const v = document.createElement('div');
  v.id = 'viewer'; v.className = 'viewer'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true');
  v._ids = ids; v._i = idx;
  let x0 = null;
  v.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  v.addEventListener('touchend', e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40 && v._ids.length > 1) stepViewer(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.body.appendChild(v);
  drawViewer();
}
function stepViewer(d) { const v = document.getElementById('viewer'); if (!v) return; v._i = (v._i + d + v._ids.length) % v._ids.length; drawViewer(); }
function drawViewer() {
  const v = document.getElementById('viewer'); if (!v) return;
  const n = v._ids.length, i = v._i;
  v.innerHTML = `
    <div class="viewer-bar"><span class="num">${i + 1} / ${n}</span><button data-act="viewer-close" aria-label="${esc(t('back'))}">${ic('x')}</button></div>
    <img src="/api/photos/${v._ids[i]}" alt="" ${n > 1 ? 'data-act="viewer-step" data-d="1"' : 'data-act="viewer-close"'}>
    ${n > 1 ? `<button class="viewer-nav prev" data-act="viewer-step" data-d="-1" aria-label="‹">${ic('back')}</button><button class="viewer-nav next" data-act="viewer-step" data-d="1" aria-label="›">${ic('chev')}</button>` : ''}`;
}
function closeViewer() { document.getElementById('viewer')?.remove(); }
document.addEventListener('keydown', e => {
  const v = document.getElementById('viewer'); if (!v) return;
  if (e.key === 'Escape') closeViewer();
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { v._i = (v._i + (e.key === 'ArrowRight' ? 1 : -1) + v._ids.length) % v._ids.length; drawViewer(); }
});

// ---------------- notifications (web push) ----------------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
function b64ToBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function pushBox() {
  const el = document.getElementById('push-box'); if (!el) return;
  if (!pushSupported() || !S.cfg.push) {
    el.innerHTML = isIOS() && !standalone() ? `<div class="note">${ic('bell')}<span>${esc(t('push.ios'))}</span></div>` : '';
    return;
  }
  const sub = await currentSub();
  el.innerHTML = `<div class="tiny" style="margin-bottom:6px">${esc(t('push.title'))} — ${esc(t('push.sub'))}</div>
    ${Notification.permission === 'denied' ? `<div class="note">${esc(t('push.denied'))}</div>`
      : sub ? `<button type="button" class="btn ghost block" data-act="push-off">${ic('bell')} ${esc(t('push.off'))}</button>`
        : `<button type="button" class="btn soft block" data-act="push-on">${ic('bell')} ${esc(t('push.on'))}</button>`}`;
}

// ---------------- actions (event delegation) ----------------
const sheetEl = () => sheetRoot.querySelector('.sheet');
const ACT = {
  'view-photo': el => { const b = S.data.bills.find(x => x.id === +el.dataset.bill); if (b) openViewer(b.photos, +el.dataset.i); },
  'viewer-close': () => closeViewer(),
  'viewer-step': el => stepViewer(+el.dataset.d),
  'sheet-bg': (el, e) => { if (e.target === el) closeSheet(); },
  lang: el => {
    setLang(el.dataset.lang);
    if (S.me) { S.me.lang = LANG; api('PATCH', '/api/me', { lang: LANG }).catch(() => {}); }
    if (S.view === 'login') return renderLogin(null, S.loginNext || '/');
    const inProfile = !!sheetRoot.querySelector('#me-form');
    closeSheet(); rerender();
    if (inProfile) ACT.profile();
  },
  'login-mode': el => {
    const phone = app.querySelector('#pin-login [name=phone]')?.value || '';
    const card = app.querySelector('.login > .list');   // "you're invited to…" on a join link
    S.loginMode = el.dataset.mode;
    renderLogin(null, S.loginNext || '/');
    app.querySelector('#pin-login [name=phone]').value = phone;
    if (card) app.querySelector('.login > div').after(card);
  },
  pin: () => openSheet(`
    <h2>${esc(t(S.me.pinPhone ? 'pin.change' : 'pin.set'))}</h2>
    <form id="pin-form" class="stack">
      <div class="muted">${esc(t('pin.why'))}</div>
      <label class="f"><span>${esc(t('login.phone'))}</span><input class="input num" name="phone" type="tel" required maxlength="20" autocomplete="username" value="${esc(S.me.pinPhone || S.me.phone || '')}"></label>
      ${S.me.pinPhone ? `<label class="f"><span>${esc(t('pin.current'))}</span>${pinInput('current-password', 'current')}</label>` : ''}
      <label class="f"><span>${esc(t('login.pinNew'))}</span>${pinInput('new-password')}</label>
      <div class="err" id="pin-err" hidden></div>
      <button class="btn main block">${esc(t('save'))}</button>
    </form>`, sheet => {
    const f = sheet.querySelector('#pin-form');
    f.onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', '/api/me/pin', Object.fromEntries(new FormData(f))); await loadMe(); closeSheet(); toast(t('pin.saved')); }
      catch (err) { const box = f.querySelector('#pin-err'); box.textContent = errText(err.code); box.hidden = false; }
    };
  }),
  'delete-account': async () => {
    let p;
    try { p = await api('GET', '/api/me/delete'); } catch (e) { return toast(e.message); }
    const blocked = p.money.length > 0;
    openSheet(`
      <h2>${esc(t('del.title'))}</h2>
      <form id="del-form" class="stack">
        ${blocked ? `<div class="err">${esc(t('del.blocked'))}<br><b>${esc(p.money.join(', '))}</b></div>` : `
        <div class="muted">${esc(t('del.warn'))}</div>
        ${p.solo.length ? `<div class="note">${esc(t('del.solo'))} ${esc(p.solo.join(', '))}</div>` : ''}
        ${S.me.pinPhone
          ? `<label class="f"><span>${esc(t('login.pin'))}</span>${pinInput('current-password')}</label>`
          : `<label class="f"><span>${esc(t('del.type'))}</span><input class="input" name="confirm" required autocomplete="off" autocapitalize="characters"></label>`}
        <div class="err" id="del-err" hidden></div>
        <button class="btn danger block">${esc(t('del.btn'))}</button>`}
      </form>`, sheet => {
      const f = sheet.querySelector('#del-form');
      f.onsubmit = async e => {
        e.preventDefault();
        try { await api('POST', '/api/me/delete', Object.fromEntries(new FormData(f))); S.me = null; closeSheet(); toast(t('del.done')); go('#/login'); }
        catch (err) { const box = f.querySelector('#del-err'); box.textContent = errText(err.code); box.hidden = false; }
      };
    });
  },
  profile: () => openSheet(`
    <h2>${esc(t('n.profile'))}</h2>
    <form id="me-form" class="stack">
      <div class="flex">${avatar(S.me, 'lg')}<div><b>${esc(S.me.name)}</b><div class="tiny">${esc(S.me.email || '')}</div></div></div>
      <div class="stack" style="gap:6px"><span class="tiny">${esc(t('profile.lang'))}</span>${langSwitch()}</div>
      <label class="f"><span>${esc(t('profile.nick'))}</span><input class="input" name="nickname" value="${esc(S.me.nickname || '')}" maxlength="30" placeholder="${esc((S.me.name || '').split(' ')[0])}"></label>
      <label class="f"><span>${esc(t('profile.phone'))}</span><input class="input num" name="phone" value="${esc(S.me.phone || '')}" maxlength="20" inputmode="tel" placeholder="+47…"></label>
      <div class="stack" style="gap:6px"><span class="tiny">${esc(t('profile.color'))}</span>
        <div class="emoji-pick">${COLORS.map(c => `<button type="button" data-color="${c}" class="${S.me.color === c ? 'on' : ''}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
        <input type="hidden" name="color" value="${esc(S.me.color || '')}"></div>
      ${(S.cfg.providers || []).includes('vipps') ? ((S.me.linked || []).includes('vipps')
        ? `<div class="note">${ic('check')}<span class="grow">${esc(t('profile.vippsLinked'))}</span></div>`
        : `<a class="btn vipps block" href="/auth/vipps/login?link=1&next=%2F">${esc(t('profile.linkVipps'))}</a>`) : ''}
      <button type="button" class="btn soft block" data-act="pin">${esc(t(S.me.pinPhone ? 'pin.change' : 'pin.set'))}</button>
      ${S.me.isAdmin ? '<a class="btn soft block" href="/admin/">Backoffice</a>' : ''}
      <div id="push-box"></div>
      <button class="btn main block">${esc(t('save'))}</button>
      <button type="button" class="btn ghost block" data-act="logout">${ic('logout')} ${esc(t('profile.logout'))}</button>
      <button type="button" class="link center small danger-link" data-act="delete-account">${esc(t('del.title'))}</button>
    </form>`, sheet => {
    const f = sheet.querySelector('#me-form');
    f.querySelectorAll('[data-color]').forEach(b => b.onclick = () => { f.querySelectorAll('[data-color]').forEach(x => x.classList.toggle('on', x === b)); f.elements.color.value = b.dataset.color; });
    f.onsubmit = async e => {
      e.preventDefault();
      try { await api('PATCH', '/api/me', { ...Object.fromEntries(new FormData(f)), lang: LANG }); await loadMe(); closeSheet(); toast(t('toast.savedGeneric')); route(); }
      catch (err) { toast(err.message); }
    };
    pushBox();
  }),
  'push-on': async () => {
    try {
      if ((await Notification.requestPermission()) !== 'granted') { toast(t('push.denied')); return pushBox(); }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(S.cfg.push) });
      await api('POST', '/api/push', { subscription: sub.toJSON() });
      toast(t('push.enabled'));
    } catch (e) { toast(e.message); }
    pushBox();
  },
  'push-off': async () => {
    const sub = await currentSub();
    if (sub) { await api('DELETE', `/api/push?endpoint=${encodeURIComponent(sub.endpoint)}`).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    pushBox();
  },
  logout: async () => { await api('POST', '/auth/logout', {}); S.me = null; closeSheet(); go('#/login'); },
  'new-trip': () => openSheet(`<h2>${esc(t('home.newGroup'))}</h2>${tripForm()}`, sheet => bindTripForm(sheet, async fd => {
    const r = await api('POST', '/api/trips', fd); closeSheet(); go(`#/t/${r.id}`);
  })),
  'trip-settings': () => openSheet(`<h2>${esc(t('settings.title'))}</h2>${tripForm(S.data.trip)}`,
    sheet => bindTripForm(sheet, async fd => { await api('PATCH', `/api/trips/${S.tripId}`, fd); closeSheet(); await refresh(); toast(t('toast.savedGeneric')); })),
  members: () => {
    const owner = S.data.trip.created_by === S.me.id;
    openSheet(`<h2>${esc(t('n.members'))}</h2>
      <div class="list">${S.data.members.map(m => `<div class="row">${avatar(m)}<span class="grow"><span class="t">${esc(dispName(m))}${m.role === 'owner' ? ` <span class="tag">${esc(t('settings.owner'))}</span>` : ''}</span><span class="s">${esc(m.name)}${m.phone ? ' · ' + esc(m.phone) : ''}</span></span>
        ${(owner && m.id !== S.me.id) || (!owner && m.id === S.me.id) ? `<button class="link small" data-act="rm-member" data-id="${m.id}">${esc(t(m.id === S.me.id ? 'settings.leave' : 'settings.remove'))}</button>` : ''}</div>`).join('')}</div>
      <button class="btn main block" style="margin-top:14px" data-act="invite">${ic('link')} ${esc(t('invite.title'))}</button>`);
  },
  archive: async () => {
    try { await api('PATCH', `/api/trips/${S.tripId}`, { archived: !S.data.trip.archived }); closeSheet(); go('#/'); } catch (e) { toast(e.message); }
  },
  'rm-member': async el => {
    if (!confirmTwice(el, t('confirm.sure'))) return;
    try {
      await api('DELETE', `/api/trips/${S.tripId}/members/${el.dataset.id}`);
      closeSheet();
      if (+el.dataset.id === S.me.id) return go('#/');
      await refresh();
    } catch (e) { toast(e.message); }
  },
  'del-trip': async el => {
    if (!confirmTwice(el, t('settings.delConfirm'))) return;
    try { await api('DELETE', `/api/trips/${S.tripId}`); closeSheet(); go('#/'); } catch (e) { toast(e.message); }
  },
  invite: () => {
    const url = `${location.origin}/#/join/${S.data.trip.invite_code}`;
    openSheet(`<h2>${esc(t('invite.title'))}</h2>
      <p class="muted" style="margin-top:-6px">${esc(t('invite.text'))}</p>
      <div class="panel mono small" style="word-break:break-all">${esc(url)}</div>
      <div class="btns" style="margin-top:12px">
        <button class="btn" data-act="copy" data-text="${esc(url)}">${ic('copy')} ${esc(t('invite.copy'))}</button>
        <button class="btn main" data-act="share-link" data-text="${esc(url)}">${ic('link')} ${esc(t('invite.share'))}</button>
      </div>
      <button class="link center" data-act="reset-invite">${esc(t('invite.reset'))}</button>`);
  },
  'reset-invite': async () => { const r = await api('POST', `/api/trips/${S.tripId}/invite/reset`, {}); S.data.trip.invite_code = r.invite_code; ACT.invite(); toast(t('toast.newLink')); },
  copy: async el => { try { await navigator.clipboard.writeText(el.dataset.text); toast(t('toast.copied')); } catch { toast(el.dataset.text); } },
  // Vipps has no public link that pre-fills a transfer to a person, so: copy the number, show the amount, open the app
  'open-vipps': async el => {
    try { await navigator.clipboard.writeText(el.dataset.phone); } catch { /* still open the app */ }
    toast(t('bal.vippsSteps', { phone: el.dataset.phone, amount: el.dataset.amount }));
    setTimeout(() => { location.href = 'vipps://'; }, 600);
  },
  'share-link': async el => {
    if (navigator.share) { try { await navigator.share({ title: t('invite.shareTitle', { name: S.data.trip.name }), url: el.dataset.text }); } catch { /* cancelled */ } }
    else ACT.copy(el);
  },
  join: async el => { try { const r = await api('POST', `/api/invite/${encodeURIComponent(el.dataset.code)}/join`, {}); go(`#/t/${r.id}`); } catch (e) { toast(e.message); } },
  tab: el => { S.tab = el.dataset.tab; closeSheet(); renderTrip(); window.scrollTo(0, 0); if (S.tab === 'settle') refresh().catch(() => {}); },
  bill: el => { if (el.dataset.id && el.dataset.id !== 'null') billSheet(+el.dataset.id); },
  activity: () => activitySheet(),
  'act-more': el => activitySheet(+el.dataset.before),
  'del-comment': async el => {
    try { await api('DELETE', `/api/comments/${el.dataset.id}`); const b = S.data.bills.find(x => x.id === +el.dataset.bill); if (b) b.comments = Math.max(0, b.comments - 1); loadComments(+el.dataset.bill); } catch (e) { toast(e.message); }
  },
  'del-bill': async el => {
    if (!confirmTwice(el, t('confirm.again'))) return;
    try { await api('DELETE', `/api/bills/${el.dataset.id}`); } catch (e) { return toast(e.message); }
    closeSheet(); S.draft = null;
    await loadTrip(); toast(t('toast.deleted'));
    if (S.view === 'bill') go(`#/t/${S.tripId}`); else renderTrip();
  },
  settle: el => {
    const from = +el.dataset.from, to = +el.dataset.to;
    openSheet(`<h2>${esc(t('pay.title'))}</h2>
      <div class="flex" style="margin-bottom:14px">${avatar(memberById(from))}${ic('chev')}${avatar(memberById(to))}<b class="grow">${esc(t('n.pays', { from: whoName(from), to: whoName(to) }))}</b></div>
      <form id="pay-form" class="stack">
        <label class="f"><span>${esc(t('pay.amount', { cur: tripCur() }))}</span><input class="input num big" name="amount" inputmode="decimal" value="${esc(toMajor(+el.dataset.amount))}" required></label>
        <label class="f"><span>${esc(t('pay.note'))}</span><input class="input" name="note" value="Vipps" maxlength="200"></label>
        <button class="btn main block">${ic('check')} ${esc(t('pay.confirm'))}</button>
      </form>`, sheet => {
      const f = sheet.querySelector('#pay-form');
      f.onsubmit = async e => {
        e.preventDefault();
        try {
          await api('POST', `/api/trips/${S.tripId}/payments`, { from_user: from, to_user: to, amount: num(f.elements.amount.value), note: f.elements.note.value });
          closeSheet(); await refresh(); toast(t('toast.payment'));
        } catch (err) {
          if (err.code === 'stale_payment') return staleSheet(err.detail, { from_user: from, to_user: to, amount: num(f.elements.amount.value), note: f.elements.note.value });
          toast(err.message);
        }
      };
    });
  },
  remind: async el => {
    try { await api('POST', `/api/trips/${S.tripId}/remind`, { user_id: +el.dataset.id }); toast(t('bal.reminded')); } catch (e) { toast(e.message); }
  },
  'del-payment': async el => {
    if (!confirmTwice(el, t('confirm.sure'))) return;
    try { await api('DELETE', `/api/payments/${el.dataset.id}`); await refresh(); } catch (e) { toast(e.message); }
  },
  'plan-day': el => { S.planDay = el.dataset.day; renderTrip(); },
  'new-shop': () => shopSheet(),
  'edit-shop': el => shopSheet(S.data.shopping.find(x => x.id === +el.dataset.id)),
  'shop-tick': async el => {
    const it = S.data.shopping.find(x => x.id === +el.dataset.id); if (!it) return;
    try { await api('PUT', `/api/shopping/${it.id}`, { done: !it.done }); await refresh(); } catch (err) { toast(err.message); }
  },
  'shop-to-bill': el => {
    const store = el.dataset.store || '';
    const items = S.data.shopping.filter(x => x.done && (x.store || '') === store);
    S.pendingBill = { store, items: items.map(x => ({ name: x.qty ? `${x.name} ${x.qty}` : x.name, price: toMajor(x.price) })) };
    go(`#/t/${S.tripId}/bill/new`);
  },
  'new-plan': () => planSheet(),
  'edit-plan': el => planSheet(S.data.plans.find(p => p.id === +el.dataset.id)),

  // monthly bills
  'new-rec': () => recSheet(),
  'edit-rec': el => recSheet(S.data.recurring.find(r => r.id === +el.dataset.id)),
  'del-rec': async el => {
    if (!confirmTwice(el, t('confirm.again'))) return;
    try { await api('DELETE', `/api/recurring/${el.dataset.id}`); closeSheet(); await refresh(); } catch (e) { toast(e.message); }
  },
  'rec-cat': el => { const s = sheetEl(); s._sync(); s._st.category = el.dataset.cat; s._redraw(); },
  'rec-payer': el => { const s = sheetEl(); s._sync(); s._st.paid_by = +el.dataset.id; s._redraw(); },
  'rec-mode': el => {
    const s = sheetEl(); s._sync();
    s._st.split_mode = el.dataset.mode;
    s._st.split = el.dataset.mode === 'equal' ? allIds() : Object.fromEntries(allIds().map(id => [id, el.dataset.mode === 'percent' ? String(Math.round(10000 / allIds().length) / 100) : '1']));
    s._redraw();
  },
  'rs-eq': el => {
    const s = sheetEl(); s._sync();
    const id = +el.dataset.id, cur = Array.isArray(s._st.split) ? s._st.split.map(Number) : [];
    s._st.split = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    s._redraw();
  },

  // claim
  claim: async el => {
    const it = S.data.bills.flatMap(b => b.items).find(i => i.id === +el.dataset.id);
    const uid = el.dataset.user ? +el.dataset.user : S.me.id, on = el.dataset.on === '1';
    if (it) { it.shares = on ? [...new Set([...it.shares, uid])] : it.shares.filter(x => x !== uid); keepScroll(() => renderClaim(S.claimBill)); }
    try { await api('POST', `/api/items/${el.dataset.id}/claim`, { on, user_id: uid }); } catch (e) { toast(e.message); }
    loadTrip().then(() => { if (S.view === 'claim') keepScroll(() => renderClaim(S.claimBill)); }).catch(() => {});
  },
  'claim-others': el => { S.showOthers = el.checked; keepScroll(() => renderClaim(S.claimBill)); },
  'claim-finish': async el => {
    try { await api('PATCH', `/api/bills/${el.dataset.id}/claim`, { open: false }); await loadTrip(); toast(t('claim.allDone')); go(`#/t/${S.tripId}`); } catch (e) { toast(e.message); }
  },
  'claim-open': async el => {
    try { await api('PATCH', `/api/bills/${el.dataset.id}/claim`, { open: true }); await loadTrip(); go(`#/t/${S.tripId}/claim/${el.dataset.id}`); } catch (e) { toast(e.message); }
  },

  // bill editor
  'leave-editor': () => { S.draft = null; S.queue = []; },
  'skip-bill': () => {
    if (nextInQueue(false)) return;
    S.draft = null; S.queue = []; S.tab = 'bills'; go(`#/t/${S.tripId}`);
  },
  'add-photo': () => document.getElementById('file-in').click(),
  'rm-photo': el => { S.draft.photos.splice(+el.dataset.i, 1); keepScroll(() => renderBillEditor(S.draft.id)); },
  'rm-keep': el => { S.draft.keepPhotos.splice(+el.dataset.i, 1); keepScroll(() => renderBillEditor(S.draft.id)); },
  scan: () => doScan(),
  manual: () => { const dr = S.draft; dr.step = 'check'; dr.items = []; dr.scanned = false; renderBillEditor(dr.id); },
  step: el => {
    const dr = S.draft, to = el.dataset.step;
    if (to === 'split') { const p = checkProblem(dr); if (p) return toast(p); if (['items', 'claim'].includes(dr.mode) && dr.items.length < 2) dr.mode = 'equal'; }
    if (to === 'photo' && dr.scanned) { dr.items = []; dr.total = ''; dr.scanned = false; dr.check = false; }
    dr.step = to; window.scrollTo(0, 0); renderBillEditor(dr.id);
  },
  'show-all': () => { S.draft.showAll = !S.draft.showAll; keepScroll(() => renderBillEditor(S.draft.id)); },
  'edit-lines': () => { S.draft.editLines = !S.draft.editLines; keepScroll(() => renderBillEditor(S.draft.id)); },
  cat: el => { S.draft.category = el.dataset.cat; keepScroll(() => renderBillEditor(S.draft.id)); },
  payer: el => { S.draft.paid_by = +el.dataset.id; keepScroll(() => renderBillEditor(S.draft.id)); },
  'multi-pay': el => {
    const dr = S.draft; dr.multiPay = el.checked;
    if (dr.multiPay && !Object.keys(dr.payers).length) dr.payers = { [dr.paid_by]: toMajor(draftTotal(dr)) };
    keepScroll(() => renderBillEditor(dr.id));
  },
  mode: el => {
    const dr = S.draft, mode = el.dataset.mode;
    if (dr.mode === mode) return;
    const ids = allIds();
    const wasShares = draftBill().shares;
    dr.mode = mode;
    if (mode === 'equal') dr.split = ids;
    else if (mode === 'shares') dr.split = Object.fromEntries(ids.map(id => [id, '1']));
    else if (mode === 'percent') dr.split = Object.fromEntries(ids.map((id, i) => [id, String(i === 0 ? 100 - Math.floor(100 / ids.length) * (ids.length - 1) : Math.floor(100 / ids.length))]));
    else if (mode === 'exact') { dr.split = Object.fromEntries(ids.map(id => [id, toMajor(wasShares[id] || 0)])); dr.exactManual = false; }
    else dr.split = null;
    if (mode === 'items') dr.items.forEach(it => { if (!it.shares.length) it.shares = [...ids]; });
    keepScroll(() => renderBillEditor(dr.id));
  },
  'es-eq': el => {
    const dr = S.draft, id = +el.dataset.id, cur = Array.isArray(dr.split) ? dr.split.map(Number) : allIds();
    dr.split = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    keepScroll(() => renderBillEditor(dr.id));
  },
  share: el => {
    const it = S.draft.items[+el.dataset.i], id = +el.dataset.id;
    it.shares = it.shares.includes(id) ? it.shares.filter(x => x !== id) : [...it.shares, id];
    if (it.fixed && !it.shares.includes(id)) delete it.fixed[id];
    keepScroll(() => renderBillEditor(S.draft.id));
  },
  'item-amt': el => { S.draft.items[+el.dataset.i].amtOpen = true; keepScroll(() => renderBillEditor(S.draft.id)); app.querySelector(`[data-amts="${el.dataset.i}"] input`)?.focus(); },
  'item-amt-clear': el => { const it = S.draft.items[+el.dataset.i]; it.fixed = {}; it.amtOpen = false; keepScroll(() => renderBillEditor(S.draft.id)); },
  'add-item': () => {
    S.draft.items.push({ name: '', name_th: '', price: '', shares: allIds() });
    keepScroll(() => renderBillEditor(S.draft.id));
    const ins = app.querySelectorAll('[data-item-f="name"]'); ins[ins.length - 1]?.focus();
  },
  // iPhone's number pad has no minus key: this flips a line to negative (voucher/discount) and back
  'neg-item': el => {
    const it = S.draft.items[+el.dataset.i], v = String(it.price ?? '').trim();
    if (!v || !Number.isFinite(num(v)) || num(v) === 0) { app.querySelector(`[data-item-f="price"][data-i="${el.dataset.i}"]`)?.focus(); return; }
    it.price = v.startsWith('-') ? v.slice(1) : '-' + v;
    keepScroll(() => renderBillEditor(S.draft.id));
  },
  'tot-sum': () => { S.draft.total = ''; S.draft.conflict = null; keepScroll(() => renderBillEditor(S.draft.id)); },
  'tot-read': () => { S.draft.total = toMajor(S.draft.conflict.read); S.draft.conflict = null; keepScroll(() => renderBillEditor(S.draft.id)); },
  'rm-item': el => { S.draft.items.splice(+el.dataset.i, 1); keepScroll(() => renderBillEditor(S.draft.id)); },
  'save-bill': el => saveBill(el),
};
// checkboxes must keep their native toggle, so they are handled on "change"
const CHANGE_ACTS = new Set(['multi-pay', 'claim-others']);
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !ACT[el.dataset.act] || CHANGE_ACTS.has(el.dataset.act)) return;
  if (el.dataset.act === 'leave-editor') { ACT['leave-editor'](); return; }   // let the link navigate
  if (el.dataset.act !== 'sheet-bg') e.preventDefault();
  ACT[el.dataset.act](el, e);
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-act]');
  if (el && CHANGE_ACTS.has(el.dataset.act)) ACT[el.dataset.act](el, e);
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tl-item[data-act]')) { e.preventDefault(); ACT[e.target.dataset.act](e.target, e); }
});

// ---------------- boot ----------------
async function loadMe() {
  S.me = (await api('GET', '/api/me')).user;
  if (S.me) {
    if (S.me.lang) setLang(S.me.lang);
    else api('PATCH', '/api/me', { lang: LANG }).then(() => { S.me.lang = LANG; }).catch(() => {});
  }
}
(async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try { S.cfg = await api('GET', '/api/config'); await loadMe(); } catch { /* offline */ }
  route();
})();
