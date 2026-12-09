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
      h.dataset.v = vi;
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
      fillWord(w, quran.words[i].text);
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

/* ===== قلب الصفحة مثل المجلات =====
   على هندسة مكتبة StPageFlip (رخصة MIT، Nodlik) التي تستخدمها مجلة أضواء: الورقة تنطوي على خط طيّ
   فينعكس الجزء المقلوب ويظهر ظهر الورقة، وتحتها الصفحة الأخرى، مع ظلّين: ظل الورقة المرفوعة على ما تحتها،
   وظل الانحناء على ظهرها. الكعب على يمين الصفحة (مصحف عربي): التالية تُرفع من اليسار وتنقلب إلى اليمين،
   والسابقة تعود من اليمين وتستقر فوق الصفحة.
   القص بحاويات مُدارة لا بـ clip-path، فكل ما يتغير في كل إطار تحويلات وشفافية فقط: لا يُعاد رسم النص،
   فتبقى الحركة ناعمة حتى ومحرك التعرف يعمل. */
const box = (cls, parent) => { const d = document.createElement('div'); d.className = cls; if (parent) parent.appendChild(d); return d; };
const mat = (a, b, c, d, e, f) => `matrix(${a.toFixed(5)},${b.toFixed(5)},${c.toFixed(5)},${d.toFixed(5)},${e.toFixed(2)},${f.toFixed(2)})`;
const limitTo = (c, r, p) => { const dx = p[0] - c[0], dy = p[1] - c[1], l = Math.hypot(dx, dy); return l <= r ? p : [c[0] + dx * r / l, c[1] + dy * r / l]; };

export class Turn {
  // stage: طبقة ثابتة فوق الشاشة. rect: موضع الصفحة الظاهر على الشاشة {x, y, w, h}
  // mode 'away': الصفحة الحالية تُرفع وتنقلب فتظهر التالية تحتها. 'land': السابقة تعود وتستقر فوقها.
  // old: نسخة من الصفحة الحالية (oldTop موضعها داخل الإطار)، ghost: نسخة من الورقة المقلوبة لظهرها
  constructor(stage, rect, { old, oldTop = 0, ghost = null, ghostTop = 0, mode = 'away', corner = 'bottom', z = 1 }) {
    const W = this.W = rect.w, H = this.H = rect.h;
    this.mode = mode;
    this.cy = corner === 'top' ? 0 : H;
    this.k = corner === 'top' ? 1 : -1;               // الزاوية ترتفع قليلاً أثناء القلب ثم تستقر
    this.lift = Math.min(H * 0.1, W * 0.22);
    this.big = Math.ceil(4 * Math.max(W, H));
    this.rate = 1; this.t = 0;
    const R = this.root = box('turn');
    R.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${W}px;height:${H}px;z-index:${z};--big:${this.big}px`;
    const page = (el, top, parent, cls) => {
      const p = box(cls, parent);
      p.style.width = W + 'px'; p.style.height = H + 'px';
      if (el) { el.style.position = 'absolute'; el.style.left = '0'; el.style.top = top + 'px'; el.style.width = W + 'px'; el.style.margin = '0'; p.appendChild(el); }
      return p;
    };
    // الصفحة الحالية: يظهر منها ما لم يُقلب بعد (أو ما لم تغطّه السابقة)
    this.cutO = box('turn-cut', R);
    this.uncutO = page(old, oldTop, this.cutO, 'turn-uncut turn-page');
    // ظل الورقة المرفوعة على ما تحتها
    this.outer = box('turn-shadow outer', R);
    // ظهر الورقة المقلوبة: الصفحة نفسها منعكسة على خط الطي، يظهر نصها باهتاً معكوساً كورق حقيقي
    this.flap = box('turn-flap', R);
    this.cutF = box('turn-cut', this.flap);
    this.paper = page(ghost, ghostTop, box('turn-uncut', this.cutF), 'turn-paper');
    this.uncutF = this.paper.parentElement;
    this.uncutF.style.width = W + 'px'; this.uncutF.style.height = H + 'px';
    if (ghost) ghost.classList.add('turn-ghost');
    this.inner = box('turn-shadow inner', this.paper);
    stage.appendChild(R);
    stage.classList.add('on');
    this.stage = stage;
    this.setT(0);
  }
  // t: تقدم القلب من 0 إلى 1 (في 'away': 0 الصفحة مسطحة و1 انقلبت كلياً؛ في 'land': 0 السابقة بعيدة و1 استقرت)
  setT(t) {
    this.t = t = Math.max(0, Math.min(1, t));
    const u = this.mode === 'away' ? t : 1 - t;       // موضع الزاوية: 0 عند طرف الصفحة، 1 عند الكعب وما بعده
    this.set(2 * this.W * u, this.cy + this.k * this.lift * Math.sin(Math.PI * u));
  }
  // الزاوية المقلوبة في الموضع (px, py) داخل الصفحة
  set(px, py) {
    const { W, H, cy } = this;
    const C = [0, cy];
    // الورقة مثبتة في الكعب: لا تبتعد زاويتها عنه أكثر من عرضها (كما في StPageFlip)
    let P = limitTo([W, cy], W, [px, py]);
    let g = this.fold(C, P);
    if (g) {
      const o = [0, H - cy], s = 2 * ((o[0] - g.M[0]) * g.n[0] + (o[1] - g.M[1]) * g.n[1]);
      if (o[0] - s * g.n[0] >= W) { P = limitTo([W, H - cy], Math.hypot(W, H), P); g = this.fold(C, P); }
    }
    if (!g) return this.flat();
    const { n, M } = g, big = this.big;
    const spine = n, corner = [-n[0], -n[1]];
    // حاوية قص حدّها خط الطي وتمتد نحو جهة a، ومعكوسها لإرجاع المحتوى لمكانه
    const cut = (a) => {
      const b = [-a[1], a[0]], t = [M[0] - (big / 2) * b[0], M[1] - (big / 2) * b[1]];
      return [mat(a[0], a[1], b[0], b[1], t[0], t[1]), mat(a[0], b[0], a[1], b[1], -(a[0] * t[0] + a[1] * t[1]), -(b[0] * t[0] + b[1] * t[1]))];
    };
    const [co, uo] = cut(this.mode === 'away' ? spine : corner);
    this.cutO.style.display = '';
    this.cutO.style.transform = co; this.uncutO.style.transform = uo;
    const mn = M[0] * n[0] + M[1] * n[1];
    this.flap.style.display = '';
    this.flap.style.transform = mat(1 - 2 * n[0] * n[0], -2 * n[0] * n[1], -2 * n[0] * n[1], 1 - 2 * n[1] * n[1], 2 * mn * n[0], 2 * mn * n[1]);
    const [cf, uf] = cut(corner);
    this.cutF.style.transform = cf; this.uncutF.style.transform = uf;
    // الظلال: تتسع مع تقدم القلب وتخفت قرب نهايته (نفس نسب StPageFlip، أقصى شدة .45)
    const prog = Math.max(0, Math.min(1, P[0] / (2 * W)));
    const sw = 0.75 * W * prog, op = (1 - prog) * 0.45;
    // الظل الخارجي على جهة الزاوية (على ما تحت الورقة)، والداخلي على ظهرها عند خط الطي
    this.outer.style.transform = cf + ` scale(${(sw / 100).toFixed(4)},1)`;
    this.outer.style.opacity = op.toFixed(3);
    this.inner.style.transform = cf + ` scale(${(sw * 0.75 / 100).toFixed(4)},1)`;
    this.inner.style.opacity = Math.min(1, op * 1.6).toFixed(3);
  }
  fold(C, P) {
    const d = [P[0] - C[0], P[1] - C[1]], L = Math.hypot(d[0], d[1]);
    if (L < 1) return null;
    return { n: [d[0] / L, d[1] / L], M: [(C[0] + P[0]) / 2, (C[1] + P[1]) / 2] };
  }
  // لا طيّ: الصفحة الحالية كاملة ('away')، أو مغطاة كلياً بالسابقة ('land')
  flat() {
    this.flap.style.display = 'none';
    this.outer.style.opacity = '0';
    if (this.mode === 'away') { this.cutO.style.display = ''; this.cutO.style.transform = 'none'; this.uncutO.style.transform = 'none'; }
    else this.cutO.style.display = 'none';
  }
  // تسريع الحركة الجارية (ضغطات متتالية)
  hurry() { this.rate = 2.2; }
  // الحركة تتقدم إطاراً بإطار: إن انشغل الجهاز (محرك التعرف يعمل أثناء التلاوة) تتباطأ الحركة
  // بدل أن تقفز للنهاية، فلا يحدث قلب صامت للصفحة
  animate(from, to, dur) {
    return new Promise((res) => {
      let last = 0, t = 0;
      this.setT(from);
      const ease = (x) => 1 - Math.pow(1 - x, 2.6);   // تبدأ فوراً وتستقر بهدوء (لا تأخير عند الضغط)
      const step = (now) => {
        if (last) t += Math.min(now - last, 34) * this.rate;
        last = now;
        const x = Math.max(0, Math.min(1, t / dur));
        this.setT(from + (to - from) * ease(x));
        if (x < 1) this.raf = requestAnimationFrame(step); else res();
      };
      this.raf = requestAnimationFrame(step);
    });
  }
  remove() {
    cancelAnimationFrame(this.raf);
    this.root.remove();
    if (!this.stage.querySelector('.turn')) this.stage.classList.remove('on');
  }
}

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
export function markCurrent(root, i, scroll = true, margins = [70, 140], box = null) {
  const old = root.querySelector('.w.cur');
  if (old) old.classList.remove('cur');
  if (i < 0) return;
  const el = root.querySelector(`.w[data-i="${i}"]`);
  if (!el) return;
  el.classList.add('cur');
  if (scroll) {
    const r = el.getBoundingClientRect();
    // الآيات تنزل داخل الصفحة نفسها (رأسها ورقمها ثابتان)
    if (box) {
      const b = box.getBoundingClientRect();
      if (r.top < b.top + 4 || r.bottom > b.bottom - 4) box.scrollTo({ left: 0, top: Math.max(0, box.scrollTop + r.top - b.top + r.height / 2 - b.height / 2), behavior: 'smooth' });
      return;
    }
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
/* علامات الوقف (صلى، قلى، ج، م، لا، ∴، س) مرسومة في الخط عالية جداً (فوق السطر بمرة وثلث تقريباً)
   فتبدو بين السطرين ولا يُعرف لأي سطر هي. نفصلها في عنصر صغير وننزلها قليلاً فوق آخر الكلمة.
   الإزاحة من خط الكتابة نفسه، فتكون واحدة في كل المتصفحات. */
const WAQF_END = /[\u06D6-\u06DC]+$/;
export function splitWaqf(text) {
  const m = text.match(WAQF_END);
  return m && m[0].length < text.length ? [text.slice(0, -m[0].length), m[0]] : [text, ''];
}
function addWaqf(el, mark) {
  if (!mark) return;
  const s = document.createElement('span');
  s.className = 'waqf';
  // فاصل غير مرئي (WORD JOINER) يفصل العلامة عن الحرف الأخير حتى يمكن تحريكها وحدها، ولا يؤثر في اتصال الحروف
  s.textContent = '\u2060' + mark;
  el.append(s);
}
export function fillWord(el, text) {
  const [base, mark] = splitWaqf(text);
  el.textContent = base;
  addWaqf(el, mark);
}

// يعيد بناء الكلمة مع إبراز حرف واحد بالأحمر (مع وصلات ZWJ حتى لا ينقطع اتصال الحروف)
// inline=true: علامة الوقف تبقى ملتصقة بالكلمة (نافذة الخطأ)
export function paintLetter(el, full, idx, inline = false) {
  const [text, mark] = inline ? [full, ''] : splitWaqf(full);
  const g = graphemes(text);
  if (idx < 0 || idx >= g.length) { if (inline) el.textContent = full; else fillWord(el, full); return; }
  const ZWJ = '‍';
  el.textContent = '';
  const before = g.slice(0, idx).join(''), mid = g[idx], after = g.slice(idx + 1).join('');
  if (before) el.append(before + ZWJ);
  const b = document.createElement('span');
  b.className = 'bad';
  b.textContent = (before ? ZWJ : '') + mid + (after ? ZWJ : '');
  el.append(b);
  if (after) el.append(ZWJ + after);
  addWaqf(el, mark);
  el.classList.add('has-letter');
}
