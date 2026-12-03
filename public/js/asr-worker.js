// محرك التعرف على التلاوة: يعمل داخل المتصفح، والصوت لا يغادر الجهاز
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

env.allowLocalModels = false;

const MODEL = 'iqbalaesthetic/Basira'; // نسخة ONNX من نموذج ترتيل المفتوح whisper-base-ar-quran
let asr = null;
let busy = false;
let useLang = true;

async function pickBackend() {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  if (mobile) return { device: 'wasm', dtype: 'q8' }; // الأخف والأضمن على الجوال (~100 ميغابايت)
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        return { device: 'webgpu', dtype: adapter.features.has('shader-f16') ? 'fp16' : 'q4' };
      }
    }
  } catch (_) { /* نرجع إلى WASM */ }
  return { device: 'wasm', dtype: 'q8' };
}

async function load() {
  const backend = await pickBackend();
  const files = new Map();
  const progress = (p) => {
    if (p.status === 'progress' && p.file) {
      files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      postMessage({ type: 'progress', loaded, total });
    }
  };
  try {
    asr = await pipeline('automatic-speech-recognition', MODEL, { ...backend, progress_callback: progress });
  } catch (e) {
    if (backend.device === 'wasm') throw e;
    asr = await pipeline('automatic-speech-recognition', MODEL, { device: 'wasm', dtype: 'q8', progress_callback: progress });
    backend.device = 'wasm';
  }
  postMessage({ type: 'ready', device: backend.device });
}

onmessage = async ({ data }) => {
  if (data.type === 'load') {
    try { await load(); }
    catch (e) { postMessage({ type: 'error', message: String(e && e.message || e) }); }
    return;
  }
  if (data.type === 'transcribe') {
    if (!asr || busy) return;
    busy = true;
    try {
      let out;
      try {
        out = await asr(data.audio, useLang ? { language: 'arabic', task: 'transcribe', max_new_tokens: 96 } : { max_new_tokens: 96 });
      } catch (e) {
        if (!useLang) throw e;
        useLang = false; // بعض النسخ لا تقبل تحديد اللغة
        out = await asr(data.audio, { max_new_tokens: 96 });
      }
      postMessage({ type: 'text', id: data.id, text: (out && out.text || '').trim() });
    } catch (e) {
      postMessage({ type: 'text', id: data.id, text: '', error: String(e && e.message || e) });
    } finally {
      busy = false;
    }
  }
};
