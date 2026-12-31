// Passes encrypted groups between phones, on Cloudflare Workers with a D1 database. It cannot read them: the key is only in the invitation link.
import { goodAddress, hasApple, newVapid, send } from './push.js';

const MAX_STATE = 1_400_000, MAX_PHOTO = 1_400_000, MAX_NOTE = 2800, MAX_PHOTOS = 300, MAX_DEVICES = 60, MAX_COUNTS = 200;
const day = () => Math.floor(Date.now() / 86400000);
const month = () => new Date().toISOString().slice(0, 7);
const answer = (status, body, headers) => new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers },
});
const fail = (status, error) => answer(status, { error });
class Refuse extends Error { constructor(status, code) { super(code); this.status = status; } }

async function read(request, max) {
  if (+request.headers.get('Content-Length') > max) throw new Refuse(413, 'too_large');
  const body = await request.text();
  if (body.length > max) throw new Refuse(413, 'too_large');
  return body;
}
async function sealed(request, max) {
  const body = await read(request, max);
  if (body.length < 38 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new Refuse(400, 'bad_body');
  return body;
}
const json = body => { try { return JSON.parse(body); } catch { throw new Refuse(400, 'bad_body'); } };
async function vapid(db) {
  const get = () => db.prepare("SELECT v FROM settings WHERE k='vapid'").first('v');
  let v = await get();
  if (!v) {
    await db.prepare("INSERT OR IGNORE INTO settings(k,v) VALUES('vapid',?)").bind(JSON.stringify(await newVapid())).run();
    v = await get();
  }
  return JSON.parse(v);
}

async function api(request, url, env, ctx) {
  const db = env.DB, method = request.method, who = request.headers.get('CF-Connecting-IP') || 'local';
  if (env.CALLS && !(await env.CALLS.limit({ key: who })).success) return fail(429, 'too_many');
  if (url.pathname === '/api/config' && method === 'GET') return answer(200, { vapid: (await vapid(db)).public, apple: hasApple(env) });

  const [, id, part, name] = url.pathname.match(/^\/api\/room\/([0-9a-f]{32})(?:\/(photo|device|note|scan)(?:\/([0-9a-z]{1,32}))?)?$/) || [];
  if (!id) return fail(404, 'not_found');
  const pass = (request.headers.get('Authorization') || '').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!pass) return fail(401, 'no_pass');
  const auth = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pass)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const room = await db.prepare('SELECT auth, version, seen, gone FROM rooms WHERE id=?').bind(id).first();
  const base = Number(url.searchParams.get('v') || 0);

  if (!room) {
    if (method !== 'PUT' || part || base !== 0) return fail(404, 'room_unknown');
    if (env.NEW && !(await env.NEW.limit({ key: who })).success) return fail(429, 'too_many');
    const made = await db.prepare('INSERT OR IGNORE INTO rooms(id,auth,version,data,seen) VALUES(?,?,1,?,?)').bind(id, auth, await sealed(request, MAX_STATE), day()).run();
    return made.meta.changes ? answer(200, { v: 1 }) : fail(409, 'changed');
  }
  if (room.auth !== auth) return fail(403, 'wrong_pass');
  if (room.gone) return fail(410, 'room_gone');

  if (!part) {
    if (method === 'GET') {
      if (room.seen !== day()) await db.prepare('UPDATE rooms SET seen=? WHERE id=?').bind(day(), id).run();
      if (base === room.version) return answer(204);
      const now = await db.prepare('SELECT version, data FROM rooms WHERE id=?').bind(id).first();
      return answer(200, now.data, { 'X-Version': String(now.version) });
    }
    if (method === 'PUT') {
      // Only when nobody else changed it in the meantime. Otherwise the phone fetches it and tries again.
      const done = await db.prepare('UPDATE rooms SET data=?, version=version+1, seen=? WHERE id=? AND version=? AND gone IS NULL').bind(await sealed(request, MAX_STATE), day(), id, base).run();
      return done.meta.changes ? answer(200, { v: base + 1 }) : fail(409, 'changed');
    }
    if (method === 'DELETE') {
      await db.batch([
        db.prepare("UPDATE rooms SET data='', gone=? WHERE id=?").bind(day(), id),
        db.prepare('DELETE FROM photos WHERE room=?').bind(id), db.prepare('DELETE FROM devices WHERE room=?').bind(id), db.prepare('DELETE FROM scans WHERE room=?').bind(id),
      ]);
      return answer(204);
    }
  }
  if (part === 'photo' && /^\d{1,16}$/.test(name)) {
    const photo = Number(name);
    if (method === 'GET') {
      const data = await db.prepare('SELECT data FROM photos WHERE room=? AND id=?').bind(id, photo).first('data');
      return data ? answer(200, data) : fail(404, 'photo_unknown');
    }
    if (method === 'PUT') {
      if (await db.prepare('SELECT COUNT(*) AS n FROM photos WHERE room=?').bind(id).first('n') >= MAX_PHOTOS) return fail(413, 'too_many_photos');
      const done = await db.prepare('INSERT OR IGNORE INTO photos(room,id,data) VALUES(?,?,?)').bind(id, photo, await sealed(request, MAX_PHOTO)).run();
      return done.meta.changes ? answer(204) : fail(409, 'changed');
    }
    if (method === 'DELETE') { await db.prepare('DELETE FROM photos WHERE room=? AND id=?').bind(id, photo).run(); return answer(204); }
  }
  if (part === 'device' && /^[0-9a-f]{32}$/.test(name)) {
    if (method === 'DELETE') { await db.prepare('DELETE FROM devices WHERE room=? AND id=?').bind(id, name).run(); return answer(204); }
    if (method === 'PUT') {
      const b = json(await read(request, 4000)), push = goodAddress(b?.push);
      if (!push || !Number.isSafeInteger(b.member) || !Array.isArray(b.off) || b.off.length > 9 || !b.off.every(k => /^[a-z]{1,12}$/.test(k))) return fail(400, 'bad_body');
      const others = await db.prepare('SELECT COUNT(*) AS n FROM devices WHERE room=? AND id<>?').bind(id, name).first('n');
      if (others >= MAX_DEVICES) return fail(413, 'too_many_devices');
      await db.prepare(`INSERT INTO devices(room,id,member,off,push) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET member=excluded.member, off=excluded.off, push=excluded.push
        WHERE member<>excluded.member OR off<>excluded.off OR push<>excluded.push`).bind(id, name, b.member, JSON.stringify(b.off), JSON.stringify(push)).run();
      return answer(204);
    }
  }
  // How many receipts a person in the group has had read on the web page this month. Clearing the browser does not change it.
  if (part === 'scan' && /^\d{1,15}$/.test(name)) {
    const member = Number(name), now = month();
    if (method === 'GET') return answer(200, { n: await db.prepare('SELECT n FROM scans WHERE room=? AND member=? AND month=?').bind(id, member, now).first('n') || 0 });
    if (method === 'POST') {
      if (await db.prepare('SELECT COUNT(*) AS n FROM scans WHERE room=? AND member<>?').bind(id, member).first('n') >= MAX_COUNTS) return fail(413, 'too_many_people');
      await db.prepare('INSERT INTO scans(room,member,month,n) VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET n=CASE WHEN month=excluded.month THEN n+1 ELSE 1 END, month=excluded.month').bind(id, member, now).run();
      return answer(204);
    }
  }
  if (part === 'note' && !name && method === 'POST') {
    const b = json(await read(request, 6000));
    if (!/^[a-z]{1,12}$/.test(b?.kind) || !Array.isArray(b.to) || !b.to.every(Number.isSafeInteger) || typeof b.body !== 'string' || b.body.length > MAX_NOTE || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.body)) return fail(400, 'bad_body');
    if (env.NOTES && !(await env.NOTES.limit({ key: id })).success) return fail(429, 'too_many');
    const all = (await db.prepare('SELECT id, member, off, push FROM devices WHERE room=?').bind(id).all()).results;
    // The free plan allows 50 calls for each request.
    const chosen = all.filter(d => b.to.includes(d.member) && !JSON.parse(d.off).includes(b.kind)).slice(0, 45);
    const keys = chosen.length ? await vapid(db) : null;
    ctx.waitUntil(Promise.all(chosen.map(async d => {
      try {
        if (!await send(JSON.parse(d.push), id, b.body, b.kind === 'remind', env, keys)) await db.prepare('DELETE FROM devices WHERE room=? AND id=? AND push=?').bind(id, d.id, d.push).run();
      } catch (e) { console.warn('push', e.message); }
    })));
    return answer(200, { sent: chosen.length });
  }
  return fail(405, 'not_allowed');
}

/** The files that read receipts, which are too large for the repository. The page checks them before it uses them. They get a policy of their own, because the reader compiles code. */
async function reader(name, env) {
  const file = await fetch(`${env.READER}${name}.gz`, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 31536000, '400-599': 0 } } });
  if (!file.ok) return fail(502, 'reader_missing');
  return new Response(file.body, { encodeBody: 'manual', headers: {
    'Content-Encoding': 'gzip', 'Content-Type': /js$/.test(name) ? 'text/javascript' : /wasm$/.test(name) ? 'application/wasm' : 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Embedder-Policy': 'require-corp',
    'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'; worker-src 'self'",
  } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/.well-known/apple-app-site-association') {
      return answer(200, { applinks: { details: [{ appIDs: [`${env.APPLE_TEAM_ID}.${env.BUNDLE_ID}`], components: [{ '/': '/', '#': '/t/*' }] }] } });
    }
    const [, file] = url.pathname.match(/^\/reader\/\d+\/([\w-][\w.-]*)$/) || [];
    if (file && request.method === 'GET') return reader(file, env);
    if (!url.pathname.startsWith('/api/')) return fail(404, 'not_found');
    try { return await api(request, url, env, ctx); }
    catch (e) {
      if (e instanceof Refuse) return fail(e.status, e.message);
      console.error(e.message);
      return fail(500, 'broken');
    }
  },
  /** Every night: groups that nobody has opened for two years, and what is left of deleted ones. */
  async scheduled(_event, env) {
    const old = 'SELECT id FROM rooms WHERE seen<?1 OR gone<?2', days = [day() - 730, day() - 90];
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM photos WHERE room IN (${old})`).bind(...days), env.DB.prepare(`DELETE FROM devices WHERE room IN (${old})`).bind(...days),
      env.DB.prepare('DELETE FROM rooms WHERE seen<?1 OR gone<?2').bind(...days), env.DB.prepare('DELETE FROM scans WHERE month<>?').bind(month()),
    ]);
  },
};
