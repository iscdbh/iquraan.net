// بيانات القرآن ومطابقة التلاوة مع النص
// Quran data loading, Arabic normalization and recitation matching.

const MARKS = /[ؐ-ًؚ-ٟۖ-ۭ࣓-ࣿ‌-‏ـ]/g;

// تطبيع الكلمة: حذف التشكيل وعلامات الوقف وتوحيد أشكال الحروف
export function normalize(word) {
  let w = word
    .replace(/ٰ/g, 'ا')          // الألف الخنجرية
    .replace(/[ٱأإآ]/g, 'ا')
    .replace(MARKS, '')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/ء/g, '')
    .replace(/[^ء-ي]/g, '');
  return w;
}

// هيكل الكلمة: بلا ألف ولا واو ولا ياء، لتجاوز اختلاف الرسم العثماني والإملائي
export function skeleton(word) {
  return word.replace(/[اوي]/g, '');
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

// تشابه كلمتين بين 0 و 1
export function similarity(a, b) {
  if (a.n === b.n) return 1;
  if (a.s && a.s === b.s) return 0.9;
  const d = lev(a.n, b.n);
  return 1 - d / Math.max(a.n.length, b.n.length);
}

export function makeToken(text) {
  const n = normalize(text);
  return { n, s: skeleton(n) };
}

export class Quran {
  constructor(data) {
    this.surahs = data.surahs;
    this.tilawaAlign = data.tilawaAlign || {};
    this.verseIndex = new Map(); // "سورة:آية" ← رقم الآية في القائمة
    this.verses = [];   // {s, a, page, juz, first, last}
    this.words = [];    // {text, n, s, v, page}
    this.pageFirstWord = new Array(605).fill(-1);
    this.pageVerses = Array.from({ length: 605 }, () => []);
    for (const [s, a, page, juz, text] of data.verses) {
      const vi = this.verses.length;
      const first = this.words.length;
      for (const raw of text.split(' ')) {
        // التنوين المتتابع (U+08F0-08F2) يُعرض بالتنوين العادي لأن الخط لا يحتويه
        const t = raw.replace(/\u200f/g, '').replace(/\u08F0/g, '\u064B').replace(/\u08F1/g, '\u064C').replace(/\u08F2/g, '\u064D');
        if (!t) continue;
        const tok = makeToken(t);
        this.words.push({ text: t, n: tok.n, s: tok.s, v: vi, page });
        if (this.pageFirstWord[page] < 0) this.pageFirstWord[page] = this.words.length - 1;
      }
      this.verseIndex.set(s + ':' + a, vi);
      this.verses.push({ s, a, page, juz, first, last: this.words.length - 1 });
      this.pageVerses[page].push(vi);
    }
    // أول صفحة لكل سورة ولكل جزء (لقوائم الانتقال)
    this.surahPage = new Array(115).fill(0);
    this.juzPage = new Array(31).fill(0);
    for (const v of this.verses) {
      if (!this.surahPage[v.s]) this.surahPage[v.s] = v.page;
      if (!this.juzPage[v.juz]) this.juzPage[v.juz] = v.page;
    }
    // فهرس سريع: الهيكل ← مواضع الكلمة
    this.index = new Map();
    this.words.forEach((w, i) => {
      if (!w.s) return;
      let arr = this.index.get(w.s);
      if (!arr) this.index.set(w.s, arr = []);
      arr.push(i);
    });
  }

  static async load(url = 'data/quran.json') {
    const res = await fetch(url);
    return new Quran(await res.json());
  }

  // موضع كلمة يرسلها محرك Tilawa ({surah, ayah, word} والكلمة تبدأ من 1) ← رقمها عندنا
  wordAt(ref) {
    if (!ref) return -1;
    const vi = this.verseIndex.get(ref.surah + ':' + ref.ayah);
    if (vi === undefined) return -1;
    const v = this.verses[vi];
    const map = this.tilawaAlign[ref.surah + ':' + ref.ayah];
    const k = map ? (map[ref.word - 1] ?? ref.word - 1) : ref.word - 1;
    return Math.max(v.first, Math.min(v.last, v.first + k));
  }

  surahName(s) {
    return this.surahs[s - 1].replace(/^سُوْرَةُ\s*/, '');
  }

  // محاذاة كلمات المسموع مع النص ابتداءً من موضع معيّن (مع السماح بكلمة ناقصة أو زائدة)
  // تعيد {score, end}، ومع trace تعيد أيضاً matched: مواضع كلمات المصحف التي نُطقت صحيحة
  alignForward(heard, start, maxLen, trace = false) {
    const W = this.words;
    const n = heard.length;
    const m = Math.min(maxLen, W.length - start);
    if (m <= 0) return { score: 0, end: start - 1, matched: [] };
    const GAP = -0.6;
    const cols = m + 1;
    const H = new Float32Array((n + 1) * cols);
    const D = trace ? new Uint8Array((n + 1) * cols) : null; // 1 مطابقة، 2 كلمة زائدة من القارئ، 3 كلمة متجاوزة
    const S = trace ? new Float32Array((n + 1) * cols) : null;
    for (let j = 1; j <= m; j++) { H[j] = -0.2 * j; if (D) D[j] = 3; } // تخطي كلمات قليلة في بداية المقطع
    for (let i = 1; i <= n; i++) {
      H[i * cols] = GAP * i; if (D) D[i * cols] = 2;
      for (let j = 1; j <= m; j++) {
        const sim = similarity(heard[i - 1], W[start + j - 1]);
        const mt = H[(i - 1) * cols + j - 1] + (sim >= 0.6 ? sim : (sim - 1) * 0.6);
        const up = H[(i - 1) * cols + j] + GAP;
        const left = H[i * cols + j - 1] + GAP;
        let v = mt, d = 1;
        if (up > v) { v = up; d = 2; }
        if (left > v) { v = left; d = 3; }
        H[i * cols + j] = v;
        if (D) { D[i * cols + j] = d; S[i * cols + j] = sim; }
      }
    }
    let bj = 1;
    for (let j = 2; j <= m; j++) if (H[n * cols + j] > H[n * cols + bj]) bj = j;
    const res = { score: H[n * cols + bj], end: start + bj - 1 };
    if (trace) {
      const matched = [];
      let i = n, j = bj;
      while (i > 0 && j > 0) {
        const d = D[i * cols + j];
        if (d === 1) { if (S[i * cols + j] >= 0.5) matched.push(start + j - 1); i--; j--; }
        else if (d === 2) i--;
        else j--;
      }
      res.matched = matched;
    }
    return res;
  }

  // البحث في القرآن كله عن موضع المسموع
  locate(heard) {
    const toks = stripOpenings(heard);
    if (toks.length < 3) return null;
    const probe = toks.slice(-10); // آخر ما سمعناه: يتحدد الموضع الحالي مباشرة
    const candidates = new Map();
    probe.forEach((t, k) => {
      const hits = this.index.get(t.s);
      if (!hits || hits.length > 4000) return;
      for (const p of hits) {
        const start = p - k;
        if (start >= 0) candidates.set(start, (candidates.get(start) || 0) + 1);
      }
    });
    const ranked = [...candidates.entries()]
      .filter(([, c]) => c >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60);
    const results = ranked.map(([start]) => this.alignForward(probe, Math.max(0, start - 2), probe.length + 6));
    let best = null;
    for (const r of results) if (!best || r.score > best.score) best = r;
    if (!best) return null;
    if (best.score < probe.length * 0.45) return null;
    // آيات متكررة: نقارن بأفضل موضع آخر بعيد عنه، ولا نحسم إلا بفارق واضح
    let second = -Infinity;
    for (const r of results) if (Math.abs(r.end - best.end) > 5 && r.score > second) second = r.score;
    if (best.score - second < 1) return { ambiguous: true };
    return { end: best.end };
  }

  // تتبع القارئ حول موضعه الحالي
  track(heard, pos) {
    if (heard.length < 2) return null;
    const tail = heard.slice(-10);
    const from = Math.max(0, pos - 12);
    let best = null;
    // نجرب نقاط بداية حول الموضع الحالي
    for (let s = from; s <= pos + 6 && s < this.words.length; s++) {
      const r = this.alignForward(tail, s, tail.length + 6);
      if (!best || r.score > best.score) best = { ...r, start: s };
    }
    if (!best || best.score < tail.length * 0.4) return null;
    const t = this.alignForward(tail, best.start, tail.length + 6, true);
    return { end: t.end, matched: t.matched };
  }
}

const OPENINGS = [
  ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'],
  ['بسم', 'الله', 'الرحمن', 'الرحيم'],
].map(arr => arr.map(w => makeToken(w)));

// حذف الاستعاذة والبسملة أينما وردت في المسموع، فلا نبحث عنهما في المصحف
// keepBasmala: إذا كان القارئ فعلاً عند بسملة هي جزء من الآيات (الفاتحة، النمل ٣٠)
export function stripOpenings(toks, keepBasmala = false) {
  const out = [];
  let i = 0;
  outer: while (i < toks.length) {
    for (const [oi, op] of OPENINGS.entries()) {
      if (keepBasmala && oi === 1) continue;
      let k = 0;
      while (i + k < toks.length && k < op.length && similarity(toks[i + k], op[k]) >= 0.7) k++;
      const complete = k >= op.length - 1;
      const stillSpeaking = k > 0 && i + k === toks.length && k >= 1; // بداية استعاذة/بسملة لم تكتمل بعد
      if (complete || stillSpeaking) { i += k; continue outer; }
    }
    out.push(toks[i]); i++;
  }
  return out;
}

export function tokenize(text) {
  return text.split(/\s+/).map(makeToken).filter(t => t.n.length > 0);
}
