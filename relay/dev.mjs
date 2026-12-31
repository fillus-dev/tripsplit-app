// Runs the relay on this computer, with Node 22.13 or later and no packages: node relay/dev.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.js';

const here = import.meta.dirname, types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
/** The part of D1 that the relay uses. */
export function memoryD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  const prepare = (sql, values = []) => ({
    bind: (...v) => prepare(sql, v),
    first: async k => { const r = db.prepare(sql).get(...values); return r ? (k ? r[k] : r) : null; },
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return { prepare, batch: async all => { db.exec('BEGIN'); try { for (const s of all) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
export const env = (extra = {}) => ({ DB: memoryD1(), BUNDLE_ID: 'no.fillus.fillsplit', APPLE_TEAM_ID: 'TEAM', CONTACT: 'mailto:post@example.com', READER: process.env.READER || 'https://github.com/fillus-dev/tripsplit-app/releases/download/reader-1/', ...extra });
export function serve(port, e = env()) {
  const headers = Object.fromEntries(readFileSync(join(here, 'public/_headers'), 'utf8').split('\n').slice(1, 8).map(l => l.trim().split(/: (.*)/).slice(0, 2)));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`), chunks = [];
    for await (const c of req) chunks.push(c);
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/.well-known/') && !url.pathname.startsWith('/reader/')) {
      try {
        const path = normalize(url.pathname === '/' ? '/index.html' : url.pathname), data = await readFile(join(here, 'public', path));
        res.writeHead(200, { ...headers, 'Content-Type': types[extname(path)] || 'application/octet-stream' }).end(data);
      } catch { res.writeHead(404).end(); }
      return;
    }
    const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), e, { waitUntil: p => p.catch(console.error) });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok(server)));
}
/** An invented group behind the link in fixtures/room.json, for a walk through the app. */
async function sample(port) {
  await import('./public/core.js');
  const { secret } = JSON.parse(readFileSync(join(here, '../fixtures/room.json'), 'utf8')), k = await Core.keys(secret);
  const group = { trip: { id: 1, name: 'Bergen', emoji: '✈️', currency: 'NOK', kind: 'trip' }, members: [{ id: 1, name: 'Liv' }, { id: 2, name: 'Sam' }], bills: [{ id: 3, title: 'Fløibanen', category: 'fun', paidBy: 1, billAt: '2026-12-30T12:00', total: 28000, splitMode: 'equal', split: [1, 2], items: [{ id: 4, name: 'Fløibanen', price: 28000, shares: [] }], payers: { 1: 28000 }, shares: {}, photos: [] }], payments: [], plans: [], shopping: [], next: 5, joined: [1] };
  await fetch(`http://127.0.0.1:${port}/api/room/${k.room}?v=0`, { method: 'PUT', headers: { Authorization: `Bearer ${k.pass}` }, body: await Core.sealJSON(k, 'group', group) });
}
if (process.argv[1] === import.meta.filename) { const port = +process.argv[2] || 4400; await serve(port); if (process.env.SAMPLE) await sample(port); console.log(`http://localhost:${port}`); }
