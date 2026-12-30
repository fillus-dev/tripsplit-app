// TripSplit — trip planner + bill splitter, login with phone + PIN or Google (OIDC); Vipps optional
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { q, PHOTO_DIR } = require('./db');
const fs = require('fs');
const { shareFor, payersFor, balances, settleUp, scaleTo } = require('./split');
const ai = require('./ai');
const push = require('./push');

const PORT = +process.env.PORT || 4300;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const SECURE_COOKIE = BASE_URL.startsWith('https://');
const SESSION_SECRET = process.env.SESSION_SECRET || (() => {
  console.warn('[tripsplit] SESSION_SECRET not set — using a random one (sessions reset on restart)');
  return crypto.randomBytes(32).toString('hex');
})();
const DEV_LOGIN = process.env.DEV_LOGIN === '1';

// OIDC login providers. Google is the main one; Vipps stays available if keys are added later.
const VIPPS_ENV = process.env.VIPPS_ENV === 'production' ? 'production' : 'test';
const PROVIDERS = {
  google: {
    label: 'Google',
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    wellKnown: process.env.GOOGLE_WELL_KNOWN || 'https://accounts.google.com/.well-known/openid-configuration',
    scopes: 'openid email profile',
    extraAuth: { prompt: 'select_account' },
    tokenAuth: 'post',      // client_secret_post

    headers: () => ({}),
    mapUser: i => ({ name: i.name || i.email, email: i.email, phone: null }),
  },
  vipps: {
    label: 'Vipps',
    clientId: process.env.VIPPS_CLIENT_ID || '',
    clientSecret: process.env.VIPPS_CLIENT_SECRET || '',
    wellKnown: VIPPS_ENV === 'production'
      ? 'https://api.vipps.no/access-management-1.0/access/.well-known/openid-configuration'
      : 'https://apitest.vipps.no/access-management-1.0/access/.well-known/openid-configuration',
    scopes: process.env.VIPPS_SCOPES || 'openid name phoneNumber',
    extraAuth: {},
    tokenAuth: 'basic',     // as in Vipps docs
    headers: () => {
      const h = { 'Vipps-System-Name': 'tripsplit', 'Vipps-System-Version': '1.0.0' };
      if (process.env.VIPPS_SUBSCRIPTION_KEY) h['Ocp-Apim-Subscription-Key'] = process.env.VIPPS_SUBSCRIPTION_KEY;
      if (process.env.VIPPS_MSN) h['Merchant-Serial-Number'] = process.env.VIPPS_MSN;
      return h;
    },
    mapUser: i => ({ name: i.name || [i.given_name, i.family_name].filter(Boolean).join(' '), email: i.email, phone: i.phone_number }),
  },
};
for (const [k, p] of Object.entries(PROVIDERS)) {
  p.enabled = !!(p.clientId && p.clientSecret);
  p.redirectUri = `${BASE_URL}/auth/${k}/callback`;
}
const enabledProviders = () => Object.keys(PROVIDERS).filter(k => PROVIDERS[k].enabled);


const SESSION_DAYS = 60;
const COLORS = ['#E4572E', '#2E86AB', '#F4A259', '#5B8E7D', '#8E6C8A', '#BC4B51', '#3D5A80', '#A3B18A', '#D08C60', '#6D597A'];

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '25mb' }));

// ---------- helpers ----------
const toMinor = v => Math.round(Number(v || 0) * 100);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isDateTime = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s);
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const b64url = buf => Buffer.from(buf).toString('base64url');
const sign = data => crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(res, name, value, maxAgeSec) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (SECURE_COOKIE) bits.push('Secure');
  res.append('Set-Cookie', bits.join('; '));
}
function safeNext(n) {
  return typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/';
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  q.run('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)', token, userId, Date.now() + SESSION_DAYS * 864e5);
  setCookie(res, 'ts_sid', token, SESSION_DAYS * 86400);
}

// which user owns a login sub: their first login (users.vipps_sub) or a linked one (identities)
const userBySub = sub => q.get('SELECT * FROM users WHERE vipps_sub=?', sub)
  || q.get('SELECT u.* FROM identities i JOIN users u ON u.id=i.user_id WHERE i.sub=?', sub);
const linkedProviders = userId => {
  const subs = [q.get('SELECT vipps_sub s FROM users WHERE id=?', userId)?.s,
    ...q.all('SELECT sub s FROM identities WHERE user_id=?', userId).map(r => r.s)];
  return [...new Set(subs.filter(Boolean).map(s => s.split(':')[0]))];
};

function upsertUser({ sub, name, phone, email }) {
  const existing = userBySub(sub);
  if (existing) {
    q.run('UPDATE users SET name=?, phone=COALESCE(?,phone), email=COALESCE(?,email) WHERE id=?',
      name || existing.name, phone || null, email || null, existing.id);
    return existing.id;
  }
  const count = q.get('SELECT COUNT(*) c FROM users').c;
  return Number(q.run('INSERT INTO users(vipps_sub,name,phone,email,color) VALUES(?,?,?,?,?)',
    sub, name || 'New user', phone || null, email || null, COLORS[count % COLORS.length]).lastInsertRowid);
}

// session middleware
app.use((req, res, next) => {
  const sid = parseCookies(req).ts_sid;
  if (sid) {
    const s = q.get('SELECT * FROM sessions WHERE token=? AND expires_at>?', sid, Date.now());
    if (s) req.user = q.get('SELECT id,name,nickname,phone,email,color,lang FROM users WHERE id=?', s.user_id);
  }
  next();
});

const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'not_logged_in' }));

// Reject cross-site form posts: body-carrying API calls must be JSON (SameSite=Lax covers the rest).
// DELETE has no body and can't be sent cross-site by an HTML form, so it's exempt.
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'json_required' });
  }
  next();
});

function memberOf(tripId, userId) {
  return q.get('SELECT 1 FROM members WHERE trip_id=? AND user_id=?', tripId, userId);
}
function requireTrip(req, res, tripId) {
  const trip = q.get('SELECT * FROM trips WHERE id=?', tripId);
  if (!trip || !memberOf(trip.id, req.user.id)) { res.status(404).json({ error: 'trip_not_found' }); return null; }
  return trip;
}

// ---------- realtime (SSE) ----------
const streams = new Map(); // tripId -> Set(res)
function broadcast(tripId, by) {
  const set = streams.get(+tripId);
  if (!set) return;
  for (const r of set) r.write(`data: ${JSON.stringify({ type: 'changed', by })}\n\n`);
}

// ---------- OIDC login (authorization code + PKCE) ----------
const discoCache = {};
async function getDiscovery(p) {
  const c = discoCache[p.wellKnown];
  if (c && Date.now() - c.t < 3600e3) return c.d;
  const r = await fetch(p.wellKnown);
  if (!r.ok) throw new Error(`discovery ${r.status}`);
  const d = await r.json(); discoCache[p.wellKnown] = { d, t: Date.now() };
  return d;
}

app.get('/auth/:provider/login', async (req, res) => {
  const key = req.params.provider, p = PROVIDERS[key];
  if (!p) return res.status(404).end();
  if (!p.enabled) return res.status(503).send(`${p.label} login is not configured in .env`);
  try {
    const d = await getDiscovery(p);
    const state = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    // ?link=1 while logged in = add this login to the current account instead of logging in as someone
    const link = req.query.link === '1' && req.user ? req.user.id : null;
    const payload = b64url(JSON.stringify({ key, state, verifier, next: safeNext(req.query.next), link, t: Date.now() }));
    setCookie(res, 'ts_oidc', `${payload}.${sign(payload)}`, 600);
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, scope: p.scopes, state,
      code_challenge: challenge, code_challenge_method: 'S256', ...p.extraAuth,
    }).toString();
    res.redirect(u.toString());
  } catch (e) {
    console.error(`[${key}] login error`, e);
    res.status(502).send(`Could not reach ${p.label}, please try again`);
  }
});

app.get('/auth/:provider/callback', async (req, res) => {
  const key = req.params.provider, p = PROVIDERS[key];
  const fail = msg => { console.warn(`[${key}] callback fail:`, msg); res.redirect(`/#/login?error=${encodeURIComponent(msg)}`); };
  if (!p || !p.enabled) return fail('provider_disabled');
  try {
    if (req.query.error) return fail(String(req.query.error_description || req.query.error));
    const raw = parseCookies(req).ts_oidc || '';
    const [payload, sig] = raw.split('.');
    if (!payload || sig !== sign(payload)) return fail('session_expired');
    const st = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (st.key !== key || st.state !== req.query.state || Date.now() - st.t > 600e3) return fail('state_mismatch');
    setCookie(res, 'ts_oidc', '', 0);

    const d = await getDiscovery(p);
    const tok = await fetch(d.token_endpoint, {
      method: 'POST',
      headers: {
        ...p.headers(),
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(p.tokenAuth === 'basic' ? { Authorization: 'Basic ' + Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64') } : {}),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: String(req.query.code || ''), redirect_uri: p.redirectUri, code_verifier: st.verifier,
        ...(p.tokenAuth === 'post' ? { client_id: p.clientId, client_secret: p.clientSecret } : {}),
      }),
    });
    if (!tok.ok) return fail(`token ${tok.status}: ${(await tok.text()).slice(0, 200)}`);
    const { access_token } = await tok.json();

    const ui = await fetch(d.userinfo_endpoint, { headers: { ...p.headers(), Authorization: `Bearer ${access_token}` } });
    if (!ui.ok) return fail(`userinfo ${ui.status}`);
    const info = await ui.json();
    if (!info.sub) return fail('login_failed');

    const sub = `${key}:${info.sub}`;
    if (st.link) {
      if (!req.user || req.user.id !== st.link) return fail('session_expired');
      const owner = userBySub(sub);
      if (owner && owner.id !== req.user.id) return res.redirect('/#/?linkerr=already_linked');
      if (!owner) q.run('INSERT INTO identities(sub,user_id) VALUES(?,?)', sub, req.user.id);
      const { phone } = p.mapUser(info);
      if (phone && !req.user.phone) q.run('UPDATE users SET phone=? WHERE id=?', phone, req.user.id);
      return res.redirect(`/#/?linked=${key}`);
    }

    const userId = upsertUser({ sub, ...p.mapUser(info) });
    createSession(res, userId);
    res.redirect(st.next || '/');
  } catch (e) {
    console.error(`[${key}] callback error`, e);
    fail('login_failed');
  }
});

// ---------- phone + PIN login ----------
// '+47 912 34 567', '004791234567' and '91234567' are the same login; Thai +66 8x… becomes 08x…
function normPhone(v) {
  let d = str(v, 30).replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(d)) return null;
  d = d.replace(/^\+/, '00');
  if (d.startsWith('0047')) d = d.slice(4);
  else if (d.startsWith('0066')) d = '0' + d.slice(4);
  else if (/^47\d{8}$/.test(d)) d = d.slice(2);
  return d.length >= 8 && d.length <= 15 ? d : null;
}
const isPin = v => typeof v === 'string' && /^\d{6}$/.test(v);
const weakPin = v => /^(\d)\1{5}$/.test(v) || ['123456', '654321', '123123', '112233'].includes(v);
const scrypt = require('util').promisify(crypto.scrypt);
async function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(pin, salt, 32)).toString('hex')}`;
}
async function checkPin(pin, stored) {
  const again = await hashPin(pin, stored.split(':')[0]);
  return crypto.timingSafeEqual(Buffer.from(again), Buffer.from(stored));
}

// A 6-digit PIN is only safe with a limit on guesses (in memory; resets on restart)
const tries = new Map();
const LIMITS = {               // key prefix: [max tries, window ms]
  ip: [20, 9e5], ph15: [5, 9e5], phday: [20, 864e5], reg: [10, 36e5], cur: [5, 9e5],
  adm: [5, 9e5], admall: [15, 9e5],   // admin password: per IP, and in total because the IP header can be faked on the LAN
};
function allow(kind, value) {
  const key = `${kind}:${value}`, [max, windowMs] = LIMITS[kind];
  const now = Date.now();
  const list = (tries.get(key) || []).filter(t => t > now - windowMs);
  if (list.length >= max) { tries.set(key, list); return false; }
  list.push(now); tries.set(key, list);
  return true;
}
// Behind a proxy, name the header it puts the visitor's address in. Not set = the direct address, because anyone can send a header.
const IP_HEADER = (process.env.CLIENT_IP_HEADER || '').toLowerCase();
const clientIp = req => (IP_HEADER && req.headers[IP_HEADER]) || req.socket.remoteAddress;
// someone else already uses this number, as a login or as the Vipps number on their profile
const phoneOwners = phone => [
  ...q.all('SELECT user_id id FROM pins WHERE phone=?', phone),
  ...q.all('SELECT id, phone FROM users WHERE phone IS NOT NULL').filter(u => normPhone(u.phone) === phone),
].map(u => u.id);

app.post('/api/register', async (req, res, next) => {
  try {
    const name = str(req.body.name, 40);
    const phone = normPhone(req.body.phone);
    const { pin } = req.body;
    if (!name) return res.status(400).json({ error: 'name_required' });
    if (!phone) return res.status(400).json({ error: 'bad_phone' });
    if (!isPin(pin)) return res.status(400).json({ error: 'bad_pin' });
    if (weakPin(pin)) return res.status(400).json({ error: 'pin_weak' });
    if (!allow('reg', clientIp(req))) return res.status(429).json({ error: 'too_many' });
    const hash = await hashPin(pin);
    // never attach a new registration to an existing account: that would let anyone take it over by phone number
    if (phoneOwners(phone).length) return res.status(409).json({ error: 'phone_taken' });
    const id = upsertUser({ sub: `local:${crypto.randomBytes(12).toString('hex')}`, name, phone: str(req.body.phone, 20) });
    q.run('INSERT INTO pins(user_id,phone,hash) VALUES(?,?,?)', id, phone, hash);
    if (['en', 'th', 'no'].includes(req.body.lang)) q.run('UPDATE users SET lang=? WHERE id=?', req.body.lang, id);
    createSession(res, id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/login', async (req, res, next) => {
  try {
    const phone = normPhone(req.body.phone);
    const { pin } = req.body;
    if (!phone || !isPin(pin)) return res.status(400).json({ error: 'bad_login' });
    if (!allow('ip', clientIp(req)) || !allow('ph15', phone) || !allow('phday', phone)) {
      return res.status(429).json({ error: 'too_many' });
    }
    const row = q.get('SELECT * FROM pins WHERE phone=?', phone);
    const ok = row ? await checkPin(pin, row.hash) : (await hashPin(pin), false);
    if (!ok) return res.status(400).json({ error: 'bad_login' });
    tries.delete(`ph15:${phone}`); tries.delete(`phday:${phone}`);
    createSession(res, row.user_id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// set or change my PIN (already logged in, e.g. with Google)
app.post('/api/me/pin', auth, async (req, res, next) => {
  try {
    const phone = normPhone(req.body.phone);
    const { pin } = req.body;
    if (!phone) return res.status(400).json({ error: 'bad_phone' });
    if (!isPin(pin)) return res.status(400).json({ error: 'bad_pin' });
    if (weakPin(pin)) return res.status(400).json({ error: 'pin_weak' });
    const old = q.get('SELECT hash FROM pins WHERE user_id=?', req.user.id);
    if (old) {   // a logged-in phone left on the table must not be enough to take over the account
      if (!allow('cur', req.user.id)) return res.status(429).json({ error: 'too_many' });
      if (!isPin(req.body.current) || !(await checkPin(req.body.current, old.hash))) return res.status(400).json({ error: 'bad_current' });
      tries.delete(`cur:${req.user.id}`);
    }
    const hash = await hashPin(pin);
    const owners = phoneOwners(phone);
    const taken = q.get('SELECT 1 FROM pins WHERE phone=? AND user_id<>?', phone, req.user.id)
      || (owners.length && !owners.includes(req.user.id));
    if (taken) return res.status(409).json({ error: 'phone_in_use' });
    q.run('INSERT INTO pins(user_id,phone,hash) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone, hash=excluded.hash', req.user.id, phone, hash);
    if (!req.user.phone) q.run('UPDATE users SET phone=? WHERE id=?', str(req.body.phone, 20), req.user.id);
    q.run('DELETE FROM sessions WHERE user_id=? AND token<>?', req.user.id, parseCookies(req).ts_sid);   // log out other devices
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Local testing only — never enable DEV_LOGIN on the public site
app.post('/auth/dev-login', express.json(), (req, res) => {
  if (!DEV_LOGIN) return res.status(404).end();
  const name = str(req.body.name, 40);
  if (!name) return res.status(400).json({ error: 'name_required' });
  const id = upsertUser({ sub: `dev:${name.toLowerCase()}`, name, phone: str(req.body.phone, 20) || null });
  createSession(res, id);
  res.json({ ok: true });
});

app.post('/auth/logout', (req, res) => {
  const sid = parseCookies(req).ts_sid;
  if (sid) q.run('DELETE FROM sessions WHERE token=?', sid);
  setCookie(res, 'ts_sid', '', 0);
  res.json({ ok: true });
});

// ---------- me ----------
app.get('/api/config', async (req, res) => res.json({ providers: enabledProviders(), vippsEnv: VIPPS_ENV, devLogin: DEV_LOGIN, ai: await ai.available(), aiEngine: ai.PROVIDER, push: push.key() }));
app.get('/api/me', (req, res) => res.json({ user: req.user ? { ...req.user, linked: linkedProviders(req.user.id), pinPhone: q.get('SELECT phone FROM pins WHERE user_id=?', req.user.id)?.phone || null, isAdmin: isAdmin(req.user.id) } : null }));
app.patch('/api/me', auth, (req, res) => {
  if (req.body.lang !== undefined && Object.keys(req.body).length === 1) {   // language-only update
    const lang = ['en', 'th', 'no'].includes(req.body.lang) ? req.body.lang : 'en';
    q.run('UPDATE users SET lang=? WHERE id=?', lang, req.user.id);
    return res.json({ ok: true });
  }
  const nickname = str(req.body.nickname, 30) || null;
  const phone = str(req.body.phone, 20) || null;
  const color = /^#[0-9a-fA-F]{6}$/.test(req.body.color || '') ? req.body.color : req.user.color;
  const lang = ['en', 'th', 'no'].includes(req.body.lang) ? req.body.lang : (req.user.lang || 'en');
  q.run('UPDATE users SET nickname=?, phone=?, color=?, lang=? WHERE id=?', nickname, phone, color, lang, req.user.id);
  for (const m of q.all('SELECT trip_id FROM members WHERE user_id=?', req.user.id)) broadcast(m.trip_id, req.user.id);
  res.json({ ok: true });
});

// ---------- activity + notifications ----------
function logAct(tripId, userId, kind, refId, text, amount) {
  q.run('INSERT INTO activity(trip_id,user_id,kind,ref_id,text,amount) VALUES(?,?,?,?,?,?)', tripId, userId, kind, refId ?? null, text ?? null, amount ?? null);
}
const tripMembers = tripId => q.all('SELECT u.id, u.lang FROM members m JOIN users u ON u.id=m.user_id WHERE m.trip_id=?', tripId);
const userName = id => { const u = q.get('SELECT name,nickname FROM users WHERE id=?', id); return u ? (u.nickname || (u.name || '').split(' ')[0]) : '?'; };
const CUR_SYM = { NOK: 'kr', SEK: 'kr', DKK: 'kr', EUR: '€', USD: '$', GBP: '£', JPY: '¥', THB: '฿' };
const fmtMoney = (minor, cur) => {
  const v = (Math.abs(minor) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const sym = CUR_SYM[cur] || cur;
  return (minor < 0 ? '−' : '') + (['NOK', 'SEK', 'DKK'].includes(cur) ? `${v} ${sym}` : `${sym}${v}`);
};
// fire-and-forget: notifications must never break or slow down a request
const notify = (...a) => { push.notify(...a).catch(e => console.warn('[push]', e.message)); };

// ---------- trips / groups ----------
const KINDS = ['trip', 'home', 'group'];

app.get('/api/trips', auth, (req, res) => {
  const trips = q.all(`
    SELECT t.*, (SELECT COUNT(*) FROM members m2 WHERE m2.trip_id=t.id) member_count,
      (SELECT COALESCE(SUM(total),0) FROM bills b WHERE b.trip_id=t.id) spent,
      (SELECT COALESCE(SUM(total),0) FROM bills b WHERE b.trip_id=t.id AND substr(b.bill_at,1,7)=strftime('%Y-%m','now','localtime')) spent_month,
      (SELECT MAX(created_at) FROM activity a WHERE a.trip_id=t.id) last_activity
    FROM trips t JOIN members m ON m.trip_id=t.id AND m.user_id=?
    ORDER BY t.archived, COALESCE(last_activity, t.created_at) DESC`, req.user.id);
  for (const t of trips) {
    const d = loadTrip(t);
    t.my_net = d.net[req.user.id] || 0;
    t.members = d.members.map(m => ({ id: m.id, name: m.name, nickname: m.nickname, color: m.color }));
    t.unclaimed = d.bills.filter(b => b.claim_open && b.items.some(i => !i.shares.length)).length;
  }
  res.json({ trips });
});

app.post('/api/trips', auth, (req, res) => {
  const name = str(req.body.name, 80);
  if (!name) return res.status(400).json({ error: 'name_required' });
  const currency = /^[A-Z]{3}$/.test(req.body.currency || '') ? req.body.currency : 'NOK';
  const kind = KINDS.includes(req.body.kind) ? req.body.kind : 'trip';
  const code = crypto.randomBytes(6).toString('base64url');
  const id = q.tx(() => {
    const id = Number(q.run(`INSERT INTO trips(name,emoji,currency,rate_nok,budget,start_date,end_date,invite_code,created_by,kind)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      name, str(req.body.emoji, 8) || (kind === 'home' ? '🏠' : kind === 'group' ? '👥' : '✈️'), currency,
      currency === 'NOK' ? 1 : (Number(req.body.rate_nok) || null),
      req.body.budget ? toMinor(req.body.budget) : null,
      isDate(req.body.start_date) ? req.body.start_date : null,
      isDate(req.body.end_date) ? req.body.end_date : null,
      code, req.user.id, kind).lastInsertRowid);
    q.run('INSERT INTO members(trip_id,user_id,role) VALUES(?,?,?)', id, req.user.id, 'owner');
    logAct(id, req.user.id, 'created', null, name);
    return id;
  });
  res.json({ id });
});

function loadTrip(trip) {
  const members = q.all(`SELECT u.id,u.name,u.nickname,u.phone,u.color,m.role FROM members m JOIN users u ON u.id=m.user_id
    WHERE m.trip_id=? ORDER BY m.joined_at`, trip.id);
  const memberIds = members.map(m => m.id);
  const bills = q.all('SELECT * FROM bills WHERE trip_id=? ORDER BY bill_at DESC, id DESC', trip.id);
  const items = q.all('SELECT i.* FROM bill_items i JOIN bills b ON b.id=i.bill_id WHERE b.trip_id=? ORDER BY i.sort, i.id', trip.id);
  const shares = q.all(`SELECT s.* FROM item_shares s JOIN bill_items i ON i.id=s.item_id JOIN bills b ON b.id=i.bill_id WHERE b.trip_id=?`, trip.id);
  const shareMap = {}, fixedMap = {};
  for (const s of shares) {
    (shareMap[s.item_id] ||= []).push(s.user_id);
    if (s.amount != null) (fixedMap[s.item_id] ||= {})[s.user_id] = s.amount;
  }
  const itemsByBill = {};
  for (const it of items) (itemsByBill[it.bill_id] ||= []).push({ ...it, shares: shareMap[it.id] || [], ...(fixedMap[it.id] ? { fixed: fixedMap[it.id] } : {}) });
  const photos = q.all('SELECT p.id, p.bill_id FROM bill_photos p JOIN bills b ON b.id=p.bill_id WHERE b.trip_id=? ORDER BY p.sort, p.id', trip.id);
  const photosByBill = {};
  for (const ph of photos) (photosByBill[ph.bill_id] ||= []).push(ph.id);
  const comments = q.all('SELECT c.bill_id, COUNT(*) n FROM comments c JOIN bills b ON b.id=c.bill_id WHERE b.trip_id=? GROUP BY c.bill_id', trip.id);
  const comMap = Object.fromEntries(comments.map(c => [c.bill_id, c.n]));
  for (const b of bills) {
    b.items = itemsByBill[b.id] || [];
    b.shares = shareFor(b, b.items, memberIds);
    b.payers = payersFor(b);
    b.photos = photosByBill[b.id] || [];
    b.comments = comMap[b.id] || 0;
    b.split = b.split_json ? JSON.parse(b.split_json) : null;
    delete b.split_json;
  }
  const payments = q.all('SELECT * FROM payments WHERE trip_id=? ORDER BY created_at DESC', trip.id);
  const plans = q.all("SELECT * FROM plans WHERE trip_id=? ORDER BY day, COALESCE(time,'99:99'), id", trip.id);
  const shopping = q.all('SELECT * FROM shopping WHERE trip_id=? ORDER BY done, COALESCE(store,\'\'), id', trip.id);
  const recurring = q.all('SELECT * FROM recurring WHERE trip_id=? ORDER BY active DESC, next_date', trip.id)
    .map(r => ({ ...r, split: r.split_json ? JSON.parse(r.split_json) : null, split_json: undefined }));
  const bal = balances(memberIds, bills, payments);
  return { trip, members, bills, payments, plans, shopping, recurring, ...bal, transfers: settleUp(bal.net) };
}

app.get('/api/trips/:id', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  res.json(loadTrip(trip));
});

app.patch('/api/trips/:id', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const b = req.body;
  const currency = /^[A-Z]{3}$/.test(b.currency || '') ? b.currency : trip.currency;
  q.run(`UPDATE trips SET name=?, emoji=?, currency=?, rate_nok=?, budget=?, start_date=?, end_date=?, kind=?, archived=? WHERE id=?`,
    str(b.name, 80) || trip.name, str(b.emoji, 8) || trip.emoji, currency,
    currency === 'NOK' ? 1 : (b.rate_nok === undefined ? trip.rate_nok : (Number(b.rate_nok) || null)),
    b.budget === undefined ? trip.budget : (b.budget ? toMinor(b.budget) : null),
    b.start_date === undefined ? trip.start_date : (isDate(b.start_date) ? b.start_date : null),
    b.end_date === undefined ? trip.end_date : (isDate(b.end_date) ? b.end_date : null),
    KINDS.includes(b.kind) ? b.kind : (trip.kind || 'trip'),
    b.archived === undefined ? (trip.archived || 0) : (b.archived ? 1 : 0),
    trip.id);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

app.delete('/api/trips/:id', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  if (trip.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  const files = q.all('SELECT p.file FROM bill_photos p JOIN bills b ON b.id=p.bill_id WHERE b.trip_id=?', trip.id).map(r => r.file);
  q.run('DELETE FROM trips WHERE id=?', trip.id);
  removeFiles(files);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

app.post('/api/trips/:id/invite/reset', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const code = crypto.randomBytes(6).toString('base64url');
  q.run('UPDATE trips SET invite_code=? WHERE id=?', code, trip.id);
  res.json({ invite_code: code });
});

// Remove a member (owner), or leave (self) — only if they have no bills/payments in the trip
app.delete('/api/trips/:id/members/:uid', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const uid = +req.params.uid;
  if (uid !== req.user.id && trip.created_by !== req.user.id) return res.status(403).json({ error: 'owner_only' });
  if (uid === trip.created_by) return res.status(400).json({ error: 'owner_cannot_leave' });
  const used = q.get(`SELECT 1 FROM bills WHERE trip_id=? AND paid_by=? UNION
    SELECT 1 FROM item_shares s JOIN bill_items i ON i.id=s.item_id JOIN bills b ON b.id=i.bill_id WHERE b.trip_id=? AND s.user_id=? UNION
    SELECT 1 FROM payments WHERE trip_id=? AND (from_user=? OR to_user=?)`, trip.id, uid, trip.id, uid, trip.id, uid, uid);
  if (used) return res.status(400).json({ error: 'member_has_bills' });
  q.run('DELETE FROM members WHERE trip_id=? AND user_id=?', trip.id, uid);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

// invites
app.get('/api/invite/:code', (req, res) => {
  const t = q.get('SELECT id,name,emoji,start_date,end_date FROM trips WHERE invite_code=?', req.params.code);
  if (!t) return res.status(404).json({ error: 'invite_not_found' });
  const members = q.all('SELECT u.name,u.nickname,u.color FROM members m JOIN users u ON u.id=m.user_id WHERE m.trip_id=?', t.id);
  res.json({ trip: t, members, joined: req.user ? !!memberOf(t.id, req.user.id) : false });
});
app.post('/api/invite/:code/join', auth, (req, res) => {
  const t = q.get('SELECT id FROM trips WHERE invite_code=?', req.params.code);
  if (!t) return res.status(404).json({ error: 'invite_not_found' });
  const r = q.run('INSERT OR IGNORE INTO members(trip_id,user_id) VALUES(?,?)', t.id, req.user.id);
  if (r.changes) logAct(t.id, req.user.id, 'joined');
  broadcast(t.id, req.user.id);
  res.json({ id: t.id });
});

// ---------- receipt photos ----------
const MAX_PHOTOS = 6, MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function decodePhotos(list) {
  const out = [];
  for (const d of (Array.isArray(list) ? list : []).slice(0, MAX_PHOTOS)) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(d || '');
    if (!m) continue;
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length && buf.length <= MAX_PHOTO_BYTES) out.push({ buf, ext: EXT[m[1]] });
  }
  return out;
}
function savePhotos(billId, decoded, userId, startSort = 0) {
  decoded.forEach((p, i) => {
    const file = `${crypto.randomBytes(16).toString('hex')}.${p.ext}`;
    fs.writeFileSync(path.join(PHOTO_DIR, file), p.buf);
    q.run('INSERT INTO bill_photos(bill_id,file,sort,created_by) VALUES(?,?,?,?)', billId, file, startSort + i, userId);
  });
}
function removeFiles(files) {
  for (const f of files) fs.promises.unlink(path.join(PHOTO_DIR, path.basename(f))).catch(() => {});
}

// Any member of the bill's trip can view its photos
app.get('/api/photos/:pid', auth, (req, res) => {
  const ph = q.get('SELECT p.file, b.trip_id FROM bill_photos p JOIN bills b ON b.id=p.bill_id WHERE p.id=?', req.params.pid);
  if (!ph || !memberOf(ph.trip_id, req.user.id)) return res.status(404).json({ error: 'not_found' });
  res.set('Cache-Control', 'private, max-age=604800, immutable');
  res.sendFile(path.join(PHOTO_DIR, path.basename(ph.file)), err => { if (err && !res.headersSent) res.status(404).end(); });
});

// ---------- bills ----------
const MODES = ['items', 'equal', 'shares', 'percent', 'exact'];
const CATEGORIES = ['food', 'drink', 'shop', 'transport', 'stay', 'fun', 'home', 'other'];

function validateBill(trip, body) {
  const memberIds = new Set(q.all('SELECT user_id FROM members WHERE trip_id=?', trip.id).map(r => r.user_id));
  const title = str(body.title, 100);
  if (!title) return { error: 'title_required' };
  if (!isDateTime(body.bill_at)) return { error: 'bad_datetime' };
  const mode = MODES.includes(body.split_mode) ? body.split_mode : 'items';
  const claim = mode === 'items' && !!body.claim_open;

  // bill typed in another currency → converted to the group currency with fx
  let fx = 1, origCur = null;
  if (/^[A-Z]{3}$/.test(body.currency || '') && body.currency !== trip.currency) {
    fx = Number(body.fx);
    if (!(fx > 0) || fx > 1e5) return { error: 'fx_required' };
    origCur = body.currency;
  }
  const conv = minor => Math.round(minor * fx);

  const raw = Array.isArray(body.items) ? body.items.slice(0, 300) : [];
  const clean = [];
  for (const it of raw) {
    const name = str(it.name, 120) || 'Item';
    const price = toMinor(it.price);
    const shares = [...new Set((it.shares || []).map(Number))].filter(u => memberIds.has(u));
    if (mode === 'items' && !claim && !shares.length) return { error: 'item_no_shares', detail: name };
    // optional fixed amounts per person on this item ("N pays only 50 of this")
    let fixed = null;
    if (mode === 'items' && !claim && price > 0 && it.fixed && typeof it.fixed === 'object') {
      for (const u of shares) {
        const v = it.fixed[u];
        if (v === '' || v == null) continue;
        const n = toMinor(v);
        if (!(n >= 0)) return { error: 'item_fixed', detail: name };
        (fixed ||= {})[u] = n;
      }
      if (fixed) {
        const used = Object.values(fixed).reduce((a, b) => a + b, 0);
        const allFixed = shares.every(u => fixed[u] != null);
        if (used > price || (allFixed && used !== price)) return { error: 'item_fixed', detail: name };
      }
    }
    clean.push({ name, name_th: str(it.name_th, 120) || null, price, shares: mode === 'items' ? shares : [], fixed });
  }
  if (mode === 'items' && !clean.length) return { error: 'items_required' };
  const itemSum = clean.reduce((s, i) => s + i.price, 0);
  const origTotal = body.total === '' || body.total == null ? itemSum : toMinor(body.total);
  if (origTotal <= 0) return { error: 'total_positive' };
  const total = conv(origTotal);
  for (const it of clean) {
    it.price = conv(it.price);
    if (it.fixed) {
      for (const u in it.fixed) it.fixed[u] = conv(it.fixed[u]);
      // rounding after currency conversion must not break "everyone fixed = price"
      const ids = Object.keys(it.fixed);
      if (it.shares.every(u => it.fixed[u] != null)) it.fixed[ids[ids.length - 1]] = it.price - ids.slice(0, -1).reduce((s, u) => s + it.fixed[u], 0);
    }
  }
  if (!clean.length) clean.push({ name: title, name_th: null, price: total, shares: [] });

  // split config
  let split = null;
  if (mode === 'equal') {
    split = [...new Set((Array.isArray(body.split) ? body.split : []).map(Number))].filter(u => memberIds.has(u));
    if (!split.length) return { error: 'split_people' };
  } else if (mode === 'shares' || mode === 'percent' || mode === 'exact') {
    split = {};
    for (const [u, v] of Object.entries(body.split || {})) {
      const n = Number(String(v).replace(',', '.'));
      if (memberIds.has(+u) && n > 0) split[+u] = mode === 'exact' ? toMinor(n) : Math.round(n * 1000) / 1000;
    }
    if (!Object.keys(split).length) return { error: 'split_people' };
    const sum = Object.values(split).reduce((a, b) => a + b, 0);
    if (mode === 'percent' && Math.abs(sum - 100) > 0.01) return { error: 'split_percent', detail: String(Math.round(sum * 100) / 100) };
    if (mode === 'exact') {
      if (sum !== origTotal) return { error: 'split_exact', detail: String((origTotal - sum) / 100) };
      split = scaleTo(split, total);
    }
  }

  // who paid: one person, or several with amounts
  let payers = null, paidBy = +body.paid_by;
  const bp = body.payers && typeof body.payers === 'object' ? Object.entries(body.payers) : [];
  if (bp.length > 1) {
    payers = {};
    for (const [u, v] of bp) { const m = toMinor(v); if (memberIds.has(+u) && m > 0) payers[+u] = m; }
    const sum = Object.values(payers).reduce((a, b) => a + b, 0);
    if (Object.keys(payers).length < 2) payers = null;
    else if (sum !== origTotal) return { error: 'payers_sum', detail: String((origTotal - sum) / 100) };
    else {
      payers = scaleTo(payers, total);
      paidBy = +Object.entries(payers).sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  if (!memberIds.has(paidBy)) return { error: 'payer_required' };

  return {
    bill: {
      title, place: str(body.place, 100) || null, category: CATEGORIES.includes(body.category) ? body.category : 'other',
      paid_by: paidBy, bill_at: body.bill_at, total, note: str(body.note, 500) || null,
      split_mode: mode, split_json: split ? JSON.stringify(split) : null, payers_json: payers ? JSON.stringify(payers) : null,
      orig_currency: origCur, orig_total: origCur ? origTotal : null, fx: origCur ? fx : null, claim_open: claim ? 1 : 0,
    },
    items: clean,
  };
}
function writeItems(billId, items) {
  q.run('DELETE FROM bill_items WHERE bill_id=?', billId);
  items.forEach((it, i) => {
    const iid = Number(q.run('INSERT INTO bill_items(bill_id,name,name_th,price,sort) VALUES(?,?,?,?,?)', billId, it.name, it.name_th, it.price, i).lastInsertRowid);
    for (const u of it.shares) q.run('INSERT INTO item_shares(item_id,user_id,amount) VALUES(?,?,?)', iid, u, it.fixed?.[u] ?? null);
  });
}
const BILL_COLS = 'title,place,category,paid_by,bill_at,total,note,split_mode,split_json,payers_json,orig_currency,orig_total,fx,claim_open';
const billVals = b => [b.title, b.place, b.category, b.paid_by, b.bill_at, b.total, b.note, b.split_mode, b.split_json, b.payers_json, b.orig_currency, b.orig_total, b.fx, b.claim_open];

// shares of one bill, computed exactly like loadTrip does
function billShareMap(billId) {
  const bill = q.get('SELECT * FROM bills WHERE id=?', billId);
  if (!bill) return {};
  const memberIds = q.all('SELECT user_id FROM members WHERE trip_id=?', bill.trip_id).map(r => r.user_id);
  const items = q.all('SELECT * FROM bill_items WHERE bill_id=?', billId);
  const sh = q.all('SELECT s.* FROM item_shares s JOIN bill_items i ON i.id=s.item_id WHERE i.bill_id=?', billId);
  for (const it of items) {
    const mine = sh.filter(s => s.item_id === it.id);
    it.shares = mine.map(s => s.user_id);
    const fx = mine.filter(s => s.amount != null);
    if (fx.length) it.fixed = Object.fromEntries(fx.map(s => [s.user_id, s.amount]));
  }
  return shareFor(bill, items, memberIds);
}

function afterBillSaved(req, trip, billId, v, isNew) {
  const scanId = Number(req.body.scan_id);
  if (isNew && Number.isInteger(scanId) && scanId > 0) {
    q.run('UPDATE scan_log SET final=?, bill_id=? WHERE id=? AND user_id=? AND bill_id IS NULL',
      JSON.stringify({ total: v.bill.total, items: v.items.map(i => ({ name: i.name, name_th: i.name_th, price: i.price })) }), billId, scanId, req.user.id);
    q.run('UPDATE bills SET scan_id=? WHERE id=?', scanId, billId);
  }
  logAct(trip.id, req.user.id, isNew ? 'bill_add' : 'bill_edit', billId, v.bill.title, v.bill.total);
  broadcast(trip.id, req.user.id);
  const shares = billShareMap(billId);
  const others = tripMembers(trip.id).filter(m => m.id !== req.user.id);
  const actor = userName(req.user.id), url = `/#/t/${trip.id}?bill=${billId}`;
  if (v.bill.claim_open && isNew) {
    notify(others, 'claim', { actor, title: v.bill.title }, { title: trip.name, url: `/#/t/${trip.id}/claim/${billId}`, tag: `claim-${billId}` });
  } else {
    notify(others.filter(m => shares[m.id] > 0), isNew ? 'bill' : 'billEdit',
      m => ({ actor, title: v.bill.title, amt: fmtMoney(shares[m.id], trip.currency) }), { title: trip.name, url, tag: `bill-${billId}` });
  }
}

app.post('/api/trips/:id/bills', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const v = validateBill(trip, req.body);
  if (v.error) return res.status(400).json({ error: v.error, detail: v.detail });
  const id = q.tx(() => {
    const id = Number(q.run(`INSERT INTO bills(trip_id,${BILL_COLS},created_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`,
      trip.id, ...billVals(v.bill), req.user.id).lastInsertRowid);
    writeItems(id, v.items);
    savePhotos(id, decodePhotos(req.body.photos_new), req.user.id);
    return id;
  });
  afterBillSaved(req, trip, id, v, true);
  res.json({ id });
});

function billTrip(req, res) {
  const bill = q.get('SELECT * FROM bills WHERE id=?', req.params.bid);
  if (!bill) { res.status(404).json({ error: 'bill_not_found' }); return []; }
  const trip = requireTrip(req, res, bill.trip_id);
  return trip ? [bill, trip] : [];
}

app.put('/api/bills/:bid', auth, (req, res) => {
  const [bill, trip] = billTrip(req, res); if (!bill) return;
  const v = validateBill(trip, req.body);
  if (v.error) return res.status(400).json({ error: v.error, detail: v.detail });
  q.tx(() => {
    q.run(`UPDATE bills SET ${BILL_COLS.split(',').map(c => `${c}=?`).join(',')}, updated_at=datetime('now') WHERE id=?`, ...billVals(v.bill), bill.id);
    writeItems(bill.id, v.items);
  });
  // photos: keep the listed existing ones, drop the rest, add new uploads (only when the client sends photo info)
  if (Array.isArray(req.body.photos_keep) || Array.isArray(req.body.photos_new)) {
    const keep = new Set((req.body.photos_keep || []).map(Number));
    const existing = q.all('SELECT id, file FROM bill_photos WHERE bill_id=? ORDER BY sort, id', bill.id);
    const drop = existing.filter(p => !keep.has(p.id));
    for (const p of drop) q.run('DELETE FROM bill_photos WHERE id=?', p.id);
    removeFiles(drop.map(p => p.file));
    const kept = existing.length - drop.length;
    savePhotos(bill.id, decodePhotos(req.body.photos_new).slice(0, Math.max(0, MAX_PHOTOS - kept)), req.user.id, kept);
  }
  afterBillSaved(req, trip, bill.id, v, false);
  res.json({ ok: true });
});

app.delete('/api/bills/:bid', auth, (req, res) => {
  const [bill, trip] = billTrip(req, res); if (!bill) return;
  if (bill.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  const files = q.all('SELECT file FROM bill_photos WHERE bill_id=?', bill.id).map(r => r.file);
  q.run('DELETE FROM bills WHERE id=?', bill.id);
  removeFiles(files);
  logAct(trip.id, req.user.id, 'bill_del', null, bill.title, bill.total);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

// Quick "who paid" change from the bill sheet — any member can fix it
app.patch('/api/bills/:bid/payer', auth, (req, res) => {
  const [bill, trip] = billTrip(req, res); if (!bill) return;
  const uid = +req.body.paid_by;
  if (!memberOf(trip.id, uid)) return res.status(400).json({ error: 'payer_required' });
  q.run('UPDATE bills SET paid_by=?, payers_json=NULL WHERE id=?', uid, bill.id);
  logAct(trip.id, req.user.id, 'bill_edit', bill.id, bill.title, bill.total);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

// ---------- "pick your own items" ----------
app.post('/api/items/:iid/claim', auth, (req, res) => {
  const it = q.get('SELECT i.id, i.bill_id, b.trip_id, b.title, b.paid_by, b.claim_open FROM bill_items i JOIN bills b ON b.id=i.bill_id WHERE i.id=?', req.params.iid);
  if (!it || !memberOf(it.trip_id, req.user.id)) return res.status(404).json({ error: 'not_found' });
  const uid = req.body.user_id ? +req.body.user_id : req.user.id;   // anyone may also tick for someone else
  if (!memberOf(it.trip_id, uid)) return res.status(400).json({ error: 'not_member' });
  if (req.body.on) q.run('INSERT OR IGNORE INTO item_shares(item_id,user_id) VALUES(?,?)', it.id, uid);
  else q.run('DELETE FROM item_shares WHERE item_id=? AND user_id=?', it.id, uid);
  broadcast(it.trip_id, req.user.id);
  res.json({ ok: true });
});
app.patch('/api/bills/:bid/claim', auth, (req, res) => {
  const [bill, trip] = billTrip(req, res); if (!bill) return;
  const open = req.body.open ? 1 : 0;
  if (!open) {
    const left = q.get('SELECT COUNT(*) n FROM bill_items i WHERE i.bill_id=? AND NOT EXISTS (SELECT 1 FROM item_shares s WHERE s.item_id=i.id)', bill.id).n;
    if (left) return res.status(400).json({ error: 'items_unclaimed', detail: String(left) });
  }
  q.run('UPDATE bills SET claim_open=? WHERE id=?', open, bill.id);
  logAct(trip.id, req.user.id, open ? 'claim_open' : 'claim_done', bill.id, bill.title);
  if (!open) notify(tripMembers(trip.id).filter(m => m.id !== req.user.id), 'claimDone', { title: bill.title }, { title: trip.name, url: `/#/t/${trip.id}?bill=${bill.id}` });
  else notify(tripMembers(trip.id).filter(m => m.id !== req.user.id), 'claim', { actor: userName(req.user.id), title: bill.title }, { title: trip.name, url: `/#/t/${trip.id}/claim/${bill.id}`, tag: `claim-${bill.id}` });
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});

// ---------- comments ----------
app.get('/api/bills/:bid/comments', auth, (req, res) => {
  const [bill] = billTrip(req, res); if (!bill) return;
  res.json({ comments: q.all('SELECT id,user_id,text,created_at FROM comments WHERE bill_id=? ORDER BY id', bill.id) });
});
app.post('/api/bills/:bid/comments', auth, (req, res) => {
  const [bill, trip] = billTrip(req, res); if (!bill) return;
  const text = str(req.body.text, 500);
  if (!text) return res.status(400).json({ error: 'text_required' });
  q.run('INSERT INTO comments(bill_id,user_id,text) VALUES(?,?,?)', bill.id, req.user.id, text);
  logAct(trip.id, req.user.id, 'comment', bill.id, text.slice(0, 120));
  broadcast(trip.id, req.user.id);
  // tell people who are part of this bill
  const shares = billShareMap(bill.id);
  const who = tripMembers(trip.id).filter(m => m.id !== req.user.id && (shares[m.id] > 0 || m.id === bill.paid_by || m.id === bill.created_by));
  notify(who, 'comment', { actor: userName(req.user.id), title: bill.title, text: text.slice(0, 80) }, { title: trip.name, url: `/#/t/${trip.id}?bill=${bill.id}`, tag: `com-${bill.id}` });
  res.json({ ok: true });
});
app.delete('/api/comments/:cid', auth, (req, res) => {
  const c = q.get('SELECT c.*, b.trip_id FROM comments c JOIN bills b ON b.id=c.bill_id WHERE c.id=?', req.params.cid);
  if (!c || !memberOf(c.trip_id, req.user.id)) return res.status(404).json({ error: 'not_found' });
  if (c.user_id !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  q.run('DELETE FROM comments WHERE id=?', c.id);
  broadcast(c.trip_id, req.user.id);
  res.json({ ok: true });
});

// ---------- payments (settle up) ----------
app.post('/api/trips/:id/payments', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const from = +req.body.from_user, to = +req.body.to_user, amount = toMinor(req.body.amount);
  if (!memberOf(trip.id, from) || !memberOf(trip.id, to) || from === to || amount <= 0) return res.status(400).json({ error: 'bad_payment' });
  // Stale-suggestion guard: new bills change who should pay whom. Accept only what the app suggests right now
  // (same pair, same or smaller amount); otherwise answer 409 with the current suggestions unless the client sends force.
  if (!req.body.force) {
    const cur = loadTrip(trip).transfers;
    if (!cur.some(x => x.from === from && x.to === to && amount <= x.amount + 1)) {
      return res.status(409).json({ error: 'stale_payment', detail: JSON.stringify(cur) });
    }
  }
  const id = Number(q.run('INSERT INTO payments(trip_id,from_user,to_user,amount,note,created_by) VALUES(?,?,?,?,?,?)',
    trip.id, from, to, amount, str(req.body.note, 200) || null, req.user.id).lastInsertRowid);
  logAct(trip.id, req.user.id, 'payment', id, `${userName(from)} → ${userName(to)}`, amount);
  broadcast(trip.id, req.user.id);
  const notifyIds = [to, from].filter(u => u !== req.user.id);
  notify(tripMembers(trip.id).filter(m => notifyIds.includes(m.id)), 'payment', { actor: userName(from), amt: fmtMoney(amount, trip.currency) }, { title: trip.name, url: `/#/t/${trip.id}?tab=balance` });
  res.json({ ok: true });
});
app.delete('/api/payments/:pid', auth, (req, res) => {
  const p = q.get('SELECT * FROM payments WHERE id=?', req.params.pid);
  if (!p || !requireTrip(req, res, p.trip_id)) return res.headersSent || res.status(404).json({ error: 'not_found' });
  if (p.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  q.run('DELETE FROM payments WHERE id=?', p.id);
  logAct(p.trip_id, req.user.id, 'payment_del', null, `${userName(p.from_user)} → ${userName(p.to_user)}`, p.amount);
  broadcast(p.trip_id, req.user.id);
  res.json({ ok: true });
});
// "remind" button on a transfer
const remindAt = new Map();
app.post('/api/trips/:id/remind', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const to = +req.body.user_id;
  if (!memberOf(trip.id, to) || to === req.user.id) return res.status(400).json({ error: 'not_member' });
  const k = `${trip.id}:${req.user.id}:${to}`;
  if (Date.now() - (remindAt.get(k) || 0) < 6 * 3600e3) return res.status(429).json({ error: 'remind_wait' });
  if (!push.hasSub(to)) return res.status(400).json({ error: 'no_push' });
  remindAt.set(k, Date.now());
  const d = loadTrip(trip);
  const owe = Math.max(0, -(d.net[to] || 0));
  notify(tripMembers(trip.id).filter(m => m.id === to), 'remind', { actor: userName(req.user.id), amt: fmtMoney(owe, trip.currency), trip: trip.name }, { title: trip.name, url: `/#/t/${trip.id}?tab=balance` });
  res.json({ ok: true });
});

// ---------- plans (itinerary) ----------
function cleanPlan(b) {
  if (!isDate(b.day)) return { error: 'day_required' };
  const title = str(b.title, 120); if (!title) return { error: 'plan_title_required' };
  return { day: b.day, time: /^\d{2}:\d{2}$/.test(b.time || '') ? b.time : null, title, note: str(b.note, 500) || null, est_cost: b.est_cost ? toMinor(b.est_cost) : null };
}
app.post('/api/trips/:id/plans', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const p = cleanPlan(req.body); if (p.error) return res.status(400).json(p);
  q.run('INSERT INTO plans(trip_id,day,time,title,note,est_cost,created_by) VALUES(?,?,?,?,?,?,?)', trip.id, p.day, p.time, p.title, p.note, p.est_cost, req.user.id);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});
app.put('/api/plans/:pid', auth, (req, res) => {
  const row = q.get('SELECT * FROM plans WHERE id=?', req.params.pid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!requireTrip(req, res, row.trip_id)) return;
  const p = cleanPlan(req.body); if (p.error) return res.status(400).json(p);
  q.run('UPDATE plans SET day=?,time=?,title=?,note=?,est_cost=? WHERE id=?', p.day, p.time, p.title, p.note, p.est_cost, row.id);
  broadcast(row.trip_id, req.user.id);
  res.json({ ok: true });
});
app.delete('/api/plans/:pid', auth, (req, res) => {
  const row = q.get('SELECT * FROM plans WHERE id=?', req.params.pid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!requireTrip(req, res, row.trip_id)) return;
  if (row.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  q.run('DELETE FROM plans WHERE id=?', row.id);
  broadcast(row.trip_id, req.user.id);
  res.json({ ok: true });
});

// ---------- shopping list ----------
const shopPrice = v => { const n = Number(String(v ?? '').replace(',', '.')); return v !== '' && v != null && Number.isFinite(n) && n > 0 && n < 1e7 ? Math.round(n * 100) : null; };
app.post('/api/trips/:id/shopping', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const name = str(req.body.name, 120); if (!name) return res.status(400).json({ error: 'shop_name_required' });
  q.run('INSERT INTO shopping(trip_id,name,qty,store,note,price,created_by) VALUES(?,?,?,?,?,?,?)', trip.id, name, str(req.body.qty, 30) || null, str(req.body.store, 60) || null, str(req.body.note, 300) || null, shopPrice(req.body.price), req.user.id);
  broadcast(trip.id, req.user.id);
  res.json({ ok: true });
});
app.put('/api/shopping/:sid', auth, (req, res) => {
  const row = q.get('SELECT * FROM shopping WHERE id=?', req.params.sid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!requireTrip(req, res, row.trip_id)) return;
  if ('done' in req.body && Object.keys(req.body).length === 1) {          // anyone in the trip can tick
    const done = req.body.done ? 1 : 0;
    q.run('UPDATE shopping SET done=?, done_by=? WHERE id=?', done, done ? req.user.id : null, row.id);
  } else {                                                                  // editing text: only who added it
    if (row.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
    const name = str(req.body.name, 120); if (!name) return res.status(400).json({ error: 'shop_name_required' });
    q.run('UPDATE shopping SET name=?,qty=?,store=?,note=?,price=? WHERE id=?', name, str(req.body.qty, 30) || null, str(req.body.store, 60) || null, str(req.body.note, 300) || null, shopPrice(req.body.price), row.id);
  }
  broadcast(row.trip_id, req.user.id);
  res.json({ ok: true });
});
app.delete('/api/shopping/:sid', auth, (req, res) => {
  const row = q.get('SELECT * FROM shopping WHERE id=?', req.params.sid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!requireTrip(req, res, row.trip_id)) return;
  if (row.created_by !== req.user.id) return res.status(403).json({ error: 'not_creator' });
  q.run('DELETE FROM shopping WHERE id=?', row.id);
  broadcast(row.trip_id, req.user.id);
  res.json({ ok: true });
});

// ---------- SSE ----------
app.get('/api/trips/:id/events', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const set = streams.get(trip.id) || new Set();
  set.add(res); streams.set(trip.id, set);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); set.delete(res); });
});

// ---------- exchange rate ----------
const rateCache = new Map();
app.get('/api/rate', auth, async (req, res) => {
  const from = String(req.query.from || '').toUpperCase();
  const to = String(req.query.to || 'NOK').toUpperCase();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return res.status(400).json({ error: 'bad_currency' });
  if (from === to) return res.json({ rate: 1 });
  const hit = rateCache.get(`${from}${to}`);
  if (hit && Date.now() - hit.t < 6 * 3600e3) return res.json({ rate: hit.rate, date: hit.date });
  for (const url of [`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`, `https://api.frankfurter.app/latest?from=${from}&to=${to}`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (j.rates && j.rates[to]) {
        rateCache.set(`${from}${to}`, { rate: j.rates[to], date: j.date, t: Date.now() });
        return res.json({ rate: j.rates[to], date: j.date });
      }
    } catch { /* try next */ }
  }
  res.status(502).json({ error: 'rate_unavailable' });
});

// ---------- receipt reading (see ai.js) ----------
const SCAN_LOG = process.env.SCAN_LOG === '1';   // keep what was read, to improve the reader
app.post('/api/scan', auth, async (req, res) => {
  if (!(await ai.available())) return res.status(503).json({ error: 'ai_not_configured' });
  const imgs = [], types = [];
  for (const d of (Array.isArray(req.body.images) ? req.body.images : []).slice(0, 6)) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(d || '');
    if (m) { types.push(m[1]); imgs.push(m[2]); }
  }
  if (!imgs.length) return res.status(400).json({ error: 'no_images' });
  const lang = ai.LANG_NAMES[req.body.lang] ? req.body.lang : (req.user.lang || 'en');
  const hint = str(req.body.currency, 3) || null;
  console.log(`[scan] ${imgs.length} image(s) via ${ai.PROVIDER}`);
  try {
    const out = await ai.scan(imgs, types, hint, lang);
    for (const rc of out.receipts) {
      if (SCAN_LOG) rc.scan_id = Number(q.run('INSERT INTO scan_log(user_id,engine,ms,ocr,result) VALUES(?,?,?,?,?)',
        req.user.id, rc.engine, out.ms, rc.ocr, JSON.stringify({ total: rc.total, items: rc.items })).lastInsertRowid);
      delete rc.ocr;
    }
    console.log(`[scan] ok in ${(out.ms / 1000).toFixed(1)} s: ${out.receipts.map(r => `${r.items.length} items/${r.engine}${r.check ? '/check' : ''}`).join(', ') || 'nothing'}`);
    res.json({ receipts: out.receipts, engine: ai.PROVIDER, ms: out.ms });
  } catch (e) {
    console.error('[scan] error', e?.name, e?.message);
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return res.status(504).json({ error: 'ai_timeout' });
    res.status(502).json({ error: 'scan_failed' });
  }
});

// ---------- recurring bills (rent, electricity, subscriptions …) ----------
function cleanRecurring(trip, b) {
  const memberIds = new Set(q.all('SELECT user_id FROM members WHERE trip_id=?', trip.id).map(r => r.user_id));
  const title = str(b.title, 100); if (!title) return { error: 'title_required' };
  const total = toMinor(b.total); if (total <= 0) return { error: 'total_positive' };
  if (!memberIds.has(+b.paid_by)) return { error: 'payer_required' };
  if (!isDate(b.next_date)) return { error: 'day_required' };
  const mode = ['equal', 'shares', 'percent'].includes(b.split_mode) ? b.split_mode : 'equal';
  let split = null;
  if (mode === 'equal') split = [...new Set((b.split || []).map(Number))].filter(u => memberIds.has(u));
  else { split = {}; for (const [u, v] of Object.entries(b.split || {})) if (memberIds.has(+u) && Number(v) > 0) split[+u] = Number(v); }
  if (!split || !Object.keys(split).length) return { error: 'split_people' };
  return {
    title, total, paid_by: +b.paid_by, next_date: b.next_date, split_mode: mode, split_json: JSON.stringify(split),
    category: CATEGORIES.includes(b.category) ? b.category : 'home', every: b.every === 'week' ? 'week' : 'month',
    active: b.active === undefined ? 1 : (b.active ? 1 : 0),
  };
}
app.post('/api/trips/:id/recurring', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const r = cleanRecurring(trip, req.body); if (r.error) return res.status(400).json(r);
  q.run(`INSERT INTO recurring(trip_id,title,category,total,paid_by,split_mode,split_json,every,next_date,active,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    trip.id, r.title, r.category, r.total, r.paid_by, r.split_mode, r.split_json, r.every, r.next_date, r.active, req.user.id);
  logAct(trip.id, req.user.id, 'recurring_add', null, r.title, r.total);
  broadcast(trip.id, req.user.id);
  runRecurring();
  res.json({ ok: true });
});
app.put('/api/recurring/:rid', auth, (req, res) => {
  const row = q.get('SELECT * FROM recurring WHERE id=?', req.params.rid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const trip = requireTrip(req, res, row.trip_id); if (!trip) return;
  const r = cleanRecurring(trip, req.body); if (r.error) return res.status(400).json(r);
  q.run('UPDATE recurring SET title=?,category=?,total=?,paid_by=?,split_mode=?,split_json=?,every=?,next_date=?,active=? WHERE id=?',
    r.title, r.category, r.total, r.paid_by, r.split_mode, r.split_json, r.every, r.next_date, r.active, row.id);
  broadcast(trip.id, req.user.id);
  runRecurring();
  res.json({ ok: true });
});
app.delete('/api/recurring/:rid', auth, (req, res) => {
  const row = q.get('SELECT * FROM recurring WHERE id=?', req.params.rid);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!requireTrip(req, res, row.trip_id)) return;
  q.run('DELETE FROM recurring WHERE id=?', row.id);
  logAct(row.trip_id, req.user.id, 'recurring_del', null, row.title, row.total);
  broadcast(row.trip_id, req.user.id);
  res.json({ ok: true });
});

const todayLocal = () => new Date().toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'UTC' }); // YYYY-MM-DD
function nextDate(day, every) {
  const [y, m, d] = day.split('-').map(Number);
  if (every === 'week') { const t = new Date(Date.UTC(y, m - 1, d + 7)); return t.toISOString().slice(0, 10); }
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();          // days in next month
  return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
function runRecurring() {
  const today = todayLocal();
  for (const r of q.all('SELECT * FROM recurring WHERE active=1 AND next_date<=?', today)) {
    const trip = q.get('SELECT * FROM trips WHERE id=?', r.trip_id);
    if (!trip || !memberOf(trip.id, r.paid_by)) { q.run('UPDATE recurring SET active=0 WHERE id=?', r.id); continue; }
    let day = r.next_date, guard = 0;
    while (day <= today && guard++ < 24) {
      const id = Number(q.run(`INSERT INTO bills(trip_id,title,category,paid_by,bill_at,total,split_mode,split_json,recurring_id,created_by,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,datetime('now'))`, trip.id, r.title, r.category, r.paid_by, `${day}T09:00`, r.total, r.split_mode, r.split_json, r.id, r.created_by).lastInsertRowid);
      q.run('INSERT INTO bill_items(bill_id,name,price,sort) VALUES(?,?,?,0)', id, r.title, r.total);
      logAct(trip.id, null, 'recurring_bill', id, r.title, r.total);
      const shares = billShareMap(id);
      notify(tripMembers(trip.id).filter(m => shares[m.id] > 0), 'recurring', m => ({ title: r.title, amt: fmtMoney(shares[m.id], trip.currency) }), { title: trip.name, url: `/#/t/${trip.id}?bill=${id}` });
      day = nextDate(day, r.every);
    }
    q.run('UPDATE recurring SET next_date=? WHERE id=?', day, r.id);
    broadcast(trip.id, 0);
  }
}
setInterval(runRecurring, 3600e3).unref();
setTimeout(runRecurring, 5000).unref();

// ---------- activity feed ----------
app.get('/api/trips/:id/activity', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const before = Number(req.query.before) || 1e15;
  res.json({ activity: q.all('SELECT * FROM activity WHERE trip_id=? AND id<? ORDER BY id DESC LIMIT 60', trip.id, before) });
});

// ---------- push ----------
app.get('/api/push', auth, (req, res) => res.json({ key: push.key(), subscribed: push.hasSub(req.user.id) }));
app.post('/api/push', auth, (req, res) => {
  if (!push.subscribe(req.user.id, req.body.subscription)) return res.status(400).json({ error: 'bad_subscription' });
  notify([{ id: req.user.id, lang: req.user.lang }], 'test', {});
  res.json({ ok: true });
});
app.delete('/api/push', auth, (req, res) => { push.unsubscribe(req.user.id, req.query.endpoint); res.json({ ok: true }); });

// ---------- export (CSV, opens in Excel / Numbers / Google Sheets) ----------
app.get('/api/trips/:id/export.csv', auth, (req, res) => {
  const trip = requireTrip(req, res, req.params.id); if (!trip) return;
  const d = loadTrip(trip);
  const name = m => m.nickname || m.name;
  const cell = v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const amt = m => (m / 100).toFixed(2);
  const rows = [['date', 'title', 'place', 'category', 'paid_by', `total_${trip.currency}`, 'original', ...d.members.map(m => `share_${name(m)}`)]];
  for (const b of [...d.bills].reverse()) {
    const payer = Object.entries(b.payers).map(([u, v]) => `${name(d.members.find(m => m.id === +u) || { name: '?' })}${Object.keys(b.payers).length > 1 ? ` ${amt(v)}` : ''}`).join(' + ');
    rows.push([b.bill_at.replace('T', ' '), b.title, b.place || '', b.category, payer, amt(b.total),
      b.orig_currency ? `${amt(b.orig_total)} ${b.orig_currency}` : '', ...d.members.map(m => amt(b.shares[m.id] || 0))]);
  }
  rows.push([]);
  rows.push(['payments']);
  for (const p of [...d.payments].reverse()) rows.push([p.created_at, `${name(d.members.find(m => m.id === p.from_user) || { name: '?' })} → ${name(d.members.find(m => m.id === p.to_user) || { name: '?' })}`, p.note || '', '', '', amt(p.amount)]);
  rows.push([]);
  rows.push(['balance', ...d.members.map(m => `${name(m)} ${amt(d.net[m.id] || 0)}`)]);
  const file = `${trip.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'tripsplit'}.csv`;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file)}` });
  res.send('﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
});

// ---------- delete account ----------
const splitMath = require('./split');
// does this person appear in the money of this group? (paid, owes, sent/received, or a monthly bill)
function hasMoneyIn(tripId, userId) {
  const memberIds = q.all('SELECT user_id id FROM members WHERE trip_id=?', tripId).map(m => m.id);
  if (q.get('SELECT 1 FROM payments WHERE trip_id=? AND (from_user=? OR to_user=?)', tripId, userId, userId)) return true;
  const involved = (bill, items) => bill.paid_by === userId
    || userId in splitMath.payersFor(bill) || userId in splitMath.shareFor(bill, items, memberIds);
  for (const b of q.all('SELECT * FROM bills WHERE trip_id=?', tripId)) {
    const items = q.all('SELECT id,price FROM bill_items WHERE bill_id=?', b.id).map(it => {
      const rows = q.all('SELECT user_id,amount FROM item_shares WHERE item_id=?', it.id);
      return { price: it.price, shares: rows.map(r => r.user_id), fixed: Object.fromEntries(rows.filter(r => r.amount != null).map(r => [r.user_id, r.amount])) };
    });
    if (items.some(i => i.shares.includes(userId)) || involved(b, items)) return true;
  }
  return q.all('SELECT * FROM recurring WHERE trip_id=? AND active=1', tripId).some(r => involved(r, []));
}
// what deleting would touch: groups only they are in, shared groups with their money, shared groups without
function deletePlan(userId) {
  const plan = { solo: [], money: [], clean: [] };
  for (const t of q.all('SELECT t.id,t.name,t.created_by FROM trips t JOIN members m ON m.trip_id=t.id WHERE m.user_id=?', userId)) {
    const others = q.get('SELECT COUNT(*) c FROM members m JOIN users u ON u.id=m.user_id WHERE m.trip_id=? AND m.user_id<>? AND u.deleted_at IS NULL', t.id, userId).c;
    (!others ? plan.solo : hasMoneyIn(t.id, userId) ? plan.money : plan.clean).push(t);
  }
  return plan;
}
const planNames = p => ({ solo: p.solo.map(t => t.name), money: p.money.map(t => t.name), clean: p.clean.map(t => t.name) });

function deleteUser(userId) {
  const files = [], changed = [];
  const phone = q.get('SELECT phone FROM pins WHERE user_id=?', userId)?.phone;
  let anonymised = false;
  q.run('BEGIN IMMEDIATE');
  try {
    const plan = deletePlan(userId);
    for (const t of plan.solo) {
      files.push(...q.all('SELECT p.file FROM bill_photos p JOIN bills b ON b.id=p.bill_id WHERE b.trip_id=?', t.id).map(r => r.file));
      q.run('DELETE FROM trips WHERE id=?', t.id);
    }
    // shared groups need a new owner, or nobody could ever manage them
    for (const t of [...plan.money, ...plan.clean]) {
      if (t.created_by === userId) {
        const heir = q.get('SELECT m.user_id id FROM members m JOIN users u ON u.id=m.user_id WHERE m.trip_id=? AND m.user_id<>? AND u.deleted_at IS NULL ORDER BY m.joined_at, m.user_id LIMIT 1', t.id, userId);
        q.run('UPDATE trips SET created_by=? WHERE id=?', heir.id, t.id);
        q.run("UPDATE members SET role='owner' WHERE trip_id=? AND user_id=?", t.id, heir.id);
        q.run("UPDATE members SET role='member' WHERE trip_id=? AND user_id=?", t.id, userId);
      }
      changed.push(t.id);
    }
    for (const t of plan.clean) q.run('DELETE FROM members WHERE trip_id=? AND user_id=?', t.id, userId);
    // a monthly bill must not keep charging someone who is gone
    for (const t of plan.money) {
      const ids = q.all('SELECT user_id id FROM members WHERE trip_id=?', t.id).map(m => m.id);
      for (const r of q.all('SELECT * FROM recurring WHERE trip_id=? AND active=1', t.id)) {
        if (r.paid_by === userId || userId in splitMath.shareFor(r, [], ids)) q.run('UPDATE recurring SET active=0 WHERE id=?', r.id);
      }
    }
    anonymised = plan.money.length > 0 || !!q.get(`SELECT 1 FROM bills WHERE paid_by=? UNION SELECT 1 FROM item_shares WHERE user_id=?
      UNION SELECT 1 FROM payments WHERE from_user=? OR to_user=? UNION SELECT 1 FROM recurring WHERE paid_by=?`, userId, userId, userId, userId, userId);
    if (anonymised) {
      for (const table of ['sessions', 'pins', 'identities', 'push_subs']) q.run(`DELETE FROM ${table} WHERE user_id=?`, userId);
      q.run("UPDATE users SET name='Deleted user', nickname='Deleted user', phone=NULL, email=NULL, vipps_sub=NULL, color='#9AA0A6', is_admin=0, deleted_at=datetime('now') WHERE id=?", userId);
    } else {
      for (const [table, col] of [['trips', 'created_by'], ['bills', 'created_by'], ['payments', 'created_by'], ['plans', 'created_by'], ['shopping', 'created_by'], ['shopping', 'done_by'],
        ['bill_photos', 'created_by'], ['recurring', 'created_by'], ['activity', 'user_id'], ['scan_log', 'user_id']]) {
        q.run(`UPDATE ${table} SET ${col}=NULL WHERE ${col}=?`, userId);
      }
      q.run('DELETE FROM comments WHERE user_id=?', userId);
      q.run('DELETE FROM users WHERE id=?', userId);   // sessions, pins, identities, members, push_subs cascade
    }
    q.run('COMMIT');
  } catch (e) { q.run('ROLLBACK'); throw e; }
  removeFiles(files);
  for (const k of [`ph15:${phone}`, `phday:${phone}`, `cur:${userId}`]) tries.delete(k);
  for (const id of changed) broadcast(id, userId);
  return { anonymised };
}

// delete my own account: only when no shared money depends on it
app.get('/api/me/delete', auth, (req, res) => res.json(planNames(deletePlan(req.user.id))));
app.post('/api/me/delete', auth, async (req, res, next) => {
  try {
    const pins = q.get('SELECT hash FROM pins WHERE user_id=?', req.user.id);
    if (pins) {
      if (!allow('cur', req.user.id)) return res.status(429).json({ error: 'too_many' });
      if (!isPin(req.body.pin) || !(await checkPin(req.body.pin, pins.hash))) return res.status(400).json({ error: 'bad_current' });
    } else if (req.body.confirm !== 'DELETE') return res.status(400).json({ error: 'confirm_required' });
    const plan = deletePlan(req.user.id);
    if (plan.money.length) return res.status(400).json({ error: 'has_shared_bills', detail: plan.money.map(t => t.name).join(', ') });
    deleteUser(req.user.id);
    setCookie(res, 'ts_sid', '', 0);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- backoffice (/admin) ----------
const isAdmin = userId => !!q.get('SELECT 1 FROM users WHERE id=? AND is_admin=1', userId);
// The backoffice has its own password (ADMIN_PASSWORD in .env), separate from app accounts. Not set = closed.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_ON = ADMIN_PASSWORD.length >= 12;
const ADMIN_HOURS = 12;
// signed cookie '<expiry>.<hmac>'; the password is part of the key, so changing it logs every admin out
const adminSig = data => crypto.createHmac('sha256', `${SESSION_SECRET}\n${ADMIN_PASSWORD}`).update(`admin:${data}`).digest('base64url');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function setAdminCookie(res, value, maxAgeSec) {
  res.append('Set-Cookie', `ts_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${SECURE_COOKIE ? '; Secure' : ''}`);
}
function adminOnly(req, res, next) {
  if (!ADMIN_ON) return res.status(503).json({ error: 'admin_not_configured' });
  const [exp, sig] = (parseCookies(req).ts_admin || '').split('.');
  if (!sig || !(+exp > Date.now()) || !same(sig, adminSig(exp))) return res.status(401).json({ error: 'admin_login_required' });
  next();
}

app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_ON) return res.status(503).json({ error: 'admin_not_configured' });
  if (!allow('adm', clientIp(req)) || !allow('admall', '*')) return res.status(429).json({ error: 'too_many' });
  const given = typeof req.body.password === 'string' ? req.body.password : '';
  if (!same(adminSig(`pw:${given}`), adminSig(`pw:${ADMIN_PASSWORD}`))) return res.status(400).json({ error: 'bad_password' });
  tries.delete(`adm:${clientIp(req)}`); tries.delete('admall:*');
  const exp = String(Date.now() + ADMIN_HOURS * 36e5);
  setAdminCookie(res, `${exp}.${adminSig(exp)}`, ADMIN_HOURS * 3600);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => { setAdminCookie(res, '', 0); res.json({ ok: true }); });

function lockList() {
  const now = Date.now(), out = [];
  for (const [key, list] of tries) {
    const i = key.indexOf(':'), kind = key.slice(0, i), value = key.slice(i + 1);
    const [max, windowMs] = LIMITS[kind];
    const recent = list.filter(t => t > now - windowMs);
    if (!recent.length) continue;
    const blocked = recent.length >= max;
    out.push({ key, kind, value, count: recent.length, max, blocked, until: blocked ? recent[recent.length - max] + windowMs : null });
  }
  return out.sort((a, b) => b.blocked - a.blocked || b.count - a.count);
}
const fileSize = f => { try { return fs.statSync(f).size; } catch { return 0; } };

app.get('/api/admin/overview', adminOnly, async (req, res, next) => {
  try {
    const count = table => q.get(`SELECT COUNT(*) c FROM ${table}`).c;
    const photos = fs.existsSync(PHOTO_DIR) ? fs.readdirSync(PHOTO_DIR) : [];
    const dbFile = process.env.DB_PATH || path.join(__dirname, 'data', 'tripsplit.db');
    const users = q.all('SELECT id,name,nickname,phone,email,color,is_admin,created_at,deleted_at FROM users ORDER BY id').map(u => ({
      ...u,
      pinPhone: q.get('SELECT phone FROM pins WHERE user_id=?', u.id)?.phone || null,
      providers: linkedProviders(u.id).filter(p => p !== 'local'),
      sessions: q.get('SELECT COUNT(*) c FROM sessions WHERE user_id=? AND expires_at>?', u.id, Date.now()).c,
      lastLogin: (m => (m ? m - SESSION_DAYS * 864e5 : null))(q.get('SELECT MAX(expires_at) m FROM sessions WHERE user_id=?', u.id).m),
      trips: q.get('SELECT COUNT(*) c FROM members WHERE user_id=?', u.id).c,
    }));
    const trips = q.all('SELECT id,name,emoji,currency,kind,archived,created_at FROM trips ORDER BY id DESC').map(t => ({
      ...t,
      members: tripMembers(t.id).map(m => userName(m.id)),
      bills: q.all('SELECT title,total,paid_by,bill_at FROM bills WHERE trip_id=? ORDER BY bill_at DESC, id DESC', t.id)
        .map(b => ({ title: b.title, total: b.total, paidBy: userName(b.paid_by), at: b.bill_at })),
    }));
    const scans = q.all('SELECT id,user_id,engine,ms,bill_id,created_at FROM scan_log ORDER BY id DESC LIMIT 20')
      .map(s => ({ id: s.id, user: userName(s.user_id), engine: s.engine, ms: s.ms, saved: !!s.bill_id, at: s.created_at }));
    res.json({
      me: req.user?.id ?? null,
      counts: { users: users.length, trips: trips.length, bills: count('bills'), payments: count('payments'), scans: count('scan_log') },
      system: {
        ai: await ai.available(), engine: ai.PROVIDER, uptime: Math.round(process.uptime()),
        dbBytes: fileSize(dbFile) + fileSize(`${dbFile}-wal`),
        photos: photos.length, photoBytes: photos.reduce((n, f) => n + fileSize(path.join(PHOTO_DIR, f)), 0),
      },
      locks: lockList(), users, trips, scans,
    });
  } catch (e) { next(e); }
});

// admin may delete anyone; with shared bills the amounts stay and the personal data is wiped
const liveUser = id => q.get('SELECT id,name FROM users WHERE id=? AND deleted_at IS NULL', +id);
app.get('/api/admin/users/:id/delete', adminOnly, (req, res) => {
  const u = liveUser(req.params.id);
  if (!u) return res.status(404).json({ error: 'not_found' });
  res.json({ name: u.name, ...planNames(deletePlan(u.id)) });
});
app.post('/api/admin/users/:id/delete', adminOnly, (req, res) => {
  const u = liveUser(req.params.id);
  if (!u) return res.status(404).json({ error: 'not_found' });
  if (req.body.confirm !== u.name) return res.status(400).json({ error: 'confirm_required' });
  res.json({ ok: true, ...deleteUser(u.id) });
});

app.post('/api/admin/unlock', adminOnly, (req, res) => {
  if (req.body.all === true) tries.clear();
  else tries.delete(str(req.body.key, 100));
  res.json({ ok: true });
});

// log someone out everywhere (for yourself: every device except this one)
const dropSessions = (req, userId) => q.run('DELETE FROM sessions WHERE user_id=? AND token<>?', userId, parseCookies(req).ts_sid || '').changes;

app.post('/api/admin/users/:id/logout', adminOnly, (req, res) => {
  res.json({ ok: true, removed: Number(dropSessions(req, +req.params.id)) });
});

// forgot PIN: give them a temporary one (shown once). The row is replaced, never deleted,
// because a PIN-only user without it could not register again with the same number.
app.post('/api/admin/users/:id/reset-pin', adminOnly, async (req, res, next) => {
  try {
    const u = q.get('SELECT id,phone FROM users WHERE id=?', +req.params.id);
    if (!u) return res.status(404).json({ error: 'not_found' });
    const phone = q.get('SELECT phone FROM pins WHERE user_id=?', u.id)?.phone || normPhone(u.phone);
    if (!phone) return res.status(400).json({ error: 'no_phone' });
    if (q.get('SELECT 1 FROM pins WHERE phone=? AND user_id<>?', phone, u.id)) return res.status(409).json({ error: 'phone_in_use' });
    let pin;
    do { pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); } while (weakPin(pin));
    const hash = await hashPin(pin);
    q.run('INSERT INTO pins(user_id,phone,hash) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash', u.id, phone, hash);
    dropSessions(req, u.id);
    for (const k of [`ph15:${phone}`, `phday:${phone}`, `cur:${u.id}`]) tries.delete(k);
    res.json({ pin, phone });
  } catch (e) { next(e); }
});

app.get('/api/health', async (req, res) => res.json({ ok: true, login: enabledProviders(), ai: await ai.available(), engine: ai.PROVIDER }));


// ---------- static ----------
// no-cache = browsers and Cloudflare must re-check before using a stored copy, so updates show up right away
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  setHeaders: res => res.setHeader('Cache-Control', 'no-cache'),
}));
app.get('*', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, 'public', 'index.html')); });

// cleanup expired sessions daily
setInterval(() => q.run('DELETE FROM sessions WHERE expires_at<?', Date.now()), 864e5).unref();

push.init(BASE_URL);
app.listen(PORT, () => {
  console.log(`[tripsplit] listening on :${PORT}  base=${BASE_URL}`);
  for (const [k, p] of Object.entries(PROVIDERS)) console.log(`[tripsplit] ${p.label} login: ${p.enabled ? 'ON' : 'off'}  redirect_uri=${p.redirectUri}`);
  console.log(`[tripsplit] admin login: ${ADMIN_ON ? 'ON' : 'off (set ADMIN_PASSWORD, 12+ characters, in .env)'}`);
  console.log(`[tripsplit] AI scan: ${ai.PROVIDER}  dev-login: ${DEV_LOGIN ? 'ON (do not use in production!)' : 'off'}`);
});
