// «المعلم القرآني» على الخادم: نرسل صوت كل آية يكملها القارئ، فيعيد الحروف التي أخطأ فيها (حركة أو حرف)
// الصوت نفسه الذي يسمعه المتتبع (١٦ كيلوهرتز)، فتوقيت الكلمات من المتتبع ينطبق عليه تماماً
import { graphemes } from './mushaf.js';

const RATE = 16000;
const KEEP = 150 * RATE;        // نحتفظ بآخر دقيقتين ونصف من الصوت
const MAX_RUN = 16000;          // أطول مقطع نرسله (مللي ثانية): الآية الطويلة تُقسم فتأتي نتيجتها أبكر
const PAD_START = 700, PAD_END = 450; // زيادة قبل الآية آمنة: الخادم يتجاهل ما يسبقها

// ترميز µ-law (٨ بت): نصف حجم الصوت دون أن يتأثر السماع
function mulaw(f) {
  const out = new Uint8Array(f.length);
  for (let i = 0; i < f.length; i++) {
    let x = Math.round(Math.max(-1, Math.min(1, f[i])) * 32767);
    const sign = x < 0 ? 0x80 : 0;
    if (x < 0) x = -x;
    x = Math.min(x, 32635) + 0x84;
    let exp = 7;
    for (let m = 0x4000; (x & m) === 0 && exp > 0; m >>= 1) exp--;
    out[i] = ~(sign | (exp << 4) | ((x >> (exp + 3)) & 0x0f)) & 0xff;
  }
  return out;
}

class Ring {
  constructor(n) { this.buf = new Float32Array(n); this.total = 0; }
  push(x) {
    const n = this.buf.length;
    if (x.length >= n) { this.buf.set(x.subarray(x.length - n)); this.total += x.length; return; }
    const at = this.total % n, first = Math.min(x.length, n - at);
    this.buf.set(x.subarray(0, first), at);
    if (first < x.length) this.buf.set(x.subarray(first), 0);
    this.total += x.length;
  }
  slice(a, b) {
    const n = this.buf.length;
    a = Math.max(0, Math.floor(a), this.total - n); b = Math.min(Math.floor(b), this.total);
    const out = new Float32Array(Math.max(0, b - a));
    for (let k = 0; k < out.length; k++) out[k] = this.buf[(a + k) % n];
    return out;
  }
}

// رقم الحرف (بين الحروف فقط) ← رقم المقطع المكتوب في الكلمة كما يعرضها الموقع
export function letterToGrapheme(text, l) {
  const g = graphemes(text);
  let k = -1;
  for (let x = 0; x < g.length; x++) if (/\p{Lo}/u.test([...g[x]][0]) && ++k === l) return x;
  return -1;
}

// صيغة مقروءة لما يرسله الخادم (حروف المعلم القرآني الصوتية)
export function phonText(p) {
  let t = (p || '').replace(/[ڇۜ۾ؙ۪ٲ]/g, '').replace(/ۦ+/g, 'ي').replace(/ۥ+/g, 'و').replace(/ں+/g, 'ن').replace(/ا{2,}/g, 'ا');
  t = t.replace(/(\p{Lo})\1/gu, '$1ّ');          // حرف مكرر = شدة
  if (t && !/[ًٌٍَُِْ]/.test(t) && !/[اوي]$/.test(t)) t += 'ْ';
  return t;
}

export class Muaalem {
  constructor({ url, quran, onResult, log, debug, keepSec }) {
    this.url = (url || '').replace(/\/$/, '');
    this.quran = quran;
    this.onResult = onResult;
    this.log = log || (() => {});
    this.debug = !!debug;     // وضع التجربة: يعيد الخادم ما سمعه ولماذا علّم أو تجاوز
    this.keep = (keepSec || KEEP / RATE) * RATE;
    this.ring = new Ring(this.keep);
    this.history = [];        // سجل الفحوص (يظهر ملخصه في نافذة الأخطاء، ويُحفظ كاملاً في ملف التجربة)
    this.times = new Map();   // رقم الكلمة ← {s, e} من المتتبع (مللي ثانية في زمن الجلسة)
    this.lockT = new Map();
    this.run = null;
    this.outbox = [];
    this.busy = false;
    this.fails = 0;
    this.pausedUntil = 0;
    this.base = 0;            // بداية جلسة المتتبع الحالية في زمن الصوت المحفوظ (مللي ثانية)
    this.onSend = null;       // آية أُرسلت للفحص (لإظهار أنها تُفحص)
    this.ready = false;       // الخادم صاحٍ والنموذج محمّل
    this.lastUse = 0;         // آخر رد منه (ينام بعد ٤ دقائق بلا طلبات)
    this.waking = null;
    this.wakeT0 = 0;
    this.timer = 0;
    this.level = -90;         // مستوى الكلام الأخير (ديسيبل) لمعرفة السكتة
    this.quietFrom = 0;       // بداية السكتة الحالية بزمن الصوت (0 = يتكلم)
    this.marks = null;        // (رقم الآية) ← آخر كلمة فيها خطأ ظاهر، لإعادة فحصها حين يعيدها القارئ
    if (this.enabled) setInterval(() => this.checkPause(), 250);
  }

  get enabled() { return !!this.url; }
  get nowMs() { return this.ring.total / (RATE / 1000); }

  // إيقاظ الخادم إن كان نائماً، والانتظار حتى يحمّل النموذج (عادة نصف دقيقة)
  get asleep() { return !this.ready || performance.now() - this.lastUse > 220000; }
  wake() {
    if (!this.enabled) return Promise.resolve(false);
    if (!this.asleep) return Promise.resolve(true);
    if (this.waking) return this.waking;
    this.ready = false;
    this.wakeT0 = performance.now();
    this.waking = (async () => {
      const until = this.wakeT0 + 180000;
      while (performance.now() < until) {
        try {
          const ctl = new AbortController();
          const t = setTimeout(() => ctl.abort(), 75000);
          const r = await fetch(this.url + '/', { signal: ctl.signal, cache: 'no-store' });
          clearTimeout(t);
          if (r.ok && (await r.json()).ready) { this.ready = true; this.lastUse = performance.now(); return true; }
        } catch { /* ما زال يستيقظ */ }
        await new Promise((res) => setTimeout(res, 1500));
      }
      return false;
    })().finally(() => { this.waking = null; });
    return this.waking;
  }
  // نسبة تقديرية لاستيقاظ الخادم (null إن لم يكن يستيقظ)
  get wakePct() {
    if (!this.waking) return null;
    const sec = (performance.now() - this.wakeT0) / 1000;
    return Math.min(97, Math.round(100 * (1 - Math.exp(-sec / 16))));
  }
  // أثناء الاستماع: إبقاؤه صاحياً حتى لا ينتظر القارئ مرة أخرى بعد توقف طويل
  keepAlive() {
    if (!this.enabled || this.waking) return;
    if (this.asleep) { this.wake(); return; }
    fetch(this.url + '/', { cache: 'no-store' }).then((r) => { if (r.ok) this.lastUse = performance.now(); }).catch(() => {});
  }

  audio(samples) {
    this.ring.push(samples);
    let e = 0;
    for (let k = 0; k < samples.length; k++) e += samples[k] * samples[k];
    const db = 10 * Math.log10(e / Math.max(1, samples.length) + 1e-10);
    this.level = Math.max(db, this.level - 0.02 * samples.length / 160); // يهبط ببطء
    if (db < Math.min(this.level - 18, -32)) { if (!this.quietFrom) this.quietFrom = this.nowMs - samples.length / 16; }
    else this.quietFrom = 0;
  }

  // انتهى القارئ من الآية وسكت: نرسلها فوراً بدل انتظار أول الآية التالية
  checkPause() {
    const r = this.run;
    if (!r || !this.quietFrom || this.nowMs - this.quietFrom < 650) return;
    const V = this.quran.verses[r.v], lastLock = this.lockT.get(r.to);
    if (r.to < V.last - 1 || lastLock === undefined || this.quietFrom < lastLock - 2500) return;
    r.to = V.last;
    r.endAt = this.quietFrom;
    this.close(250);
  }

  // جلسة جديدة للمتتبع: أزمنته تبدأ من الصفر، وصوتنا متصل بما قبله
  beginSession() { this.base = this.nowMs; }

  // الأزمنة بزمن الجلسة (من المتتبع)، لا بوقت وصول الحدث: المتتبع قد يتأخر عن الصوت في الأجهزة البطيئة
  wordTime(i, s, e) {
    this.times.set(i, { s: this.base + s, e: this.base + e });
    if (this.times.size > 600) this.times.delete(this.times.keys().next().value);
  }

  lock(i, tMs) {
    if (!this.enabled) return;
    const t = tMs !== undefined ? this.base + tMs : this.nowMs;
    this.lockT.set(i, t);
    if (this.lockT.size > 600) this.lockT.delete(this.lockT.keys().next().value);
    const r = this.run, v = this.quran.words[i].v;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.idle(), 4500);
    if (r && i === r.to) return;
    // متابعة في الآية نفسها (أو تجاوز كلمة أو كلمتين)
    if (r && v === r.v && i > r.to && i <= r.to + 3) {
      r.to = i;
      if (t - r.t0 > MAX_RUN) this.close();
      return;
    }
    // تثبيت متكرر على آخر ما فُحص: لا جديد
    if (!r && this.last && this.last.v === v && i <= this.last.to && i >= this.last.to - 1) return;
    // رجوع إلى موضع سابق (القارئ يعيد الآية): ننسى أزمنة القراءة الأولى لهذه الآية والتي قبلها
    const prevTo = r ? r.to : this.last?.to;
    if (prevTo !== undefined && i <= prevTo) {
      const V = this.quran.verses[v];
      for (let k = this.quran.verses[Math.max(0, v - 1)].first; k <= Math.max(V.last, prevTo); k++) {
        if (k !== i) { this.times.delete(k); this.lockT.delete(k); }
      }
    }
    this.close();
    // أول تثبيت في آية يأتي بعد أن يقرأ القارئ كلمات قبله: نضمها إن عرفنا توقيتها
    // (إلا ما فُحص قبل قليل من الآية نفسها، ما لم يرجع القارئ إليه)
    const L = this.last;
    const back = L && L.v === v && i > L.to ? L.to + 1 : i - 6;
    this.run = { v, from: Math.max(this.quran.verses[v].first, back), at: i, to: i, t0: t, idle: 0 };
  }

  // صمت: نرسل الآية إن اكتملت، وإلا ننتظر (القارئ يتنفس أو يتذكر) حتى ١٥ ثانية
  idle() {
    const r = this.run;
    if (!r) return;
    if (r.to === this.quran.verses[r.v].last || ++r.idle >= 3) this.close();
    else this.timer = setTimeout(() => this.idle(), 4500);
  }
  stop() { clearTimeout(this.timer); this.close(0); }

  close(delay = 700) {
    const r = this.run;
    this.run = null;
    if (!r) return;
    this.last = { v: r.v, to: r.to };
    const V = this.quran.verses[r.v];
    if (r.to - r.from < 1 && V.last > V.first) return; // كلمة واحدة: لا تكفي
    r.due = performance.now() + delay;
    this.outbox.push(r);
    if (this.outbox.length > 8) this.outbox.shift();
    setTimeout(() => this.pump(), delay + 50);
  }

  // بداية المقطع ونهايته في الصوت، والكلمات التي يغطيها فعلاً
  span(r) {
    const tm = this.times, lk = this.lockT;
    // بداية الكلمة، أو نهاية التي قبلها، بشرط أن تكون من هذه القراءة لا من قراءة سابقة للآية
    const atT = lk.get(r.at) ?? this.nowMs;
    const earliest = atT - 1700 * (r.at - r.from + 2) - 2000;
    const fresh = (x) => (x !== undefined && x >= earliest ? x : undefined);
    const anchor = (k) => fresh(tm.get(k)?.s) ?? fresh(tm.get(k - 1)?.e);
    let from = r.from;
    while (from < r.at && anchor(from) === undefined) from++;   // كلمات قبل أول تثبيت: فقط ما عرفنا توقيته
    let t0 = anchor(from);
    const prevEnd = fresh(tm.get(from - 1)?.e);
    if (t0 !== undefined && prevEnd !== undefined) t0 = Math.min(t0, prevEnd);
    if (t0 === undefined) t0 = fresh(lk.get(from - 1)) ?? (lk.get(from) ?? atT) - 2500;
    const late = lk.get(r.to) ?? atT;  // آخر كلمة: لا يُقبل لها زمن أقدم من تثبيتها بكثير
    const after = (x) => (x !== undefined && x >= late - 4000 ? x : undefined);
    let t1 = r.endAt ?? after(tm.get(r.to)?.e) ?? after(tm.get(r.to + 1)?.s) ?? after(lk.get(r.to + 1)) ?? late + 1500;
    t0 = Math.max(0, t0 - PAD_START, this.nowMs - this.keep / 16);
    t1 = Math.min(t1 + PAD_END, this.nowMs);
    return { from, t0, t1 };
  }

  // انتظار انتهاء ما بقي من فحوص (قبل حفظ ملف التجربة)
  async settle(maxMs = 25000) {
    const end = performance.now() + maxMs;
    while (performance.now() < end && (this.busy || this.outbox.length || this.run)) await new Promise((r) => setTimeout(r, 300));
  }

  note(e) {
    this.history.push({ at: Date.now(), ...e });
    if (this.history.length > 80) this.history.shift();
    this.onNote?.();
  }

  // صوت الجلسة (آخر ما في الذاكرة) لملف التجربة: µ-law بترميز base64، ومعه بدايته بزمن الجلسة
  exportAudio() {
    const n = Math.min(this.ring.total, this.keep);
    const wave = this.ring.slice(this.ring.total - n, this.ring.total);
    const bytes = mulaw(wave);
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
    return { rate: RATE, fmt: 'mulaw', startMs: Math.round((this.ring.total - n) / 16), b64: btoa(bin) };
  }

  async pump() {
    if (this.busy) return;
    const now = performance.now();
    const k = this.outbox.findIndex((r) => r.due <= now);
    if (k < 0) return;
    const r = this.outbox.splice(k, 1)[0];
    const V = this.quran.verses[r.v];
    const base = { s: V.s, a: V.a, w0: r.from - V.first, w1: r.to - V.first };
    if (now < this.pausedUntil) { this.note({ ...base, skip: 'paused' }); return; }
    const { from, t0, t1 } = this.span(r);
    base.w0 = from - V.first; base.t0 = Math.round(t0); base.t1 = Math.round(t1);
    if (t1 - t0 < 700 || t1 - t0 > 40000) { this.note({ ...base, skip: 'bad-span' }); this.log('مقطع غير صالح', r, t0, t1); return this.pump(); }
    const wave = this.ring.slice(t0 * 16, t1 * 16);
    // علامات الوقف في المصحف (صلى، قلى، ج، م، لا، ∴): الوقف عندها متوقع
    const stops = [];
    for (let i = from; i <= r.to; i++) if (/[\u06D6-\u06DB]/.test(this.quran.words[i].text)) stops.push(i - V.first);
    const q = `s=${V.s}&a=${V.a}&w0=${from - V.first}&w1=${r.to - V.first}&fmt=mulaw&stops=${stops.join(',')}${this.debug ? '&debug=1' : ''}`;
    this.busy = true;
    const sent = performance.now();
    this.onSend?.(r.v, true);
    try {
      const res = await fetch(`${this.url}/check?${q}`, { method: 'POST', body: mulaw(wave), headers: { 'Content-Type': 'application/octet-stream' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      this.fails = 0; this.ready = true; this.lastUse = performance.now();
      const errors = (data.errors || []).map((e) => ({ ...e, i: V.first + e.w })).filter((e) => e.i >= from && e.i <= r.to);
      this.log(`${V.s}:${V.a} [${from - V.first}-${r.to - V.first}] ${((t1 - t0) / 1000).toFixed(1)}ث → ${errors.length} خطأ ` + JSON.stringify(errors.map((e) => [e.word, e.l, e.type, e.op, e.exp, e.got])));
      this.note({ ...base, ms: Math.round(performance.now() - sent), n: errors.length, res: this.debug ? data : undefined });
      this.onResult({ from, to: r.to, errors });
    } catch (err) {
      this.note({ ...base, ms: Math.round(performance.now() - sent), err: String(err?.message || err) });
      this.log('تعذر الفحص: ' + (err?.message || err));
      if (++this.fails >= 3) { this.pausedUntil = performance.now() + 60000; this.fails = 0; this.wake(); }
    } finally {
      this.onSend?.(r.v, false);
      this.busy = false;
      setTimeout(() => this.pump(), 50);
    }
  }
}
