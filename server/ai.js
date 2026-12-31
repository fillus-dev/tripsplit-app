// Receipt reading for the website. Pick a reader with AI_PROVIDER:
//   off        no reader; people type the lines themselves (default)
//   ollama     open models on your own machine, nothing leaves it (glm-ocr + qwen3)
//   openai     any server that speaks the OpenAI chat API with pictures (needs OPENAI_BASE_URL and OPENAI_MODEL)
//   anthropic  the Claude API (needs ANTHROPIC_API_KEY)
// The iPhone app does not need any of this: it reads receipts on the phone.
// Item names are never translated: they stay exactly as printed on the receipt.
'use strict';

const trim = s => s.replace(/\/$/, '');
const OLLAMA = trim(process.env.OLLAMA_URL || 'http://ollama:11434');
const OCR_MODEL = process.env.OCR_MODEL || 'glm-ocr';
const TEXT_MODEL = process.env.TEXT_MODEL || 'qwen3:4b-instruct';
const OPENAI = {
  key: process.env.OPENAI_API_KEY || '',        // may stay empty for a server at home
  model: process.env.OPENAI_MODEL || '',
  base: trim(process.env.OPENAI_BASE_URL || ''),   // up to and including /v1
};
const ANTHROPIC = {
  key: process.env.ANTHROPIC_API_KEY || '',
  model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
  base: trim(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'),
};
const WANTED = (process.env.AI_PROVIDER || 'off').toLowerCase();
const READY = { ollama: true, openai: !!(OPENAI.base && OPENAI.model), anthropic: !!ANTHROPIC.key };
if (WANTED !== 'off' && !READY[WANTED]) console.warn(`[scan] AI_PROVIDER=${WANTED} is unknown or not fully set up, receipt reading is off`);
const PROVIDER = READY[WANTED] ? WANTED : 'off';

const LANG_NAMES = { en: 'English', th: 'Thai', no: 'Norwegian (bokmål)' };
const CATS = ['food', 'drink', 'shop', 'transport', 'stay', 'fun', 'home', 'other'];

// ---------------------------------------------------------------------------------------------
// Ollama helpers — one GPU, so every call goes through a single queue
let gpuChain = Promise.resolve();
function gpu(fn) {
  const p = gpuChain.then(fn, fn);
  gpuChain = p.catch(() => {});
  return p;
}
async function ollamaChat(body, timeoutMs) {
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ stream: false, keep_alive: '30m', ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`ollama ${r.status}: ${j.error || 'error'}`);
  return j;
}

let availCache = { t: 0, ok: false };
async function available() {
  if (PROVIDER !== 'ollama') return PROVIDER !== 'off';
  if (Date.now() - availCache.t < 60e3) return availCache.ok;
  try {
    const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    const names = (j.models || []).map(m => m.name);
    availCache.ok = names.some(n => n.startsWith(OCR_MODEL)) && names.some(n => n.startsWith(TEXT_MODEL));
  } catch { availCache.ok = false; }
  availCache.t = Date.now();
  return availCache.ok;
}

// ---------------------------------------------------------------------------------------------
// 1) OCR
async function ocr(b64) {
  const j = await gpu(() => ollamaChat({
    model: OCR_MODEL,
    options: { temperature: 0, num_ctx: 8192, num_predict: 3000 },
    messages: [{ role: 'user', content: 'Text Recognition:', images: [b64] }],
  }, 60e3));
  return redact(j.message?.content || '');
}
// Drop payment-card lines (masked numbers, terminal refs) — we never need or keep them
const redact = text => text.split('\n')
  .filter(l => !/\*{4}|\b(AID|TVR|TSI|ARC|Term(inal)?\s*:|Ref(nr)?\s*[:/])/i.test(l))
  .join('\n');

// ---------------------------------------------------------------------------------------------
// 2) Rule-based parser (Nordic receipts: "NAME 123,45", qty lines "2st*74,85 149,70")
// The app has the same reader in ios/Core (ReceiptParser.swift). Change both, then run "node fixtures/make.js".
const word = list => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const PRICE = /(?:^|\s)(-?\s?[$€£฿]?\s?-?(?:\d{1,3}(?:[ .,'\u00a0]\d{3})+|\d+)[,.]\d{2})['’`´]?(-(?!\S))?(?:\s+-)?\s*(?:kr|nok|sek|dkk|eur|usd|gbp|thb|chf|€|฿|บาท|,-)?\s*[A-Z]?\s*$/i;
const INT_PRICE = /(?:^|\s)[¥￥₩]?\s?(-?\d{1,3}(?:[,.]\d{3})+|-?\d{2,7})\s*(?:円|원|yen|krw|jpy)?\s*$/i; // zero-decimal currencies
const TOTAL = word('totalt?|totale|total|sum|summa|summe|totalbeløp|totalsum|estimert\\s*kostnad|betale|att\\s*betala|betalt|amount\\s*due|to\\s*pay|totaal|gesamt|gesamtbetrag|zu\\s*zahlen|net\\s*à\\s*payer|importe');
const TOTAL_ASIAN = /合計|お会計|합계|รวมทั้งสิ้น|ยอดรวม|ยอดสุทธิ|รวมเงิน/;
const NOT_TOTAL = /rabatt|discount|ส่วนลด|小計|s?u?b[\s-]?total|mellomsum|delsum|^\s*(mva|moms|vat|netto|net)(?![\p{L}\p{N}])/iu;
const isTotal = l => (TOTAL.test(l) || TOTAL_ASIAN.test(l)) && !NOT_TOTAL.test(l);
const SKIP = word('s?u?b[\\s-]?total|delsum|mellomsum|mva|moms|vat|mwst|tva|iva|tax\\s*incl|netto|brutto|summering|spart|sparte|sparat|du\\s*sparer|kortköp|kortkjøp|bankkort|kontant|tillbaka|växel|veksel|change|cash|card|visa|mastercard|amex|belopp|bel[øo]p|rabatter\\s*detta|avrunding|öresavrundning|tips?\\s*suggest');
const SKIP_ASIAN = /小計|ภาษี|เงินสด|เงินทอน/;
const isSkip = l => SKIP.test(l) || SKIP_ASIAN.test(l);
const QTY_ONLY = /^\s*\d+(?:[.,]\d+)?\s*(?:(?:st|stk|pcs|x|kg)?\s*[x×*]\s*(?:kr\s*)?|(?:st|stk|pcs)\s*[aáà@]\s*)\d/i;
const DETAIL = /^\s*(antall|rabatt)\s*:|\d{8}|\/\s?(stk?|kg|pcs)\s*$|\d[.,]\d{2}\s*\)\s*$|^\s*\(\s*\d+(?:[.,]\d+)?\s*[x×*].*\)\s*$/i;   // about another line, or a bar code
const DETAIL_PRICED = /^(antall|rabatt)\s*:.*\d[.,]\d{2}/i;   // and the price of the line landed on it
const HEADER = /(kvittering|kvitto|receipt).*\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/i;   // "Salgskvittering 1204 28.12.2026 16:30"
const QTY_PART = /^\d+\s*(st|stk|pcs)\s*[aáàâ@]?$/i;   // "2 stk á", when the rest of the line was read apart
const VAT_COLUMN = /\b(vare|varer|beskrivelse|artikkel)\b.*\bmva\b/i;   // "VARE  MVA%  SUM"
const CARD_PAID = /^(kort\s?betaling|terminal\s?betaling|betalings?terminal|bank\s?axept|bank)\s*(\(\s*emv\s*\))?\s*:?\s*(nok|kr)?$/i;
const BEHIND = /\s+(?:0|12|15|25)\s?%$|\s{2,}\d+[.,]\d{2}\s*kr\s?\/\s?(?:stk?|kg)$|\s*\(\D?\d+[.,]\d{2}\)$/i;   // "BANANAS 15%", "CUCUMBER  28.90 kr/stk", "Cola (@64,00)"
const COUNT_LINE = /^antall\s*:/i;
const IN_BRACKETS = /^\(\s*\d+(?:[.,]\d+)?\s*[x×*].*\)$/i;   // "(1 x 19,90)"
const TIMES = /^\s*(\d+)\s*(?:st|stk|pcs)?\s*[x×*]\s*(\d+[.,]\d{2})(?!\d)/i;
const MIX = /^su[mn]\s+[mn]ix(?![\p{L}\p{N}])/iu;   // the price of a group of lines whose own prices are in brackets
const PAY = word('bank|bank\\s?axept|kort|kort\\s?betaling|betalingsterminal|vipps|swish|bankkort|card|visa|mastercard|amex|cash|kontant');
const TIP = /^\s*(tips?|driks)\s*:?\s*$/i;
const SIZE = /^\d+\s?(g|kg|ml|cl|dl|l|cm|pk|stk)(?![\p{L}\p{N}])|^\d+\s?x\s?\d+\s?(g|kg|ml|cl|dl|l)(?![\p{L}\p{N}])/u;   // "100g", "5x140g"
const PACK = /^\d+\s?x\s?\d+\s?(g|kg|ml|cl|dl|l)(?![\p{L}\p{N}])/u;
const CONTINUES = { test: l => /^\p{Ll}/u.test(l) || SIZE.test(l) };   // the second half of a long name
const PROMO = /^(wow\s*pris|kampanj|kampanje|tilbud|erbjudande|extrapris|medlemspris|klubbpris|superpris|veckans\s*pris|ukens\s*pris|lavpris|nedsatt|rea)(?![\p{L}\p{N}])/iu;
const LETTER = /[a-zà-ÿæøåäöü฀-๿぀-鿿가-힯]/i;
const ZERO_DEC = new Set(['JPY', 'KRW', 'ISK', 'HUF', 'IDR', 'VND', 'CLP']);

function toNum(s, zeroDec) {
  s = s.replace(/[^\d,.-]/g, '');
  if (zeroDec) return Number(s.replace(/[,.]/g, ''));
  const cut = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));   // the last one is the decimal point
  return Number(cut < 0 ? s : `${s.slice(0, cut).replace(/[,.]/g, '')}.${s.slice(cut + 1)}`);
}

// Every amount printed in the OCR text, as minor units (abs). "2 071.55", "1.412,78", "3185,00" → 207155, 141278, 318500.
// Used to catch an AI that "reads" a total that is not in the photo at all.
function amountsIn(text) {
  const t = String(text || '')
    .replace(/(\d)[\s\u00a0\u202f'](?=\d{3}(?:[.,]\d{1,2})?(?!\d))/g, '$1')       // 2 071.55 → 2071.55
    .replace(/(\d)[.,](?=\d{3}[.,]\d{1,2}(?!\d))/g, '$1')                        // 1.412,78 → 1412,78
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2');                                   // 1412,78 → 1412.78
  const out = new Set();
  for (const m of t.matchAll(/\d+(?:\.\d{1,2})?/g)) out.add(Math.round(Number(m[0]) * 100));
  return out;
}
const inText = (set, v) => v != null && set.has(Math.round(Math.abs(v) * 100));
// The total must be printed somewhere in the text. If not, fall back to the sum of the lines and flag the bill.
function verifyTotal(rc, text) {
  if (!text) return rc;
  const set = amountsIn(text), sum = Math.round(rc.items.reduce((a, i) => a + i.price, 0) * 100) / 100;
  const missing = rc.items.filter(i => !inText(set, i.price)).length;   // lines whose price is not in the photo
  if (missing) rc.check = true;
  if (rc.total != null && !inText(set, rc.total)) {
    rc.total_read = rc.total; rc.total_seen = false; rc.check = true;
    rc.total = rc.items.length ? sum : null;
  } else if (rc.total != null) rc.total_seen = true;
  return rc;
}

function detectCurrency(text, hint) {
  const m = text.match(/\b(NOK|SEK|DKK|EUR|USD|GBP|JPY|THB|KRW|ISK|CHF|PLN)\b/);
  if (m) return m[1];
  if (/[¥￥円]/.test(text)) return 'JPY';
  if (/₩|원/.test(text)) return 'KRW';
  if (/฿|บาท/.test(text)) return 'THB';
  if (/€/.test(text)) return 'EUR';
  if (/£/.test(text)) return 'GBP';
  return hint || null;
}

// "LøK", "KJøTTDEIG": small letters inside a word in capitals are read wrong
const capitals = s => s.replace(/\p{L}{3,}/gu, w => { const up = (w.match(/\p{Lu}/gu) || []).length; return /^\p{Lu}/u.test(w) && up * 2 > w.length ? w.toUpperCase() : w; });

function parseReceipt(text, currencyHint) {
  const currency = detectCurrency(text, currencyHint);
  const zeroDec = ZERO_DEC.has(currency);
  let items = [], total = null, paid = null;
  let orphan = null, orphans = 0;   // orphan = product line printed without a price
  let last = null;     // the name that a price on a line of its own belongs to
  let open = [];       // names without a price since the last item
  let held = [];       // prices on a line of their own, printed before their name
  let next = null;     // what a price on a line of its own is after "Total" or "VAT"
  let label = null;    // "TILBUD VITAMILK Soy milk": a promo label, or the first half of a name
  let first = null, joins = 0;   // what may be the first half of the first name, and how often this receipt breaks its names
  let vatColumn = false, vat = [], card = [];   // the VAT table and the payment, for when the line with the total was not read
  let counted = false, twice = null;   // "1", "799,00", "799,00": a number, the price of one and the price of the line
  let closed = false;   // below the total or the payment
  const cents = v => Math.round(v * 100);
  const sum = () => items.reduce((a, i) => a + cents(i.price), 0);
  const amount = m => (!zeroDec && m[2] ? -Math.abs(toNum(m[1])) : toNum(m[1], zeroDec));   // "10,00-" is a discount
  const match = l => l.match(zeroDec ? INT_PRICE : PRICE);
  const clean = l => l.replace(/[|*]+/g, ' ').trim();
  const oneDigit = (a, b) => { const x = String(cents(a)), y = String(cents(b)); return x.length === y.length && [...x].filter((c, i) => c !== y[i]).length === 1; };
  const add = (name, price, m, above, times) => {
    name = capitals(name.replace(BEHIND, '') || name);
    const alt = !zeroDec && m && m[1].match(/^\s*\d{1,2} (\d{3}[.,]\d{2})$/);   // "PRINTER 1 399,00" can be one printer for 399
    items.push({ name, price, alt: alt ? toNum(alt[1]) : times && oneDigit(times, price) ? times : undefined, above: above && above.orphan && above.name.length >= 20 ? above : undefined });
    last = next = twice = null; open = []; counted = false;
  };
  const found = o => {   // it has a price after all
    if (o.orphan) orphans--;
    if (orphan === o) orphan = null;
    if (o.front && !items.length) first = o.front;
  };
  const goesOn = (l, o) => CONTINUES.test(l) && (!CONTINUES.test(o.name) || (SIZE.test(l) && !/\s/.test(l)));
  const lines = text.split('\n');
  const firstSep = lines.findIndex(l => /^\s*[-=_]{8,}\s*$/.test(l));
  let end = lines.length;
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx], line = clean(raw);
    if (!line) continue;
    const m = match(line);
    const inside = firstSep >= 0 ? idx > firstSep : items.length > 0;   // in the item area, after the header line
    if (label && label.idx === idx - 1 && CONTINUES.test(line)) {
      last = { ...label, at: items.length, orphan: inside };
      if (inside) { orphan = last; orphans++; open.push(last); }
    }
    if (QTY_ONLY.test(raw) && !PACK.test(line)) {   // "2st*18,50 37,00": the price of the line above when that had none, otherwise only a detail
      const t = !zeroDec && raw.match(TIMES);   // "3 * 19,99  58,97" is 59,97
      if (m && last) { found(last); add(last.name, amount(m), null, last.above, t ? cents(t[1] * toNum(t[2])) / 100 : null); }
      continue;
    }
    if (VAT_COLUMN.test(line)) vatColumn = true;
    if (!m) {
      if (QTY_PART.test(line)) { if (last && last.idx === idx - 1) last.idx = idx; continue; }
      if (DETAIL.test(raw) || /^[-=_\s]+$/.test(line)) continue;
      if (isTotal(line) || isSkip(line)) { next = isTotal(line) ? 'total' : 'skip'; last = null; continue; }
      if (closed) continue;
      if (!LETTER.test(line)) { if (/^\d{1,3}$/.test(line)) counted = true; continue; }
      if (PROMO.test(line) && line.length <= 40 && /\p{L}{3}/u.test(line.replace(PROMO, '')) && !line.includes('%')) label = { name: line, idx };
      if (line.length > 40 || PROMO.test(line) || /^(rabatter|discounts?)\s*$/i.test(line) || (items.length && line.length < 2)) continue;
      next = null; counted = false;
      if (inside && held.length) { add(line, held.shift()); continue; }
      // "Antall: 2 stk 100,50" was nobody's price: from there on every price landed one line too high, down to this name without one.
      const slip = items.findIndex(i => COUNT_LINE.test(i.name));
      if (inside && slip >= 0 && items.length - slip <= 12) {
        const names = [...items.slice(slip + 1).map(i => i.name), line];
        items.splice(slip).forEach((i, k) => add(names[k], i.price));
        continue;
      }
      const near = last && last.idx === idx - 1 ? last : null;
      if (near && near.orphan && goesOn(line, near)) {
        last.name += ' ' + line; last.idx = idx; joins++;
        continue;
      }
      last = { name: line, at: items.length, idx, orphan: inside, above: near, front: near && !inside && goesOn(line, near) ? near.name : null };
      if (inside) { orphan = last; orphans++; open.push(last); }
      continue;
    }
    let price = amount(m);
    if (!Number.isFinite(price)) continue;
    let name = line.slice(0, m.index)
      .replace(/\s*\d+(?:[.,]\d+)?\s*(?:st|stk|pcs)?\s*[x×*]\s*\d+(?:[.,]\d{2})?\s*$/i, '')
      .replace(/^\d{1,2}[.,]00\s+(?=\S)/, '')   // "1.00 Soup": how many
      .trim();
    if (!name && !zeroDec) {   // a price on a line of its own
      if (next === 'total') { total = price; end = idx + 1; break; }
      if (next === 'skip' || twice === price) { next = twice = null; continue; }
      if (last) { const again = counted ? price : null; found(last); add(last.name, price, null, last.above); twice = again; }
      else if (items.length) held.push(price);
      continue;
    }
    if (vatColumn) {   // "WASHING POWDER 25 129,00": 25 % VAT, not 25 thousand
      const own = m[1].match(/^\s*(?:12|15|25) (\d{3}[.,]\d{2})$/);
      if (own) { price = toNum(own[1]); m[1] = own[1]; } else name = name.replace(/\s+(?:0|12|15|25)\s*%?$|\s{2,}\d{1,4}\s*%?$/, '');
    }
    if (HEADER.test(name)) continue;
    const parts = (name.match(/\d+(?:[ .]\d{3})*[.,]\d{2}(?!\d)/g) || []).map(p => cents(toNum(p)));
    if (IN_BRACKETS.test(name) && !last && items.length) {   // "(1 x 19,90)  44,90": the price of the name below
      if (cents(price) !== cents(items[items.length - 1].price)) held.push(price);
      continue;
    }
    if (parts.length && !/\p{L}{3}/u.test(name)) {   // only amounts: "49,90 kr  99,80" is about the name above, "395,46 91,04 486,50" is the VAT table
      if (isVatRow(name, cents(price))) { vat.push(cents(price)); last = null; }
      else if (last) { found(last); add(last.name, price, null, last.above); }
      continue;
    }
    if (DETAIL_PRICED.test(name)) {
      if (last) { found(last); add(last.name, price, null, last.above); } else if (items.length) held.push(price);
      continue;
    }
    if (MIX.test(line)) {
      const of = open[0] || last;
      open.forEach(found);
      add(of ? of.name : name, price);
      continue;
    }
    if (isTotal(line)) { total = price; end = idx + 1; break; }
    if (items.length && PAY.test(line) && sum() === cents(price)) { paid = paid || { price, items: items.length, orphans }; continue; }
    if (items.length && CARD_PAID.test(name)) {
      if (items.length > 2 && cents(items[items.length - 1].price) === cents(price)) items.pop();   // the line with the total, misread
      card.push(cents(price)); last = null; closed = true; continue;
    }
    if (closed) continue;
    if (isSkip(line) || !name) { last = null; continue; }
    if (/^(\d{1,2}[:.]\d{2}|(kl|klokken|tid|time)[.:]?$)/i.test(name) || /\d{4}-\d{2}-\d{2}/.test(line)) continue; // times / dates
    let above = last && last.idx === idx - 1 ? last : null;
    if (above && (!LETTER.test(name) || (above.orphan && goesOn(name, above)))) {
      found(above); name = above.name + ' ' + name; above = above.above; joins++;
    } else if (above && !items.length && goesOn(name, above)) first = above.name;
    if (!LETTER.test(name)) continue;
    if (price === 0) { last = null; continue; }
    // Tilted photo: OCR put every price one line too high, from a price-less product line down to a
    // promo label ("WOW PRIS") that normally has no price → move those prices back down one line.
    if (PROMO.test(name) && orphan && items.length - orphan.at <= 12) {
      const run = items.splice(orphan.at);
      const names = [orphan.name, ...run.map(r => r.name)], prices = [...run.map(r => r.price), price];
      found(orphan);
      names.forEach((n, k) => add(n, prices[k]));
      continue;
    }
    add(name, price, m, above);
  }
  if (total === null && paid) { total = paid.price; items = items.slice(0, paid.items); orphans = paid.orphans; }   // no total, only the payment
  if (total === null) total = totalFrom(vat, card, sum());
  if (total !== null) {
    const off = () => cents(total) - sum();
    const alt = items.reduce((a, i) => a + (i.alt ? cents(i.price) - cents(i.alt) : 0), 0);
    if (alt && off() === -alt) items.forEach(i => { if (i.alt) i.price = i.alt; });
    if (held.length && off() === held.reduce((a, p) => a + cents(p), 0)) held.forEach(p => { items.push({ name: '?', price: p }); orphans++; });
    // A tip written below the total
    const tips = lines.slice(end).map(clean).map(l => [l, match(l)]).filter(([l, m]) => m && TIP.test(l.slice(0, m.index))).map(([, m]) => amount(m));
    if (items.length && tips.length === 1 && tips[0] > 0 && (off() === 0 || off() === cents(tips[0]))) {
      if (off() === 0) total = (cents(total) + cents(tips[0])) / 100;
      items.push({ name: 'Tips', price: tips[0] });
    }
  }
  // The first name can start above the first price. Believed when other names on this receipt go over two lines.
  if (first && joins && items.length) items[0].name = first + ' ' + items[0].name;
  // All prices are there, so a long line without one is the first half of the name below it.
  if (total !== null && sum() === cents(total)) items.forEach(i => { if (i.above) { i.name = i.above.name + ' ' + i.name; orphans--; } });
  items.forEach(i => { delete i.alt; delete i.above; });
  return {
    items, total, sum: sum() / 100, currency, orphans,
    ok: total !== null && items.length > 0 && sum() === cents(total),
    ...detectWhen(text),
    store: detectStore(text),
  };
}

// "25 317,20 79,30 396,50": the VAT percent, what is taxed, the VAT, and both together.
function isVatRow(before, all) {
  const parts = before.match(/\d+(?:[ .]\d{3})*[.,]\d{2}(?!\d)/g) || [];
  if (parts.length < 2) return false;
  const [net, tax] = parts.slice(-2), cents = s => Math.round(toNum(s) * 100);
  return [net, net.replace(/^\d+ /, '')].some(n => cents(n) + cents(tax) === all);   // "25 317,20" is not 25 thousand
}
// The VAT table has a line for every rate and mostly one for all of them, and any of those can be missing.
function totalFrom(vat, card, sum) {
  const all = vat.reduce((a, v) => a + v, 0), most = Math.max(0, ...vat);
  const may = [...(all === 2 * most ? [] : [all]), most, ...card].filter(v => v > 0);
  return may.length ? may.reduce((a, v) => (Math.abs(v - sum) < Math.abs(a - sum) ? v : a)) / 100 : null;
}

function detectWhen(text) {
  let date = null, time = null;
  let m = text.match(/\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/);
  if (m) date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  else if ((m = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|\d{2})\b/) || text.match(/\b([0-3]?\d) ([01]?\d) (20\d{2})\b/))) {   // also "28 12 2026"
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    date = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  // 12/25/2026: the month comes first in the USA
  if (date && +date.slice(5, 7) > 12 && +date.slice(8) <= 12) date = `${date.slice(0, 5)}${date.slice(8)}-${date.slice(5, 7)}`;
  if (date && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) date = null;
  m = text.match(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])/)
    || text.match(/(?:kl|klokken|tid|time)[.:]?\s*([01]?\d|2[0-3])\.([0-5]\d)(?!\d|\.\d)/i);   // 17.42 alone could be a price
  if (m) {
    const half = text.slice(m.index + m[0].length).match(/^\s*([ap])\.?m\b/i);   // 1:05 PM
    const h = half && +m[1] <= 12 ? +m[1] % 12 + (half[1].toLowerCase() === 'p' ? 12 : 0) : +m[1];
    time = `${String(h).padStart(2, '0')}:${m[2]}`;
  }
  return { date, time };
}

function detectStore(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 6);
  const good = lines.filter(l => LETTER.test(l) && !PRICE.test(l) && !INT_PRICE.test(l) && !/org\.?\s*n|tel|www|http|@|kvitto|kvittering|datum|dato|kassa|kassør|kassör|\d{5,}/i.test(l) && l.length <= 40);
  return good.length ? good[0].replace(/\s+/g, ' ') : null;
}

// Photos are parts of long receipts and/or separate receipts. A photo whose text contains a
// total line closes the receipt; photos before it are earlier parts of the same receipt.
function groupPhotos(texts, currencyHint) {
  const receipts = [];
  let buf = [];
  texts.forEach((txt, i) => {
    buf.push({ i: i + 1, txt });
    if (parseReceipt(txt, currencyHint).total !== null) { receipts.push(buf); buf = []; }
  });
  if (buf.length) receipts.push(buf);
  return receipts.map(parts => ({ photos: parts.map(p => p.i), text: mergeOverlap(parts.map(p => p.txt)) }));
}
function mergeOverlap(texts) {
  let lines = texts[0].split('\n');
  for (const t of texts.slice(1)) {
    const next = t.split('\n');
    let cut = 0;
    for (let k = Math.min(15, lines.length, next.length); k >= 2; k--) {
      if (lines.slice(-k).join('\n').trim() === next.slice(0, k).join('\n').trim()) { cut = k; break; }
    }
    lines = lines.concat(next.slice(cut));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// 3) Fallback: let the text model structure the OCR text
const STRUCT_SCHEMA = {
  type: 'object', required: ['store', 'date', 'time', 'currency', 'items', 'total'],
  properties: {
    store: { type: ['string', 'null'] }, date: { type: ['string', 'null'] }, time: { type: ['string', 'null'] },
    currency: { type: 'string' }, total: { type: ['number', 'null'] },
    items: { type: 'array', items: { type: 'object', required: ['name', 'price'], properties: { name: { type: 'string' }, price: { type: 'number' } } } },
  },
};
const STRUCT_PROMPT = `You get the OCR text of ONE shop/restaurant receipt. Return JSON with every purchased line.
- price = the line total actually charged (qty × unit price). A line "2st*74,85 149,70" means qty 2 × 74.85 = 149.70.
- Discounts/coupons/deposit refunds (rabatt, kampanj, pant retur, 割引) are separate items with NEGATIVE price. Bottle/can deposit (pant) charged is a normal item.
- If tax is added on top (US sales tax, 外税), add ONE tax item. If prices include VAT (MVA, moms, 税込), do not.
- Skip subtotal, VAT tables, payment/card lines, change, points.
- Vouchers, gift cards, credits and prepaid amounts (voucher, betalingsvoucher, gavekort, kupong, tilgode, depositum trukket) are NEGATIVE items.
- A heading with a sum over a group of lines (e.g. "Leie 2 071.55" above its lines) is a subtotal: skip it, keep the lines.
- total = the final amount paid incl. VAT, copied digit by digit from the text. If no final total line is in the text (e.g. only part of a long receipt), total = null. Never compute or guess it.
- Numbers use a dot as decimal separator.`;

async function structure(text, currencyHint) {
  const j = await gpu(() => ollamaChat({
    model: TEXT_MODEL, think: false, format: STRUCT_SCHEMA,
    options: { temperature: 0, num_ctx: 8192, num_predict: 3000 },
    messages: [{ role: 'system', content: STRUCT_PROMPT }, { role: 'user', content: `Currency hint: ${currencyHint || 'unknown'}\n\nOCR text:\n${text}` }],
  }, 75e3));
  const o = JSON.parse(j.message.content);
  const items = (o.items || []).filter(i => i && typeof i.price === 'number' && Number.isFinite(i.price) && i.name).map(i => ({ name: String(i.name).slice(0, 120), price: i.price }));
  const sum = Math.round(items.reduce((a, i) => a + i.price, 0) * 100) / 100;
  return { items, total: typeof o.total === 'number' ? o.total : null, sum, store: o.store || null, date: o.date || null, time: o.time || null, currency: o.currency || null };
}

// ---------------------------------------------------------------------------------------------
// Main entry: images = [base64 jpeg/png/webp without data: prefix]
// Two photos of the SAME receipt (same total + date/time, or same total + store) → one bill.
// Keep the reading that looks cleanest: sums up, fewest price-less lines, most items.
function dedupe(receipts) {
  const out = [];
  for (const r of receipts) {
    const twin = out.find(o => o.total != null && o.total === r.total &&
      ((o.date && o.date === r.date && o.time === r.time) || (o.store && o.store === r.store)));
    if (!twin) { out.push(r); continue; }
    const score = x => (x.check ? 1000 : 0) + (x.orphans || 0) * 10 - x.items.length * 0.01;
    const best = score(r) < score(twin) ? r : twin;
    const merged = { ...best, photos: [...new Set([...twin.photos, ...r.photos])].sort((a, b) => a - b) };
    out[out.indexOf(twin)] = merged;
  }
  return out;
}

async function scanOllama(images, currencyHint) {
  const started = Date.now();
  const texts = [];
  for (const b64 of images) texts.push(await ocr(b64));
  const receipts = [];
  for (const g of groupPhotos(texts, currencyHint)) {
    let p = parseReceipt(g.text, currencyHint), engine = 'rules';
    if (!p.ok) {
      try {
        const s = await structure(g.text, p.currency || currencyHint);
        const sOk = s.total !== null && s.items.length && Math.abs(s.sum - s.total) < 0.015;
        // keep whichever reading is closer to its printed total
        const score = r => (r.total === null || !r.items.length ? Infinity : Math.abs(r.sum - r.total));
        if (sOk || score(s) < score(p)) {
          p = { ...p, ...s, ok: sOk, date: s.date || p.date, time: s.time || p.time, store: p.store || s.store, currency: p.currency || s.currency };
          engine = 'llm';
        }
      } catch (e) { console.warn('[scan] structure fallback failed:', e.message); }
    }
    if (!p.items.length && !p.total) continue;
    receipts.push({
      photos: g.photos, store: p.store, store_th: null, date: p.date, time: p.time,
      currency: p.currency || currencyHint || null, category: storeCategory(p.store),
      total: p.total, items: p.items.map(i => ({ name: i.name, name_th: '', price: i.price })),
      check: !p.ok || (p.orphans || 0) > 0, orphans: p.orphans || 0, engine, ocr: g.text,
    });
    verifyTotal(receipts[receipts.length - 1], g.text);
  }
  return { receipts: dedupe(receipts), ms: Date.now() - started };
}

// ---------------------------------------------------------------------------------------------
// 4) No translation and no explanations: item names stay exactly as printed.

// Shop name → category (so the bill still gets a sensible category without an LLM)
const STORE_CATS = [
  [/rema|kiwi|coop|eurocash|fjellhandel|citygross|tempo\b|meny|spar|joker|bunnpris|extra|obs|ica|willys|hemköp|lidl|netto|føtex|bilka|narvesen|7-eleven|deli de luca|matkroken|oda/i, 'food'],
  [/vinmonopol|systembolag|pub|bar|bryggeri/i, 'drink'],
  [/restaurant|restaurang|kafe|café|cafe|sushi|pizza|burger|mcdonald|max|peppes|egon|kebab|grill|thai|wok|bakeri|baker/i, 'food'],
  [/ikea|clas ohlson|jula|biltema|xxl|elkjøp|power|normal|europris|rusta|nille|søstrene|h&m|cubus|apotek|vitusapotek|boots|kitch|jernia|plantasjen|byggmakker|obs bygg|maxbo|montér/i, 'shop'],
  [/circle k|esso|shell|uno-x|st1|yx|vy|flytoget|ruter|atb|skyss|kolumbus|sas|norwegian|widerøe|taxi|bompeng|easypark|parkering/i, 'transport'],
  [/hotel|hotell|scandic|thon|radisson|airbnb|hostel/i, 'stay'],
  [/kino|nordisk film|billett|ticket|museum|bowling/i, 'fun'],
];
const storeCategory = store => (STORE_CATS.find(([re]) => re.test(store || '')) || [])[1] || null;

// ---------------------------------------------------------------------------------------------
// 5) Readers that take the pictures straight to one bigger model (openai, anthropic)
const scanPrompt = lang => `You read shop/restaurant receipts in any language.
The photos can be (a) several parts of ONE long receipt, top to bottom and possibly overlapping — do not double-count overlapping lines — and/or (b) several DIFFERENT receipts (different shops, dates or totals). Group everything into separate receipts and never mix items between receipts. Order receipts as their first photo appears.
Return ONLY a JSON object, no markdown:
{"receipts": [{"photos": [1-based photo numbers that show this receipt], "store": string|null, "category": "food"|"drink"|"shop"|"transport"|"stay"|"fun"|"other", "date": "YYYY-MM-DD"|null, "time": "HH:MM"|null, "currency": "ISO 4217 code", "items": [{"name": "exactly as printed (do not translate)", "price": number}], "total": number|null}]}
Rules: price = line total (qty × unit). Discounts are NEGATIVE items. Pant charged is an item. Add ONE tax item only if tax is added on top. Skip subtotal, change, payment and VAT lines. Vouchers, gift cards and credits (voucher, gavekort, kupong) are NEGATIVE items. A heading with a sum over a group of lines is a subtotal: skip it. total = final amount paid incl. VAT, copied digit by digit from the receipt; null if the final total is not visible. Never compute or guess it. Numbers use a dot as decimal separator.`;

function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let x = v.replace(/[^\d,.\-−]/g, '').replace('−', '-');
  if (!x || x === '-') return null;
  if (x.lastIndexOf(',') > x.lastIndexOf('.')) x = x.replace(/\./g, '').replace(',', '.');
  else x = x.replace(/,/g, '');
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

async function post(name, url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(75000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${name} ${r.status}: ${j.error?.message || 'error'}`);
  return j;
}
const askAnthropic = async (photos, question, lang) => {
  const content = photos.flatMap((p, i) => [
    { type: 'text', text: `Photo ${i + 1}:` },
    { type: 'image', source: { type: 'base64', media_type: p.type, data: p.data } },
  ]);
  const j = await post('anthropic', `${ANTHROPIC.base}/v1/messages`, { 'x-api-key': ANTHROPIC.key, 'anthropic-version': '2023-06-01' },
    { model: ANTHROPIC.model, max_tokens: 8000, system: scanPrompt(lang), messages: [{ role: 'user', content: [...content, { type: 'text', text: question }] }] });
  return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
};
const askOpenAI = async (photos, question, lang) => {
  const content = photos.flatMap((p, i) => [
    { type: 'text', text: `Photo ${i + 1}:` },
    { type: 'image_url', image_url: { url: `data:${p.type};base64,${p.data}` } },
  ]);
  const j = await post('openai', `${OPENAI.base}/chat/completions`, OPENAI.key ? { authorization: `Bearer ${OPENAI.key}` } : {},
    { model: OPENAI.model, messages: [{ role: 'system', content: scanPrompt(lang) }, { role: 'user', content: [...content, { type: 'text', text: question }] }] });
  return j.choices?.[0]?.message?.content || '';
};

async function scanVision(images, mediaTypes, currencyHint, lang) {
  const started = Date.now();
  const photos = images.map((data, i) => ({ data, type: mediaTypes[i] }));
  const question = `Trip currency hint: ${currencyHint || 'unknown'}. Read the receipt(s).`;
  const text = await (PROVIDER === 'openai' ? askOpenAI : askAnthropic)(photos, question, lang);
  return { receipts: fromModel(text), ms: Date.now() - started };
}
function fromModel(text) {
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return (Array.isArray(json.receipts) ? json.receipts : [json]).map(rc => {
    const items = (rc.items || []).map(i => i && ({ name: String(i.name || ''), name_th: '', price: parseNum(i.price) })).filter(i => i && i.price !== null);
    const total = parseNum(rc.total), sum = items.reduce((a, i) => a + i.price, 0);
    return {
      photos: Array.isArray(rc.photos) ? rc.photos.map(Number).filter(n => Number.isInteger(n) && n >= 1) : [],
      store: rc.store || null, store_th: null, date: rc.date || null, time: rc.time || null,
      currency: rc.currency || null, category: CATS.includes(rc.category) ? rc.category : null, total, items,
      check: total === null || Math.abs(sum - total) >= 0.015, engine: PROVIDER, ocr: null,
    };
  }).filter(rc => rc.items.length || rc.total != null);
}

// images = [base64 without the data: prefix]
const scan = (images, mediaTypes, currencyHint, lang) => (PROVIDER === 'ollama' ? scanOllama(images, currencyHint) : scanVision(images, mediaTypes, currencyHint, lang));

module.exports = {
  PROVIDER, LANG_NAMES, available, scan,
  // exported for tests
  parseReceipt, groupPhotos, mergeOverlap, redact, amountsIn, verifyTotal, storeCategory, fromModel,
};
