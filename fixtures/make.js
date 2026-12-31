// Writes the expected answers for the Swift tests, so that the phone and the server always count and read alike.
//   node fixtures/make.js        after a change in server/split.js or in the reader in server/receipt.js
const fs = require('fs'), path = require('path');
const { parseReceipt, groupPhotos } = require('../server/receipt');
const split = require('../server/split');
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
const write = (f, v) => fs.writeFileSync(path.join(__dirname, f), JSON.stringify(v, null, 1) + '\n');

fs.copyFileSync(path.join(__dirname, '../server/receipt.js'), path.join(__dirname, '../relay/public/receipt.js'));   // the web page reads receipts too
write('receipts.json', read('texts.json').map(r => {
  const { ok, orphans, lost, ...rest } = parseReceipt(r.text, r.hint);
  return { ...r, want: { ...rest, ok, orphans, lost: lost.length ? lost : undefined } };
}));
write('groups.json', read('texts.json').length && [
  { texts: ['SHOP A\nMILK 20,00\nBREAD 30,00', 'BREAD 30,00\nCHEESE 80,00\nTOTAL 130,00', 'SHOP B\nTEA 40,00\nTOTAL 40,00'] },
  { texts: ['SHOP A\nMILK 20,00\nBREAD 30,00\nEGGS 45,00', 'BREAD 30,00\nEGGS 45,00\nCHEESE 80,00\nTOTAL 175,00'] },
].map(g => ({ ...g, want: groupPhotos(g.texts, 'NOK') })));

// Bills made up with a fixed seed
let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const cases = [];
for (let i = 0; i < 200; i++) {
  const members = Array.from({ length: 2 + rnd(5) }, (_, k) => k + 1 + rnd(3) * 10).filter((v, k, a) => a.indexOf(v) === k).sort((a, b) => a - b);
  const some = () => { const s = members.filter(() => rnd(3) > 0); return s.length ? s : [members[0]]; };
  const total = 1 + rnd(500000), mode = ['items', 'equal', 'shares', 'percent', 'exact'][rnd(5)];
  let cfg = null, items = [];
  if (mode === 'equal') cfg = some();
  if (mode === 'shares') cfg = Object.fromEntries(some().map(u => [u, 1 + rnd(4)]));
  if (mode === 'percent') cfg = Object.fromEntries(some().map((u, _, a) => [u, Math.round(1e5 / a.length) / 1000]));
  if (mode === 'exact') cfg = split.evenSplit(total, some());
  if (mode === 'items') items = Array.from({ length: 1 + rnd(6) }, () => {
    const shares = some(), price = rnd(10) ? 1 + rnd(90000) : -1 - rnd(3000);
    return { price, shares, ...(price > 100 && shares.length > 1 && !rnd(3) ? { fixed: { [shares[0]]: rnd(100) } } : {}) };
  });
  const bill = { total, split_mode: mode, split_json: cfg && JSON.stringify(cfg), claim_open: 0, paid_by: members[rnd(members.length)] };
  const shares = split.shareFor(bill, items, members);
  const bal = split.balances(members, [{ payers: split.payersFor(bill), shares }], []);
  cases.push({ members, total, mode, split: cfg, paid_by: bill.paid_by, items, want: { shares, net: bal.net, transfers: split.settleUp(bal.net) } });
}
write('splits.json', cases);
