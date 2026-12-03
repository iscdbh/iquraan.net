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
    this.verses = [];   // {s, a, page, juz, first, last}
    this.words = [];    // {text, n, s, v, page}
    this.pageFirstWord = new Array(605).fill(-1);
    this.pageVerses = Array.from({ length: 605 }, () => []);
    for (const [s, a, page, juz, text] of data.verses) {
      const vi = this.verses.length;
      const first = this.words.length;
      for (const raw of text.split(' ')) {
        const t = raw.replace(/‏/g, '');
        if (!t) continue;
        const tok = makeToken(t);
        this.words.push({ text: t, n: tok.n, s: tok.s, v: vi, page });
        if (this.pageFirstWord[page] < 0) this.pageFirstWord[page] = this.words.length - 1;
      }
      this.verses.push({ s, a, page, juz, first, last: this.words.length - 1 });
      this.pageVerses[page].push(vi);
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

  surahName(s) {
    return this.surahs[s - 1].replace(/^سُوْرَةُ\s*/, '');
  }

  // محاذاة كلمات المسموع مع النص ابتداءً من موضع معيّن (مع السماح بكلمة ناقصة أو زائدة)
  // تعيد {score, end} حيث end موضع آخر كلمة مطابقة في المصحف
  alignForward(heard, start, maxLen) {
    const W = this.words;
    const n = heard.length;
    const m = Math.min(maxLen, W.length - start);
    if (m <= 0) return { score: 0, end: start - 1 };
    // برمجة ديناميكية: محاذاة شاملة للمسموع، جزئية لنص المصحف (تبدأ من start)
    const GAP = -0.6;
    let prev = new Float32Array(m + 1);
    let cur = new Float32Array(m + 1);
    prev[0] = 0;
    for (let j = 1; j <= m; j++) prev[j] = -0.2 * j; // تخطي كلمات قليلة في بداية المقطع
    let best = { score: -Infinity, end: start - 1 };
    for (let i = 1; i <= n; i++) {
      cur[0] = GAP * i;
      for (let j = 1; j <= m; j++) {
        const sim = similarity(heard[i - 1], W[start + j - 1]);
        const match = prev[j - 1] + (sim >= 0.6 ? sim : sim - 1);
        cur[j] = Math.max(match, prev[j] + GAP, cur[j - 1] + GAP);
      }
      [prev, cur] = [cur, prev];
    }
    for (let j = 1; j <= m; j++) {
      if (prev[j] > best.score) best = { score: prev[j], end: start + j - 1 };
    }
    return best;
  }

  // البحث في القرآن كله عن موضع المسموع
  locate(heard) {
    const toks = stripOpenings(heard);
    if (toks.length < 3) return null;
    const probe = toks.slice(0, 8);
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
    let best = null, second = -Infinity;
    for (const [start] of ranked) {
      const r = this.alignForward(probe, Math.max(0, start - 2), probe.length + 6);
      if (!best || r.score > best.score) { if (best) second = best.score; best = { ...r, start }; }
      else if (r.score > second) second = r.score;
    }
    if (!best) return null;
    const needed = probe.length * 0.6;
    if (best.score < needed) return null;
    // آيات متكررة: لا نحسم إلا بفارق واضح
    if (best.score - second < 0.5 && toks.length < 8) return { ambiguous: true };
    // نكمل المحاذاة بباقي المسموع لنعرف أين وصل القارئ الآن
    const full = this.alignForward(toks, best.start, toks.length + 10);
    return { end: full.score > 0 ? full.end : best.end };
  }

  // تتبع القارئ حول موضعه الحالي
  track(heard, pos) {
    if (heard.length < 2) return null;
    const tail = heard.slice(-10);
    const from = Math.max(0, pos - 12);
    let best = null;
    // نجرب نقاط بداية حول الموضع الحالي
    for (let s = from; s <= pos + 6 && s < this.words.length; s++) {
      if (similarity(tail[0], this.words[s]) < 0.5 && similarity(tail[1], this.words[s]) < 0.5) continue;
      const r = this.alignForward(tail, s, tail.length + 6);
      if (!best || r.score > best.score) best = r;
    }
    if (!best || best.score < tail.length * 0.45) return null;
    return { end: best.end };
  }
}

const OPENINGS = [
  ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'],
  ['بسم', 'الله', 'الرحمن', 'الرحيم'],
].map(arr => arr.map(w => makeToken(w)));

// حذف الاستعاذة والبسملة من بداية التلاوة قبل البحث
export function stripOpenings(toks) {
  let out = toks;
  for (const op of OPENINGS) {
    let k = 0, i = 0;
    while (i < out.length && k < op.length && similarity(out[i], op[k]) >= 0.7) { i++; k++; }
    if (k >= op.length - 1) out = out.slice(i);
  }
  return out;
}

export function tokenize(text) {
  return text.split(/\s+/).map(makeToken).filter(t => t.n.length > 0);
}
