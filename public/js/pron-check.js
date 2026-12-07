// فحص النطق داخل الكلمة: يقارن ما سمعه المحرك (حروف وحركات) بصيغ الكلمة الصحيحة
// (وصلاً، ووقفاً، وابتداءً) من مرجع Tilawa. يلتقط الأخطاء البنيوية مثل «تَمِيزُ» بدل «تَمَيَّزُ».
// لا يحاسب على أول كلمة في الآية ولا آخرها، لأن صيغهما تتغير بالوصل والوقف.

function lev(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

// تقسيم نص الأصوات إلى رموز: aa/ii/uu حرف مد واحد، و a i u A I U ں ~ والحروف
function tokens(s) {
  return [...s];
}

// كلمات الاستعاذة والبسملة كما ينطقها المحرك: لا نحاسب عليها
const OPENING = new Set(['ءaعUذu', 'ءaعUذ', 'بiلAهi', 'مiنa', 'شaيطAنi', 'رaجIمi', 'رaجIم', 'بiسمi', 'لAهi', 'رaحمAنi', 'رaحIمi', 'رaحIم']);

// الحركة الأخيرة لا تُحاسب هنا (تتغير بالوقف والوصل ويصعب سماعها)
const core = (x) => x.replace(/[aiuں]+$/, '');
const skel = (x) => x.replace(/[aiuAIUں~]/g, '');
// نفس هيكل الحروف، وفرق حركة أو حركتين في داخل الكلمة
function vowelSlip(heard, forms) {
  const h = core(heard);
  const cores = forms.map(core);
  if (cores.includes(h)) return false;
  const sk = skel(h);
  const same = cores.filter((f) => skel(f) === sk);
  if (!same.length) return false;
  return Math.min(...same.map((f) => lev(h, f))) <= 2;
}

// حركة قصيرة واحدة داخل الكلمة استُبدلت بأخرى (فتحة/كسرة/ضمة)، والحروف كما هي.
// لا نحاسب على المد (يخلط فيه المحرك) ولا على الحركة التي قبل نون التنوين.
const SHORT = new Set(['a', 'i', 'u']);
function vowelSwap(heard, forms) {
  const h = [...core(heard)];
  for (const f of forms) {
    const c = [...core(f)];
    if (c.length !== h.length) continue;
    const d = [];
    for (let i = 0; i < c.length; i++) if (c[i] !== h[i]) d.push(i);
    if (d.length !== 1) continue;
    const i = d[0];
    if (SHORT.has(c[i]) && SHORT.has(h[i]) && !(i === c.length - 2 && (c[i + 1] === 'ن' || c[i + 1] === 'ں'))) return true;
  }
  return false;
}

// أين الخطأ داخل الكلمة؟ نحاذي ما سُمع مع أقرب صيغة صحيحة حرفاً حرفاً، ونرجع رقم الحرف (الصامت) الذي تغيّر هو أو حركته
const VOWELS = new Set(['a', 'i', 'u', 'A', 'I', 'U', '~']);
export function locateSlip(heard, forms) {
  let form = forms[0], bd = Infinity;
  for (const f of forms) { const d = lev(heard, f); if (d < bd) { bd = d; form = f; } }
  const h = [...heard], e = [...form], m = h.length, n = e.length;
  const D = Array.from({ length: m + 1 }, (_, i) => { const r = new Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) D[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (h[i - 1] === e[j - 1] ? 0 : 1));
  // نرجع من النهاية ونحفظ أول تعديل من جهة البداية
  let i = m, j = n, first = null;
  const at = new Array(n + 1).fill(-1); // موضع كل حرف من الصيغة الصحيحة فيما سُمع
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (h[i - 1] === e[j - 1] ? 0 : 1)) {
      at[j - 1] = i - 1;
      if (h[i - 1] !== e[j - 1]) first = { e: j - 1, op: 'sub' };
      i--; j--;
    } else if (j > 0 && D[i][j] === D[i][j - 1] + 1) { first = { e: j - 1, op: 'del' }; j--; }
    else { first = { e: j, op: 'ins' }; i--; }
  }
  if (!first) return null;
  // الحرف الصامت صاحب الخطأ: نفسه إن تغيّر، أو الذي قبل الحركة المتغيرة
  let c = first.e;
  if (first.op === 'ins' || c >= n || VOWELS.has(e[c])) { c = Math.min(first.e, n) - (first.op === 'ins' ? 1 : 0); while (c > 0 && VOWELS.has(e[c])) c--; if (first.op !== 'ins' && first.e < n && !VOWELS.has(e[first.e])) c = first.e; }
  c = Math.max(0, Math.min(c, n - 1));
  while (c > 0 && VOWELS.has(e[c])) c--;
  let k = -1; for (let x = 0; x <= c; x++) if (!VOWELS.has(e[x])) k++;
  // المقطع الصحيح (الحرف وحركته) وما سُمع مكانه
  let end = c + 1; while (end < n && VOWELS.has(e[end])) end++;
  const hs = at[c] >= 0 ? at[c] : Math.max(0, at.slice(0, c).filter((x) => x >= 0).pop() ?? 0);
  let he = end < n && at[end] >= 0 ? at[end] : hs + 1; while (he < m && VOWELS.has(h[he])) he++;
  return { form, k: Math.max(0, k), exp: e.slice(c, end).join(''), got: h.slice(hs, Math.max(hs + 1, he)).join('') };
}

export class PronChecker {
  constructor(ref) {
    this.words = []; // {s, a, w, forms:[...], first, last}
    this.key = new Map();
    for (const A of ref.ayahs) {
      const segs = A.p.split('|');
      A.w.forEach((_, k) => {
        const forms = new Set([segs[k], ...(A.waqf?.[k] || []), ...(A.iso?.[k] || [])]);
        this.key.set(`${A.s}:${A.a}:${k + 1}`, this.words.length);
        this.words.push({ s: A.s, a: A.a, w: k + 1, forms: [...forms].filter(Boolean), conn: segs[k], first: k === 0, last: k === A.w.length - 1 });
      });
    }
    this.pos = -1;           // آخر كلمة ثبتها المتتبع
    this.flagged = new Map(); // رقم الكلمة ← ما سُمع
    this.pending = [];       // كلمات مسموعة تنتظر تثبيت الموضع بعدها
    this.watch = new Set();  // كلمات الأخطاء الشائعة: نحاسب فيها على تغيّر حركة واحدة
  }

  // قائمة مواضع الأخطاء الشائعة: ['سورة:آية:كلمة', ...] أو true لمراقبة كل الكلمات (للاختبار)
  setWatch(list) {
    this.watchAll = list === true;
    this.watch = new Set();
    if (Array.isArray(list)) for (const k of list) { const g = this.key.get(k); if (g !== undefined) this.watch.add(g); }
  }

  // ملف الكلمات من تحليل تلاوة الحصري: كلمات يسمعها المحرك بدقة (نحاسب فيها على الحركة)، وصيغ إضافية صحيحة
  setProfile(p) {
    if (!p || p.n !== this.words.length) return;
    const bin = atob(p.reliable);
    this.reliable = new Uint8Array(this.words.length);
    for (let g = 0; g < this.words.length; g++) this.reliable[g] = (bin.charCodeAt(g >> 3) >> (g & 7)) & 1;
    for (const [k, alt] of Object.entries(p.extra || {})) {
      const g = this.key.get(k);
      if (g !== undefined) for (const f of alt) if (!this.words[g].forms.includes(f)) this.words[g].forms.push(f);
    }
  }

  index(ref) { return this.key.get(`${ref.surah}:${ref.ayah}:${ref.word}`) ?? -1; }
  // كلمة مسموعة مكتملة: تنتظر حتى يثبت المتتبع موضعاً بعدها، ثم نحكم عليها
  hear(text, conf, tMs, sMs) {
    if (!text || text.length < 3 || conf < 0.55) return;
    // لا تبدأ كلمة صحيحة بحركة: هذا جزء مقطوع من كلمة، لا نحكم عليه
    if (/^[aiuAIU]/.test(text)) return;
    this.pending.push({ text, conf, t: tMs, s: sMs ?? tMs });
    if (this.pending.length > 12) this.pending.shift();
  }

  // تثبيت موضع جديد عند الزمن tMs ← نتائج الحكم على الكلمات المنتظرة قبله
  setPosition(ref, tMs) {
    const g = this.index(ref);
    if (g < 0) return [];
    const prev = this.pos;
    this.pos = g;
    // قفزة (أول تثبيت، أو انتقال لموضع بعيد): ننتظر تثبيتاً متتالياً يؤكدها قبل الحكم
    if (prev < 0 || g - prev < 0 || g - prev > 3) return [];
    const out = [];
    const keep = [];
    for (const w of this.pending) {
      if (w.t > tMs) { keep.push(w); continue; }
      const r = this.judge(w.text, g, w);
      if (r && r.none) { if (tMs - w.t < 8000) keep.push(w); continue; } // لم تطابق كلمة قريبة: ربما ثُبّت الموضع خطأً
      if (r) out.push(r);
    }
    this.pending = keep;
    return out;
  }

  judge(heard, pos, w) {
    let best = null;
    for (let g = Math.max(0, pos - 6); g <= pos; g++) {
      const W = this.words[g];
      let d = Infinity;
      for (const f of W.forms) d = Math.min(d, lev(tokens(heard), tokens(f)));
      const rel = d / Math.max(3, W.conn.length);
      if (!best || rel < best.rel) best = { g, d, rel };
    }
    if (!best || best.rel > 0.5) return { none: true };
    // توقيت الكلمة في الصوت (لقص صوت كل آية وإرساله للفحص الحرفي)
    if (w && this.onTime) this.onTime(best.g, w.s, w.t);
    const W = this.words[best.g];
    if (best.d === 0) {
      if (this.flagged.has(best.g)) { this.flagged.delete(best.g); return { ok: true, g: best.g, cleared: true }; }
      return { ok: true, g: best.g };
    }
    if (OPENING.has(heard)) return null;
    // موضع خطأ شائع: نفس الحروف بحركة داخلية مختلفة (مثل يَخْطِفُ بدل يَخْطَفُ)
    // (بعد تحميل ملف الكلمات: فقط حيث يسمع المحرك الكلمة بدقة من القرّاء المتقنين، حتى لا نعلّم خطأً)
    if (!W.last && (this.watchAll || (this.watch.has(best.g) && (!this.reliable || this.reliable[best.g]))) && vowelSlip(heard, W.forms)) return this.mark(best.g, heard, W, 'watch');
    // كلمة يسمعها المحرك بدقة في تلاوة الحصري: استبدال حركة بحركة داخلها خطأ واضح
    if (!W.last && this.reliable?.[best.g] && vowelSwap(heard, W.forms)) return this.mark(best.g, heard, W, 'vowel');
    // نفس الكلمة لكن بنطق مختلف بوضوح: فرق حرفين أو أكثر، ولا يتجاوز نصف الكلمة
    if (W.first || W.last) return null;
    if (best.d < 2 || best.rel > 0.4) return null;
    // ليست كلمتين ملتصقتين
    const next = this.words[best.g + 1];
    if (next && W.forms.some((f) => next.forms.some((n) => lev(heard, f + n) <= 1))) return null;
    return this.mark(best.g, heard, W, 'pron');
  }

  mark(g, heard, W, kind) {
    if (this.flagged.has(g)) return null;
    this.flagged.set(g, heard);
    return { flag: true, g, heard, kind, expected: W.conn, slip: locateSlip(heard, W.forms), ref: { surah: W.s, ayah: W.a, word: W.w } };
  }
}

// يجمّع الأصوات المتدفقة من المحرك إلى كلمات مكتملة
export class WordAssembler {
  constructor() { this.seen = new Set(); this.buf = []; }
  // phonemes: [{p, start, end, conf}] بترتيب زمني، قد تتكرر بين الدفعات
  push(phonemes, onWord) {
    for (const ph of phonemes) {
      const k = ph.start + ph.p;
      if (this.seen.has(k)) continue;
      this.seen.add(k);
      if (ph.p === '|') {
        if (this.buf.length) {
          const text = this.buf.map((x) => x.p).join('');
          const conf = this.buf.reduce((s, x) => s + (x.conf ?? 1), 0) / this.buf.length;
          onWord(text, conf, this.buf[0].start, this.buf[this.buf.length - 1].end);
        }
        this.buf = [];
      } else this.buf.push(ph);
    }
    if (this.seen.size > 20000) this.seen = new Set([...this.seen].slice(-5000));
  }
}
