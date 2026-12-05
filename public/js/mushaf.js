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
    n.className = 'ayah-no';
    n.textContent = ar(v.a);
    frag.appendChild(n);
    frag.appendChild(document.createTextNode(' '));
  }
  el.replaceChildren(frag);
  return quran.verses[quran.pageVerses[p][0]];
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// تكبير خط الصفحة لأقصى حجم يُدخلها كاملة في مساحتها بلا تمرير
const fitCache = new Map();
export function fitPage(article, key) {
  const w = article.clientWidth, h = article.clientHeight;
  if (!w || !h) return 0;
  const k = `${key}|${w}x${h}`;
  if (fitCache.has(k)) { article.style.fontSize = fitCache.get(k) + 'px'; return fitCache.get(k); }
  let lo = 9, hi = Math.min(64, w / 9);
  for (let it = 0; it < 9; it++) {
    const mid = (lo + hi) / 2;
    article.style.fontSize = mid + 'px';
    if (article.scrollHeight <= h + 1) lo = mid; else hi = mid;
  }
  const f = Math.floor(lo * 10) / 10;
  article.style.fontSize = f + 'px';
  fitCache.set(k, f);
  return f;
}
export function clearFit() { fitCache.clear(); }

// تقليب الصفحات بشكل ثلاثي الأبعاد. الصفحة الحالية ترتفع وتنقلب، وتتبعها صفحات حقيقية (leaves)
// كأن المصحف يُقلَّب بحثاً عن الموضع. dir: 1 للأمام، -1 للخلف. render يرسم الصفحة الجديدة تحتها.
// يمكن أن تتداخل عدة تقليبات (ضغطات متتالية): كل تقليب تحت الذي قبله.
let zTop = 100000, active = 0;
export function pageFlip(stage, sheet, dir, render, leaves = []) {
  if (reduceMotion() || !sheet.animate) { render(); return Promise.resolve(); }
  const snap = sheet.cloneNode(true);
  snap.removeAttribute('id');
  const inp = sheet.querySelector('input'), ci = snap.querySelector('input');
  if (inp && ci) ci.value = inp.value;
  snap.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  snap.querySelectorAll('.cur, .arrive').forEach((e) => e.classList.remove('cur', 'arrive'));
  sheet.getAnimations().forEach((a) => a.cancel());
  snap.style.transform = '';
  render();
  const all = [snap, ...leaves];
  const n = all.length;
  const dur = n === 1 ? 680 : 560, gap = n === 1 ? 0 : 110;
  const sign = dir > 0 ? 1 : -1;
  active++;
  stage.classList.add('on');
  const base = (zTop -= 20);
  const anims = all.map((page, k) => {
    const leaf = document.createElement('div');
    leaf.className = 'leaf';
    leaf.style.zIndex = String(base - k);
    leaf.style.transformOrigin = dir > 0 ? 'right center' : 'left center';
    leaf.appendChild(page);
    const shade = document.createElement('i');
    shade.className = 'shade';
    shade.style.background = `linear-gradient(${dir > 0 ? 'to left' : 'to right'}, rgba(40,30,10,.28), rgba(40,30,10,0) 70%)`;
    leaf.appendChild(shade);
    stage.appendChild(leaf);
    const opt = { duration: dur, delay: k * gap, easing: 'cubic-bezier(.55,.05,.35,1)', fill: 'both' };
    shade.animate([{ opacity: 0 }, { opacity: 1 }], opt);
    const an = leaf.animate([
      { transform: 'rotateY(0deg)', boxShadow: '0 0 0 rgba(0,0,0,0)' },
      { transform: `rotateY(${sign * 55}deg) translateZ(10px)`, boxShadow: '0 20px 40px rgba(40,30,10,.25)', offset: 0.45 },
      { transform: `rotateY(${sign * 92}deg) translateZ(10px)`, boxShadow: '0 20px 40px rgba(40,30,10,0)' },
    ], opt);
    return an.finished.catch(() => {}).then(() => leaf.remove());
  });
  return Promise.all(anims).then(() => {
    if (--active === 0) stage.classList.remove('on');
  });
}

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
    if (r.top < margins[0] || r.bottom > innerHeight - margins[1]) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
