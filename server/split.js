// Pure money math. All amounts are integer minor units (x100).

// Split `amount` across `ids` as evenly as possible; leftover units go to the first ids.
function evenSplit(amount, ids) {
  const out = {};
  if (!ids.length) return out;
  const sorted = [...ids].sort((a, b) => a - b);
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const base = Math.floor(abs / sorted.length);
  let rest = abs - base * sorted.length;
  for (const id of sorted) {
    out[id] = sign * (base + (rest > 0 ? 1 : 0));
    if (rest > 0) rest--;
  }
  return out;
}

// Scale a {id: amount} map so it sums to `target`, using largest-remainder rounding.
function scaleTo(map, target) {
  const ids = Object.keys(map);
  const sum = ids.reduce((s, k) => s + map[k], 0);
  if (sum === target || sum === 0) return { ...map };
  const raw = ids.map(k => ({ k, v: (map[k] * target) / sum }));
  const out = {};
  let acc = 0;
  for (const r of raw) { out[r.k] = Math.floor(r.v); acc += out[r.k]; }
  let diff = target - acc;
  raw.sort((a, b) => (b.v - Math.floor(b.v)) - (a.v - Math.floor(a.v)));
  for (let i = 0; diff > 0 && i < raw.length * 2; i++, diff--) out[raw[i % raw.length].k] += 1;
  return out;
}

// One item: people with a fixed amount pay exactly that; the rest of the price is split evenly
// between the others. `fixed` = {userId: minorUnits} (optional).
function itemSplit(price, shares, fixed) {
  const out = {};
  let used = 0;
  for (const u of shares) if (fixed && fixed[u] != null) { out[u] = fixed[u]; used += fixed[u]; }
  const rest = shares.filter(u => out[u] == null);
  return rest.length ? { ...out, ...evenSplit(price - used, rest) } : out;
}

// items: [{price, shares:[userId], fixed?}], total: what was paid.
// Returns {userId: owedAmount} summing exactly to total.
function billShares(items, total) {
  const acc = {};
  for (const it of items) {
    if (!it.shares || !it.shares.length) continue;
    const part = itemSplit(it.price, it.shares, it.fixed);
    for (const [u, v] of Object.entries(part)) acc[u] = (acc[u] || 0) + v;
  }
  return scaleTo(acc, total);
}

// Who consumed what for one bill, for every split mode:
//   items   — per-item shares (scaled to total). While "claiming" is open, unclaimed items are
//             split between everyone until people pick their own.
//   equal   — cfg = [userId]               (default: all members)
//   shares  — cfg = {userId: weight}       (e.g. 2 : 1)
//   percent — cfg = {userId: percent}
//   exact   — cfg = {userId: minorUnits}   (must add up to total)
function shareFor(bill, items, memberIds) {
  const mode = bill.split_mode || 'items';
  let cfg = null;
  try { cfg = bill.split_json ? JSON.parse(bill.split_json) : null; } catch { cfg = null; }
  const valid = id => memberIds.includes(+id);
  if (mode === 'equal') {
    const ids = (Array.isArray(cfg) && cfg.length ? cfg : memberIds).map(Number).filter(valid);
    return evenSplit(bill.total, ids.length ? ids : memberIds);
  }
  if (mode === 'shares' || mode === 'percent' || mode === 'exact') {
    const map = {};
    for (const [u, v] of Object.entries(cfg || {})) if (valid(u) && Number(v) > 0) map[u] = mode === 'exact' ? Math.round(Number(v)) : Number(v) * 1e6;
    if (!Object.keys(map).length) return evenSplit(bill.total, memberIds);
    if (mode === 'exact') return map;
    for (const k of Object.keys(map)) map[k] = Math.round(map[k]);
    return scaleTo(map, bill.total);
  }
  const list = items.map(it => ({ ...it, shares: it.shares?.length ? it.shares : (bill.claim_open ? memberIds : []) }));
  return billShares(list, bill.total);
}

// Who paid: {userId: minorUnits}. Several payers live in payers_json, else paid_by paid it all.
function payersFor(bill) {
  try {
    const p = bill.payers_json ? JSON.parse(bill.payers_json) : null;
    if (p && Object.keys(p).length) return Object.fromEntries(Object.entries(p).map(([u, v]) => [u, Math.round(Number(v))]));
  } catch { /* fall through */ }
  return { [bill.paid_by]: bill.total };
}

// bills: [{payers, total, shares}], payments: [{from_user,to_user,amount}]
// Returns {net: {userId: +owedToThem / -theyOwe}, spent: {userId: consumed}}
function balances(memberIds, bills, payments) {
  const net = {}, spent = {}, paid = {};
  for (const id of memberIds) { net[id] = 0; spent[id] = 0; paid[id] = 0; }
  for (const b of bills) {
    for (const [u, v] of Object.entries(b.payers || { [b.paid_by]: b.total })) {
      net[u] = (net[u] || 0) + v;
      paid[u] = (paid[u] || 0) + v;
    }
    for (const [u, v] of Object.entries(b.shares)) {
      net[u] = (net[u] || 0) - v;
      spent[u] = (spent[u] || 0) + v;
    }
  }
  for (const p of payments) {
    net[p.from_user] = (net[p.from_user] || 0) + p.amount;
    net[p.to_user] = (net[p.to_user] || 0) - p.amount;
  }
  return { net, spent, paid };
}

// Greedy minimal-ish set of transfers to settle `net`.
function settleUp(net) {
  const debtors = [], creditors = [];
  for (const [u, v] of Object.entries(net)) {
    if (v < 0) debtors.push({ u: +u, v: -v });
    else if (v > 0) creditors.push({ u: +u, v });
  }
  debtors.sort((a, b) => b.v - a.v);
  creditors.sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].v, creditors[j].v);
    if (amt > 0) out.push({ from: debtors[i].u, to: creditors[j].u, amount: amt });
    debtors[i].v -= amt; creditors[j].v -= amt;
    if (debtors[i].v === 0) i++;
    if (creditors[j].v === 0) j++;
  }
  return out;
}

module.exports = { evenSplit, scaleTo, itemSplit, billShares, shareFor, payersFor, balances, settleUp };
