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

const { parseReceipt, groupPhotos, mergeOverlap, redact, amountsIn, storeCategory } = require('./receipt');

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
// ---------------------------------------------------------------------------------------------
// 2) The rules are in receipt.js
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
