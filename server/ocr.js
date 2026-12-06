import Tesseract from 'tesseract.js';
import { ROOT } from './store.js';

let worker = null;
let workerPromise = null;

async function getWorker() {
  if (worker) return worker;
  if (workerPromise) return workerPromise;
  workerPromise = Tesseract.createWorker('chi_sim+eng', 1, { langPath: ROOT, gzip: false, logger: () => {} })
    .then((w) => { worker = w; return w; })
    .catch((err) => { workerPromise = null; throw err; });
  return workerPromise;
}

export async function recognizeText(buffer) {
  const w = await getWorker();
  const { data } = await w.recognize(buffer);
  return String(data?.text || '').replace(/\s+/g, ' ').trim();
}

export function checkOcrText(text, cfg) {
  if (!cfg || !cfg.enabled || !(cfg.keywords || []).length) return { filtered: false, reason: '' };
  const lowerText = String(text || '').toLowerCase();
  const hit = cfg.keywords.some((k) => k && lowerText.includes(String(k).toLowerCase()));
  if (cfg.mode === 'include' && !hit) return { filtered: true, reason: 'OCR 文本未包含指定关键词' };
  if (cfg.mode !== 'include' && hit) return { filtered: true, reason: 'OCR 文本命中排除关键词' };
  return { filtered: false, reason: '' };
}
