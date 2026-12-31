import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createDecipheriv, createECDH, hkdfSync, createPublicKey, verify, generateKeyPairSync, randomBytes } from 'node:crypto';
import worker from '../worker.js';
import { encrypt, goodAddress, newVapid, send } from '../push.js';
import { env as makeEnv } from '../dev.mjs';
import '../public/core.js';
import receipt from '../public/receipt.js';
import '../public/scan.js';

globalThis.Receipt = receipt;
const { Core } = globalThis, E = makeEnv();
let waiting = [];
const ctx = { waitUntil: p => waiting.push(p) };
const real = globalThis.fetch;
const relay = (path, o = {}, env = E) => worker.fetch(new Request(`https://relay.test${path}`, o), env, ctx);
globalThis.fetch = (u, o) => typeof u === 'string' && u.startsWith('/') ? relay(u, o) : real(u, o);
const code = c => e => e.code === c;
const group = () => ({ trip: { id: 1, name: 'Bergen', currency: 'NOK' }, members: [{ id: 1, name: 'Kim' }, { id: 2, name: 'Bo' }], bills: [], payments: [], plans: [], shopping: [], next: 3 });

test('a group goes from one phone to another, and the relay cannot read it', async () => {
  const secret = Core.newSecret(), k = await Core.keys(secret);
  assert.equal(Core.secretIn(`https://split.example/#/t/${secret}`), secret);
  assert.equal(await Core.putGroup(k, 0, group()), 1);
  const other = await Core.keys(secret), got = await Core.fetchGroup(other);
  assert.deepEqual(got, { version: 1, group: group() });
  assert.equal(await Core.fetchGroup(other, 1), null);
  assert.equal(await Core.putGroup(other, 1, { ...got.group, next: 4 }), 2);
  await assert.rejects(Core.putGroup(k, 1, group()), code('changed'));
  await assert.rejects(Core.putGroup(k, 0, group()), code('changed'));
  const row = await E.DB.prepare('SELECT * FROM rooms WHERE id=?').bind(k.room).first();
  assert.ok(!JSON.stringify(row).includes('Bergen') && !JSON.stringify(row).includes(k.pass) && !JSON.stringify(row).includes(secret));

  const photo = crypto.getRandomValues(new Uint8Array(50000));
  await Core.putPhoto(k, 77, photo);
  assert.deepEqual(await Core.getPhoto(other, 77), photo);
  await assert.rejects(Core.putPhoto(k, 77, photo), code('changed'));
  await assert.rejects(Core.getPhoto(k, 78), code('photo_unknown'));

  await assert.rejects(Core.fetchGroup({ ...k, pass: '0'.repeat(64) }), code('wrong_pass'));
  assert.equal((await relay(`/api/room/${k.room}`)).status, 401);
  await assert.rejects(Core.fetchGroup(await Core.keys(Core.newSecret())), code('room_unknown'));
  await Core.call(k, 'DELETE');
  await assert.rejects(Core.fetchGroup(k), code('room_gone'));
  await assert.rejects(Core.putGroup(k, 0, group()), code('room_gone'));
  assert.equal(await E.DB.prepare('SELECT COUNT(*) AS n FROM photos').first('n'), 0);
});
test('one thing cannot be passed off as another', async () => {
  const k = await Core.keys(Core.newSecret()), s = await Core.sealJSON(k, 'group', { a: 1 });
  assert.deepEqual(await Core.openJSON(k, 'group', s), { a: 1 });
  await assert.rejects(Core.open(k, 'note', s), code('wrong_key'));
  await assert.rejects(Core.open(await Core.keys(Core.newSecret()), 'group', s), code('wrong_key'));
});
test('refuses what is too large or not encrypted', async () => {
  const k = await Core.keys(Core.newSecret()), put = body => relay(`/api/room/${k.room}?v=0`, { method: 'PUT', body, headers: { Authorization: `Bearer ${k.pass}` } });
  assert.equal((await put('A'.repeat(1_400_004))).status, 413);
  assert.equal((await put('{"name":"Bergen, with everything in plain text"}')).status, 400);
  assert.equal((await relay(`/api/room/${k.room}`, { method: 'PUT', body: 'A'.repeat(40), headers: { Authorization: `Bearer ${k.pass}` } }, { ...E, NEW: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal((await relay('/api/room/../../etc')).status, 404);
});
test('only the services of the browsers and Apple get notifications', () => {
  const good = { type: 'web', endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  assert.ok(goodAddress(good));
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://a@fcm.googleapis.com/x', 'https://127.0.0.1/', 'https://fcm.googleapis.com:8443/x']) assert.equal(goodAddress({ ...good, endpoint }), null, endpoint);
  assert.ok(goodAddress({ type: 'apns', token: 'ab'.repeat(32) }));
  assert.equal(goodAddress({ type: 'apns', token: '../../x' }), null);
});
/** As the browser does it, with Node's own crypto. */
function decrypt(body, browser, auth) {
  const salt = body.subarray(0, 16), theirs = body.subarray(21, 86), sealed = body.subarray(86);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), browser.getPublicKey(), theirs]);
  const secret = Buffer.from(hkdfSync('sha256', browser.computeSecret(theirs), auth, info, 32));
  const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12)));
  d.setAuthTag(sealed.subarray(-16));
  const text = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  assert.equal(text.at(-1), 2);
  return text.subarray(0, -1).toString();
}
test('a notification reaches the right people and can only be opened there', async () => {
  const browser = createECDH('prime256v1'), auth = randomBytes(16), sent = [];
  browser.generateKeys();
  const p256dh = browser.getPublicKey('base64url');
  assert.equal(decrypt(Buffer.from(await encrypt('hei', p256dh, auth.toString('base64url'))), browser, auth), 'hei');

  const k = await Core.keys(Core.newSecret());
  await Core.putGroup(k, 0, group());
  const device = (id, member, off, name) => Core.call(k, 'PUT', `/device/${id.repeat(32)}`, JSON.stringify({ member, off, push: { type: 'web', endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh, auth: auth.toString('base64url') } }));
  await device('a', 1, [], 'kim'); await device('b', 2, [], 'bo'); await device('c', 2, ['bill'], 'quiet'); await device('d', 2, [], 'gone');
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (!u.startsWith('https://fcm')) return inner(u, o); sent.push([u, o]); return new Response(null, { status: u.endsWith('gone') ? 410 : 201 }); };
  const note = { kind: 'bill', group: 'Bergen', by: 'Kim', title: 'Taxi', amounts: { 2: 15000 }, currency: 'NOK' };
  const answer = await (await Core.call(k, 'POST', '/note', JSON.stringify({ kind: 'bill', to: [2], body: await Core.sealJSON(k, 'note', note) }))).json();
  await Promise.all(waiting); waiting = [];
  globalThis.fetch = inner;
  assert.equal(answer.sent, 2);
  assert.deepEqual(sent.map(s => s[0].split('/').pop()).sort(), ['bo', 'gone']);
  const { r, m } = JSON.parse(decrypt(Buffer.from(sent[0][1].body), browser, auth));
  assert.equal(r, k.room);
  assert.deepEqual(await Core.openJSON(k, 'note', m), note);
  assert.equal(Core.noteText(note, 2), 'Kim added “Taxi”. Your share is 150 kr.');
  assert.equal(await E.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE room=?').bind(k.room).first('n'), 3);   // the address that no longer exists is forgotten

  const { vapid } = await (await relay('/api/config')).json(), [, t, key] = sent[0][1].headers.Authorization.match(/^vapid t=(.+), k=(.+)$/), [h, c, s] = t.split('.');
  assert.equal(key, vapid);
  const raw = Buffer.from(vapid, 'base64url'), pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
});
test('Apple gets what it asks for', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), calls = [], inner = globalThis.fetch;
  const env = { ...E, APNS_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), APNS_KEY_ID: 'KEY1234567' };
  let reply = () => new Response(null, { status: 200 });
  globalThis.fetch = async (u, o) => { calls.push([u, o]); return reply(); };
  const to = { type: 'apns', token: 'ab'.repeat(32), sandbox: false };
  assert.equal(await send(to, 'room', 'sealed', false, env), true);
  const [url, o] = calls[0], [h, c, s] = o.headers.authorization.slice(7).split('.');
  assert.equal(url, `https://api.push.apple.com/3/device/${to.token}`);
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(o.body).m, 'sealed'); assert.equal(JSON.parse(o.body).aps['mutable-content'], 1);
  reply = () => new Response('{"reason":"BadDeviceToken"}', { status: 400 });
  assert.equal(await send(to, 'room', 'x', false, env), false);
  reply = () => new Response('{"reason":"TooManyRequests"}', { status: 429 });
  assert.equal(await send(to, 'room', 'x', false, env), true);
  globalThis.fetch = inner;
});
test('groups that nobody opens are deleted', async () => {
  const [old, fresh] = await Promise.all([Core.keys(Core.newSecret()), Core.keys(Core.newSecret())]);
  for (const k of [old, fresh]) { await Core.putGroup(k, 0, group()); await Core.putPhoto(k, 5, new Uint8Array(100)); }
  await E.DB.prepare('UPDATE rooms SET seen=seen-731 WHERE id=?').bind(old.room).run();
  await worker.scheduled({}, E);
  await assert.rejects(Core.fetchGroup(old), code('room_unknown'));
  assert.equal((await Core.getPhoto(fresh, 5)).length, 100);
});
test('counts like the server and the app', () => {
  const cases = JSON.parse(readFileSync(new URL('../../fixtures/splits.json', import.meta.url)));
  cases.forEach((c, i) => {
    const s = Core.sums({ members: c.members.map(id => ({ id })), payments: [], bills: [{ total: c.total, splitMode: c.mode, split: c.split, items: c.items, payers: { [c.paid_by]: c.total } }] });
    assert.deepEqual(Object.fromEntries(Object.entries(s.net).filter(([, v]) => v)), Object.fromEntries(Object.entries(c.want.net).filter(([, v]) => v)), String(i));
    assert.deepEqual(s.transfers, c.want.transfers, String(i));
  });
  assert.deepEqual(['129,90', '1 299,50', '1,250.00', '1.250,00', '-10', 'abc', '', '99999999'].map(Core.amount), [12990, 129950, 125000, 125000, -1000, null, null, null]);
});
const shared = new URL('../../fixtures/room.json', import.meta.url);
test('makes the same keys as the app', { skip: !existsSync(shared) }, async () => {
  const f = JSON.parse(readFileSync(shared)), k = await Core.keys(f.secret);
  assert.deepEqual([k.room, k.pass], [f.room, f.pass]);
  assert.equal(await Core.seal(k, f.label, new TextEncoder().encode(f.text), Core.from64(f.iv)), f.sealed);
});

/** Pieces of text on a photo of 1000 × 1000 that is turned a little: [text, x of its left side, y] */
const paper = (all, turn = 0.05) => all.map(([text, x, y, trust = 0.95]) => {
  const at = (x, y) => [x * Math.cos(turn) - y * Math.sin(turn) + 60, x * Math.sin(turn) + y * Math.cos(turn)], w = text.length * 16;
  return Scan.piece([at(x, y), at(x + w, y), at(x + w, y + 30), at(x, y + 30)], text, trust, 1000, 1000);
});
const shop = [['FJORD MAT', 100, 50], ['MELK LETT 1L', 100, 100], ['21,90', 700, 100], ['BRØD GROVT', 100, 150], ['38', 700, 150], [',50', 734, 150], ['OST HVIT 500G', 100, 200], ['89,80', 700, 200]];
test('a crooked photo becomes the lines of the receipt, each with its place', () => {
  const r = Scan.receipt(paper([...shop, ['TOTALT', 100, 300], ['150,20', 700, 300]]), 'NOK');
  assert.deepEqual(r.items.map(i => [i.name, i.price, i.unsure]), [['MELK LETT 1L', 2190, false], ['BRØD GROVT', 3850, false], ['OST HVIT 500G', 8980, false]]);
  assert.deepEqual([r.total, r.check, r.store, r.category], [15020, false, 'FJORD MAT', null]);
  const [a, b, c] = r.items.map(i => i.spot);
  assert.ok(a.y < b.y && b.y < c.y && a.width > 0.6 && a.height < 0.1);
  assert.equal(Scan.receipt(paper([['HELLO', 100, 100]]), 'NOK'), null);
});
test('one digit that looks like another is corrected and marked, when the total is printed twice', () => {
  const r = Scan.receipt(paper([...shop.slice(0, -1), ['39,80', 700, 200], ['TOTALT', 100, 300], ['150,20', 700, 300]]), 'NOK');
  assert.deepEqual([r.check, r.total, r.items[2].price], [true, 15020, 3980]);
  const fixed = Scan.receipt(paper([...shop.slice(0, 7), ['59,80', 700, 200], ['TOTALT', 100, 300], ['100,20', 700, 300], ['BANKKORT', 100, 350], ['100,20', 700, 350]]), 'NOK');
  assert.deepEqual([fixed.items[2].price, fixed.items[2].unsure, fixed.total], [3980, true, 10020]);
});
test('a name without a price stays on the list', () => {
  const read = more => Scan.receipt(paper([...shop.slice(0, 7), ['KAFFE', 100, 250], ['54,90', 700, 250], ['EPLER', 100, 300], ['25,00', 700, 300], ['TOTALT', 100, 400], ['230,10', 700, 400], ...more]), 'NOK');
  const one = read([['BANKKORT', 100, 450], ['230,10', 700, 450]]), unsure = read([]);
  assert.deepEqual(one.items.map(i => [i.name, i.price, i.unsure])[2], ['OST HVIT 500G', 8980, true]);
  assert.deepEqual([one.items.length, one.check, !!one.items[2].spot], [5, true, true]);
  assert.deepEqual([unsure.items[2].price, unsure.items[2].unsure], [0, true]);
});
test('one line of the VAT table is not the total', () => {
  const items = [['FJORD BUTIKK', 100, 50], ['SÅPE 1L', 100, 100], ['129,00', 700, 100], ['KLUT 3 PK', 100, 150], ['49,90', 700, 150], ['SVAMP', 100, 200], ['32,90', 700, 200], ['BØTTE', 100, 250], ['90,00', 700, 250], ['NVA%', 100, 450], ['Grunnlag', 250, 450], ['Total', 700, 450]];
  for (const end of [[['185,44', 250, 500], ['46,36', 450, 500], ['231,80', 700, 500], ['74,12', 450, 550], ['321,80', 700, 550]],
                     [['Á AÉTALE', 100, 330], ['321,80', 700, 330], ['KORT BETALING', 100, 380], ['321,80', 700, 380], ['231,80', 700, 500]]]) {
    const r = Scan.receipt(paper([...items, ...end]), 'NOK');
    assert.deepEqual([r.total, r.items[2].price, r.items[2].unsure, r.check], [32180, 5290, true, true]);
  }
});
test('five free readings a month', () => {
  const dec = new Date(2026, 11, 31).getTime(), jan = new Date(2027, 0, 1).getTime();
  let used;
  for (let i = 0; i < 5; i++) { assert.equal(Scan.left(used, dec), 5 - i); used = Scan.use(used, dec); }
  assert.equal(Scan.left(used, dec), 0);
  assert.equal(Scan.left(used, jan), 5);
});
test('free readings are counted at the relay, for each person and month', async () => {
  const k = await Core.keys(Core.newSecret()), n = async who => (await (await Core.call(k, 'GET', `/scan/${who}`)).json()).n;
  await Core.putGroup(k, 0, group());
  assert.equal(await n(1), 0);
  await Promise.all([1, 1, 1, 2].map(who => Core.call(k, 'POST', `/scan/${who}`)));
  assert.deepEqual([await n(1), await n(2)], [3, 1]);
  await assert.rejects(Core.call({ ...k, pass: '0'.repeat(64) }, 'POST', '/scan/1'), code('wrong_pass'));
  await assert.rejects(Core.call(k, 'POST', '/scan/kim'), code('not_allowed'));
  await assert.rejects(Core.call(k, 'DELETE', '/scan/1'), code('not_allowed'));
  await E.DB.prepare("UPDATE scans SET month='2020-01' WHERE room=?").bind(k.room).run();
  assert.equal(await n(1), 0);
  await Core.call(k, 'POST', '/scan/1');
  assert.equal(await n(1), 1);
  await worker.scheduled({}, E);
  assert.equal(await E.DB.prepare('SELECT COUNT(*) AS n FROM scans WHERE room=?').bind(k.room).first('n'), 1);
  await Core.call(k, 'DELETE');
  assert.equal(await E.DB.prepare('SELECT COUNT(*) AS n FROM scans WHERE room=?').bind(k.room).first('n'), 0);
});
test('the files of the reader come from the release, and nothing else does', async () => {
  const before = globalThis.fetch, asked = [];
  globalThis.fetch = async u => { asked.push(u); return new Response('x', { status: u.includes('gone') ? 404 : 200 }); };
  try {
    const r = await relay('/reader/1/worker.js', {}, { ...E, READER: 'https://files.test/' });
    assert.equal(r.headers.get('Content-Type'), 'text/javascript');
    assert.equal(r.headers.get('Content-Encoding'), 'gzip');
    assert.equal((await relay('/reader/1/gone.js', {}, { ...E, READER: 'https://files.test/' })).status, 502);
    for (const bad of ['/reader/1/a/b', '/reader/1/..%2Fx', '/reader/1/.x', '/reader/1/']) assert.equal((await relay(bad)).status, 404);
    assert.deepEqual(asked, ['https://files.test/worker.js.gz', 'https://files.test/gone.js.gz']);
  } finally { globalThis.fetch = before; }
});
