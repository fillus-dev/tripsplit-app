// What the page and its notifications share: the encryption, the relay, the money math and the words.
// The same as ios/Core (Room.swift, StoredGroup.swift, SplitMath.swift). fixtures/ keeps them alike.
(() => {
  const text = new TextEncoder();
  const bytes = b => new Uint8Array(b);
  const binary = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return s; };
  const to64 = b => btoa(binary(bytes(b)));
  const from64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const toLink = b => to64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromLink = s => from64(s.replace(/-/g, '+').replace(/_/g, '/'));
  const hex = b => [...bytes(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  class Trouble extends Error { constructor(code) { super(code); this.code = code; } }

  // ---- Keys: everything comes from the 32 bytes in the link ----

  const newSecret = () => toLink(crypto.getRandomValues(new Uint8Array(32)));
  const secretIn = link => { const m = String(link).trim().match(/#\/t\/([\w-]{43})$/); return m ? m[1] : null; };
  async function keys(secret) {
    const root = await crypto.subtle.importKey('raw', fromLink(secret), 'HKDF', false, ['deriveBits']);
    const make = async (info, n) => bytes(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(`fillsplit ${info}`) }, root, n * 8));
    return { room: hex(await make('room', 16)), pass: hex(await make('pass', 32)), key: await crypto.subtle.importKey('raw', await make('key', 32), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  /** `label` says what it is, so that the relay cannot pass off one thing as another. */
  async function seal(k, label, data, iv = crypto.getRandomValues(new Uint8Array(12))) {
    const sealed = bytes(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(label) }, k.key, data)), all = new Uint8Array(12 + sealed.length);
    all.set(iv); all.set(sealed, 12);
    return to64(all);
  }
  async function open(k, label, sealed) {
    try {
      const all = from64(sealed);
      return bytes(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: text.encode(label) }, k.key, all.subarray(12)));
    } catch { throw new Trouble('wrong_key'); }
  }
  const sealJSON = (k, label, o) => seal(k, label, text.encode(JSON.stringify(o)));
  const openJSON = async (k, label, s) => JSON.parse(new TextDecoder().decode(await open(k, label, s)));

  // ---- The relay ----

  async function call(k, method, path = '', body) {
    let r;
    try { r = await fetch(`/api/room/${k.room}${path}`, { method, body, headers: { Authorization: `Bearer ${k.pass}` }, cache: 'no-store' }); } catch { throw new Trouble('offline'); }
    if (r.ok) return r;
    throw new Trouble((await r.json().catch(() => ({}))).error || `http_${r.status}`);
  }
  /** Null when there is nothing newer than `version`. */
  async function fetchGroup(k, version = 0) {
    const r = await call(k, 'GET', version ? `?v=${version}` : '');
    if (r.status === 204) return null;
    return { version: +r.headers.get('X-Version'), group: await openJSON(k, 'group', await r.text()) };
  }
  const putGroup = async (k, version, group) => (await (await call(k, 'PUT', `?v=${version}`, await sealJSON(k, 'group', group))).json()).v;
  const putPhoto = async (k, id, data) => call(k, 'PUT', `/photo/${id}`, await seal(k, `photo ${id}`, data));
  const getPhoto = async (k, id) => open(k, `photo ${id}`, await (await call(k, 'GET', `/photo/${id}`)).text());

  // ---- Kept in this browser ----

  let base;
  const db = () => base ||= new Promise((ok, no) => {
    const r = indexedDB.open('fillsplit', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('rooms', { keyPath: 'id' }); r.result.createObjectStore('settings'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const ask = async (store, mode, what) => { const d = await db(); return new Promise((ok, no) => { const r = what(d.transaction(store, mode).objectStore(store)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
  const store = {
    rooms: () => ask('rooms', 'readonly', s => s.getAll()), room: id => ask('rooms', 'readonly', s => s.get(id)),
    save: room => ask('rooms', 'readwrite', s => s.put(room)), forget: id => ask('rooms', 'readwrite', s => s.delete(id)),
    get: k => ask('settings', 'readonly', s => s.get(k)), set: (k, v) => ask('settings', 'readwrite', s => s.put(v, k)),
  };

  // ---- Money, in 1/100 ----

  const total = map => Object.values(map).reduce((a, b) => a + b, 0);
  function even(amount, ids) {
    const out = {}, n = Math.abs(amount), base = Math.floor(n / ids.length), rest = n % ids.length;
    [...ids].sort((a, b) => a - b).forEach((id, i) => { out[id] = (amount < 0 ? -1 : 1) * (base + (i < rest ? 1 : 0)); });
    return out;
  }
  function scale(map, target) {
    const sum = total(map);
    if (sum === target || sum === 0) return { ...map };
    const raw = Object.keys(map).map(k => ({ k, v: map[k] * target / sum })), out = {};
    for (const r of raw) out[r.k] = Math.floor(r.v);
    let left = target - total(out);
    raw.sort((a, b) => (b.v - Math.floor(b.v)) - (a.v - Math.floor(a.v)));
    for (let i = 0; left > 0 && i < raw.length * 2; i++, left--) out[raw[i % raw.length].k]++;
    return out;
  }
  function itemShares(it) {
    const out = {};
    for (const u of it.shares) if (it.fixed?.[u] != null) out[u] = it.fixed[u];
    const rest = it.shares.filter(u => out[u] == null);
    return rest.length ? { ...out, ...even(it.price - total(out), rest) } : out;
  }
  function sharesOf(bill, members) {
    const mode = bill.splitMode || 'items', here = u => members.includes(+u);
    if (mode === 'equal') { const ids = (Array.isArray(bill.split) ? bill.split : []).filter(here); return even(bill.total, ids.length ? ids : members); }
    if (mode === 'items') {
      const sum = {};
      for (const it of bill.items) for (const [u, v] of Object.entries(itemShares(it))) sum[u] = (sum[u] || 0) + v;
      return scale(sum, bill.total);
    }
    const map = {};
    for (const [u, v] of Object.entries(bill.split || {})) if (v > 0 && here(u)) map[u] = Math.round(mode === 'exact' ? v : v * 1e6);
    if (!Object.keys(map).length) return even(bill.total, members);
    return mode === 'exact' ? map : scale(map, bill.total);
  }
  function settle(net) {
    const side = sign => Object.entries(net).filter(([, v]) => v * sign > 0).map(([u, v]) => ({ u: +u, v: Math.abs(v) })).sort((a, b) => b.v - a.v);
    const owe = side(-1), get = side(1), out = [];
    for (let i = 0, j = 0; i < owe.length && j < get.length;) {
      const amount = Math.min(owe[i].v, get[j].v);
      out.push({ from: owe[i].u, to: get[j].u, amount });
      owe[i].v -= amount; get[j].v -= amount;
      if (!owe[i].v) i++;
      if (!get[j].v) j++;
    }
    return out;
  }
  function sums(group) {
    const ids = group.members.map(m => m.id), net = Object.fromEntries(ids.map(i => [i, 0])), spent = { ...net };
    for (const b of group.bills) {
      for (const [u, v] of Object.entries(b.payers)) net[u] = (net[u] || 0) + v;
      for (const [u, v] of Object.entries(sharesOf(b, ids))) { net[u] = (net[u] || 0) - v; spent[u] = (spent[u] || 0) + v; }
    }
    for (const p of group.payments) { net[p.fromUser] = (net[p.fromUser] || 0) + p.amount; net[p.toUser] = (net[p.toUser] || 0) - p.amount; }
    return { net, spent, transfers: settle(net) };
  }
  const symbols = { NOK: 'kr', SEK: 'kr', DKK: 'kr', ISK: 'kr', EUR: '€', USD: '$', GBP: '£', JPY: '¥', CNY: '¥', THB: '฿', KRW: '₩', BRL: 'R$' };
  function money(minor, currency, locale) {
    const n = new Intl.NumberFormat(locale, { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(Math.abs(minor) / 100), s = symbols[currency] || currency;
    return (minor < 0 ? '−' : '') + (['NOK', 'SEK', 'DKK', 'ISK', 'CHF', 'PLN', 'CZK'].includes(currency) || !symbols[currency] ? `${n} ${s}` : s + n);
  }
  /** "129,90", "1 299,50", "1,250.00" → 1/100, or null. */
  function amount(s) {
    let v = String(s).replace(/[\s']/g, '').replace('−', '-');
    const comma = v.lastIndexOf(','), dot = v.lastIndexOf('.');
    v = comma >= 0 && dot >= 0 ? (comma > dot ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '')) : v.replace(',', '.');
    return /^-?\d*\.?\d+$|^-?\d+\.$/.test(v) && Math.abs(+v) < 1e7 ? Math.round(+v * 100) : null;
  }

  // ---- Words ----

  let table = {}, language = 'en';
  const LANGUAGES = [['en', 'English'], ['no', 'Norsk'], ['sv', 'Svenska'], ['da', 'Dansk'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['pt', 'Português'], ['th', 'ไทย'], ['ja', '日本語'], ['zh', '简体中文']];
  const firstLanguage = () => {
    for (const l of navigator.languages || []) {
      if (/^n[bn]/.test(l)) return 'no';
      const own = LANGUAGES.find(x => !/^zh-(Hant|TW|HK)/i.test(l) && l.split('-')[0] === x[0]);
      if (own) return own[0];
    }
    return 'en';
  };
  async function speak() {
    language = await store.get('language') || firstLanguage();
    table = language === 'en' ? {} : await fetch(`/text/${language}.json`).then(r => r.json()).catch(() => ({}));
    return language;
  }
  const t = (en, ...blanks) => { let i = 0; return (table[en] || en).replace(/%@|%lld/g, () => blanks[i++]); };
  const locale = () => ({ en: 'en-GB', no: 'nb-NO', pt: 'pt-BR', zh: 'zh-Hans' })[language] || language;

  /** The same sentences as in PushText.swift. */
  function noteText(note, me) {
    const mine = money(note.amounts[me] || 0, note.currency, locale());
    switch (note.kind) {
      case 'bill': return t('%@ added “%@”. Your share is %@.', note.by, note.title, mine);
      case 'edit': return t('%@ changed “%@”. Your share is %@.', note.by, note.title, mine);
      case 'payment': return t('%@ has paid you %@', note.by, mine);
      case 'remind': return t('%@ reminds you: you owe %@', note.by, mine);
      default: return t('Something new in the group');
    }
  }

  globalThis.Core = { Trouble, newSecret, secretIn, fromLink, keys, seal, open, sealJSON, openJSON, call, fetchGroup, putGroup, putPhoto, getPhoto, store, sharesOf, sums, settle, scale, money, amount, LANGUAGES, speak, t, locale, language: () => language, noteText, hex, to64, from64 };
})();
