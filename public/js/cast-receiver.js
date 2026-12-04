// تطبيق الاستقبال على الكروم كاست: يعرض الصفحة والكلمة الحالية فقط (بلا صوت)
import { Quran } from './quran.js';
import { renderMushafPage, markCurrent, ar } from './mushaf.js';
import { CAST_NS } from './config.js';

const $ = (id) => document.getElementById(id);
let quran = null, shown = 0;
const queue = [];

function showPage(p) {
  if (p < 1 || p > 604) return;
  shown = p;
  const first = renderMushafPage($('tv-mushaf'), quran, p);
  $('tv-surah').textContent = 'سورة ' + quran.surahName(first.s);
  $('tv-juz').textContent = 'الجزء ' + ar(first.juz);
  $('tv-page').textContent = 'صفحة ' + ar(p);
  window.scrollTo({ top: 0 });
}

function onMessage(m) {
  if (!quran) { queue.push(m); return; }
  if (!m || !['hello', 'pos', 'page'].includes(m.t)) return;
  if (m.majlis) $('tv-majlis').textContent = m.majlis;
  $('tv-wait').hidden = true;
  $('tv-show').hidden = false;
  const i = typeof m.i === 'number' ? m.i : -1;
  const p = m.t === 'page' ? m.p : (i >= 0 ? quran.words[i].page : m.p);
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
