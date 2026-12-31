// Gets the files that read receipts in the browser, from where their makers publish them, and packs them for a release on GitHub: node relay/reader.mjs <empty folder>
// PaddleOCR.js and its models: Apache License 2.0, PaddlePaddle Authors. ONNX Runtime: MIT License, Microsoft Corporation.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const npm = 'https://cdn.jsdelivr.net/npm/', models = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';
const from = {
  'worker.js': `${npm}@paddleocr/paddleocr-js@0.4.2/dist/assets/worker-entry-C9UNuyOJ.js`,
  'ort-wasm-simd-threaded.jsep.mjs': `${npm}onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.mjs`,
  'ort-wasm-simd-threaded.jsep.wasm': `${npm}onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.wasm`,
  ...Object.fromEntries(['PP-OCRv6_small_det', 'PP-OCRv6_small_rec', 'PP-OCRv5_mobile_det', 'th_PP-OCRv5_mobile_rec'].map(n => [`${n}.tar`, `${models}${n}_onnx_infer.tar`])),
};
setDefaultAutoSelectFamilyAttemptTimeout(10000);   // the models are far away
const page = readFileSync(new URL('public/scan.js', import.meta.url), 'utf8');
await Promise.all(Object.entries(from).map(async ([name, url]) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const data = Buffer.from(await r.arrayBuffer()), sum = createHash('sha256').update(data).digest('hex'), packed = gzipSync(data, { level: 9 });
  writeFileSync(join(process.argv[2], `${name}.gz`), packed);
  console.log(page.includes(sum) ? 'as in scan.js' : 'NEW FOR scan.js', `'${name}': [${data.length}, '${sum}'],`, `packed ${(packed.length / 1e6).toFixed(1)} MB`);
}));
