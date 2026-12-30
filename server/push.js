// Web push (no third-party service): VAPID keys are generated once and kept in the app DB.
'use strict';
const webpush = require('web-push');
const { q } = require('./db');

let publicKey = null;
function init(baseUrl) {
  let row = q.get("SELECT v FROM settings WHERE k='vapid'");
  if (!row) {
    const k = webpush.generateVAPIDKeys();
    q.run("INSERT INTO settings(k,v) VALUES('vapid',?)", JSON.stringify(k));
    row = { v: JSON.stringify(k) };
  }
  const k = JSON.parse(row.v);
  const subject = /^https:\/\//.test(baseUrl) ? baseUrl : 'https://example.com';
  webpush.setVapidDetails(subject, k.publicKey, k.privateKey);
  publicKey = k.publicKey;
  return publicKey;
}
const key = () => publicKey;

function subscribe(userId, sub) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return false;
  q.run(`INSERT INTO push_subs(endpoint,user_id,p256dh,auth) VALUES(?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`,
  sub.endpoint.slice(0, 1000), userId, String(sub.keys.p256dh).slice(0, 200), String(sub.keys.auth).slice(0, 100));
  return true;
}
function unsubscribe(userId, endpoint) {
  q.run('DELETE FROM push_subs WHERE user_id=? AND endpoint=?', userId, String(endpoint || ''));
}
const hasSub = userId => !!q.get('SELECT 1 FROM push_subs WHERE user_id=?', userId);

// Short texts per language; vars are filled in by the caller
const TEXT = {
  bill: ['{actor} added “{title}” — your share {amt}', '{actor} เพิ่มบิล “{title}” — ส่วนของคุณ {amt}', '{actor} la til «{title}» — din del {amt}'],
  billEdit: ['{actor} changed “{title}” — your share {amt}', '{actor} แก้บิล “{title}” — ส่วนของคุณ {amt}', '{actor} endret «{title}» — din del {amt}'],
  claim: ['{actor} wants you to pick your items in “{title}”', '{actor} ขอให้เลือกรายการของคุณในบิล “{title}”', '{actor} vil at du velger dine varer i «{title}»'],
  claimDone: ['Everyone has picked their items in “{title}”', 'ทุกคนเลือกรายการในบิล “{title}” ครบแล้ว', 'Alle har valgt sine varer i «{title}»'],
  payment: ['{actor} marked {amt} as paid to you', '{actor} บันทึกว่าโอนให้คุณแล้ว {amt}', '{actor} registrerte {amt} betalt til deg'],
  remind: ['{actor}: reminder — you owe {amt} in {trip}', '{actor} เตือน: คุณต้องโอน {amt} ในกลุ่ม {trip}', '{actor}: påminnelse — du skylder {amt} i {trip}'],
  recurring: ['Monthly “{title}” was added — your share {amt}', 'เพิ่มบิลประจำ “{title}” แล้ว — ส่วนของคุณ {amt}', 'Fast utgift «{title}» lagt til — din del {amt}'],
  comment: ['{actor} on “{title}”: {text}', '{actor} คอมเมนต์ “{title}”: {text}', '{actor} om «{title}»: {text}'],
  test: ['Notifications are on 🎉', 'เปิดการแจ้งเตือนแล้ว 🎉', 'Varsler er på 🎉'],
};
const IDX = { en: 0, th: 1, no: 2 };
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));

// recipients: [{id, lang}], build: vars per recipient (or one object for all)
async function notify(recipients, kind, vars, { title, url, tag } = {}) {
  for (const r of recipients) {
    const subs = q.all('SELECT * FROM push_subs WHERE user_id=?', r.id);
    if (!subs.length) continue;
    const v = typeof vars === 'function' ? vars(r) : vars;
    const body = fill((TEXT[kind] || TEXT.test)[IDX[r.lang] ?? 0], v);
    const payload = JSON.stringify({ title: title || 'TripSplit', body, url: url || '/', tag: tag || kind });
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 });
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) q.run('DELETE FROM push_subs WHERE endpoint=?', s.endpoint);
        else console.warn('[push] send failed', e.statusCode || e.message);
      }
    }
  }
}

module.exports = { init, key, subscribe, unsubscribe, hasSub, notify };
