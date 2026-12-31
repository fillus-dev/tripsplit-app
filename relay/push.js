// Sends notifications: web push (RFC 8291 and 8292) and Apple's. Only what every JavaScript runtime has, no packages.
const text = new TextEncoder();
export const to64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const from64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { out.set(new Uint8Array(p.buffer ?? p, p.byteOffset ?? 0, p.byteLength), at); at += p.byteLength; }
  return out;
};
async function hkdf(secret, salt, info, bytes) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}
async function jwt(head, claims, key) {
  const body = [head, claims].map(o => to64(text.encode(JSON.stringify(o)))).join('.');
  return `${body}.${to64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(body)))}`;
}
const signing = { name: 'ECDSA', namedCurve: 'P-256' };

// ---- Web ----

/** The services behind the browsers. Any other address is refused, so that nobody can use the relay to call strangers. */
const SERVICES = /^(fcm\.googleapis\.com|[\w.-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com|web\.push\.apple\.com)$/;
export function goodAddress(p) {
  if (p?.type === 'apns') return /^[0-9a-f]{64,200}$/.test(p.token) ? { type: 'apns', token: p.token, sandbox: !!p.sandbox } : null;
  if (p?.type !== 'web' || typeof p.endpoint !== 'string' || p.endpoint.length > 1000) return null;
  let url;
  try { url = new URL(p.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || !SERVICES.test(url.hostname)) return null;
  if (!/^[\w-]{87}$/.test(p.p256dh) || !/^[\w-]{22}$/.test(p.auth)) return null;
  return { type: 'web', endpoint: url.href, p256dh: p.p256dh, auth: p.auth };
}

export async function newVapid() {
  const pair = await crypto.subtle.generateKey(signing, true, ['sign', 'verify']);
  return { public: to64(await crypto.subtle.exportKey('raw', pair.publicKey)), private: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

export async function encrypt(message, p256dh, auth) {
  const theirs = from64(p256dh), curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256));
  const secret = await hkdf(shared, from64(auth), join(text.encode('WebPush: info\0'), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(secret, salt, text.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(secret, salt, text.encode('Content-Encoding: nonce\0'), 12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text.encode(message), new Uint8Array([2])));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, new Uint8Array(sealed));
}

async function web(address, message, urgent, env, vapid) {
  const key = await crypto.subtle.importKey('jwk', vapid.private, signing, false, ['sign']);
  const token = await jwt({ typ: 'JWT', alg: 'ES256' }, { aud: new URL(address.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.CONTACT }, key);
  return fetch(address.endpoint, {
    method: 'POST',
    headers: { TTL: '259200', Urgency: urgent ? 'high' : 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: `vapid t=${token}, k=${vapid.public}` },
    body: await encrypt(message, address.p256dh, address.auth),
  });
}

// ---- Apple ----

export const hasApple = env => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APPLE_TEAM_ID);
let pass;   // Apple wants the same one for at least 20 minutes, and at most an hour
async function applePass(env) {
  const now = Math.floor(Date.now() / 1000);
  if (pass && now - pass.at < 2400) return pass.token;
  const key = await crypto.subtle.importKey('pkcs8', from64(env.APNS_KEY.replace(/-----[^-]+-----|\s/g, '')), signing, false, ['sign']);
  pass = { at: now, token: await jwt({ alg: 'ES256', kid: env.APNS_KEY_ID }, { iss: env.APPLE_TEAM_ID, iat: now }, key) };
  return pass.token;
}
async function apple(address, room, body, env) {
  return fetch(`https://api.${address.sandbox ? 'sandbox.' : ''}push.apple.com/3/device/${address.token}`, {
    method: 'POST',
    headers: { authorization: `bearer ${await applePass(env)}`, 'apns-topic': env.BUNDLE_ID, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 259200) },
    // The app on the phone opens "m" and writes the real text. This one is only seen if that fails.
    body: JSON.stringify({ aps: { alert: { title: 'FillSplit', 'loc-key': 'push' }, sound: 'default', 'mutable-content': 1, 'thread-id': room }, r: room, m: body }),
  });
}

/** False when the address no longer exists. */
export async function send(address, room, body, urgent, env, vapid) {
  if (address.type === 'apns' && !hasApple(env)) return true;
  const answer = address.type === 'apns' ? await apple(address, room, body, env) : await web(address, JSON.stringify({ r: room, m: body }), urgent, env, vapid);
  if (answer.ok) { await answer.body?.cancel(); return true; }
  const why = (await answer.text()).slice(0, 200);
  if (answer.status === 404 || answer.status === 410 || (address.type === 'apns' && /BadDeviceToken|DeviceTokenNotForTopic/.test(why))) return false;
  console.warn('push', address.type, answer.status, why);
  return true;
}
