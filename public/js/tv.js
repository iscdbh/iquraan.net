import { Quran } from './quran.js';
import { renderMushafPage, markCurrent, ar, connectRoom } from './mushaf.js';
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

function showPage(p) {
  if (p < 1 || p > 604) return;
  shown = p;
  const first = renderMushafPage($('tv-mushaf'), quran, p);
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
  if (m.t === 'hello' || m.t === 'pos' || m.t === 'page') {
    showReading(m.majlis);
    const i = typeof m.i === 'number' ? m.i : -1;
    const p = m.t === 'page' ? m.p : (i >= 0 ? quran.words[i].page : m.p);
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
