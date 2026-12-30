// TripSplit backoffice. All data comes from /api/admin/*, which needs the admin password.
const root = document.getElementById('admin');
let D = null, tempPin = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = v => {
  if (!v) return '—';
  const d = new Date(typeof v === 'number' ? v : String(v).replace(' ', 'T') + 'Z');   // SQLite times are UTC
  return d.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
};
const money = (minor, cur) => `${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;
const mb = n => `${(n / 1048576).toFixed(1)} MB`;
const dur = s => (s >= 86400 ? `${Math.floor(s / 86400)} วัน` : s >= 3600 ? `${Math.floor(s / 3600)} ชม.` : `${Math.floor(s / 60)} นาที`);
const KIND = {
  adm: 'IP (รหัสแอดมินผิด)', admall: 'รหัสแอดมินผิด (รวมทุก IP)',
  ph15: 'เบอร์ (ใส่ PIN ผิด / 15 นาที)', phday: 'เบอร์ (ใส่ PIN ผิด / วัน)', ip: 'IP (ล็อกอิน)', reg: 'IP (สมัครใหม่)', cur: 'เปลี่ยน PIN (ผู้ใช้ #)',
};
const ERR = {
  no_phone: 'ผู้ใช้นี้ยังไม่มีเบอร์โทร', phone_in_use: 'เบอร์นี้มีบัญชีอื่นใช้อยู่',
  confirm_required: 'ชื่อที่พิมพ์ไม่ตรง ยังไม่ได้ลบ',
  bad_password: 'รหัสผ่านไม่ถูกต้อง', too_many: 'ลองหลายครั้งเกินไป รอ 15 นาที',
};

async function call(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(ERR[j.error] || j.error || `HTTP ${r.status}`), { status: r.status });
  return j;
}

async function load() {
  try { D = await call('/api/admin/overview'); render(); }
  catch (e) {
    if (e.status === 401) return loginForm();
    const msg = e.status === 503 ? 'ยังไม่ได้ตั้งรหัสแอดมิน (ADMIN_PASSWORD ในไฟล์ .env อย่างน้อย 12 ตัว)' : `โหลดไม่ได้: ${esc(e.message)}`;
    root.innerHTML = `<div class="box"><b>${msg}</b><a class="btn main" href="/">ไปหน้าแอป</a></div>`;
  }
}

function loginForm() {
  D = null; tempPin = null;
  root.innerHTML = `<form class="box" id="admin-login" style="max-width:360px;margin:10vh auto 0">
    <h1>TripSplit Backoffice</h1>
    <input type="text" name="username" value="admin" autocomplete="username" hidden>
    <label class="f"><span>รหัสแอดมิน</span><input class="input" type="password" name="password" required autocomplete="current-password"></label>
    <div class="err" hidden></div>
    <button class="btn main block">เข้าสู่ระบบ</button>
    <a class="link center" href="/">กลับแอป</a>
  </form>`;
  const f = root.querySelector('#admin-login');
  f.onsubmit = async e => {
    e.preventDefault();
    try { await call('/api/admin/login', { password: f.elements.password.value }); await load(); }
    catch (err) { const box = f.querySelector('.err'); box.textContent = err.message; box.hidden = false; }
  };
}

const locks = () => (D.locks.length ? D.locks.map(l => {
  const owner = D.users.find(u => (l.kind === 'cur' ? String(u.id) === l.value : u.pinPhone === l.value));
  return `<div class="box"><div class="adm-row">
    <span class="grow"><b>${esc(l.value)}</b>${owner ? ` · ${esc(owner.name)}` : ''}<div class="tiny">${esc(KIND[l.kind] || l.kind)} · ${l.count}/${l.max} ครั้ง${l.blocked ? ` · ปลดเอง ${esc(when(l.until))}` : ''}</div></span>
    <span class="badge ${l.blocked ? 'bad' : ''}">${l.blocked ? 'ถูกล็อก' : 'ยังไม่ล็อก'}</span>
    <button class="btn sm soft" data-act="unlock" data-key="${esc(l.key)}">ล้าง</button>
  </div></div>`;
}).join('') + '<button class="btn sm ghost" data-act="unlock-all">ล้างทั้งหมด</button>' : '<div class="box muted">ไม่มีใครโดนล็อก</div>');

const users = () => D.users.map(u => u.deleted_at ? `<div class="box muted">บัญชีที่ลบแล้ว (#${u.id}) · ${esc(when(u.deleted_at))} · เก็บยอดเงินไว้ใน ${u.trips} ทริป</div>` : `<div class="box">
  <div class="adm-row">
    <span class="av sm" style="background:${esc(u.color || '#888')}">${esc((u.name || '?')[0])}</span>
    <span class="grow"><b>${esc(u.name)}</b>${u.nickname ? ` (${esc(u.nickname)})` : ''}${u.id === D.me ? ' · คุณ' : ''}</span>
    ${u.is_admin ? '<span class="badge ok">แอดมิน</span>' : ''}
    ${u.providers.map(p => `<span class="badge">${esc(p)}</span>`).join('')}
    ${u.pinPhone ? '<span class="badge">PIN</span>' : ''}
  </div>
  <div class="tiny">${esc(u.phone || 'ไม่มีเบอร์')}${u.email ? ` · ${esc(u.email)}` : ''} · ${u.trips} ทริป · ล็อกอินอยู่ ${u.sessions} เครื่อง · ล็อกอินล่าสุด ${esc(when(u.lastLogin))}</div>
  ${tempPin && tempPin.id === u.id ? `<div class="note info"><span class="grow">PIN ชั่วคราวของเบอร์ ${esc(tempPin.phone)} (แสดงครั้งเดียว ส่งให้เจ้าตัว แล้วให้เปลี่ยนในโปรไฟล์)<div class="pin">${esc(tempPin.pin)}</div></span></div>` : ''}
  <div class="adm-row">
    <button class="btn sm soft" data-act="reset" data-id="${u.id}">รีเซ็ต PIN</button>
    <button class="btn sm ghost" data-act="logout" data-id="${u.id}">${u.id === D.me ? 'ออกจากระบบเครื่องอื่น' : 'บังคับออกจากระบบ'}</button>
    <button class="btn sm danger" data-act="delete" data-id="${u.id}">ลบบัญชี</button>
  </div>
</div>`).join('');

const trips = () => (D.trips.length ? D.trips.map(t => `<details class="box">
  <summary><b>${esc(t.emoji)} ${esc(t.name)}</b>${t.archived ? ' <span class="badge">เก็บแล้ว</span>' : ''}
    <div class="tiny">${t.bills.length} บิล · รวม ${esc(money(t.bills.reduce((n, b) => n + b.total, 0), t.currency))} · ${esc(t.members.join(', '))}</div></summary>
  ${t.bills.length ? `<div class="scroll"><table><tr><th>บิล</th><th>ใครจ่าย</th><th>วันที่</th><th class="r">ยอด</th></tr>
    ${t.bills.map(b => `<tr><td>${esc(b.title)}</td><td>${esc(b.paidBy)}</td><td>${esc(b.at.replace('T', ' '))}</td><td class="r">${esc(money(b.total, t.currency))}</td></tr>`).join('')}</table></div>` : '<div class="muted">ยังไม่มีบิล</div>'}
</details>`).join('') : '<div class="box muted">ยังไม่มีทริป</div>');

const scans = () => (D.scans.length ? `<div class="box scroll"><table><tr><th>เวลา</th><th>ใคร</th><th>ระบบอ่าน</th><th class="r">ใช้เวลา</th><th>บันทึกเป็นบิล</th></tr>
  ${D.scans.map(s => `<tr><td>${esc(when(s.at))}</td><td>${esc(s.user)}</td><td>${esc(s.engine)}</td><td class="r">${s.ms ? `${(s.ms / 1000).toFixed(1)} วิ` : '—'}</td><td>${s.saved ? '✓' : '—'}</td></tr>`).join('')}</table></div>` : '<div class="box muted">ยังไม่เคยสแกน</div>');

function render() {
  const s = D.system, c = D.counts;
  const open = [...root.querySelectorAll('details')].map(d => d.open);
  const stat = (label, value) => `<div class="stat"><span class="tiny">${label}</span><b>${value}</b></div>`;
  root.innerHTML = `
    <div class="head"><h1>TripSplit Backoffice</h1><button class="btn sm soft" data-act="reload">รีเฟรช</button><button class="btn sm ghost" data-act="admin-logout">ออกจากแอดมิน</button><a class="btn sm ghost" href="/">กลับแอป</a></div>
    <div class="stats">${stat('ผู้ใช้', c.users)}${stat('ทริป', c.trips)}${stat('บิล', c.bills)}${stat('การโอน', c.payments)}</div>
    <h2>โดนล็อก</h2>${locks()}
    <h2>ผู้ใช้</h2>${users()}
    <h2>ทริปและบิล</h2>${trips()}
    <h2>สถานะระบบ</h2>
    <div class="box"><div class="adm-row"><span class="grow">AI อ่านบิล (${esc(s.engine)})</span><span class="badge ${s.ai ? 'ok' : 'bad'}">${s.ai ? 'ใช้งานได้' : 'ใช้ไม่ได้'}</span></div>
      <div class="tiny">เปิดมาแล้ว ${dur(s.uptime)} · ฐานข้อมูล ${mb(s.dbBytes)} · รูปบิล ${s.photos} รูป (${mb(s.photoBytes)}) · สแกนทั้งหมด ${c.scans} ครั้ง</div></div>
    <h2>สแกนล่าสุด</h2>${scans()}`;
  root.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
}

root.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id, key } = el.dataset;
  const name = id && D.users.find(u => u.id === +id)?.name;
  try {
    if (act === 'admin-logout') await call('/api/admin/logout', {});
    if (act === 'unlock') await call('/api/admin/unlock', { key });
    if (act === 'unlock-all') await call('/api/admin/unlock', { all: true });
    if (act === 'reset') {
      if (!confirm(`รีเซ็ต PIN ของ ${name}? PIN เดิมจะใช้ไม่ได้ และจะถูกออกจากระบบ`)) return;
      tempPin = { id: +id, ...await call(`/api/admin/users/${id}/reset-pin`, {}) };
    }
    if (act === 'delete') {
      const p = await call(`/api/admin/users/${id}/delete`);
      const lines = [`ลบบัญชี "${p.name}" — กู้คืนไม่ได้`];
      if (p.solo.length) lines.push(`ทริปที่มีคนเดียว จะถูกลบทิ้ง: ${p.solo.join(', ')}`);
      if (p.money.length) lines.push(`ทริปที่มีบิลร่วมกับคนอื่น: ${p.money.join(', ')} → ลบข้อมูลส่วนตัว แต่เก็บยอดเงินไว้`);
      if (p.clean.length) lines.push(`ออกจากทริป: ${p.clean.join(', ')}`);
      const typed = prompt(`${lines.join('\n')}\n\nพิมพ์ชื่อ ${p.name} เพื่อยืนยัน`);
      if (typed === null) return;
      await call(`/api/admin/users/${id}/delete`, { confirm: typed });
    }
    if (act === 'logout') {
      if (!confirm(`ให้ ${name} ออกจากระบบ?`)) return;
      await call(`/api/admin/users/${id}/logout`, {});
    }
    await load();
  } catch (err) { alert(err.message); }
});

load();
