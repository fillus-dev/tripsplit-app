// Reads a receipt in the browser: PaddleOCR finds the text, and the same rules as in the app make lines and a total of it. The photo is not sent anywhere.
// The same as ios/Core: ReceiptLayout.swift, ReceiptSpots.swift, ScannedReceipt.swift and ScanAllowance.swift. Amounts are in 1/100.
(() => {
  // ---- Pieces of text → lines of the receipt ----
  // A piece is { text, x, y, width, height, angle, trust, spot }: its middle and size in pixels, the angle of its baseline, and its place from 0 to 1.

  const FRONT = /^\(?-?\d{1,4}[.,]?$/, HUNDREDS = /^\d{1,3}$/, CENTS = /^(?:[1lI|L]?([.,])\s?|[1lI|L]?[-\s.,]{0,3})(\d{2})(\)?-?)$/i, REST = /^\d{3}[.,]\d{2}$/;
  const AMOUNT = /^-?\d{1,3}(?: ?\d{3})*[.,]\d{2}$/, FAINT = /^(-?\d{1,4})(?: |[.,] | [.,])(\d{2})$/;
  const least = l => l.reduce((a, b) => Math.min(a, b), Infinity), most = l => l.reduce((a, b) => Math.max(a, b), -Infinity);
  const around = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; };

  /** Prices with wide gaps are found in two pieces: "49" and ",90", or "1" and "128.69". They are one price when they touch. */
  function whole(pieces) {
    const middle = (least(pieces.map(p => p.x - p.width / 2)) + most(pieces.map(p => p.x + p.width / 2))) / 2;
    const join = (all, first, second, room, glue) => {
      const out = [...all];
      for (let i = 0; i < out.length; i++) {
        const a = out[i];
        if (!first.test(a.text)) continue;
        const j = out.findIndex((b, k) => {
          const gap = b.x - b.width / 2 - a.x - a.width / 2;
          return k !== i && second.test(b.text) && gap > -0.6 * a.height && gap < room * a.height && b.x > a.x && Math.abs(b.y - a.y - Math.sin(a.angle) * (b.x - a.x)) < 0.4 * a.height && b.x > middle;
        });
        if (j < 0) continue;
        const b = out[j], l = a.x - a.width / 2, r = b.x + b.width / 2;
        out[i] = { ...a, text: glue(a.text, b.text), x: (l + r) / 2, width: r - l, y: (a.y + b.y) / 2, height: Math.max(a.height, b.height), trust: Math.min(a.trust, b.trust), spot: around(a.spot, b.spot) };
        out.splice(j, 1);
        if (j < i) i--;
      }
      return out;
    };
    const points = join(pieces, FRONT, CENTS, 0.5, (a, b) => { const m = b.match(CENTS); return a.replace(/^[.,]+|[.,]+$/g, '') + (m[1] || '.') + m[2] + m[3]; });
    return join(points, HUNDREDS, REST, 0.9, (a, b) => `${a} ${b}`);
  }
  /** A faint "100.50" is read as "100 50". Only where the other prices have a point too. */
  const withPoints = pieces => (pieces.filter(p => AMOUNT.test(p.text)).length > 2 ? pieces.map(p => ({ ...p, text: p.text.replace(FAINT, '$1.$2') })) : pieces);

  /** The pieces as they would lie on flat paper. A receipt that is held in a hand bends, so every piece slides along the slope of the text around it, to the middle of the photo. */
  function flat(pieces) {
    // Long pieces know best how much the photo is tilted.
    const angles = [...pieces].sort((a, b) => b.width - a.width).slice(0, Math.max(1, Math.floor(pieces.length / 2))).map(p => p.angle).sort((a, b) => a - b), tilt = angles[Math.floor(angles.length / 2)];
    const turned = pieces.map(p => ({ ...p, x: p.x * Math.cos(tilt) + p.y * Math.sin(tilt), y: p.y * Math.cos(tilt) - p.x * Math.sin(tilt), angle: p.angle - tilt }));
    const heights = turned.map(p => p.height).sort((a, b) => a - b), tall = Math.max(heights[Math.floor(heights.length / 2)], 1);
    // One wrong angle must not bend the others, and short pieces have poor ones.
    const guides = turned.filter(p => Math.abs(p.angle) < 0.35 && p.width > 4 * p.height);
    if (guides.length <= 2) return turned;
    const left = least(turned.map(p => p.x - p.width / 2)), right = most(turned.map(p => p.x + p.width / 2)), middle = (left + right) / 2, wide = Math.max(right - left, 1);
    const slope = (x, y) => {
      let sum = 0, all = 1e-9;
      for (const g of guides) {
        const dy = (g.y + (x - g.x) * Math.tan(g.angle) - y) / (2 * tall);   // how far its line passes from here
        const dx = Math.max(0, Math.abs(g.x - x) - g.width / 2) / (0.5 * wide), weight = g.width / wide * Math.exp(-(dy * dy + dx * dx) / 2);
        sum += weight * Math.tan(g.angle); all += weight;
      }
      return sum / all;
    };
    return turned.map(p => {
      const step = (middle - p.x) / 12;
      let y = p.y;
      for (let i = 0; i < 12; i++) y += step * slope(p.x + (i + 0.5) * step, y);
      return { ...p, y };
    });
  }
  /** [{ text, spot, parts }], from the top. */
  function rows(pieces) {
    if (!pieces.length) return [];
    const out = [];
    for (const p of flat(withPoints(whole(pieces))).sort((a, b) => a.y - b.y)) {
      // The nearest line that has room for this piece. Its neighbour on the line counts most, because paper bends.
      let best = null, off = Infinity;
      for (const row of out.slice(-8)) {
        const near = row.reduce((a, b) => (Math.abs(b.x - p.x) < Math.abs(a.x - p.x) ? b : a)), far = Math.abs(near.y - p.y);
        const overlaps = row.some(q => Math.min(q.x + q.width / 2, p.x + p.width / 2) - Math.max(q.x - q.width / 2, p.x - p.width / 2) > 0.3 * Math.min(q.width, p.width));
        if (!overlaps && far < 0.55 * Math.min(near.height, p.height) && far < off) { best = row; off = far; }
      }
      if (best) best.push(p); else out.push([p]);
    }
    const mean = row => row.reduce((n, p) => n + p.y, 0) / row.length;
    return out.sort((a, b) => mean(a) - mean(b)).map(row => {
      row.sort((a, b) => a.x - b.x);
      return { text: row.map(p => p.text).join('  '), spot: row.map(p => p.spot).reduce(around), parts: row };
    });
  }

  // ---- Lines → a receipt ----

  const words = s => new Set((s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || []).filter(w => /\p{L}/u.test(w)));
  const long = s => s.match(/\p{L}{6,}/gu) || [];
  const ALIKE = new Set(['38', '35', '56', '58', '68', '08', '06', '09', '89', '17', '14', '27', '49']);
  /** One digit differs, and those two digits look the same on bad paper: 32,90 and 52,90. */
  function lookAlike(a, b) {
    const x = String(Math.abs(a)), y = String(Math.abs(b));
    if (Math.sign(a) !== Math.sign(b) || x.length !== y.length) return false;
    const other = [...x].map((c, i) => [c, y[i]]).filter(([c, d]) => c !== d);
    return other.length === 1 && ALIKE.has(other[0].sort().join(''));
  }

  /** What a photo shows, or null without any amount: { items: [{ name, price, spot, unsure }], total, currency, date, time, store, category, check }. */
  function receipt(pieces, hint) {
    const lines = rows(pieces), text = Receipt.redact(lines.map(l => l.text).join('\n')), p = Receipt.parseReceipt(text, hint);
    if (!p.items.length && p.total === null) return null;
    const cents = v => Math.round(v * 100);
    const r = { items: p.items.map(i => ({ name: i.name, price: cents(i.price), unsure: false })), total: p.total === null ? null : cents(p.total), currency: p.currency, date: p.date, time: p.time, store: p.store, category: Receipt.storeCategory(p.store), check: !p.ok || p.orphans > 0 };
    [...p.lost].reverse().forEach(o => r.items.splice(o.at, 0, { name: o.name, price: 0, unsure: false }));   // names without a price stay on the list
    locate(r, lines);
    return r;
  }
  /** Finds every item on the photo again, so that a person can compare, and points at the ones that are most likely wrong. */
  function locate(r, lines) {
    const amounts = lines.map(l => Receipt.amountsIn(l.text)), said = lines.map(l => words(l.text)), found = [];
    let from = 0;
    for (const item of r.items) {
      const name = words(item.name), price = Math.abs(item.price), after = lines.map((_, i) => i).slice(from), exact = after.filter(i => amounts[i].has(price));
      let best = null, score = -Infinity;
      // A corrected price is not on the photo as such: "58,97" for 59,97.
      for (const i of !price ? after.filter(i => [...name].some(w => said[i].has(w))) : exact.length ? exact : after.filter(i => [...amounts[i]].some(a => lookAlike(a, price)))) {
        // The name can start some lines above the price, but not before the price of the item above.
        const missing = new Set([...name].filter(w => !said[i].has(w)));
        let top = i;
        for (let k = i - 1; k >= Math.max(from, i - 3); k--) if ([...missing].some(w => said[k].has(w))) { said[k].forEach(w => missing.delete(w)); top = k; }
        const share = name.size ? 1 - missing.size / name.size : 0, s = share - 0.02 * (i - from);
        if (share < 0.4 && i - from > 4) continue;
        if (s > score) { best = [top, i]; score = s; }
      }
      // The price can have landed on the line above the name.
      if (price) for (const i of after.slice(1)) if (amounts[i - 1].has(price) && !/\d[.,]\d{2}(?!\d)/.test(lines[i].text)) {
        const share = name.size ? [...name].filter(w => said[i].has(w)).length / name.size : 0, s = share - 0.02 * (i - from);
        if (share > 0.6 && s > score) { best = [i - 1, i]; score = s; }
      }
      found.push(best);
      if (best) from = best[1] + 1;
    }
    const at = i => (found[i] ? lines.slice(found[i][0], found[i][1] + 1) : []), priced = i => (found[i] ? lines[found[i][1]].parts : []);
    r.items.forEach((item, i) => {
      if (found[i]) item.spot = at(i).map(l => l.spot).reduce(around);
      const twins = r.items.some((o, k) => k !== i && long(item.name).some(a => long(o.name).some(b => a.length === b.length && [...a].filter((c, n) => c !== b[n]).length === 1)));   // "EEVITAL SHAMPOO" above "ELVITAL BALSAM"
      item.unsure = twins || at(i).some(l => l.parts.some(p => p.trust < 0.5 && words(p.text).size));
    });

    const sum = r.items.reduce((n, i) => n + i.price, 0);
    if (!r.items.length || r.total === sum) return;
    // The amount paid is printed several times: the total, the payment, the VAT table. What is there twice, or what the VAT table adds up to, is sure.
    const tail = lines.slice(from).map(l => l.text), vat = tail.map(Receipt.vatRow).filter(v => v !== null), all = vat.reduce((a, b) => a + b, 0), told = tail.map(Receipt.amountsIn);
    const sure = t => t > 0 && (all === t || (all === 2 * t && vat.includes(t)) || told.filter(a => a.has(t)).length > 1);
    const seen = [...new Set([...vat, all, ...told.flatMap(a => [...a])])].filter(t => t !== r.total && sure(t));
    const blank = r.items.filter(i => !i.price), more = r.total !== null && r.total <= sum;
    if (seen.includes(sum)) r.total = sum;
    if (r.total === sum || more) r.items = r.items.filter(i => i.price);   // nothing is missing, so these are no items
    if (r.total === sum) return;
    if (blank.length && !more) {
      // The price of the only name without one is what is missing, when nearly everything else was read.
      if (blank.length === 1 && r.items.length > 3 && r.total - sum < sum && sure(r.total)) blank[0].price = r.total - sum;
      blank.forEach(i => { i.unsure = true; });
      return;
    }
    // One digit was taken for another that looks like it. Believed when exactly one change makes the receipt add up.
    // When the total itself is printed once only, it can also be an amount that is printed once: "396,50" was only one line of the VAT table.
    const near = l => l.sort((a, b) => Math.abs(a - sum) - Math.abs(b - sum) || a - b), once = r.total === null || all === 2 * r.total || told.filter(a => a.has(r.total)).length > 1 ? [] : [...new Set(told.flatMap(a => [...a]))].filter(t => t > r.total && !seen.includes(t));
    for (const t of [...(r.total === null ? [] : [r.total]), ...near(seen), ...near(once)]) {
      const fits = sure(t) || once.includes(t) ? r.items.filter(i => lookAlike(i.price, i.price + t - sum)) : [];
      if (fits.length === 1) { fits[0].price += t - sum; fits[0].unsure = true; r.total = t; return; }
    }
    if (r.total === null) return;
    const gap = r.total - sum;
    r.items.forEach((item, i) => {
      if (item.price === -gap || lookAlike(item.price, item.price + gap) || priced(i).some(p => p.trust < 0.5 && Receipt.amountsIn(p.text).has(Math.abs(item.price)))) item.unsure = true;
    });
  }

  // ---- Free readings ----

  const FREE = 5, month = now => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const left = (used, now = Date.now()) => (used?.month === month(now) ? Math.max(0, FREE - used.n) : FREE);
  const use = (used, now = Date.now()) => ({ month: month(now), n: used?.month === month(now) ? used.n + 1 : 1 });

  // ---- The reader ----

  const BASE = '/reader/1/';
  // Size and SHA-256. reader.mjs gets them.
  const FILES = {
    'worker.js': [11341486, '477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52'],
    'ort-wasm-simd-threaded.jsep.mjs': [46595, '9a99acd12acc495184c9ea4d458ac9424f8180aacfbc7b8371ed64f9351e4a81'],
    'ort-wasm-simd-threaded.jsep.wasm': [25014754, '2e0a3d0e3f6b7c13ecfaba38c13691fd19c9ed470e72f9d7d8416ca59ab6dbcd'],
    'PP-OCRv6_small_det.tar': [9891840, 'd218f6fbf0f1c23d2161bd6ac7f5eaa6104fa89955c09290497e31008e2618e4'],
    'PP-OCRv6_small_rec.tar': [21319680, 'd267ab077a44a0eedb1ea8f8c542d263f211de8e9d7a029bf9fcfff7e5a88fb1'],
    'PP-OCRv5_mobile_det.tar': [4843520, '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30'],
    'th_PP-OCRv5_mobile_rec.tar': [7915520, '199bf93fe0c055162beeff1c7173f7dfc5822d7811c07eefb18543f430f71b5d'],
  };
  const models = hint => (hint === 'THB' ? ['PP-OCRv5_mobile_det', 'th_PP-OCRv5_mobile_rec'] : ['PP-OCRv6_small_det', 'PP-OCRv6_small_rec']);
  const needed = hint => [...Object.keys(FILES).slice(0, 3), ...models(hint).map(m => `${m}.tar`)];
  /** What is fetched the first time, in MB: the files are packed on the way. */
  const size = hint => (hint === 'THB' ? 20 : 36);
  const canRead = () => 'caches' in globalThis && typeof Worker === 'function' && typeof createImageBitmap === 'function' && !!navigator.serviceWorker;
  const missing = async hint => { const kept = await caches.open('reader-1'), all = await Promise.all(needed(hint).map(async n => [n, await kept.match(BASE + n)])); return all.filter(([, r]) => !r).map(([n]) => n); };
  /** Kept in this browser, where sw.js takes them from. A file that is not exactly the expected one is thrown away. */
  async function download(hint, progress) {
    const kept = await caches.open('reader-1'), names = await missing(hint), all = names.reduce((n, f) => n + FILES[f][0], 0);
    let got = 0;
    for (const name of names) {
      const parts = [];
      let r;
      try {
        r = await fetch(BASE + name);
        if (!r.ok) throw r;
        for (const reader = r.body.getReader(); ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; progress(Math.min(1, got / all)); }
      } catch { throw new Core.Trouble('offline'); }
      const data = new Blob(parts), sum = Core.hex(await crypto.subtle.digest('SHA-256', await data.arrayBuffer()));
      if (sum !== FILES[name][1]) throw new Core.Trouble('reader_changed');
      const headers = new Headers(r.headers);
      headers.delete('Content-Encoding'); headers.delete('Content-Length');
      await kept.put(BASE + name, new Response(data, { headers }));
    }
  }

  let worker, set, ready, asked = 0;
  const waiting = new Map();
  function ask(type, payload, transfer = []) {
    if (!worker) {
      worker = new Worker(`${BASE}worker.js`, { type: 'module' });
      worker.onmessage = ({ data }) => { const w = waiting.get(data?.requestId); if (!w) return; waiting.delete(data.requestId); if (data.status === 'success') w.ok(data.payload); else w.no(new Error(data.error?.message || 'reader')); };
      worker.onerror = e => { const all = [...waiting.values()]; stop(); all.forEach(w => w.no(new Error(e.message || 'reader'))); };
    }
    const requestId = ++asked;
    return new Promise((ok, no) => { waiting.set(requestId, { ok, no }); worker.postMessage({ kind: 'worker-transport-request', type, payload, requestId }, transfer); });
  }
  /** Gives the memory back. */
  function stop() { worker?.terminate(); worker = ready = undefined; waiting.clear(); }

  /** The pieces of text on a photo. */
  async function look(photo, hint) {
    const [det, rec] = models(hint);
    if (ready && set !== rec) stop();
    set = rec;
    ready ||= ask('init', { options: {
      pipelineConfig: {
        pipelineName: 'OCR', warnings: [], unsupportedFeatures: [], modelSelection: { textDetectionModelName: det, textRecognitionModelName: rec }, assets: { det: { url: `${location.origin}${BASE}${det}.tar` }, rec: { url: `${location.origin}${BASE}${rec}.tar` } },
        runtimeDefaults: { text_det_limit_side_len: 64, text_det_limit_type: 'min', text_det_max_side_limit: 4000, text_det_thresh: 0.3, text_det_box_thresh: 0.6, text_det_unclip_ratio: 1.5, text_rec_score_thresh: 0 },
        pipelineBatchSize: 1, textDetectionBatchSize: 1, textRecognitionBatchSize: 6,
      },
      ortOptions: { backend: 'wasm', wasmPaths: `${location.origin}${BASE}`, numThreads: globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1, simd: true, disableWasmProxy: true },
    } });
    let image = await createImageBitmap(photo);
    const { width, height } = image, s = 4000 / Math.max(width, height);
    if (s < 1) { const small = await createImageBitmap(image, { resizeWidth: Math.round(width * s), resizeHeight: Math.round(height * s), resizeQuality: 'high' }); image.close(); image = small; }
    const w = image.width, h = image.height;
    await ready;
    const [r] = await ask('predict', { sources: [{ kind: 'imageBitmap', imageBitmap: image }], params: {} }, [image]);
    return r.items.map(i => piece(i.poly, i.text, i.score, w, h));
  }
  /** `poly`: the corners from the top left, clockwise. */
  function piece([a, b, c, d], text, trust, w, h) {
    const xs = [a[0], b[0], c[0], d[0]], ys = [a[1], b[1], c[1], d[1]], x = least(xs), y = least(ys);
    return { text, trust, x: xs.reduce((n, v) => n + v) / 4, y: ys.reduce((n, v) => n + v) / 4, width: Math.hypot(b[0] - a[0], b[1] - a[1]), height: Math.hypot(d[0] - a[0], d[1] - a[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
      spot: { x: x / w, y: y / h, width: (most(xs) - x) / w, height: (most(ys) - y) / h } };
  }
  const read = async (photo, hint) => receipt(await look(photo, hint), hint);

  globalThis.Scan = { FREE, left, use, rows, receipt, piece, canRead, size, missing, download, read, stop };
})();
