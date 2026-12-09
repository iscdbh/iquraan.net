import { Quran } from './quran.js';
import { renderMushafPage, markCurrent, ar, connectRoom, paintLetter, fillWord } from './mushaf.js';
import qrcode from './vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const sid = Math.random().toString(36).slice(2);
let quran = null, room = null, code = '', shown = 0, current = -1, wakeLock = null;

function newCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function drawPairing() {
  $('code').textContent = ar(code);
  const qr = qrcode(0, 'M');
  qr.addData(`${location.origin}/?tv=${code}`);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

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

function showReading(majlis) {
  if (majlis) $('tv-majlis').textContent = majlis;
  $('tv-wait').hidden = true;
  $('tv-show').hidden = false;
}

function onMessage(m) {
  if (m.t === 'taken') { room.close(); start(); return; } // الرمز مستخدم: نولّد رمزاً آخر
  if (m.t === 'reader-left') { $('wait-state').textContent = 'انقطع اتصال جوال القارئ… بانتظار عودته'; return; }
  if (extraMessage(m)) return;
  if (m.t === 'hello' || m.t === 'pos' || m.t === 'page') {
    showReading(m.majlis);
    const i = typeof m.i === 'number' ? m.i : -1;
    const p = m.p || (i >= 0 ? quran.words[i].page : 0);
    if (p && p !== shown) showPage(p);
    if (m.t !== 'page') { current = i; markCurrent($('tv-mushaf'), current, true, [innerHeight * 0.2, innerHeight * 0.25]); }
  }
}

function start() {
  code = newCode();
  drawPairing();
  $('wait-state').textContent = 'جارٍ تجهيز الاتصال…';
  room = connectRoom(code, 'tv', onMessage, (st) => {
    $('wait-state').textContent = st === 'open' ? 'بانتظار جوال القارئ…' : 'إعادة الاتصال…';
  }, `&sid=${sid}`);
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

$('fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});

(async function init() {
  quran = await Quran.load();
  keepAwake();
  start();
})();
