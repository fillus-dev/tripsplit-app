// The groups that friends share, in the browser: for Android, and for everyone who does not have the app.
'use strict';
const { t, store } = Core, app = document.getElementById('app');
let rooms = [], tab = 'bills', busy = false;

// ---- Building the page ----

/** h('button.main', { onclick }, 'Save'). Text is always text, never HTML, because it comes from other people. */
function h(what, props, ...inside) {
  if (props instanceof Node || Array.isArray(props) || typeof props !== 'object' || props === null) { inside.unshift(props); props = {}; }
  const [tag, ...classes] = what.split('.'), e = document.createElement(tag || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) if (k in e) e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v);
  e.append(...inside.flat(9).filter(x => x != null && x !== false));
  return e;
}
const ICONS = {
  back: 'M15 5l-7 7 7 7', more: 'M5 12h.01M12 12h.01M19 12h.01', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', check: 'M5 13l4 4L19 7', next: 'M9 5l7 7-7 7',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', settle: 'M4 8h15l-4-4M20 16H5l4 4', cart: 'M3 4h2l2.5 11h10L20 7H6M9 20h.01M17 20h.01', plan: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  bell: 'M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4', link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', people: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20a6 6 0 0112 0M16 5a3 3 0 010 6M18 14a6 6 0 013 6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 100-6 3 3 0 000 6z', trip: 'M3 13l18-9-6 17-3-7z', home: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', exit: 'M14 4H5v16h9M10 12h11M17 8l4 4-4 4', globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}
const avatar = (m, small) => h(`span.avatar.c${((m?.id || 1) - 1) % 8}${small ? '.small' : ''}`, { 'aria-hidden': 'true' }, [...(m ? shown(m) : '?')][0].toUpperCase());
const tile = (name, extra = '') => h(`span.tile${extra}`, icon(name));
const round = (name, label, onclick) => h('button.round', { 'aria-label': label, onclick }, icon(name));
const heading = (words, more) => h('h2', words, more && h('small', more));
const row = (lead, title, sub, end, onclick) => h(onclick ? 'button.row' : 'div.row', onclick ? { onclick } : {}, lead, h('span.grow', h('b', title), sub && h('small', sub)), end);
const field = (label, input) => h('label.field', h('span', label), input);
const empty = (name, words) => h('div.empty', icon(name), h('p', words));
const shown = m => m.nickname || m.name.split(' ')[0] || '?';
const money = (v, c) => Core.money(v, c, Core.locale());
const signed = (v, c) => (v > 0 ? '+' : '') + money(v, c);
const plain = v => v == null ? '' : v % 100 ? (v / 100).toFixed(2) : String(v / 100);
const longDay = d => new Intl.DateTimeFormat(Core.locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d}T12:00`));
const now = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const groupIcon = g => g.trip.kind === 'home' ? 'home' : g.trip.kind === 'trip' ? 'trip' : 'people';

let quiet;
function say(words) {
  const box = document.getElementById('toast');
  box.textContent = words; box.className = 'on';
  clearTimeout(quiet);
  quiet = setTimeout(() => { box.className = ''; }, Math.max(3000, words.length * 80));
}
function words(e) {
  switch (e.code) {
    case 'offline': return t('No connection. Try again when you are online.');
    case 'room_unknown': case 'room_gone': case 'wrong_pass': case 'wrong_key': return t('This group has been deleted, or its link has been changed. Ask a friend for the new link.');
    case 'too_large': return t('That is too large to share');
    case 'too_many_photos': return t('This group cannot hold more photos');
    case 'too_many': return t('Too many tries. Wait a minute.');
    case 'reader_changed': return t('The reader could not be loaded. Try again later.');
    case 'member_has_bills': return t('This person is part of a bill or a payment');
    default: return t('That did not work (%@)', e.code || e.message);
  }
}
/** One thing at a time, and a message when it goes wrong. */
async function run(what) {
  if (busy) return;
  busy = true; document.body.classList.add('busy');
  try { return await what(); } catch (e) { if (!e.code) console.error(e); say(words(e)); } finally { busy = false; document.body.classList.remove('busy'); }
}

/** A sheet from below. `build` gets a function that closes it. */
function sheet(title, build, onclose) {
  const d = h('dialog', { 'aria-label': title }), close = () => d.close();
  d.append(h('header', h('h1', title), round('close', t('Close'), close)), h('div.inside', build(close, d)));
  d.addEventListener('close', () => { d.remove(); onclose?.(); });
  d.addEventListener('click', e => { if (e.target === d) close(); });
  document.body.append(d);
  d.showModal();
}
const sure = (title, text, button, what) => sheet(title, close => [h('p.muted', text), h('button.danger', { onclick: () => { close(); what(); } }, button), h('button.soft', { onclick: close }, t('Cancel'))]);

// ---- Changing a group ----

/** Fetches the newest group, changes it, and puts it back. Starts again when somebody else was faster. */
async function change(room, edit) {
  const k = await Core.keys(room.secret);
  for (let i = 0; i < 6; i++) {
    Object.assign(room, await Core.fetchGroup(k, room.version));
    const group = structuredClone(room.group), result = edit(group);
    try { room.version = await Core.putGroup(k, room.version, group); } catch (e) { if (e.code === 'changed') continue; throw e; }
    room.group = group;
    await store.save(room);
    return result;
  }
  throw new Core.Trouble('changed');
}
async function refresh(room) {
  const fresh = await Core.fetchGroup(await Core.keys(room.secret), room.version);
  if (!fresh) return false;
  Object.assign(room, fresh);
  await store.save(room);
  return true;
}
/** Tells the others. The relay sees who gets it (as numbers) and what kind it is, but not the words. */
async function tell(room, kind, title, amounts) {
  const to = Object.keys(amounts).map(Number).filter(u => u !== room.me && amounts[u]);
  if (!to.length) return 0;
  const k = await Core.keys(room.secret), g = room.group;
  const body = await Core.sealJSON(k, 'note', { kind, group: g.trip.name.slice(0, 80), by: shown(g.members.find(m => m.id === room.me) || { name: '?' }).slice(0, 40), title: title.slice(0, 80), amounts, currency: g.trip.currency });
  return (await (await Core.call(k, 'POST', '/note', JSON.stringify({ kind: kind === 'edit' ? 'bill' : kind, to, body }))).json()).sent;
}

// ---- Notifications ----

const canNotify = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
async function device() {
  let id = await store.get('device');
  if (!id) { id = Core.hex(crypto.getRandomValues(new Uint8Array(16))); await store.set('device', id); }
  return id;
}
async function register(only) {
  if (!canNotify() || Notification.permission !== 'granted' || !await store.get('notify')) return;
  const worker = await navigator.serviceWorker.ready;
  let sub = await worker.pushManager.getSubscription();
  if (!sub) {
    const { vapid } = await (await fetch('/api/config')).json();
    sub = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Core.fromLink(vapid) });
  }
  const { endpoint, keys } = sub.toJSON(), id = await device();
  for (const r of only ? [only] : rooms) await Core.call(await Core.keys(r.secret), 'PUT', `/device/${id}`, JSON.stringify({ member: r.me, off: r.off || [], push: { type: 'web', endpoint, ...keys } }));
}
async function notifyOn() {
  if (await Notification.requestPermission() !== 'granted') { say(t('Notifications are blocked. Allow them for this page in the browser.')); return false; }
  await store.set('notify', true);
  await register();
  return true;
}
async function notifyOff() {
  await store.set('notify', false);
  const id = await device();
  for (const r of rooms) await Core.call(await Core.keys(r.secret), 'DELETE', `/device/${id}`).catch(() => {});
  await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
}
const KINDS = [['bill', 'New and changed bills'], ['payment', 'Somebody has paid you'], ['remind', 'Reminders to pay']];
function notifications(room) {
  sheet(t('Notifications'), () => {
    const box = h('div.stack');
    const draw = async () => {
      if (!canNotify()) { box.replaceChildren(h('p.note', isApple ? t('On an iPhone: tap Share, then “Add to Home Screen”, and open FillSplit from there.') : t('This browser cannot show notifications.'))); return; }
      const on = await store.get('notify') && Notification.permission === 'granted';
      const toggle = (label, value, set) => h('label.row', h('span.grow', h('b', label)), h('input.switch', { type: 'checkbox', checked: value, onchange: e => run(() => set(e.target.checked)).then(draw) }));
      box.replaceChildren(h('div.card', toggle(t('Notifications on this device'), on, yes => yes ? notifyOn() : notifyOff())),
        on && h('div.card', KINDS.map(([kind, label]) => toggle(t(label), !(room.off || []).includes(kind), async yes => {
          room.off = (room.off || []).filter(k => k !== kind).concat(yes ? [] : kind);
          await store.save(room); await register(room);
        }))) || '', h('p.tiny', t('The text is encrypted. Only the members of the group can read it.')));
    };
    draw();
    return box;
  }, show);
}

// ---- The pages ----

function bar(title, left, right) { return h('header.top', left, h('h1', title), right); }

function home() {
  const link = h('input', { type: 'text', placeholder: 'https://…/#/t/…', autocapitalize: 'off', spellcheck: false });
  const go = () => { const s = Core.secretIn(link.value); if (s) location.hash = `/t/${s}`; else say(t('That is not an invitation link')); };
  const choose = h('select', { 'aria-label': t('Language'), onchange: async e => { await store.set('language', e.target.value); await Core.speak(); show(); } }, Core.LANGUAGES.map(([c, n]) => h('option', { value: c, selected: c === Core.language() }, n)));
  return [bar('FillSplit', null, null),
    !rooms.length && h('div', h('p.big', t('Split the bill without the maths')), h('p.muted', t('Open the invitation link that a friend sent you.'))),
    rooms.length > 0 && [heading(t('Shared with friends')), h('div.card', rooms.map(r => {
      const net = Core.sums(r.group).net[r.me] || 0, c = r.group.trip.currency;
      return row(tile(groupIcon(r.group), '.brand'), r.group.trip.name, r.group.members.map(shown).join(', '), h(`span.amount${net > 0 ? '.get' : net < 0 ? '.owe' : ''}`, net ? signed(net, c) : icon('check')), () => { location.hash = `/g/${r.id}`; });
    }))],
    h('div.card.pad.stack', field(t('Invitation link'), link), h('button.soft', { onclick: go }, t('Join a group'))),
    h('div.foot', choose, h('a', { href: 'https://github.com/fillus-dev/tripsplit-app/blob/main/PRIVACY.md', rel: 'noreferrer' }, t('Privacy')), h('a', { href: 'https://github.com/fillus-dev/tripsplit-app', rel: 'noreferrer' }, t('Source code')), h('span', '© 2026 Fill us'))];
}

/** From an invitation: who are you? */
async function join(secret) {
  const k = await Core.keys(secret), known = rooms.find(r => r.id === k.room);
  const enter = room => { history.replaceState(null, '', `/#/g/${room.id}`); tab = 'bills'; show(); };
  if (known) return enter(known);
  const { group, version } = await Core.fetchGroup(k);
  const room = { id: k.room, secret, me: 0, version, group, off: [] };
  const be = pick => run(async () => {
    room.me = await change(room, pick);
    rooms.push(room);
    await store.save(room);
    await register(room).catch(() => {});
    enter(room);
    if (canNotify() && Notification.permission !== 'denied' && !await store.get('notify')) notifications(room);
  });
  const name = h('input', { type: 'text', maxLength: 40, autocomplete: 'given-name', placeholder: t('Your name') });
  const add = () => { const n = name.value.trim(); if (n) be(g => { const id = g.next++; g.members.push({ id, name: n, nickname: n }); (g.joined ||= []).push(id); return id; }); };
  app.replaceChildren(...[bar(group.trip.name, round('back', t('Back'), () => { location.hash = ''; }), null),
    h('p.big', t('Who are you?')), h('p.muted', t('Choose your name. Then you see the same bills as the others.')),
    h('div.card', group.members.map(m => { const taken = group.joined?.includes(m.id); return row(avatar(m), m.name, taken ? t('Already uses this group') : '', icon('next'), () => {
      const me = () => be(g => { if (!g.members.some(x => x.id === m.id)) throw new Core.Trouble('changed'); if (!g.joined?.includes(m.id)) (g.joined ||= []).push(m.id); return m.id; });
      if (taken) sure(t('Are you %@?', m.name), t('Somebody already uses this name. Continue if it is you on another device.'), t('Yes, that is me'), me); else me();
    }); })),
    h('div.card.pad.stack', field(t('Not in the list?'), name), h('button.main', { onclick: add }, t('Join')))]);
}

function group(room) {
  const g = room.group, s = Core.sums(g), me = room.me, c = g.trip.currency, name = u => { const m = g.members.find(x => x.id === +u); return m ? shown(m) : '?'; };
  const status = action => {
    const net = s.net[me] || 0;
    return h(`div.status${net > 0 ? '.get' : net < 0 ? '.owe' : ''}`, h('span', t('Your balance in this group')), h('strong', net ? signed(net, c) : t('All settled')),
      h('span', net > 0 ? t('Friends owe you') : net < 0 ? t('You owe friends') : t('Nobody owes anybody')), action && net !== 0 && h('button.pill', { onclick: () => { tab = 'settle'; show(); } }, t('See who pays whom'), icon('next')));
  };
  const pages = {
    bills() {
      const days = Object.groupBy([...g.bills].sort((a, b) => b.billAt.localeCompare(a.billAt) || b.id - a.id), b => b.billAt.slice(0, 10)), ids = g.members.map(m => m.id);
      return [status(true), heading(t('Bills'), g.bills.length > 0 && t('%@ in all', money(g.bills.reduce((n, b) => n + b.total, 0), c))),
        !g.bills.length && empty('bill', t('No bills yet')),
        Object.entries(days).map(([d, bills]) => [h('h3', longDay(d)), h('div.card', bills.map(b => {
          const mine = Core.sharesOf(b, ids)[me], who = payers(b, room);
          return row(tile('bill', `.k-${b.category || 'other'}`), b.title, mine ? t('%@ paid · your share %@', who, money(mine, c)) : t('%@ paid · you are not in it', who), h('span.amount', money(b.total, c)), () => bill(room, b));
        }))])];
    },
    settle() {
      return [h('p.big', t('Who pays whom')), !s.transfers.length && status(),
        s.transfers.map(x => h('div.card.pad.stack', h('div.line', avatar(g.members.find(m => m.id === x.from)), icon('next'), avatar(g.members.find(m => m.id === x.to)), h('b', x.from === me ? t('You pay %@', name(x.to)) : x.to === me ? t('%@ pays you', name(x.from)) : t('%@ pays %@', name(x.from), name(x.to)))),
          h(`strong.huge${x.to === me ? '.get' : x.from === me ? '.owe' : ''}`, money(x.amount, c)),
          h('div.pair', x.to === me && h('button.soft', { onclick: () => run(async () => say(await tell(room, 'remind', '', { [x.from]: x.amount }) ? t('Reminder sent') : t('%@ has not turned on notifications', name(x.from)))) }, icon('bell'), t('Remind')),
            h('button.main', { onclick: () => run(async () => {
              await change(room, G => { G.payments.push({ id: G.next++, fromUser: x.from, toUser: x.to, amount: x.amount, createdBy: me, createdAt: now() }); });
              show();
              if (x.to !== me) await tell(room, 'payment', '', { [x.to]: x.amount });
            }) }, icon('check'), t('Paid'))))),
        heading(t("Everyone's balance")), h('div.card', g.members.map(m => row(avatar(m), m.id === me ? t('You') : shown(m), t('Spent %@', money(s.spent[m.id] || 0, c)), h(`span.amount${s.net[m.id] > 0 ? '.get' : s.net[m.id] < 0 ? '.owe' : ''}`, s.net[m.id] ? signed(s.net[m.id], c) : '0')))),
        g.payments.length > 0 && [heading(t('Paid so far')), h('div.card', [...g.payments].reverse().map(p => row(avatar(g.members.find(m => m.id === p.fromUser)), t('%@ pays %@', name(p.fromUser), name(p.toUser)), p.createdAt && longDay(p.createdAt.slice(0, 10)),
          h('span.amount', money(p.amount, c), h('button.link', { onclick: () => run(async () => { await change(room, G => { G.payments = G.payments.filter(q => q.id !== p.id); }); show(); }) }, t('Undo'))))))]];
    },
    shopping() {
      return [h('p.big', t('What to buy')), !g.shopping.length && empty('cart', t('Nothing to buy')),
        g.shopping.length > 0 && h('div.card', [...g.shopping].sort((a, b) => a.done - b.done || a.id - b.id).map(i => h('div.row', h('input.tick', { type: 'checkbox', checked: i.done === 1, 'aria-label': `${t('Bought')}: ${i.name}`, onchange: () => run(async () => { await change(room, G => { const x = G.shopping.find(y => y.id === i.id); if (x) x.done = i.done ? 0 : 1; }); show(); }) }),
          h(`span.grow${i.done ? '.done' : ''}`, h('b', i.name), h('small', [i.qty, i.store].filter(Boolean).join(' · '))), i.price > 0 && h('span.amount', money(i.price, c)), round('trash', t('Delete'), () => run(async () => { await change(room, G => { G.shopping = G.shopping.filter(x => x.id !== i.id); }); show(); }))))),
        h('button.soft', { onclick: () => {
          const what = h('input', { type: 'text', maxLength: 80 }), qty = h('input', { type: 'text', maxLength: 20 }), shop = h('input', { type: 'text', maxLength: 60 });
          sheet(t('Something to buy'), close => [field(t('What to buy'), what), h('div.pair', field(t('How many'), qty), field(t('Shop'), shop)), h('button.main', { onclick: () => what.value.trim() && run(async () => {
            await change(room, G => { G.shopping.push({ id: G.next++, name: what.value.trim(), qty: qty.value.trim() || undefined, store: shop.value.trim() || undefined, done: 0, createdBy: me }); }); close(); show();
          }) }, t('Save'))]);
        } }, icon('plus'), t('Add something to buy'))];
    },
    plan() {
      const days = Object.groupBy([...g.plans].sort((a, b) => (a.day + (a.time || '99')).localeCompare(b.day + (b.time || '99'))), p => p.day);
      return [h('p.big', t('The plan')), !g.plans.length && empty('plan', t('No plans yet')),
        Object.entries(days).map(([d, plans]) => [h('h3', longDay(d)), h('div.card', plans.map(p => h('div.row', h('span.time', p.time || ''), h('span.grow', h('b', p.title), p.note && h('small', p.note)), p.estCost > 0 && h('span.amount', money(p.estCost, c)), round('trash', t('Delete'), () => run(async () => { await change(room, G => { G.plans = G.plans.filter(x => x.id !== p.id); }); show(); })))))]),
        h('button.soft', { onclick: () => {
          const what = h('input', { type: 'text', maxLength: 100 }), when = h('input', { type: 'datetime-local', value: now() }), note = h('input', { type: 'text', maxLength: 300 });
          sheet(t('New plan'), close => [field(t('What'), what), field(t('When'), when), field(t('Note'), note), h('button.main', { onclick: () => what.value.trim() && when.value && run(async () => {
            await change(room, G => { G.plans.push({ id: G.next++, day: when.value.slice(0, 10), time: when.value.slice(11, 16), title: what.value.trim(), note: note.value.trim() || undefined, createdBy: me }); }); close(); show();
          }) }, t('Save'))]);
        } }, icon('plus'), t('Add to the plan'))];
    },
  };
  const item = (id, name, label) => h(`button${tab === id ? '.on' : ''}`, { 'aria-current': tab === id ? 'page' : null, onclick: () => { tab = id; show(); scrollTo(0, 0); } }, icon(name), label);
  return [bar(g.trip.name, round('back', t('Back'), () => { location.hash = ''; }), round('more', t('More'), () => more(room))), pages[tab](),
    h('nav', item('bills', 'bill', t('Bills')), item('settle', 'settle', t('Settle')), h('button.add', { onclick: () => edit(room) }, h('span', icon('plus')), t('Add bill')), item('shopping', 'cart', t('Shopping')), item('plan', 'plan', t('Plan')))];
}
const payers = (b, room) => { const ids = Object.keys(b.payers).length > 1 ? Object.keys(b.payers) : [b.paidBy]; return ids.map(u => +u === room.me ? t('You') : shown(room.group.members.find(m => m.id === +u) || { name: '?' })).join(' + '); };

function bill(room, b) {
  const g = room.group, c = g.trip.currency, shares = Core.sharesOf(b, g.members.map(m => m.id)), photos = h('div.photos'), made = [];
  for (const id of b.photos) (async () => {
    try {
      const url = URL.createObjectURL(new Blob([await Core.getPhoto(await Core.keys(room.secret), id)], { type: 'image/jpeg' }));
      made.push(url);
      photos.append(h('a', { href: url, target: '_blank' }, h('img', { src: url, alt: t('Photo of the receipt') })));
    } catch (e) { photos.append(h('p.tiny', words(e))); }
  })();
  sheet(b.title, close => [
    h('div.card.pad', h('small', `${longDay(b.billAt.slice(0, 10))} · ${b.billAt.slice(11, 16)}`), h('strong.huge', money(b.total, c)), b.origCurrency && b.origTotal && h('small', money(b.origTotal, b.origCurrency)), h('p.muted', t('%@ paid', payers(b, room))),
      b.items.length > 1 && b.items.map(i => h('div.receipt', h('span', i.name), h('span', money(i.price, c)))), b.note && h('p.muted', b.note)),
    heading(t('Each pays')), h('div.card', g.members.filter(m => shares[m.id]).map(m => row(avatar(m, true), m.id === room.me ? t('You') : shown(m), '', h('span.amount', money(shares[m.id], c))))), photos,
    h('div.pair', h('button.danger', { onclick: () => sure(t('Delete the bill?'), t("Everyone's balance changes. The photos are deleted too."), t('Delete bill'), () => run(async () => {
      await change(room, G => { G.bills = G.bills.filter(x => x.id !== b.id); });
      const k = await Core.keys(room.secret);
      for (const p of b.photos) await Core.call(k, 'DELETE', `/photo/${p}`).catch(() => {});
      close(); show();
    })) }, icon('trash'), t('Delete')), h('button.main', { onclick: () => { close(); edit(room, b); } }, t('Edit')))], () => made.forEach(URL.revokeObjectURL));
}

/** Small enough to send, large enough to read. Drawing it again also removes the place where it was taken. */
async function shrink(file) {
  const image = await createImageBitmap(file), s = Math.min(1, 1500 / Math.max(image.width, image.height)), c = h('canvas', { width: Math.round(image.width * s), height: Math.round(image.height * s) });
  c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
  return new Uint8Array(await (await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.65))).arrayBuffer());
}

const CATEGORIES = [['food', 'Food'], ['drink', 'Drinks'], ['shop', 'Shopping'], ['transport', 'Transport'], ['stay', 'Stay'], ['fun', 'Fun'], ['home', 'Home'], ['other', 'Other']];
const MODES = [['equal', 'Equally'], ['items', 'By item'], ['shares', 'By shares'], ['percent', 'By percent'], ['exact', 'Exact amounts']];
function edit(room, old) {
  const g = room.group, c = g.trip.currency, ids = g.members.map(m => m.id);
  const own = old && old.items.length === 1 && old.items[0].name === old.title && !old.items[0].fixed;   // a bill without items has one with its own name
  const d = old ? structuredClone(old) : { title: '', category: 'food', paidBy: room.me, billAt: now(), total: 0, splitMode: 'equal', split: ids, items: [], payers: {}, photos: [] };
  d.splitMode ||= 'items';
  if (own) { if (d.splitMode === 'items') { d.splitMode = 'equal'; d.split = d.items[0].shares.length ? d.items[0].shares : ids; } d.items = []; }
  let people = d.splitMode === 'equal' ? (Array.isArray(d.split) && d.split.length ? [...d.split] : [...ids]) : [...ids];
  let numbers = ['shares', 'percent', 'exact'].includes(d.splitMode) ? { ...d.split } : {}, several = Object.keys(d.payers).length > 1, photo = null, seen = null;   // seen: the photo that was read, and the total printed on it
  const title = h('input', { type: 'text', value: d.title, maxLength: 80, placeholder: t('Taxi, dinner …') }), total = h('input.huge', { type: 'text', inputMode: 'decimal', value: d.total ? plain(d.total) : '', placeholder: '0', oninput: () => draw() });
  const when = h('input', { type: 'datetime-local', value: d.billAt.slice(0, 16) }), note = h('input', { type: 'text', value: d.note || '', maxLength: 500 }), kind = h('select', CATEGORIES.map(([k, w]) => h('option', { value: k, selected: k === (d.category || 'other') }, t(w))));
  const who = h('div.chips'), how = h('div.chips'), split = h('div.stack'), result = h('div.result', { 'aria-live': 'polite' }), save = h('button.main', { onclick: () => run(done) }, t('Save bill'));
  const chip = (m, on, onclick) => h(`button.chip${on ? '.on' : ''}`, { 'aria-pressed': String(on), onclick }, avatar(m, true), m.id === room.me ? t('Me') : shown(m));
  const flip = (list, id) => { const i = list.indexOf(id); if (i < 0) list.push(id); else list.splice(i, 1); };
  const itemSum = () => d.items.reduce((n, i) => n + i.price, 0);
  /** The printed total, as long as the items do not add up to it and nobody has decided which one is right. */
  const mismatch = () => (seen?.printed && d.splitMode === 'items' && d.items.length && itemSum() !== seen.printed ? seen.printed : null);

  /** The bill as it would be saved, or the reason why not. */
  function made() {
    if (mismatch()) return { why: t('Correct the items, or choose which amount is right, first.') };
    const sum = total.value.trim() ? Core.amount(total.value) : d.splitMode === 'items' ? itemSum() : null;
    if (!sum || sum <= 0) return { why: t('Enter an amount first') };
    const b = { ...d, title: title.value.trim() || t(CATEGORIES.find(k => k[0] === kind.value)[1]), category: kind.value, billAt: when.value || d.billAt, note: note.value.trim() || undefined, total: sum };
    if (d.splitMode === 'equal') { if (!people.length) return { why: t('Choose who shares the bill') }; b.split = people; }
    else if (d.splitMode === 'items') {
      if (!d.items.length) return { why: t('Add an item first') };
      delete b.split;
      const lonely = d.items.find(i => !i.shares.length);
      if (lonely) return { why: t('Nobody shares “%@”', lonely.name) };
    } else {
      const used = Object.fromEntries(Object.entries(numbers).filter(([, v]) => v > 0)), n = Object.values(used).reduce((x, y) => x + y, 0);
      if (!n) return { why: t('Choose who shares the bill') };
      if (d.splitMode === 'percent' && Math.abs(n - 100) > 0.01) return { why: t('The percentages add up to %@, not 100', n.toLocaleString(Core.locale())) };
      if (d.splitMode === 'exact' && Math.round(n) !== sum) return { why: t(n < sum ? '%@ is missing' : '%@ too much', money(Math.abs(sum - Math.round(n)), c)) };
      b.split = used;
    }
    b.payers = several ? Core.scale(d.payers, sum) : { [d.paidBy]: sum };
    b.shares = {};   // counted again by everyone who opens the group
    if (old && sum !== old.total) { delete b.origCurrency; delete b.origTotal; }
    return { bill: b };
  }
  function draw() {
    const m = made();
    who.replaceChildren(...g.members.map(x => chip(x, several ? !!d.payers[x.id] : d.paidBy === x.id, () => { several = false; d.paidBy = x.id; draw(); })));
    how.replaceChildren(...MODES.map(([k, w]) => h(`button.chip.word${d.splitMode === k ? '.on' : ''}`, { 'aria-pressed': String(d.splitMode === k), onclick: () => { if (d.splitMode !== k) numbers = {}; d.splitMode = k; parts(); draw(); } }, t(w))));
    result.replaceChildren(...(m.why ? [h('span', m.why)] : Object.entries(Core.sharesOf(m.bill, ids)).filter(([, v]) => v).map(([u, v]) => h('span', `${+u === room.me ? t('Me') : shown(g.members.find(x => x.id === +u))} `, h('b', money(v, c))))));
    save.disabled = !!m.why;
    const printed = mismatch(), choose = v => { seen.printed = null; total.value = plain(v); draw(); };
    state.replaceChildren(...(printed ? [h('div.warn', h('b', t('The receipt says %@, but the items add up to %@. Which one is right?', money(printed, c), money(itemSum(), c))), h('div.pair', h('button.main', { onclick: () => choose(printed) }, money(printed, c)), h('button.soft', { onclick: () => choose(itemSum()) }, money(itemSum(), c))))]
      : seen?.printed && d.splitMode === 'items' && d.items.length ? [h('p.fine', icon('check'), t('Adds up'))] : []));
  }
  /** Only drawn when the way to split changes, so that a field is not replaced while somebody types in it. */
  function parts() {
    if (d.splitMode === 'equal') split.replaceChildren(h('div.chips', g.members.map(m => chip(m, people.includes(m.id), () => { flip(people, m.id); parts(); draw(); }))));
    else if (d.splitMode === 'items') split.replaceChildren(...d.items.map((it, i) => h(`div.item${it.unsure ? '.look' : ''}`, seen && it.spot && strip(it.spot), it.unsure && h('small', t('Check this one')), h('div.line', h('input.grow', { type: 'text', value: it.name, maxLength: 80, 'aria-label': t('Item'), oninput: e => { it.name = e.target.value; } }),
      h('input.price', { type: 'text', inputMode: 'text', value: it.price ? plain(it.price) : '', placeholder: '0', 'aria-label': t('Price'), oninput: e => { it.price = Core.amount(e.target.value) || 0; delete it.fixed; draw(); } }), round('trash', t('Delete'), () => { d.items.splice(i, 1); parts(); draw(); })),
      h('div.faces', g.members.map(m => { const on = it.shares.includes(m.id); return h(`button.face${on ? '.on' : ''}`, { 'aria-label': shown(m), 'aria-pressed': String(on), onclick: () => { flip(it.shares, m.id); delete it.fixed; parts(); draw(); } }, avatar(m, true)); })))),
      h('button.link', { onclick: () => { d.items.push({ id: 0, name: '', price: 0, shares: [...ids] }); parts(); draw(); } }, icon('plus'), t('Add item')));
    else split.replaceChildren(h('div.card', g.members.map(m => h('label.row', avatar(m, true), h('span.grow', h('b', m.id === room.me ? t('Me') : shown(m))), h('input.price', { type: 'text', inputMode: 'decimal', placeholder: '0', value: numbers[m.id] ? (d.splitMode === 'exact' ? plain(numbers[m.id]) : numbers[m.id]) : '',
      oninput: e => { const v = Core.amount(e.target.value); numbers[m.id] = v == null ? 0 : d.splitMode === 'exact' ? v : v / 100; draw(); } })))));
  }
  /** The line as it is on the photo, above what was read there. */
  function strip(s) {
    const pad = s.height * 0.25, y = Math.max(0, s.y - pad), high = Math.min(1 - y, s.height + 2 * pad), x = Math.max(0, s.x - 0.02), wide = Math.min(1 - x, s.width + 0.04), e = h('div.strip', { role: 'img', 'aria-label': t('Photo of the receipt') });
    const place = (at, size) => `${size < 1 ? at / (1 - size) * 100 : 0}%`;
    Object.assign(e.style, { backgroundImage: `url(${seen.url})`, aspectRatio: `${wide * seen.width} / ${high * seen.height}`, backgroundSize: `${100 / wide}% ${100 / high}%`, backgroundPosition: `${place(x, wide)} ${place(y, high)}` });
    return e;
  }
  /** Counted at the relay for this person in this group, and in this browser. The higher number counts. */
  const allowance = async () => Math.min(Scan.left(await store.get('scans')), Math.max(0, Scan.FREE - (await (await Core.call(await Core.keys(room.secret), 'GET', `/scan/${room.me}`)).json()).n));
  async function scan(file) {
    const label = reading.querySelector('span'), before = label.textContent;
    reading.disabled = true; label.textContent = t('Reading the receipt…');
    try {
      if (!await allowance()) return;
      photo = shrink(file); await photo;
      camera.lastChild.textContent = t('Photo added');
      const r = await Scan.read(file, c);
      if (!r) return say(t('No amounts could be read. The photo is kept with the bill, and this did not use a reading.'));
      if (!r.check) {
        await Core.call(await Core.keys(room.secret), 'POST', `/scan/${room.me}`);
        await store.set('scans', Scan.use(await store.get('scans')));
      }
      if (r.store) title.value = r.store;
      if (r.category) kind.value = r.category;
      if (r.date) when.value = `${r.date}T${r.time || '12:00'}`;
      if (r.currency && r.currency !== c) return say(t('This receipt is in %@. Type the amount in %@.', r.currency, c));
      if (seen) URL.revokeObjectURL(seen.url);
      const image = await createImageBitmap(file);
      seen = { url: URL.createObjectURL(file), width: image.width, height: image.height, printed: r.items.length ? r.total : null };
      image.close();
      if (r.total) total.value = plain(r.total);
      if (r.items.length) { d.items = r.items.map(i => ({ id: 0, shares: [...ids], ...i })); d.splitMode = 'items'; }
      parts(); draw();
    } catch (e) {
      if (!e.code) console.error(e);
      say(e.code ? words(e) : t('This receipt could not be read here. The photo can still be added.'));
    } finally { reading.disabled = false; label.textContent = before; free(); }
  }
  async function free() { const n = await allowance().catch(async () => Scan.left(await store.get('scans'))); note1.textContent = n ? t('Free readings left this month: %@. A reading that does not add up is not counted.', n) : t('The free readings of this month are used up. You can still type the bill.'); reading.hidden = !n; }
  /** The first time, the reader has to be fetched. */
  async function start() {
    if (!(await Scan.missing(c)).length) return find.click();
    sheet(t('Read receipts on this device'), (close, dialog) => {
      const go = h('button.main', { onclick: async () => {
        go.disabled = true;
        try { await Scan.download(c, x => { go.textContent = `${Math.floor(x * 100)} %`; }); close(); say(t('Ready. Choose the photo.')); }
        catch (e) { go.disabled = false; go.textContent = t('Try again'); say(words(e)); }
      } }, t('Download'));
      return [h('p.muted', t('The reader is downloaded once, about %@ MB, and then kept in this browser. After that the photo is read here and is not sent anywhere for reading.', Scan.size(c))), go];
    });
  }
  async function done() {
    const { bill: b } = made(), k = await Core.keys(room.secret);
    let added;
    if (photo) { added = crypto.getRandomValues(new Uint32Array(1))[0] + 2 ** 33; await Core.putPhoto(k, added, await photo); b.photos = [...b.photos, added]; }
    try {
      await change(room, G => {
        b.id ||= G.next++;
        const items = b.items.length ? b.items : [{ name: b.title, price: b.total, shares: [] }];
        const full = { ...b, createdBy: b.createdBy || room.me, items: items.map(({ spot, unsure, ...i }) => ({ ...i, id: G.next++, name: i.name.trim() || t('Item') })) };
        const at = G.bills.findIndex(x => x.id === b.id);
        if (at < 0) G.bills.push(full); else G.bills[at] = full;
      });
    } catch (e) { if (added) await Core.call(k, 'DELETE', `/photo/${added}`).catch(() => {}); throw e; }
    sheetClose(); tab = 'bills'; show();
    await tell(room, old ? 'edit' : 'bill', b.title, Core.sharesOf(b, ids));
  }
  let sheetClose;
  const state = h('div', { 'aria-live': 'polite' }), note1 = h('p.tiny'), find = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) scan(f); } });
  const reading = h('button.soft', { onclick: start }, icon('camera'), h('span', t('Read a receipt'))), scanner = !old && Scan.canRead() && [reading, find, note1];
  const camera = h('button.soft', { onclick: () => pick.click() }, icon('camera'), h('span', t('Add a photo of the receipt')));
  const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async e => {
    const f = e.target.files[0];
    if (!f) return;
    photo = shrink(f);   // saving waits for it
    try { await photo; camera.lastChild.textContent = t('Photo added'); } catch { photo = null; say(t('This picture could not be opened')); }
  } });
  sheet(old ? t('Edit bill') : t('Add bill'), close => {
    sheetClose = close;
    return [scanner, field(t('Amount in %@', c), total), field(t('What was it?'), title), h('div.pair', field(t('Kind'), kind), field(t('When'), when)), heading(t('Who paid?')), who, heading(t('How do you split it?')), how, state, split, field(t('Note'), note), camera, pick, h('div.end', result, save)];
  }, () => { Scan.stop(); if (seen) URL.revokeObjectURL(seen.url); });
  parts(); draw(); if (scanner) free();
}

function more(room) {
  const g = room.group, link = `${location.origin}/#/t/${room.secret}`;
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: g.trip.name, text: t('Join “%@” on FillSplit', g.trip.name), url: link }); } catch { /* closed again */ } } else { await navigator.clipboard.writeText(link); say(t('Link copied')); }
  };
  sheet(g.trip.name, close => [
    h('div.card', row(tile('link'), t('Invite friends'), t('Everyone with the link can see and change this group'), icon('next'), share),
      row(tile('people'), t('People'), g.members.map(shown).join(', '), icon('next'), () => { close(); people(room); }),
      row(tile('bell'), t('Notifications'), '', icon('next'), () => { close(); notifications(room); }),
      row(tile('link'), t('Change the link'), t('If the link has reached the wrong person'), icon('next'), () => sure(t('Change the link?'), t('The old link stops working for everyone. Send the new one to those who should stay.'), t('Change the link'), () => run(async () => { await relink(room); close(); show(); say(t('The link has been changed. Send it to your friends.')); })))),
    h('button.soft', { onclick: () => sure(t('Leave on this device?'), t('The group stays for the others. You can come back with the link.'), t('Leave'), () => run(async () => {
      const k = await Core.keys(room.secret);
      await Core.call(k, 'DELETE', `/device/${await device()}`).catch(e => { if (e.code === 'offline') throw e; });
      await drop(room); close(); location.hash = '';
    })) }, icon('exit'), t('Leave on this device')),
    h('button.danger', { onclick: () => sure(t('Delete the group?'), t('It is deleted for everyone, with all bills and photos.'), t('Delete for everyone'), () => run(async () => { await Core.call(await Core.keys(room.secret), 'DELETE'); await drop(room); close(); location.hash = ''; })) }, icon('trash'), t('Delete for everyone'))]);
}
async function drop(room) { await store.forget(room.id); rooms = rooms.filter(r => r !== room); }
/** A new link means a new key: everything is encrypted again, and the old place is emptied. */
async function relink(room) {
  await refresh(room);
  const was = await Core.keys(room.secret), secret = Core.newSecret(), k = await Core.keys(secret), g = structuredClone(room.group);
  g.joined = [room.me];
  const version = await Core.putGroup(k, 0, g);
  try {
    for (const p of g.bills.flatMap(b => b.photos)) await Core.getPhoto(was, p).then(x => Core.putPhoto(k, p, x)).catch(e => { if (e.code !== 'photo_unknown') throw e; });
    await Core.call(was, 'DELETE');
  } catch (e) { await Core.call(k, 'DELETE').catch(() => {}); throw e; }
  const fresh = { ...room, id: k.room, secret, version, group: g };
  await store.save(fresh); await drop(room);
  rooms.push(fresh);
  await register(fresh).catch(() => {});
  history.replaceState(null, '', `/#/g/${fresh.id}`);
}
function people(room) {
  sheet(t('People'), () => {
    const list = h('div.card'), name = h('input', { type: 'text', maxLength: 40, placeholder: t('Name') });
    const draw = () => list.replaceChildren(...room.group.members.map(m => row(avatar(m), m.name, m.id === room.me ? t("That's you") : '', m.id !== room.me && round('close', t('Remove %@', shown(m)), () => run(async () => {
      await change(room, G => {
        const id = m.id, named = b => b.payers[id] != null || b.items.some(i => i.shares.includes(id)) || (Array.isArray(b.split) ? b.split.includes(id) : b.split?.[id] != null);
        if (G.bills.some(named) || G.payments.some(p => p.fromUser === id || p.toUser === id)) throw new Core.Trouble('member_has_bills');
        G.members = G.members.filter(x => x.id !== id); G.joined = G.joined?.filter(x => x !== id);
      });
      draw();
    })))));
    draw();
    return [list, field(t('Add person'), name), h('button.soft', { onclick: () => { const n = name.value.trim(); if (n) run(async () => { await change(room, G => { G.members.push({ id: G.next++, name: n, nickname: n }); }); name.value = ''; draw(); }); } }, t('Add'))];
  }, show);
}

// ---- Where we are ----

const current = () => rooms.find(r => location.hash === `#/g/${r.id}`);
function show() {
  document.documentElement.lang = Core.locale();
  const room = current();
  document.title = room ? `${room.group.trip.name} · FillSplit` : 'FillSplit';
  app.className = room ? 'group' : '';
  app.replaceChildren(...[room ? group(room) : home()].flat(9).filter(Boolean));
}
async function go() {
  document.querySelectorAll('dialog').forEach(d => d.close());
  const secret = Core.secretIn(location.hash);
  if (!secret) { show(); return update(); }
  app.className = '';
  app.replaceChildren(h('p.empty', t('Opening the group…')));
  try { await join(secret); } catch (e) { app.replaceChildren(...[bar('FillSplit', round('back', t('Back'), () => { location.hash = ''; }), null), h('p.note', words(e)), h('button.soft', { onclick: go }, t('Try again'))]); }
}
/** Looks for news, while the page can be seen. */
async function update() {
  if (document.hidden || busy) return;
  const room = current();
  try {
    const news = await Promise.all((room ? [room] : rooms).map(refresh));
    if (news.some(Boolean) && !document.querySelector('dialog') && !Core.secretIn(location.hash)) show();
  } catch (e) { if (room && e.code !== 'offline') say(words(e)); }
}

(async () => {
  await Core.speak();
  rooms = await store.rooms();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(console.warn);
    navigator.serviceWorker.addEventListener('message', e => { if (e.data?.go) location.assign(e.data.go); else update(); });
  }
  addEventListener('hashchange', () => { tab = 'bills'; go(); });
  document.addEventListener('visibilitychange', update);
  setInterval(update, 30000);
  await go();
  register().catch(console.warn);
})();
