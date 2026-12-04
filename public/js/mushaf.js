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
      h.textContent = 'سورة ' + quran.surahName(v.s);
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
    n.textContent = '﴿' + ar(v.a) + '﴾';
    frag.appendChild(n);
    frag.appendChild(document.createTextNode(' '));
  }
  el.replaceChildren(frag);
  return quran.verses[quran.pageVerses[p][0]];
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
