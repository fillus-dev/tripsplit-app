'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const ai = require('../ai'), split = require('../split');
const fixture = f => JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures', f), 'utf8'));

test('the reader still gives the answers the app is tested with', () => {
  for (const r of fixture('receipts.json')) {
    const { lost, ...got } = ai.parseReceipt(r.text, r.hint);
    assert.deepEqual({ ...got, ...(lost.length ? { lost } : {}) }, r.want, r.name);
  }
  for (const g of fixture('groups.json')) assert.deepEqual(ai.groupPhotos(g.texts, 'NOK'), g.want);
});

test('every split adds up to the bill', () => {
  for (const c of fixture('splits.json')) {
    const got = split.shareFor({ total: c.total, split_mode: c.mode, split_json: c.split && JSON.stringify(c.split), paid_by: c.paid_by }, c.items, c.members);
    assert.deepEqual(got, c.want.shares);
  }
});

test('a total that is not in the photo is not trusted', () => {
  const rc = ai.verifyTotal({ items: [{ name: 'A', price: 10 }], total: 99 }, 'A 10,00');
  assert.equal(rc.total, 10); assert.equal(rc.total_read, 99); assert.equal(rc.check, true);
});

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function start(t, port, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tripsplit-'));
  const p = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_OPTIONS: process.env.NODE_OPTIONS || '', PORT: String(port), BASE_URL: `http://127.0.0.1:${port}`, SESSION_SECRET: 'test', DB_PATH: path.join(dir, 'test.db'), ...env } });
  t.after(async () => { const gone = new Promise(r => p.once('exit', r)); p.kill(); await gone; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  await new Promise((ok, no) => { p.stdout.on('data', d => String(d).includes('listening') && ok()); p.once('exit', () => no(new Error('server stopped'))); });
  return who => {
    let cookie = '';
    return async (method, url, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
      const set = r.headers.getSetCookie().find(c => c.startsWith('ts_sid=')); if (set) cookie = set.split(';')[0];
      const j = await r.json(); return { status: r.status, ...j };
    };
  };
}

test('two people share a bill', async t => {
  const person = await start(t, 4391);
  const a = person(), b = person();
  assert.equal((await a('POST', '/api/register', { name: 'Ada', phone: '+4790000001', pin: '482913' })).ok, true);
  assert.equal((await b('POST', '/api/register', { name: 'Bo', phone: '+4790000002', pin: '592814' })).ok, true);
  const { id } = await a('POST', '/api/trips', { name: 'Cabin', currency: 'NOK' });
  assert.equal((await b('GET', `/api/trips/${id}`)).status, 404);
  const { trip, members: [ada] } = await a('GET', `/api/trips/${id}`);
  await b('POST', `/api/invite/${trip.invite_code}/join`, {});
  await a('POST', `/api/trips/${id}/bills`, { title: 'Food', bill_at: '2026-12-30T12:00', total: 100, paid_by: ada.id, split_mode: 'equal', split: (await a('GET', `/api/trips/${id}`)).members.map(m => m.id), items: [] });
  const d = await b('GET', `/api/trips/${id}`);
  assert.deepEqual(d.transfers.map(x => x.amount), [5000]);
  assert.equal((await a('POST', '/api/scan', { images: [PIXEL] })).error, 'ai_not_configured');
});

test('reads a receipt with any OpenAI-style server, and flags lines that do not add up', async t => {
  let asked;
  const model = http.createServer((req, res) => {
    let s = ''; req.on('data', d => { s += d; }); req.on('end', () => {
      asked = { url: req.url, auth: req.headers.authorization, body: JSON.parse(s) };
      const answer = { receipts: [{ photos: [1], store: 'KAFE', category: 'food', date: '2026-12-30', currency: 'NOK', items: [{ name: 'Kaffe', price: 45 }], total: 50 }] };
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(answer) + '\n```' } }] }));
    });
  }).listen(4392, '127.0.0.1');
  t.after(() => model.close());
  const person = await start(t, 4393, { AI_PROVIDER: 'openai', OPENAI_BASE_URL: 'http://127.0.0.1:4392/v1/', OPENAI_MODEL: 'some-model', OPENAI_API_KEY: 'k' });
  const a = person();
  await a('POST', '/api/register', { name: 'Ada', phone: '+4790000001', pin: '482913' });
  const { receipts: [r] } = await a('POST', '/api/scan', { images: [PIXEL], currency: 'NOK' });
  assert.equal(asked.url, '/v1/chat/completions'); assert.equal(asked.auth, 'Bearer k');
  assert.equal(asked.body.messages[1].content[1].image_url.url, PIXEL);
  assert.equal(r.items[0].price, 45); assert.equal(r.total, 50); assert.equal(r.check, true); assert.equal(r.scan_id, undefined);
});
