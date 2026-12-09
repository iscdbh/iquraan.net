// تطبيق الاستقبال على الكروم كاست: يعرض الصفحة والكلمة الحالية فقط (بلا صوت)
import { Quran } from './quran.js';
import { renderMushafPage, markCurrent, ar, paintLetter, fillWord } from './mushaf.js';
import { CAST_NS } from './config.js';

const $ = (id) => document.getElementById(id);
let quran = null, shown = 0;
const queue = [];

const wrongSet = new Map(); // موضع الكلمة ← رقم الحرف المخطئ (-1 للكلمة كلها)
function paintTvWord(i) {
  const el = document.querySelector(`#tv-mushaf .w[data-i="${i}"]`);
  if (!el) return;
  if (el.classList.contains('has-letter')) { fillWord(el, quran.words[i].text); el.classList.remove('has-letter'); }
  el.classList.toggle('wrong', wrongSet.has(i));
  const li = wrongSet.get(i);
  if (li !== undefined && li >= 0) paintLetter(el, quran.words[i].text, li);
}
// الحفظ: الكلمات مخفية حتى يقرأها القارئ
const seenSet = new Set();
function paintSeen() {
  for (const el of document.querySelectorAll('#tv-mushaf .w[data-i]')) el.classList.toggle('seen', seenSet.has(+el.dataset.i));
  for (const el of document.querySelectorAll('#tv-mushaf .ayah-no[data-v]')) el.classList.toggle('seen', seenSet.has(quran.verses[+el.dataset.v].last));
}
function setSeen(list, on) {
  for (const i of list || []) if (on) seenSet.add(i); else seenSet.delete(i);
}
let openingTimer = 0;
// الكلمات الخاطئة تظهر بالأحمر، والاستعاذة والبسملة تظهر عنواناً لثوانٍ
function extraMessage(m) {
  if (m.t === 'wrong') {
    if (m.on) wrongSet.set(m.i, m.li ?? -1); else wrongSet.delete(m.i);
    paintTvWord(m.i);
    return true;
  }
  if (m.t === 'opening') {
    const el = $('tv-opening');
    if (!el) return true;
    el.textContent = m.name;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(openingTimer);
    openingTimer = setTimeout(() => el.classList.remove('show'), 3200);
    return true;
  }
  if (m.t === 'hifz' || m.t === 'hello') {
    if (m.hz !== undefined || m.t === 'hifz') {
      const on = m.t === 'hifz' ? m.on : m.hz;
      document.body.classList.toggle('hifz', !!on);
      seenSet.clear(); setSeen(m.rv, true);
      if (quran && shown) paintSeen();
    }
    if (m.t === 'hifz') return true;
  }
  if (m.t === 'rv') {
    setSeen(m.i, m.on);
    if (quran && shown) paintSeen();
    return true;
  }
  if (m.t === 'hello' && Array.isArray(m.w)) {
    wrongSet.clear(); m.w.forEach((x) => (Array.isArray(x) ? wrongSet.set(x[0], x[1]) : wrongSet.set(x, -1)));
    shown = 0; // نعيد رسم الصفحة بالأخطاء الحالية
  }
  return false;
}

function showPage(p) {
  if (p < 1 || p > 604) return;
  shown = p;
  const first = renderMushafPage($('tv-mushaf'), quran, p, new Set(wrongSet.keys()));
  for (const i of wrongSet.keys()) paintTvWord(i);
  paintSeen();
  $('tv-surah').textContent = 'سورة ' + quran.surahName(first.s);
  $('tv-juz').textContent = 'الجزء ' + ar(first.juz);
  $('tv-page').textContent = 'صفحة ' + ar(p);
  window.scrollTo({ top: 0 });
}

function onMessage(m) {
  if (!quran) { queue.push(m); return; }
  if (!m) return;
  if (extraMessage(m)) return;
  if (!['hello', 'pos', 'page'].includes(m.t)) return;
  if (m.majlis) $('tv-majlis').textContent = m.majlis;
  $('tv-wait').hidden = true;
  $('tv-show').hidden = false;
  const i = typeof m.i === 'number' ? m.i : -1;
  const p = m.p || (i >= 0 ? quran.words[i].page : 0);
  if (p && p !== shown) showPage(p);
  if (m.t !== 'page') markCurrent($('tv-mushaf'), i, true, [innerHeight * 0.2, innerHeight * 0.25]);
}

const ctx = cast.framework.CastReceiverContext.getInstance();
ctx.addCustomMessageListener(CAST_NS, (e) => onMessage(e.data));
const opts = new cast.framework.CastReceiverOptions();
opts.disableIdleTimeout = true;   // لا يغلق أثناء فترات الصمت
opts.skipPlayersLoad = true;      // لا نحتاج مشغل فيديو
opts.customNamespaces = { [CAST_NS]: cast.framework.system.MessageType.JSON };
ctx.start(opts);

Quran.load().then((q) => { quran = q; queue.splice(0).forEach(onMessage); });
