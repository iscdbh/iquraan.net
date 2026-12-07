// رسم صفحة المصحف (مشترك بين جوال القارئ وشاشة المجلس)
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const ar = (n) => String(n).replace(/\d/g, (d) => ARABIC_DIGITS[d]);

// يرسم الصفحة p داخل العنصر el، ويعيد أول آية فيها (للسورة والجزء)
export function renderMushafPage(el, quran, p, wrong = null) {
  const frag = document.createDocumentFragment();
  for (const vi of quran.pageVerses[p]) {
    const v = quran.verses[vi];
    if (v.a === 1) {
      const h = document.createElement('span');
      h.className = 'surah-head';
      const t = document.createElement('span');
      t.textContent = 'سورة ' + quran.surahName(v.s);
      h.appendChild(t);
      frag.appendChild(h);
      if (v.s !== 1 && v.s !== 9) {
        const b = document.createElement('span');
        b.className = 'basmala';
        b.textContent = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ';
        frag.appendChild(b);
      }
    }
    for (let i = v.first; i <= v.last; i++) {
      const w = document.createElement('span');
      w.className = wrong && wrong.has(i) ? 'w wrong' : 'w';
      w.dataset.i = i;
      w.textContent = quran.words[i].text;
      frag.appendChild(w);
      frag.appendChild(document.createTextNode(' '));
    }
    const n = document.createElement('span');
    n.className = v.a >= 100 ? 'ayah-no n3' : 'ayah-no';
    n.dataset.v = vi;
    n.textContent = ar(v.a);
    frag.appendChild(n);
    frag.appendChild(document.createTextNode(' '));
  }
  el.replaceChildren(frag);
  return quran.verses[quran.pageVerses[p][0]];
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ===== قلب الصفحة كورقة حقيقية (Page curl) =====
   الصفحة تنطوي على خط طيّ: الجزء المقلوب ينعكس فوقها ويظهر ظهر الورقة، وتحتها الصفحة الجديدة.
   الكعب على يمين الصفحة (مصحف عربي): التالية تُرفع من اليسار وتذهب لليمين، والسابقة تعود من اليمين. */

function clipRect(W, H, M, n, positive) {
  const pts = [[0, 0], [W, 0], [W, H], [0, H]];
  const f = (q) => ((q[0] - M[0]) * n[0] + (q[1] - M[1]) * n[1]) * (positive ? 1 : -1);
  const out = [];
  for (let i = 0; i < 4; i++) {
    const A = pts[i], B = pts[(i + 1) % 4], fa = f(A), fb = f(B);
    if (fa >= 0) out.push(A);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); }
  }
  return out;
}
const poly = (pts) => pts.length < 3 ? 'polygon(0 0,0 0,0 0)' : 'polygon(' + pts.map((q) => `${q[0].toFixed(1)}px ${q[1].toFixed(1)}px`).join(',') + ')';

// ورقة واحدة تنقلب: content صفحة كاملة توضع في موضعها (offsetY من أعلى الشاشة)
export class Curl {
  constructor(stage, content, offsetY, z, corner = 'bottom') {
    this.stage = stage;
    const W = this.W = stage.clientWidth, H = this.H = stage.clientHeight;
    this.C = [0, corner === 'bottom' ? H : 0];
    this.k = corner === 'bottom' ? -1 : 1;
    const box = (cls) => { const d = document.createElement('div'); d.className = cls; return d; };
    this.root = box('curl'); this.root.style.zIndex = z;
    this.top = box('curl-top');
    content.style.position = 'absolute'; content.style.left = '0'; content.style.right = '0'; content.style.top = offsetY + 'px';
    this.top.appendChild(content);
    this.cast = box('curl-cast'); this.castStrip = box('curl-strip cast');
    this.cast.appendChild(this.castStrip);
    this.flapWrap = box('curl-flapwrap');
    this.flap = box('curl-flap');
    const ghost = content.cloneNode(true);
    ghost.classList.add('curl-ghost');
    this.flap.appendChild(ghost);
    this.flapStrip = box('curl-strip shine');
    this.flap.appendChild(this.flapStrip);
    this.flapWrap.appendChild(this.flap);
    this.root.append(this.top, this.cast, this.flapWrap);
    stage.appendChild(this.root);
    stage.classList.add('on');
    this.diag = Math.hypot(W, H);
  }
  // t: 0 الصفحة مسطحة، 1 انقلبت كلياً
  set(t) {
    const { W, H, C, k } = this;
    const a = Math.PI * Math.max(0, Math.min(1, t));
    const P = [W - W * Math.cos(a), C[1] + k * W * 0.2 * Math.sin(a)];
    const d = [P[0] - C[0], P[1] - C[1]], L = Math.hypot(d[0], d[1]);
    if (L < 0.5) { this.top.style.clipPath = 'none'; this.flapWrap.style.display = 'none'; this.cast.style.display = 'none'; return; }
    this.flapWrap.style.display = ''; this.cast.style.display = '';
    const n = [d[0] / L, d[1] / L], M = [(C[0] + P[0]) / 2, (C[1] + P[1]) / 2];
    const keep = clipRect(W, H, M, n, true), fold = clipRect(W, H, M, n, false);
    this.top.style.clipPath = poly(keep);
    this.cast.style.clipPath = poly(fold);
    this.flap.style.clipPath = poly(fold);
    const mn = M[0] * n[0] + M[1] * n[1];
    this.flapWrap.style.transform = `matrix(${1 - 2 * n[0] * n[0]},${-2 * n[0] * n[1]},${-2 * n[0] * n[1]},${1 - 2 * n[1] * n[1]},${2 * mn * n[0]},${2 * mn * n[1]})`;
    // شرائط الظل واللمعة: تبدأ من خط الطي وتمتد نحو الزاوية المقلوبة
    const ang = Math.atan2(-n[1], -n[0]) * 180 / Math.PI;
    const place = (el, w) => { el.style.width = w + 'px'; el.style.height = 2 * this.diag + 'px'; el.style.transform = `translate(${M[0]}px,${M[1]}px) rotate(${ang}deg) translate(0,-${this.diag}px)`; };
    place(this.castStrip, Math.min(70, L * 0.35) + 4);
    place(this.flapStrip, L / 2 + 2);
    this.castStrip.style.opacity = String(Math.min(1, Math.sin(a) * 1.4));
  }
  // الحركة تتقدم إطاراً بإطار: إن انشغل الجهاز (محرك التعرف يعمل أثناء التلاوة) تتباطأ الحركة
  // بدل أن تقفز للنهاية، فلا يحدث قلب صامت للصفحة
  animate(from, to, dur, delay = 0) {
    return new Promise((res) => {
      let last = 0, t = -delay;
      this.set(from);
      const ease = (x) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
      const step = (now) => {
        if (last) t += Math.min(now - last, 34);
        last = now;
        const x = Math.max(0, Math.min(1, t / dur));
        this.set(from + (to - from) * ease(x));
        if (x < 1) this.raf = requestAnimationFrame(step); else res();
      };
      this.raf = requestAnimationFrame(step);
    });
  }
  remove() {
    cancelAnimationFrame(this.raf);
    this.root.remove();
    if (!this.stage.querySelector('.curl')) this.stage.classList.remove('on');
  }
}
// قلب الصفحة يظهر دائماً، حتى مع خيار «تقليل الحركة» في الآيفون، لأنه جزء أساسي من تجربة المصحف
export const curlReduced = () => false;

export function fitPage() {}
export function clearFit() {}

// تقريب على موضع القراءة ثم إبعاد، مع توهج الكلمة
export function zoomOn(sheet, el) {
  if (!el || reduceMotion() || !sheet.animate) return Promise.resolve();
  const sr = sheet.getBoundingClientRect(), r = el.getBoundingClientRect();
  sheet.style.transformOrigin = `${r.left + r.width / 2 - sr.left}px ${r.top + r.height / 2 - sr.top}px`;
  sheet.getAnimations().forEach((a) => a.cancel());
  el.classList.remove('arrive'); void el.offsetWidth; el.classList.add('arrive');
  return sheet.animate([
    { transform: 'scale(1)' },
    { transform: 'scale(1.55)', offset: 0.35 },
    { transform: 'scale(1.55)', offset: 0.62 },
    { transform: 'scale(1)' },
  ], { duration: 1800, easing: 'cubic-bezier(.45,0,.25,1)' }).finished.catch(() => {});
}

// إبراز الكلمة الحالية داخل الصفحة المعروضة
export function markCurrent(root, i, scroll = true, margins = [70, 140]) {
  const old = root.querySelector('.w.cur');
  if (old) old.classList.remove('cur');
  if (i < 0) return;
  const el = root.querySelector(`.w[data-i="${i}"]`);
  if (!el) return;
  el.classList.add('cur');
  if (scroll) {
    const r = el.getBoundingClientRect();
    // تمرير عمودي فقط (scrollIntoView قد يزيح الصفحة أفقياً على الآيفون فيُقص النص)
    if (r.top < margins[0] || r.bottom > innerHeight - margins[1]) window.scrollTo({ left: 0, top: Math.max(0, scrollY + r.top + r.height / 2 - innerHeight / 2), behavior: 'smooth' });
  }
}

// اتصال بغرفة شاشة المجلس عبر Cloudflare (يعيد الاتصال تلقائياً)
export function connectRoom(code, role, onMessage, onState, extra = '') {
  let ws = null, closed = false, retry = 0, timer = 0;
  const open = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/room/${code}?role=${role}${extra}`);
    ws.onopen = () => { retry = 0; onState && onState('open'); };
    ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch { /* */ } };
    ws.onclose = () => {
      onState && onState('closed');
      if (closed) return;
      timer = setTimeout(open, Math.min(8000, 500 * 2 ** retry++));
    };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  };
  open();
  return {
    send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); },
    close() { closed = true; clearTimeout(timer); try { ws.close(); } catch { /* */ } },
  };
}

/* ===== تلوين الحرف الخاطئ داخل الكلمة ===== */
const MARK = /[ؐ-ًؚ-ٰٟۖ-ࣰۭ-ࣿ]/;
// الكلمة المكتوبة مقسّمة إلى حروف، كل حرف مع علاماته (حركاته وشدته)
export function graphemes(text) {
  const out = [];
  for (const ch of text) { if ((MARK.test(ch) || ch === '‍') && out.length) out[out.length - 1] += ch; else out.push(ch); }
  return out;
}
const norm = (c) => ({ 'أ': 'ء', 'إ': 'ء', 'آ': 'ء', 'ٱ': 'ء', 'ؤ': 'ء', 'ئ': 'ء', 'ء': 'ء', 'ة': 'ت', 'ى': 'ا' }[c] || c);
// رقم الحرف المكتوب المقابل للحرف الصامت رقم k في النطق (phon بترميز المحرك)
export function letterIndex(text, phon, k) {
  const g = graphemes(text), base = g.map((x) => norm([...x][0]));
  const cons = [...phon].filter((c) => !'aiuAIU~'.includes(c)).map((c) => (c === 'ں' ? 'ن' : norm(c)));
  const n = base.length, m = cons.length;
  // محاذاة: تخطي حرف مكتوب صامت (همزة وصل، لام شمسية، ألف مد…) رخيص، وتخطي صوت بلا حرف (نون التنوين) أغلى
  const D = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity)), B = Array.from({ length: n + 1 }, () => new Array(m + 1));
  D[0][0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const v = D[i][j]; if (v === Infinity) continue;
    if (i < n && j < m) { const c = v + (base[i] === cons[j] ? 0 : 1.6); if (c < D[i + 1][j + 1]) { D[i + 1][j + 1] = c; B[i + 1][j + 1] = 'm'; } }
    if (i < n && v + 0.6 < D[i + 1][j]) { D[i + 1][j] = v + 0.6; B[i + 1][j] = 'w'; }
    if (j < m && v + 0.9 < D[i][j + 1]) { D[i][j + 1] = v + 0.9; B[i][j + 1] = 'p'; }
  }
  const map = new Array(m).fill(-1);
  let i = n, j = m;
  while (i > 0 || j > 0) { const b = B[i][j]; if (b === 'm') { map[j - 1] = i - 1; i--; j--; } else if (b === 'w') i--; else j--; }
  let idx = map[Math.min(k, m - 1)];
  if (idx < 0) { for (let x = k; x >= 0 && idx < 0; x--) idx = map[x]; }
  return idx;
}
// يعيد بناء الكلمة مع إبراز حرف واحد بالأحمر (مع وصلات ZWJ حتى لا ينقطع اتصال الحروف)
export function paintLetter(el, text, idx) {
  const g = graphemes(text);
  if (idx < 0 || idx >= g.length) { el.textContent = text; return; }
  const ZWJ = '‍';
  el.textContent = '';
  const before = g.slice(0, idx).join(''), mid = g[idx], after = g.slice(idx + 1).join('');
  if (before) el.append(before + ZWJ);
  const b = document.createElement('span');
  b.className = 'bad';
  b.textContent = (before ? ZWJ : '') + mid + (after ? ZWJ : '');
  el.append(b);
  if (after) el.append(ZWJ + after);
  el.classList.add('has-letter');
}
