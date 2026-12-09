import { Quran, tokenize, stripOpenings } from './quran.js';
import { renderMushafPage, markCurrent, ar, connectRoom, Turn, zoomOn, letterIndex, paintLetter } from './mushaf.js';
import { CAST_APP_ID, CAST_NS, CHECK_URL } from './config.js';
import { PronChecker, WordAssembler } from './pron-check.js';
import { Muaalem, letterToGrapheme, phonText } from './muaalem.js';

const checking = new Set(); // آيات تُفحص الآن عند «المعلم القرآني»

const $ = (id) => document.getElementById(id);
const PROFILE_KEY = 'iquraan.profile';
const PAGE_KEY = 'iquraan.lastPage';

/* ===================== الدول ===================== */
const GULF = ['BH', 'SA', 'AE', 'KW', 'QA', 'OM'];
const ALL_REGIONS = ('AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW').split(' ');

const regionNames = (() => {
  try { return new Intl.DisplayNames(['ar'], { type: 'region' }); } catch { return null; }
})();
const countryName = (code) => code === 'OTHER' ? 'أخرى' : (regionNames ? regionNames.of(code) : code);

function fillCountries(select, selected) {
  select.innerHTML = '';
  const add = (parent, code) => {
    const o = document.createElement('option');
    o.value = code; o.textContent = countryName(code);
    parent.appendChild(o);
  };
  const g1 = document.createElement('optgroup'); g1.label = 'دول الخليج العربي';
  GULF.forEach((c) => add(g1, c));
  const g2 = document.createElement('optgroup'); g2.label = 'دول العالم';
  ALL_REGIONS.filter((c) => !GULF.includes(c))
    .sort((a, b) => countryName(a).localeCompare(countryName(b), 'ar'))
    .forEach((c) => add(g2, c));
  const g3 = document.createElement('optgroup'); g3.label = '—';
  add(g3, 'OTHER');
  select.append(g1, g2, g3);
  if (selected) select.value = selected;
}

async function detectCountry() {
  try {
    const r = await fetch('/api/country', { cache: 'no-store' });
    if (!r.ok) return null;
    const { country } = await r.json();
    return country && ALL_REGIONS.includes(country) ? country : null;
  } catch { return null; }
}

/* ===================== الشاشات ===================== */
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function getProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY)); } catch { return null; }
}
function saveProfile(p) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* تصفح خاص */ }
}

async function openSetup(existing) {
  show('screen-setup');
  watchLive(true);
  const sel = $('country');
  $('majlis').value = existing?.majlis || '';
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === (existing?.mode || 'tilawa');
  fillCountries(sel, existing?.country || 'BH');
  if (!existing?.country) {
    $('country-hint').textContent = 'جارٍ تحديد دولتك…';
    const c = await detectCountry();
    if (c) { sel.value = c; $('country-hint').textContent = 'حُددت الدولة تلقائياً، ويمكنك تغييرها'; }
    else $('country-hint').textContent = '';
  }
}

$('setup-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const majlis = $('majlis').value.trim();
  if (!majlis) return;
  const p = { majlis, country: $('country').value, mode: document.querySelector('input[name="mode"]:checked')?.value || 'tilawa' };
  saveProfile(p);
  openRead(p);
});

// الضغط على اسم المجلس أعلى المصحف: تغيير الاسم أو الدولة
$('live-btn').addEventListener('click', () => {
  if (listening) stopListening();
  openSetup(getProfile());
});

/* ===================== المصحف ===================== */
let quran = null;
let shownPage = 0;
let current = -1;           // موضع الكلمة الحالية في القرآن
// الأخطاء: كلمات تجاوزها القارئ أو أخطأ فيها خطأً جلياً
const wrong = new Set();
const confirmed = new Set();
let checkedUpTo = -1;

function renderPage(p) {
  p = Math.max(1, Math.min(604, p));
  shownPage = p;
  try { localStorage.setItem(PAGE_KEY, p); } catch { /* */ }
  renderMushafPage($('page'), quran, p, markErrors ? wrong : null);
  for (const vi of checking) $('page').querySelector(`.ayah-no[data-v="${vi}"]`)?.classList.add('checking');
  for (const i of wrong) { const el = document.querySelector(`#page .w[data-i="${i}"]`); if (el) paintWrong(el, i); }
  if (hifz) paintRevealed($('page'));
  $('sheet').classList.toggle('even', p % 2 === 0);
  $('sheet').classList.toggle('odd', p % 2 === 1);
  if (document.activeElement !== $('page-no')) $('page-no').value = ar(p);
  fitWide();
  highlight();
}

/* الشاشات العريضة (كمبيوتر/تلفاز): صفحة المصحف في الوسط بعرض مناسب، والخط يكبر ليملأ ارتفاع الشاشة */
let fitKey = '', fitW = 0;
function fitWide() {
  const page = $('page'), css = document.documentElement.style;
  const wide = innerWidth >= 720 && innerWidth > innerHeight * 0.85;
  document.body.classList.toggle('wide', wide);
  if (!wide) { css.removeProperty('--fit-font'); css.removeProperty('--sheet-w'); return; }
  if (!$('screen-read').classList.contains('active')) return;
  const controls = document.querySelector('.controls');
  const reserve = getComputedStyle(controls).display === 'none' ? 14 : controls.offsetHeight + 6;
  const foot = document.querySelector('#sheet .page-foot');
  const footH = foot && getComputedStyle(foot).display !== 'none' ? foot.offsetHeight : 0;
  const top = page.getBoundingClientRect().top + scrollY;
  const avail = Math.max(200, innerHeight - top - footH - reserve);
  const maxW = innerWidth - 40, minF = Math.max(20, innerHeight * 0.034);
  const fits = (f) => { css.setProperty('--fit-font', f + 'px'); return page.scrollHeight <= avail; };
  const fit = () => {
    let lo = 14, hi = Math.min(96, innerHeight * 0.09);
    for (let k = 0; k < 9; k++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
    return lo;
  };
  // عرض الصفحة يُحدد مرة لكل مقاس شاشة (حتى لا يتغير شكلها مع كل صفحة)، والخط يُضبط لكل صفحة
  const key = [innerWidth, innerHeight, Math.round(avail)].join('x');
  let f = 0;
  if (fitKey === key && shownPage > 2) { css.setProperty('--sheet-w', fitW + 'px'); f = fit(); }
  else {
    // نبدأ بصفحة قريبة من شكل المصحف، ونوسّعها إن صار الخط صغيراً جداً
    for (const w of [avail * 0.95, avail * 1.25, avail * 1.6, maxW]) {
      fitW = Math.min(maxW, Math.max(520, w));
      css.setProperty('--sheet-w', fitW + 'px');
      f = fit();
      if (f >= minF || w >= maxW) break;
    }
    if (shownPage > 2) fitKey = key;
  }
  css.setProperty('--fit-font', Math.max(f, minF * 0.8).toFixed(1) + 'px');
}
let fitTimer = 0;
addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { fitWide(); highlight(); }, 120); });
document.fonts?.ready.then(() => { fitWide(); });

// اسم السورة والجزء في رأس الصفحة الثابت: أثناء التلاوة سورة الكلمة التي وصل إليها القارئ،
// وإلا سورة النص الظاهر أعلى الشاشة (يتغير حين تتجاوز بداية السورة التالية أعلى الصفحة)
function headVerse() {
  if (listening && current >= 0 && quran.words[current].page === shownPage) return quran.words[current].v;
  let vi = quran.pageVerses[shownPage][0];
  const heads = $('page').querySelectorAll('.surah-head');
  if (heads.length) {
    const [top, bottom] = readMargins();
    // خط التبديل ينزل كلما اقترب القارئ من آخر الصفحة، حتى تظهر سورة آخر الصفحة عند الوصول إليها
    const max = document.documentElement.scrollHeight - innerHeight;
    const prog = max > 20 ? Math.min(1, scrollY / max) : 0;
    const line = top + (0.35 + 0.4 * prog) * Math.max(100, innerHeight - top - bottom);
    for (const h of heads) if (h.getBoundingClientRect().top < line) vi = +h.dataset.v;
  }
  return vi;
}
function paintHead() {
  const v = quran.verses[headVerse()];
  const name = quran.surahName(v.s), juz = 'الجزء ' + ar(v.juz);
  if ($('meta-surah').textContent !== name) $('meta-surah').textContent = name;
  if ($('meta-juz').textContent !== juz) $('meta-juz').textContent = juz;
}
// المساحة المغطاة أعلى الشاشة وأسفلها (الشريط العلوي ورأس الصفحة، والتذييل وأزرار الميكروفون)
function readMargins() {
  const vis = (el) => (el && getComputedStyle(el).display !== 'none' ? el.offsetHeight : 0);
  return [
    vis($('screen-read').querySelector('.topbar')) + vis($('sheet').querySelector('.page-head')) + 10,
    vis(document.querySelector('.controls')) + vis($('sheet').querySelector('.page-foot')) + 16,
  ];
}
// الرأس والتذييل ثابتان: نعرف ارتفاع الشريط العلوي وأزرار الميكروفون ليستقرا تحتهما وفوقها
{
  const root = document.documentElement.style, bar = $('screen-read').querySelector('.topbar'), ctl = document.querySelector('.controls');
  const size = () => {
    root.setProperty('--bar-h', (getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0) + 'px');
    root.setProperty('--ctl-h', Math.max(0, ctl.offsetHeight - 14) + 'px');
  };
  new ResizeObserver(size).observe(bar);
  new ResizeObserver(size).observe(ctl);
  size();
  let headRaf = 0;
  addEventListener('scroll', () => {
    if (headRaf || !$('screen-read').classList.contains('active')) return;
    headRaf = requestAnimationFrame(() => { headRaf = 0; paintHead(); });
  }, { passive: true });
}

function highlight() {
  markCurrent($('page'), current, !turning(), readMargins());
  paintHead();
}

const errorInfo = new Map(); // موضع الكلمة ← نوع الخطأ وما سُمع
function setWrong(i, on, info) {
  if (on) {
    const inf = { type: 'كلمة متجاوزة', ...(errorInfo.get(i) || {}), ...(info || {}), t: Date.now() };
    // خطأ داخل الكلمة: نحدد الحرف المكتوب الذي أخطأ فيه القارئ (هو أو حركته) لنلوّنه وحده
    if (inf.slip && inf.li === undefined) inf.li = letterIndex(quran.words[i].text, inf.slip.form, inf.slip.k);
    wrong.add(i); errorInfo.set(i, inf);
  } else { wrong.delete(i); errorInfo.delete(i); if (popWord === i) hideWordPop(); }
  // في الحفظ: الكلمة المتجاوزة تبقى فراغاً (لا تُكشف)
  if (hifz && on && errorInfo.get(i)?.type === 'كلمة متجاوزة') hide([i]);
  paintErrorCount();
  const el = document.querySelector(`#page .w[data-i="${i}"]`);
  if (el) paintWrong(el, i);
  const li = on ? errorInfo.get(i)?.li : undefined;
  display({ t: 'wrong', i, on: on && markErrors, li: li ?? -1 });
}
// الكلمة الخاطئة: الحرف المخطئ وحده بالأحمر إن عرفناه، وإلا الكلمة كلها
function paintWrong(el, i) {
  const on = wrong.has(i) && markErrors, li = errorInfo.get(i)?.li ?? -1;
  if (el.classList.contains('has-letter')) { el.textContent = quran.words[i].text; el.classList.remove('has-letter'); }
  el.classList.toggle('wrong', on);
  if (on && li >= 0) paintLetter(el, quran.words[i].text, li);
}

// كلمة قصيرة آخرها نون ساكنة أو تنوين أو ميم ساكنة، وبعدها حرف إدغام: تُقرأ مدغمة فيما بعدها
// (مِن رَّبِّهِمْ ← مِرَّبِّهِم، بغير غنة في اللام والراء؛ وبغنة في ي ن م و؛ ولَهُم مَّا ← لَهُمَّا).
// القراءة بالإدغام هي الصحيحة، فلا نعدّها كلمة متجاوزة ولا ناقصة. (ولا نحاسب على إظهار النون: لا نفحص التجويد)
const VOWEL = /[\u064E-\u0650]/, TANWEEN = /[\u064B-\u064D\u08F0-\u08F2]/;
function absorbable(i) {
  const w = quran.words[i], n = quran.words[i + 1];
  if (!w || !n || n.v !== w.v) return false;
  const t = w.text.normalize('NFC'), letters = [...t].filter((c) => /\p{Lo}/u.test(c));
  if (!letters.length || letters.length > 3) return false;
  const lastAt = t.lastIndexOf(letters[letters.length - 1]);
  const marks = t.slice(lastAt + 1), last = letters[letters.length - 1];
  const next = [...n.text.normalize('NFC')].find((c) => /\p{Lo}/u.test(c));
  // (التنوين لا يُخفي الكلمة: «خَيْرٌ لَّكُمْ» تُسمع كلها، فلا حاجة لاستثنائها)
  if (last === 'ن' && !VOWEL.test(marks) && !TANWEEN.test(marks)) return /[يىنمولر]/.test(next);
  if (last === 'م' && !VOWEL.test(marks) && !TANWEEN.test(marks)) return next === 'م';
  return false;
}

// بعد أن يتجاوز القارئ الكلمة بثلاث كلمات، إن لم نسمعها صحيحة تتحول للأحمر
function checkSkipped(upTo) {
  for (let i = checkedUpTo + 1; i <= upTo; i++) {
    const v = quran.verses[quran.words[i].v];
    if (v.s === 1 && v.a === 1) continue; // البسملة في الفاتحة: لا نحاسب عليها
    if (!confirmed.has(i) && !absorbable(i)) setWrong(i, true);
  }
  if (upTo > checkedUpTo) checkedUpTo = upTo;
}

/* ===== قلب الصفحات مثل المجلة ===== */
const stage = () => $('flip-stage');
const turns = new Set();                 // أوراق تنقلب الآن
let goal = 0, plan = [], planFor = 0, running = false, zoomAfter = false;
const turning = () => turns.size > 0;
const target = () => goal || shownPage;

// الجزء الظاهر من الصفحة على الشاشة (تحت الشريط العلوي)
function pageBox() {
  const r = $('sheet').getBoundingClientRect();
  const bar = $('screen-read').querySelector('.topbar').getBoundingClientRect().bottom;
  // أسفل الجزء الظاهر: فوق أزرار الميكروفون، حتى تظهر زاوية الورقة من أول لحظة
  const c = document.querySelector('.controls').getBoundingClientRect();
  const low = c.height ? c.top + 26 : innerHeight;
  const top = Math.max(r.top, bar, 0), bottom = Math.min(r.bottom, innerHeight, low);
  return { x: r.left, y: top, w: r.width, h: Math.max(40, bottom - top), sheetTop: r.top };
}
// نسخة من الصفحة المعروضة الآن
function copySheet() {
  const sh = $('sheet').cloneNode(true);
  sh.removeAttribute('id');
  const ci = sh.querySelector('input');
  if (ci) ci.value = $('page-no').value;
  sh.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  sh.querySelectorAll('.arrive, .copying').forEach((e) => e.classList.remove('arrive', 'copying'));
  // الرأس والتذييل ثابتان على الشاشة: نضعهما في النسخة حيث يظهران الآن
  for (const sel of ['.page-head', '.page-foot']) {
    const live = $('sheet').querySelector(sel), copy = sh.querySelector(sel);
    if (!live || !copy || getComputedStyle(live).display === 'none') continue;
    const a = live.getBoundingClientRect().top;
    live.style.position = 'static';
    const b = live.getBoundingClientRect().top;
    live.style.position = '';
    copy.style.position = 'relative'; copy.style.top = (a - b) + 'px'; copy.style.zIndex = '3';
  }
  return sh;
}
function showAtTop(p) { renderPage(p); window.scrollTo(0, 0); }

// ورقة واحدة: من الصفحة المعروضة إلى p (التالية أو السابقة). الصفحة الجديدة تُعرض حية تحت الورقة فوراً
function makeTurn(p, corner = 'bottom') {
  const away = p > shownPage, b = pageBox();
  const old = copySheet(), oldTop = b.sheetTop - b.y;
  showAtTop(p);
  let ghost = old.cloneNode(true), ghostTop = oldTop;
  if (!away) { ghost = copySheet(); ghostTop = $('sheet').getBoundingClientRect().top - b.y; }
  const t = new Turn(stage(), b, { old, oldTop, ghost, ghostTop, mode: away ? 'away' : 'land', corner });
  turns.add(t);
  return t;
}
function endTurn(t) { t.remove(); turns.delete(t); }

// الطريق إلى صفحة بعيدة: صفحتان حقيقيتان في الطريق ثم صفحة الوصول؛ والقريبة صفحة صفحة
function legs(from, to) {
  const dist = Math.abs(to - from), dir = Math.sign(to - from);
  if (dist <= 3) return Array.from({ length: dist }, (_, k) => from + dir * (k + 1));
  return [from + Math.round((to - from) / 3), from + Math.round((2 * (to - from)) / 3), to];
}
async function runTurns() {
  running = true;
  while (goal && goal !== shownPage) {
    if (planFor !== goal || !plan.length) { plan = legs(shownPage, goal); planFor = goal; }
    const p = plan.shift();
    const t = makeTurn(p, 'bottom');
    await t.animate(0, 1, plan.length ? 300 : 520);
    endTurn(t);
  }
  running = false; goal = 0; plan = [];
  if (zoomAfter) { zoomAfter = false; arrive(); } else highlight();
}

function goPage(p, zoom = false) {
  p = Math.max(1, Math.min(604, p));
  if (zoom) zoomAfter = true;
  if (!running && p === shownPage) { if (!drag?.turn) { highlight(); if (zoomAfter) { zoomAfter = false; arrive(); } } return; }
  goal = p;
  if (running) { for (const t of turns) t.hurry(); return; }  // ضغطات متتالية: نسرّع الورقة الحالية ونكمل
  if (drag?.turn) return;                                        // ينتظر حتى يرفع القارئ إصبعه
  runTurns();
}

// وصول إلى موضع القراءة بعد البحث: نُظهر الكلمة ثم نقرّب عليها ونبتعد
function arrive() {
  highlight();
  const el = document.querySelector('#page .w.cur');
  if (!el) return;
  const r = el.getBoundingClientRect();
  const [mt, mb] = readMargins();
  if (r.top < mt || r.bottom > innerHeight - mb) window.scrollTo(0, Math.max(0, scrollY + r.top - innerHeight * 0.35));
  setTimeout(() => zoomOn($('sheet'), el), 40);
}

// آخر كلمة في كل صفحة
const pageLastWord = (p) => { const vs = quran.pageVerses[p]; return quran.verses[vs[vs.length - 1]].last; };
let autoAdvanced = 0; // الصفحة التي قلبناها تلقائياً عند آخر كلمة فيها

function moveTo(i) {
  // وصول بعد بحث: أول تثبيت، أو قفزة بعيدة عن الموضع السابق
  const far = current < 0 || Math.abs(i - current) > 40;
  current = i;
  let p = quran.words[i].page;
  // بعد القلب التلقائي: لا نرجع للصفحة السابقة إذا ثبت المتتبع على آخر كلماتها مرة أخرى
  if (autoAdvanced && p === autoAdvanced && i >= pageLastWord(p) - 3) p = autoAdvanced + 1;
  else if (p !== autoAdvanced) autoAdvanced = 0;
  // وصل القارئ لآخر كلمة في الصفحة: نقلبها فوراً ليرى بداية الصفحة التالية ويواصل
  if (i === pageLastWord(p) && p < 604 && !far) { autoAdvanced = p; p += 1; }
  display({ t: 'pos', i, p, majlis: getProfile()?.majlis || '' });
  if (p !== target() || far) goPage(p, far);
  else if (!turning()) highlight();
}

function turnPage(p) {
  p = Math.max(1, Math.min(604, p));
  goPage(p);
  display({ t: 'page', p, majlis: getProfile()?.majlis || '' });
}

// الضغط على يسار الصفحة يقلبها للتالية، ويمينها للسابقة، والضغط المتكرر يقلّب عدة صفحات.
// ويمكن سحب الصفحة بالإصبع فتنطوي معه كورقة حقيقية (خط الطي يتبع الإصبع).
let drag = null;
$('sheet').addEventListener('pointerdown', (e) => {
  if (e.button > 0 || drag || e.target.closest('button, input, a, .page-head, .page-medal')) return;
  drag = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, mode: null, word: e.target.closest('#page .w.wrong') };
  // ضغطة مطولة على آية: تُظلَّل، وتُنسخ حين يرفع إصبعه
  const vEl = e.target.closest('#page .w[data-i], #page .ayah-no[data-v]');
  if (vEl) {
    const vi = vEl.dataset.v !== undefined ? +vEl.dataset.v : quran.words[+vEl.dataset.i].v;
    const d = drag;
    d.hold = setTimeout(() => { if (drag === d && !d.mode) { d.copyV = vi; markAyah(vi, true); navigator.vibrate?.(15); } }, 550);
  }
});
// تظليل الآية المضغوطة
function markAyah(vi, on) {
  const V = quran.verses[vi];
  for (let i = V.first; i <= V.last; i++) document.querySelector(`#page .w[data-i="${i}"]`)?.classList.toggle('copying', on);
}
// نسخ الآية بنصها ومكانها
async function copyAyah(vi) {
  const V = quran.verses[vi];
  const words = [];
  for (let i = V.first; i <= V.last; i++) words.push(quran.words[i].text);
  const name = quran.surahName(V.s).replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, ''); // الحجر بلا تشكيل
  const text = `${words.join(' ')}\n[سورة ${name} · الآية ${ar(V.a)}]\n\niQuraan.net`;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* المتصفح منع الطريقة الحديثة */ }
  if (!ok) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    try { ok = document.execCommand('copy'); } catch { /* */ }
    ta.remove();
  }
  toast(ok ? 'تم نسخ الآية' : 'تعذر النسخ في هذا المتصفح');
}
let toastTimer = 0;
function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}
// القائمة التي تظهر بالضغط المطول (أندرويد والكمبيوتر) لا نريدها على المصحف
$('sheet').addEventListener('contextmenu', (e) => { if (e.target.closest('#page')) e.preventDefault(); });
function startDrag(dir) {
  const p = shownPage + dir;
  if (p < 1 || p > 604) return false;
  if (running) { drag.mode = 'queued'; drag.dir = dir; return true; }   // ورقة تنقلب الآن: نقلب التالية عند رفع الإصبع
  const b = pageBox();
  drag.from = shownPage; drag.scroll = scrollY; drag.dir = dir;
  drag.turn = makeTurn(p, drag.y > b.y + b.h / 2 ? 'bottom' : 'top');
  drag.w = b.w;
  drag.mode = 'turn';
  return true;
}
addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (drag.copyV !== undefined) return;                                 // ضغطة مطولة: لا نقلب الصفحة
  if (Math.hypot(dx, dy) > 10) clearTimeout(drag.hold);
  if (!drag.mode) {
    if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.3) { if (!startDrag(dx > 0 ? 1 : -1)) { drag = null; return; } }
    else { if (Math.abs(dy) > 14) drag = null; return; }
  }
  if (drag.mode !== 'turn') return;
  // السحب لليمين يقلب للتالية، ولليسار يعيد السابقة؛ خط الطي يتبع الإصبع
  const along = drag.dir > 0 ? dx : -dx;
  drag.p = Math.max(0, Math.min(1, along / (drag.w * 0.9)));
  drag.turn.setT(drag.p);
}, { passive: true });
async function endDrag(e, cancelled) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const d = drag;
  clearTimeout(d.hold);
  if (d.copyV !== undefined) {
    drag = null;
    markAyah(d.copyV, false);
    if (!cancelled && e) copyAyah(d.copyV);
    return;
  }
  if (!d.mode) {
    drag = null;
    // ضغطة: يسار الصفحة للتالية، ويمينها للسابقة
    if (cancelled || !e) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y), quick = performance.now() - d.t < 450;
    if (!(moved < 10 && quick)) return;
    const wasOpen = hideWordPop();
    if (d.word) { showWordPop(+d.word.dataset.i, d.word); return; } // كلمة خاطئة: نعرض خطأها
    if (wasOpen) return;                                            // ضغطة لإغلاق النافذة فقط
    turnPage(target() + (e.clientX < innerWidth / 2 ? 1 : -1));
    return;
  }
  if (d.mode === 'queued') { drag = null; if (!cancelled) turnPage(target() + d.dir); return; }
  const fast = performance.now() - d.t < 300, p = d.p || 0;
  const ok = !cancelled && (p > 0.25 || (fast && p > 0.03));
  await d.turn.animate(p, ok ? 1 : 0, Math.max(160, 420 * (ok ? 1 - p : p)));
  endTurn(d.turn);
  drag = null;
  if (!ok) { renderPage(d.from); window.scrollTo(0, d.scroll); }
  else display({ t: 'page', p: shownPage, majlis: getProfile()?.majlis || '' });
  if (goal && goal !== shownPage) runTurns(); else { goal = 0; highlight(); }
}
addEventListener('pointerup', (e) => endDrag(e, false));
addEventListener('pointercancel', (e) => endDrag(e, true));
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, dialog')) return;
  if (e.key === 'ArrowLeft') turnPage(target() + 1);
  else if (e.key === 'ArrowRight') turnPage(target() - 1);
});

// رقم الصفحة: اكتب أي رقم فينتقل المصحف إليه مباشرة
const toLatin = (t) => t.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6F0).replace(/\D/g, '');
let pageTimer = 0;
$('page-no').addEventListener('focus', (e) => { e.target.placeholder = ar(shownPage); e.target.value = ''; });
$('page-no').addEventListener('input', (e) => {
  const n = parseInt(toLatin(e.target.value), 10);
  clearTimeout(pageTimer);
  if (n >= 1 && n <= 604) pageTimer = setTimeout(() => turnPage(n), 450);
});
$('page-no').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
$('page-no').addEventListener('blur', (e) => {
  const n = parseInt(toLatin(e.target.value), 10);
  if (n >= 1 && n <= 604 && n !== shownPage) { clearTimeout(pageTimer); turnPage(n); }
  e.target.value = ar(n >= 1 && n <= 604 ? n : shownPage);
});

// قائمة السور وقائمة الأجزاء
function fillSurahs() {
  const list = $('surah-list');
  if (list.childElementCount) return;
  const frag = document.createDocumentFragment();
  for (let s = 1; s <= 114; s++) {
    const li = document.createElement('li');
    li.dataset.s = s;
    li.dataset.q = toLatin(String(s)) + ' ' + quran.surahName(s).replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '');
    li.innerHTML = `<span class="num${s >= 100 ? ' n3' : ''}">${ar(s)}</span><span class="name"></span><span class="pg">ص ${ar(quran.surahPage[s])}</span>`;
    li.querySelector('.name').textContent = quran.surahName(s);
    frag.appendChild(li);
  }
  list.appendChild(frag);
}
$('surah-btn').addEventListener('click', () => {
  fillSurahs();
  const cur = quran.verses[quran.pageVerses[shownPage][0]].s;
  $('surah-filter').value = '';
  for (const li of $('surah-list').children) { li.hidden = false; li.classList.toggle('on', +li.dataset.s === cur); }
  $('surah-dialog').showModal();
  $('surah-list').querySelector('.on')?.scrollIntoView({ block: 'center' });
});
$('surah-filter').addEventListener('input', (e) => {
  const q = toLatin(e.target.value) || e.target.value.replace(/[\u064B-\u065F\u0670]/g, '').replace(/^(سورة|سوره)\s*/, '').trim();
  const norm = (t) => t.replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  for (const li of $('surah-list').children) li.hidden = !!q && !norm(li.dataset.q).includes(norm(q));
});
$('surah-list').addEventListener('click', (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  $('surah-dialog').close();
  turnPage(quran.surahPage[+li.dataset.s]);
});
$('juz-btn').addEventListener('click', () => {
  const grid = $('juz-grid');
  if (!grid.childElementCount) {
    for (let j = 1; j <= 30; j++) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.j = j;
      b.innerHTML = `<b>${ar(j)}</b><small>ص ${ar(quran.juzPage[j])}</small>`;
      grid.appendChild(b);
    }
  }
  const cur = quran.verses[quran.pageVerses[shownPage][0]].juz;
  for (const b of grid.children) b.classList.toggle('on', +b.dataset.j === cur);
  $('juz-dialog').showModal();
});
$('juz-grid').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('juz-dialog').close();
  turnPage(quran.juzPage[+b.dataset.j]);
});
for (const id of ['surah-dialog', 'juz-dialog']) {
  $(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
}

function openRead(p) {
  show('screen-read');
  watchLive(false);
  // نجهز المحرك في الخلفية من الآن، حتى يكون جاهزاً عند الضغط على الميكروفون
  setTimeout(() => { loadTilawa().then(() => { if (!listening) debug(devMode ? 'وضع التجربة: عند إيقاف الميكروفون يُحفظ ملف لإرساله' : ''); }).catch(() => {}); }, 1200);
  const fromQr = new URLSearchParams(location.search).get('tv');
  if (fromQr && /^\d{4}$/.test(fromQr) && !tv) { connectTv(fromQr); history.replaceState(null, '', '/'); }
  $('live-name').textContent = p.majlis;
  setHifz(p.mode === 'hifz');
  let last = 1;
  try { last = parseInt(localStorage.getItem(PAGE_KEY), 10) || 1; } catch { /* */ }
  renderPage(last);
}

/* ===================== الصوت ===================== */
const status = (t) => { $('status').textContent = t; };
const debug = (t) => { $('heard').textContent = t; };
const SR = 16000;
const MAX_SEC = 10;
let stream = null, actx = null, proc = null, analyser = null;
let ring = new Float32Array(SR * MAX_SEC), ringLen = 0;
let lastVoice = 0, noiseFloor = 0.004, listening = false, meterRAF = 0;
let worker = null, modelReady = false, tickTimer = 0, reqId = 0, pending = false;
let lostCount = 0;
let lastRms = 0, device = '';
let wakeLock = null;

async function openMic(deviceId) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  });
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') await actx.resume();
  if (proc) proc.disconnect();
  const src = actx.createMediaStreamSource(stream);
  analyser = actx.createAnalyser();
  analyser.fftSize = 1024;
  proc = actx.createScriptProcessor(4096, 1, 1);
  const ratio = actx.sampleRate / SR;
  proc.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    // قياس مستوى الصوت لاكتشاف الكلام
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    if (rms < noiseFloor * 3) noiseFloor = noiseFloor * 0.98 + rms * 0.02;
    if (rms > Math.max(0.004, noiseFloor * 2.5)) lastVoice = performance.now();
    lastRms = rms;
    if (!listening) return;
    // تحويل إلى 16 كيلوهرتز
    const outLen = Math.floor(input.length / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) out[i] = input[Math.floor(i * ratio)];
    pushAudio(out);
  };
  src.connect(analyser);
  src.connect(proc);
  proc.connect(actx.destination);
}

function pushAudio(chunk) {
  if (ringLen + chunk.length > ring.length) {
    const drop = ringLen + chunk.length - ring.length;
    ring.copyWithin(0, drop, ringLen);
    ringLen -= drop;
  }
  ring.set(chunk, ringLen);
  ringLen += chunk.length;
}

async function listMics() {
  const sel = $('mic-select');
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    if (devs.length > 1) {
      sel.innerHTML = '';
      devs.forEach((d, i) => {
        const o = document.createElement('option');
        o.value = d.deviceId; o.textContent = d.label || `ميكروفون ${i + 1}`;
        sel.appendChild(o);
      });
      const cur = stream?.getAudioTracks()[0]?.getSettings().deviceId;
      if (cur) sel.value = cur;
      sel.hidden = false; $('mic-select-label').hidden = false;
    }
    const label = (stream?.getAudioTracks()[0]?.label || '').toLowerCase();
    const builtIn = /built-in|internal|iphone|default|مدمج/.test(label) && devs.length > 1;
    $('meter-hint').textContent = builtIn ? 'تنبيه: يبدو أن الصوت يأتي من ميكروفون الجهاز الداخلي.' : '';
  } catch { /* */ }
}
$('mic-select').addEventListener('change', async (e) => { await openMic(e.target.value); listMics(); });

function runMeter() {
  const buf = new Uint8Array(analyser.fftSize);
  const loop = () => {
    analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    $('meter-bar').style.width = Math.min(100, peak / 0.6) + '%';
    meterRAF = requestAnimationFrame(loop);
  };
  loop();
}

$('mic').addEventListener('click', async () => {
  if (listening) { stopListening(); return; }
  // iOS: يجب إنشاء سياق الصوت مباشرة عند الضغط
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  actx.resume();
  try {
    await openMic();
  } catch {
    status('لم نتمكن من الوصول إلى الميكروفون. اسمح للموقع باستخدامه من إعدادات المتصفح.');
    return;
  }
  await listMics();
  runMeter();
  const dlg = $('mic-dialog');
  dlg.returnValue = '';
  dlg.showModal();
  dlg.onclose = () => {
    cancelAnimationFrame(meterRAF);
    if (dlg.returnValue !== 'ok') { stream?.getTracks().forEach((t) => t.stop()); stream = null; }
  };
});

// يجب أن يبدأ التعرف مباشرة من ضغطة الزر (شرط في سفاري)
$('mic-start').addEventListener('click', async (e) => {
  e.preventDefault();
  const dlg = $('mic-dialog');
  dlg.close('ok');
  cancelAnimationFrame(meterRAF);
  // نغلق ميكروفون الاختبار، ونجهز ميكروفون المحرك داخل ضغطة الزر نفسها (شرط في سفاري)
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  let prepared = null;
  try { prepared = (tilawaSync || await tilawaLib()).prepareMicrophone(); } catch { /* المكتبة لم تُحمّل */ }
  if (prepared && await startTilawa(prepared)) return;
  // بديل: خدمة الإملاء في الجهاز، ثم نموذج ترتيل
  if (SpeechRec) { startLive(); return; }
  await ensureModel();
  if (modelReady) startListening();
});

/* ===== محرك Tilawa: تتبع وكشف أخطاء داخل الجهاز ===== */
// وضع التطوير (?debug=1): يسجل ما سمعه المحرك من حروف وحركات لتحليله وتطوير فحص أواخر الكلمات
let devMode = false;
try {
  const d = new URLSearchParams(location.search).get('debug');
  if (d !== null) localStorage.setItem('iquraan.debug', d === '0' ? '0' : '1');
  devMode = localStorage.getItem('iquraan.debug') === '1';
} catch { /* */ }
const devEvents = [];

// النموذج الكامل اختياري لمن يفتح الموقع بالرابط ?model=full (يُحفظ)، والافتراضي الخفيف
let wantFull = false;
try {
  const m = new URLSearchParams(location.search).get('model');
  if (m) localStorage.setItem('iquraan.fullModel', m === 'full' ? '1' : '0');
  wantFull = localStorage.getItem('iquraan.fullModel') === '1';
} catch { /* */ }
let tilawaMod = null, tilawaSync = null, tilawa = null, tSession = null, tMic = null;
let watchList = [];
fetch('/data/watch.json').then((r) => r.json()).then((l) => { watchList = l; if (pron) pron.setWatch(l); }).catch(() => {});
let wordProfile = null, wordNotes = null;
// ملاحظات من كتابي «الأخطاء الشائعة في تلاوة القرآن» و«أكثر أخطاء القراءة شيوعاً في القرآن الكريم»
fetch('/data/notes.json').then((r) => r.json()).then((n) => { wordNotes = n; }).catch(() => {});
function noteFor(i) {
  if (!wordNotes) return '';
  const v = quran.verses[quran.words[i].v];
  for (let k = 1; k <= v.last - v.first + 2; k++) {
    if (quran.wordAt({ surah: v.s, ayah: v.a, word: k }) === i) return wordNotes[`${v.s}:${v.a}:${k}`] || '';
  }
  return '';
}
fetch('/data/profile.json').then((r) => r.json()).then((p) => { wordProfile = p; if (pron) pron.setProfile(p); }).catch(() => {});
const newPron = () => {
  const p = new PronChecker(pronRef); p.setWatch(watchList); p.setProfile(wordProfile);
  p.onTime = (g, s, e) => {
    const W = p.words[g]; const di = quran.wordAt({ surah: W.s, ayah: W.a, word: W.w });
    if (di < 0) return;
    muaalem?.wordTime(di, s, e);
    // في الحفظ: كلمة سُمعت فعلاً (ومنها ما قرأه قبل أن يُعرف موضعه في أول القراءة) تظهر
    if (hifz && current >= 0 && di <= current + 1 && di >= current - 8) reveal([di]);
  };
  return p;
};
let pronRef = null, pron = null, asm = null, evTimer = 0, evSeen = 0, lastLock = -1, lockStreak = 0, pendingSkip = null;
let momentum = 0, lastSeqAt = 0, pendingFar = null;
const lockLog = (window.__iqLocks = []);
const shownErrors = new Map(); // رقم الخطأ ← موضع الكلمة
function tilawaLib() {
  if (!tilawaMod) tilawaMod = import('./vendor/tilawa.mjs').then((m) => (tilawaSync = m));
  return tilawaMod;
}
// نبدأ تحميل المكتبة مبكراً حتى تكون جاهزة عند الضغط
setTimeout(() => { tilawaLib().catch(() => {}); }, 1500);

let tilawaLoading = null;
function loadTilawa() {
  if (!tilawaLoading) tilawaLoading = loadTilawaOnce().catch((e) => { tilawaLoading = null; throw e; });
  return tilawaLoading;
}
async function loadTilawaOnce() {
  const tier = 'lite';
  if (tilawa && tilawa.model.tier !== tier) { try { await tilawa.dispose(); } catch { /* */ } tilawa = null; }
  if (tilawa) return tilawa;
  const { createTilawa } = await tilawaLib();
  // تجهيز هادئ في الخلفية: سطر صغير فقط، بلا نافذة
  const STAGE = { model: 'المحرك', reference: 'المصحف', runtime: 'المحرك' };
  const onProgress = (p) => {
    if (p.fromCache) return;
    const pct = Math.round((p.fraction || 0) * 100);
    if (pct < 100) debug(`تجهيز ${STAGE[p.stage] || 'المحرك'} لأول مرة… ${ar(pct)}٪`);
  };
  const ov = { hidden: true };
  const base = location.origin + '/tilawa/v2/';
  // الافتراضي: النموذج الخفيف (٢٥ ميغابايت). الكامل اختياري من نافذة الميكروفون
  try {
    // كل ملفات المحرك مستضافة داخل موقعنا (النموذج الخفيف، المرجع، ONNX Runtime)
    tilawa = await createTilawa({ assetBase: base, tier: 'lite', onProgress, recordEvidence: true });
    // نطلب من المتصفح ألا يمسح المحرك المحفوظ (يُحمَّل مرة واحدة في أول زيارة)
    navigator.storage?.persist?.().catch(() => {});
    // مرجع النطق (نفس الملف الذي حمّله المحرك، يأتي من ذاكرة المتصفح)
    fetch(base + 'reference/ref-v3.json').then((r) => r.json()).then((ref) => { pronRef = ref; }).catch(() => {});
  } finally {
    ov.hidden = true;
  }
  return tilawa;
}

async function startTilawa(prepared) {
  try {
    await loadTilawa();
  } catch (err) {
    try { prepared.release(); } catch { /* */ }
    debug('تعذر تشغيل محرك Tilawa: ' + (err?.message || err));
    return false;
  }
  tSession = tilawa.startFreeRecitation({ confirm: { after: 'next-word' } });
  pron = pronRef ? newPron() : null;
  asm = new WordAssembler(); evSeen = 0; lastLock = -1; lockStreak = 0; pendingSkip = null; momentum = 0; pendingFar = null;
  tSession.subscribe(onTilawaEvent);
  // نقرأ ما سمعه المحرك من حروف وحركات أولاً بأول، ونجمعه كلمات
  clearInterval(evTimer);
  evTimer = setInterval(() => {
    if (!pron && pronRef) pron = newPron();
    if (!tSession || !pron) return;
    let ev; try { ev = tSession.evidence(); } catch { return; }
    for (; evSeen < ev.length; evSeen++) {
      asm.push(ev[evSeen].phonemes, (text, conf, start, end) => { noteOpening(text); pron.hear(text, conf, end * 40, start * 40); });
    }
  }, 600);
  // نفس الصوت الذي يسمعه المتتبع (١٦ كيلوهرتز) نحتفظ به لإرسال كل آية للفحص الحرفي
  if (muaalem?.enabled) {
    const push = tSession.pushAudio.bind(tSession);
    muaalem.beginSession();
    tSession.pushAudio = (samples, rate) => { muaalem.audio(samples); return push(samples, rate); };
    muaalem.wake();
  }
  try {
    tMic = await tilawa.listen(tSession, { prepared });
  } catch (err) {
    status('لم نتمكن من الوصول إلى الميكروفون. اسمح للموقع باستخدامه من إعدادات المتصفح.');
    tSession.dispose(); tSession = null;
    return true;
  }
  listening = true; lostCount = 0;
  document.body.classList.add('listening'); fitWide();
  $('mic').classList.add('on');
  watchWake();
  liveBeat(true);
  listenAt = performance.now();
  status(current < 0 ? 'ابدأ التلاوة من أي موضع… سيفتح المصحف على الصفحة تلقائياً' : 'نستمع…');
  debug('المحرك: ' + (tilawa.model.tier === 'full' ? 'النموذج الكامل' : 'النموذج الخفيف') + ' — داخل الجهاز');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
  return true;
}

/* ===== الأولوية لمواصلة القراءة في نفس الموضع =====
   إذا كان القارئ يقرأ آيات متتالية، نفضّل من مواضع المتتبع ما يكمل قراءته (في الصفحة نفسها أو بعدها مباشرة)
   حتى لو لم يكن الأول في الترتيب. ولا ننتقل لموضع بعيد إلا إذا تأكد عدة مرات متتالية وهو يتقدم. */
const NEAR_BACK = 8, NEAR_AHEAD = 30;
function choosePosition(e) {
  const cands = (e.observed || []).map((c) => ({ w: c, i: quran.wordAt(c.word) })).filter((c) => c.i >= 0);
  if (!cands.length || (e.state !== 'locked' && e.state !== 'ambiguous')) return null;
  const now = performance.now();
  if (now - lastSeqAt > 8000) momentum = Math.min(momentum, 2); // بعد صمت طويل تضعف الثقة بالمواصلة
  // أول موضع: نقبل الأفضل إذا كان مثبتاً (إلا أثناء الاستعاذة: «من الشيطان الرجيم» تشبه آخر النحل ٩٨)
  if (current < 0) return e.state === 'locked' && !openingHold() ? cands[0] : null;
  // الأغلب أن القارئ إذا أخطأ يرجع إلى أول الآية (هذه أو التي قبلها، أو آية قريبة فيها خطأ) ويعيدها كاملة
  const cv = quran.words[current].v;
  const backTo = Math.min(current - NEAR_BACK, quran.verses[Math.max(0, cv - 1)].first);
  const restart = (c) => {
    const vv = quran.words[c.i].v, V = quran.verses[vv];
    if (vv > cv || vv < cv - 3 || c.i > V.first + 2) return false;
    for (let k = V.first; k <= V.last; k++) if (wrong.has(k)) return true;
    return false;
  };
  const near = cands.find((c) => (c.i >= backTo && c.i <= current + NEAR_AHEAD) || restart(c));
  if (!near && openingHold()) return null; // أثناء الاستعاذة أو «صدق الله العظيم»: لا نقفز إلى آية بعيدة
  if (near) {
    pendingFar = null;
    const d = near.i - current;
    if (d >= 1 && d <= 4) { momentum = Math.min(momentum + 1, 20); lastSeqAt = now; }
    return near;
  }
  if (e.state !== 'locked') return null;
  // موضع بعيد: نتحقق قبل الانتقال
  const top = cands[0];
  if (pendingFar && top.i >= pendingFar.last && top.i <= pendingFar.last + 8) { pendingFar.n++; pendingFar.last = top.i; }
  else pendingFar = { n: 1, last: top.i, t0: now };
  const need = momentum >= 3 ? 4 : 2;
  const wait = momentum >= 3 ? 2500 : 900;
  if (pendingFar.n >= need && now - pendingFar.t0 >= wait) {
    pendingFar = null; momentum = 0; autoAdvanced = 0;
    return top;
  }
  return null;
}

function onTilawaEvent(e) {
  // في ملف التجربة: متى وصل الحدث (بزمن الجلسة) لمعرفة تأخر المتتبع عن الصوت
  if (devMode && e.type !== 'capabilities') devEvents.push(muaalem ? { ...e, arrivedMs: Math.round(muaalem.nowMs - muaalem.base) } : e);
  if (e.type === 'position') {
    if (e.state === 'lost' && current >= 0) { if (!openingHold()) status('نبحث عن موضع القراءة…'); return; }
    const pick = choosePosition(e);
    if (!pick) {
      if (e.state === 'ambiguous' && !openingHold()) status('هذه الآية تتكرر في أكثر من موضع… تابع القراءة');
      return;
    }
    lastPickAt = performance.now();
    const { w, i } = pick;
    muaalem?.lock(i, e.timeMs);
    // قرأ الكلمة التي كان قد تجاوزها (رجع إليها): يزول الخطأ
    if (errorInfo.get(i)?.type === 'كلمة متجاوزة') setWrong(i, false);
    if (pron) {
      const g = pron.index(w.word);
      lockLog.push(`${w.word.ayah}:${w.word.word}`); if (lockLog.length > 300) lockLog.shift();
      // كلمات تجاوزها القارئ: قفزة قصيرة للأمام (٢ إلى ٨ كلمات) بعد متابعة مستقرة.
      // لا نلوّنها إلا إذا استمرت المتابعة بعدها كلمتين متتاليتين، حتى لا نخطئ عند تثبيت موضع خاطئ مؤقتاً.
      if (pendingSkip) {
        if (g === pendingSkip.at + pendingSkip.ok + 1) {
          if (++pendingSkip.ok >= 2) {
            for (const k of pendingSkip.words) {
              const W = pron.words[k];
              const di = quran.wordAt({ surah: W.s, ayah: W.a, word: W.w });
              if (di >= 0 && !absorbable(di)) setWrong(di, true, { type: 'كلمة متجاوزة' });
            }
            pendingSkip = null;
          }
        } else if (g !== pendingSkip.at + pendingSkip.ok) pendingSkip = null;
      }
      if (lastLock >= 0 && lockStreak >= 2 && g - lastLock >= 2 && g - lastLock <= 8) {
        const words = [];
        for (let k = lastLock + 1; k < g; k++) { const W = pron.words[k]; if (!(W.s === 1 && W.a === 1)) words.push(k); }
        if (words.length) pendingSkip = { at: g, ok: 0, words };
      }
      lockStreak = g - lastLock === 1 ? lockStreak + 1 : (g === lastLock ? lockStreak : 0);
      lastLock = g;
      reviewChecker(g);
      // أخطاء النطق داخل الكلمة (مثل المد بدل الشدة)
      for (const r of pron.setPosition(w.word, e.timeMs + 400)) {
        const W = pron.words[r.g];
        const di = quran.wordAt({ surah: W.s, ayah: W.a, word: W.w });
        if (di < 0) continue;
        if (r.flag) setWrong(di, true, { src: 'pron', type: r.kind === 'watch' ? 'خطأ في الحركة (خطأ شائع)' : r.kind === 'vowel' ? 'خطأ في الحركة' : 'خطأ في النطق', heard: phonemesToArabic(r.heard), slip: r.slip });
        else if (r.cleared) setWrong(di, false);
      }
    }
    if (current < 0 || /^(نبحث|هذه الآية)/.test($('status').textContent)) status('نتابع معكم…');
    if (hifz) revealUpTo(i);
    if (i !== current) moveTo(i);
    return;
  }
  if (e.type === 'checker') {
    // نعرض الخطأ بعد تأكيده، ثم ننتظر أن تستمر المتابعة بعده كلمتين على الأقل
    // (إذا قفز المتتبع بعيداً فالتأكيد كان من تثبيت خاطئ، فنتجاهله). ونزيله إن صححه القارئ.
    if (e.state === 'confirmed' || (e.state === 'suspected' && e.due)) {
      const g = pron ? pron.index(e.location) : -1;
      checkerQueue.set(e.id, { loc: e.location, g, cls: e.errorClass });
      if (!pron) commitChecker(e.id);
    } else if (e.state === 'resolved' || e.state === 'uncertain') {
      checkerQueue.delete(e.id);
      const i = shownErrors.get(e.id);
      if (i !== undefined) { shownErrors.delete(e.id); setWrong(i, false); }
    }
  }
}

/* ===== الحفظ: الصفحة مخفية، وتظهر كل كلمة حين يقرؤها القارئ، وما تجاوزه يبقى فراغاً ===== */
let hifz = false, lastReveal = -1;
const revealed = new Set();
function setHifz(on) {
  hifz = on;
  document.body.classList.toggle('hifz', on);
  if (quran && shownPage) paintRevealed($('page'));
  display({ t: 'hifz', on, rv: on ? [...revealed] : [] });
}
function paintRevealed(root) {
  for (const el of root.querySelectorAll('.w[data-i]')) el.classList.toggle('seen', revealed.has(+el.dataset.i));
  for (const el of root.querySelectorAll('.ayah-no[data-v]')) el.classList.toggle('seen', revealed.has(quran.verses[+el.dataset.v].last));
}
function show_(list, on) {
  for (const i of list) {
    if (on) revealed.add(i); else revealed.delete(i);
    document.querySelector(`#page .w[data-i="${i}"]`)?.classList.toggle('seen', on);
    const vi = quran.words[i].v;
    if (quran.verses[vi].last === i) document.querySelector(`#page .ayah-no[data-v="${vi}"]`)?.classList.toggle('seen', on);
  }
  if (list.length) display({ t: 'rv', i: list, on });
}
const reveal = (list) => show_(list.filter((i) => !revealed.has(i)), true);
const hide = (list) => show_(list.filter((i) => revealed.has(i)), false);
// الكلمة التي قرأها الآن، والتي بينها وبين السابقة إن كانت كلمة واحدة (المتتبع قد لا يثبت كل كلمة).
// قفزة أكبر = كلمات أو آيات تجاوزها، فتبقى فراغاً
function revealUpTo(i) {
  const list = [i];
  if (lastReveal >= 0 && i - lastReveal === 2) list.push(i - 1);
  reveal(list);
  lastReveal = i;
}
$('hifz-reset').addEventListener('click', () => {
  const p = shownPage, list = [];
  for (const i of revealed) if (quran.words[i].page === p) list.push(i);
  hide(list);
  lastReveal = -1;
});

/* ===== الاستعاذة والبسملة و«صدق الله العظيم»: ليست آيات نبحث عنها، فنكتبها كما هي =====
   أكثر من يبدأ يقرأ الاستعاذة، وبعدها مباشرة البسملة (إلا في أول التوبة)، فنعرفهما من أول كلمة */
const skel = (t) => t.replace(/[aiuAIUں~]/g, '');
let openingWords = [], openingTimer = 0, openingAt = 0, expectBasmala = 0, lastPickAt = 0, listenAt = 0;
// لا نبحث ولا نقول «آية متشابهة» أثناءها، ولا في ثواني البداية قبل أن نعرف موضعاً (غالباً استعاذة أو بسملة)
const openingHold = () => performance.now() - openingAt < 4500 || (current < 0 && performance.now() - listenAt < 7000);
function atStart() {
  // بداية القراءة، أو بعد سكتة، أو بعد آخر آية في سورة (القارئ سيبدأ سورة جديدة)
  if (current < 0 || performance.now() - lastPickAt > 3500) return true;
  const vi = quran.words[current].v, v = quran.verses[vi], nv = quran.verses[vi + 1];
  return current >= v.last - 1 && (!nv || nv.s !== v.s);
}
function noteOpening(text) {
  const t = skel(text);
  const begin = atStart();
  openingWords.push(t);
  if (openingWords.length > 7) openingWords.shift();
  const all = openingWords.join(''); // الكلمات قد تُسمع متصلة أو منفصلة
  // أعوذ بالله من الشيطان الرجيم: من أول كلمة إذا جاءت في البداية، وإلا حين تكتمل
  // (ولا نخلطها بـ«أعوذ بالله أن أكون» وسط القراءة)
  if ((begin && /^ء?عو?ذ/.test(t)) || /ء?عو?ذ.{0,8}(شيطن|شطن|رجم)/.test(all)) {
    openingWords = []; expectBasmala = performance.now();
    showOpening('الاستعاذة');
    return;
  }
  // بقية الاستعاذة (بالله من الشيطان الرجيم): نبقى عليها
  if (performance.now() - expectBasmala < 8000 && /شيطن|شطن|رجم|بلل|ءلل/.test(t)) openingAt = performance.now();
  // البسملة: من أول كلمة إذا جاءت بعد الاستعاذة أو في بداية القراءة أو بعد ختام سورة
  // (ليست من الآيات إلا في سورة النمل: إنه من سليمان وإنه بسم الله…، ولا تُقرأ في أول التوبة)
  const early = /^بسم/.test(t) && (begin || performance.now() - expectBasmala < 15000);
  if (early || /بسم.{0,8}رحمن.{0,4}رحم/.test(all)) {
    openingWords = []; expectBasmala = 0;
    const v = current >= 0 ? quran.verses[quran.words[current].v] : null;
    if (v && v.s === 27 && (v.a === 29 || v.a === 30)) return;
    if (v && v.s === 8 && current >= v.last - 1 && v.a === 75) return; // بعد الأنفال تأتي التوبة بلا بسملة
    showOpening('البسملة');
    return;
  }
  // صدق الله العظيم في ختام القراءة
  if (/صدق.{0,3}لل.{0,6}عظم/.test(all)) {
    openingWords = [];
    showOpening('صدق الله العظيم');
  }
}
function showOpening(name) {
  const el = $('opening');
  el.textContent = name;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(openingTimer);
  openingTimer = setTimeout(() => el.classList.remove('show'), 3200);
  openingAt = performance.now();
  status(name === 'صدق الله العظيم' ? 'صدق الله العظيم' : current < 0 ? name + '… تابع القراءة وسيفتح المصحف على موضعها' : name + '…');
  display({ t: 'opening', name, majlis: getProfile()?.majlis || '' });
}

/* ===== الفحص الحرفي: «المعلم القرآني» يسمع الحركات والحروف، ويعيد الحرف الخطأ في كل آية ===== */
let muaalem = null;
function startMuaalem() {
  let url = CHECK_URL;
  try {
    const q = new URLSearchParams(location.search).get('check');
    if (q !== null) localStorage.setItem('iquraan.check', q);
    url = localStorage.getItem('iquraan.check') || url;
  } catch { /* */ }
  if (url === 'off') url = '';
  muaalem = new Muaalem({ url, quran, onResult: onMuaalem, debug: devMode, keepSec: devMode ? 600 : 150,
    log: (...a) => { if (devMode) console.log('[المعلم]', ...a); } });
  muaalem.onNote = paintCheckLog;
  // رقم الآية ينبض وهي تُفحص، فيعرف القارئ أن النتيجة قادمة
  muaalem.onSend = (vi, on) => {
    checking[on ? 'add' : 'delete'](vi);
    for (const el of document.querySelectorAll(`.ayah-no[data-v="${vi}"]`)) {
      el.classList.toggle('checking', on);
      if (!on) { el.classList.add('checked'); setTimeout(() => el.classList.remove('checked'), 1600); }
    }
  };
  window.__iqMuaalem = muaalem;
  muaalem.wake();
}
// مؤشر صغير أسفل صندوق الأخطاء يمتلئ حتى يجهز فحص الحروف (الخادم ينام بعد دقائق بلا قراءة)
let wakeTimer = 0, keepTimer = 0;
function watchWake() {
  if (!muaalem?.enabled) return;
  muaalem.wake();
  const box = $('err-box');
  clearInterval(wakeTimer); clearInterval(keepTimer);
  keepTimer = setInterval(() => { if (listening) muaalem.keepAlive(); }, 120000);
  wakeTimer = setInterval(() => {
    const pct = muaalem.wakePct;
    box.classList.toggle('loading', pct !== null);
    if (pct !== null) box.style.setProperty('--load', pct + '%');
    else if (box.style.getPropertyValue('--load')) {
      box.style.removeProperty('--load');
      if (muaalem.ready) { box.classList.add('loaded'); setTimeout(() => box.classList.remove('loaded'), 1200); }
    }
  }, 250);
}
// ملخص الفحص الحرفي في نافذة الأخطاء: هل وصل الخادم، وكم آية فُحصت
function paintCheckLog() {
  const el = $('check-log');
  if (!el || !muaalem?.enabled) return;
  const h = muaalem.history;
  if (!h.length) { el.textContent = 'فحص الحروف: لم تُرسل آية بعد'; return; }
  const ok = h.filter((x) => x.n !== undefined), bad = h.filter((x) => x.err), last = h[h.length - 1];
  const where = `${ar(last.s)}:${ar(last.a)}`;
  const n = ok.length;
  let t = 'فحص الحروف: ' + (n === 0 ? 'لم تُفحص آية بعد' : n === 1 ? 'فُحصت آية واحدة' : n === 2 ? 'فُحصت آيتان'
    : `فُحصت ${ar(n)} ${n <= 10 ? 'آيات' : 'آية'}`);
  if (bad.length) t += ` · تعذر ${ar(bad.length)}`;
  t += ` · آخرها ${where} ` + (last.err ? `(تعذر: ${last.err})` : last.skip ? '(لم تُرسل)' : `(${ar((last.ms / 1000).toFixed(1)).replace('.', '٫')} ث، ${last.n ? ar(last.n) + ' خطأ' : 'بلا أخطاء'})`);
  el.textContent = t;
}
/* ===== المجالس التي تقرأ الآن: نبضة كل دقيقة والميكروفون يعمل، بأول حرفين من اسم المجلس فقط ===== */
const LIVE_ID = Math.random().toString(36).slice(2, 12);
let liveTimer = 0, liveWatch = 0;
function majlisInitials(name) {
  let w = (name || '').trim().split(/\s+/).filter(Boolean);
  while (w.length > 1 && /^(مجلس|آل)$/.test(w[0])) w = w.slice(1);
  return w.slice(0, 2).map((x) => [...x.replace(/^ال(?=\S{2,})/, '')][0] || '').join(' ');
}
function liveBeat(on) {
  clearInterval(liveTimer);
  const body = JSON.stringify(on ? { id: LIVE_ID, i: majlisInitials(getProfile()?.majlis) } : { id: LIVE_ID, off: true });
  if (!on && navigator.sendBeacon) { try { navigator.sendBeacon('/api/live', new Blob([body], { type: 'application/json' })); return; } catch { /* */ } }
  fetch('/api/live', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
  if (on) liveTimer = setInterval(() => { if (listening) liveBeat(true); }, 60000);
}
addEventListener('pagehide', () => { if (listening) liveBeat(false); });
// في الصفحة الرئيسية: ومضات خضراء بالمجالس التي تقرأ الآن
function watchLive(on) {
  clearInterval(liveWatch);
  if (!on) return;
  const tick = () => fetch('/api/live', { cache: 'no-store' }).then((r) => r.json()).then(paintLive).catch(() => {});
  tick();
  liveWatch = setInterval(tick, 20000);
}
function paintLive(d) {
  const box = $('live-now'), n = d?.n || 0;
  box.hidden = !n;
  if (!n) return;
  $('live-count').textContent = n === 1 ? 'مجلس واحد يقرأ الآن' : n === 2 ? 'مجلسان يقرآن الآن'
    : `${ar(n)} ${n <= 10 ? 'مجالس تقرأ' : 'مجلساً يقرأ'} الآن`;
  const list = $('live-list');
  list.textContent = '';
  d.list.forEach((x, k) => {
    const s = document.createElement('span');
    s.className = 'live-chip';
    s.textContent = x;
    s.style.animationDelay = `${((k * 0.61) % 2.4).toFixed(2)}s`;
    list.appendChild(s);
  });
}

const M_TYPE = { tashkeel: 'خطأ في الحركة', replace: 'خطأ في الحرف', delete: 'حرف ناقص', insert: 'زيادة في النطق' };
function onMuaalem({ from, to, errors }) {
  const first = new Map();
  for (const e of errors) if (!first.has(e.i)) first.set(e.i, e);
  for (let i = from; i <= to; i++) {
    const inf = errorInfo.get(i), e = first.get(i);
    if (e) {
      if (inf && !inf.src) continue; // علامة من المتتبع (كلمة متجاوزة أو خاطئة) تبقى كما هي
      const li = letterToGrapheme(quran.words[i].text, e.l);
      const say = e.type === 'tashkeel' || e.op === 'replace' ? `الصواب ${phonText(e.exp)} وسُمعت ${phonText(e.got)}`
        : e.op === 'delete' ? `لم يُنطق ${phonText(e.exp)}` : `زيد ${phonText(e.got)}`;
      setWrong(i, true, { src: 'm', type: M_TYPE[e.type === 'tashkeel' ? 'tashkeel' : e.op], say, li, slip: null, heard: null });
    } else if (inf && (inf.src === 'm' || inf.src === 'pron')) {
      setWrong(i, false); // أعاد القارئ الآية صحيحة، أو سمعها المعلم صحيحة
    }
  }
}

const CHECKER_LABEL = { wrong_word: 'كلمة خاطئة', omitted_word: 'كلمة ناقصة', added_word: 'زيادة كلمة', skipped_passage: 'مقطع متجاوز' };
const checkerQueue = new Map();
function commitChecker(id) {
  const q = checkerQueue.get(id);
  checkerQueue.delete(id);
  const i = quran.wordAt(q.loc);
  if (i < 0) return;
  if ((q.cls === 'omitted_word' || q.cls === 'wrong_word') && absorbable(i)) return; // أُدغمت فيما بعدها
  shownErrors.set(id, i);
  setWrong(i, true, { type: CHECKER_LABEL[q.cls] || 'خطأ' });
}
// يُستدعى مع كل تثبيت موضع جديد
function reviewChecker(g) {
  for (const [id, q] of checkerQueue) {
    if (q.g < 0) { commitChecker(id); continue; }
    if (Math.abs(g - q.g) > 12) checkerQueue.delete(id);       // قفزة بعيدة: تأكيد غير موثوق
    else if (g >= q.g + 2 && lockStreak >= 2) commitChecker(id); // القارئ استمر بعد الكلمة
  }
}

/* ===== التعرف اللحظي: كلمة بكلمة أثناء النطق ===== */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, liveQueued = '', liveRAF = 0, liveRestarts = 0;

async function startLive() {
  // نغلق ميكروفون الاختبار حتى يتسلم محرك التعرف الصوت
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  listening = true; lostCount = 0; liveRestarts = 0;
  document.body.classList.add('listening'); fitWide();
  $('mic').classList.add('on');
  status(current < 0 ? 'ابدأ التلاوة من أي موضع… سيفتح المصحف على الصفحة تلقائياً' : 'نستمع…');
  debug('');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
  openRec();
}

function openRec() {
  rec = new SpeechRec();
  rec.lang = 'ar-SA';
  rec.continuous = true;
  rec.interimResults = true; // النتائج تصل أثناء النطق، قبل اكتمال الجملة
  rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    let t = '';
    for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript + ' ';
    // نجمع التحديثات المتلاحقة ونعالجها مرة واحدة في كل إطار عرض
    liveQueued = t;
    if (!liveRAF) liveRAF = requestAnimationFrame(() => { liveRAF = 0; handleHeard(liveQueued); });
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      stopListening();
      status('لم يُسمح بالتعرف على الكلام. فعّل «الإملاء» (Dictation) من إعدادات الجهاز، واسمح للموقع باستخدام الميكروفون.');
    } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
      debug('تنبيه: ' + e.error);
    }
  };
  rec.onend = () => {
    // سفاري يوقف الاستماع بعد فترة؛ نعيد تشغيله فوراً ما دام القارئ لم يوقفه
    if (!listening) return;
    if (++liveRestarts > 200) { stopListening(); return; }
    setTimeout(() => { if (listening) { try { openRec(); } catch { /* */ } } }, 120);
  };
  try { rec.start(); } catch (err) { debug('تنبيه: ' + err.message); }
}

function ensureModel() {
  if (modelReady) return Promise.resolve();
  return new Promise((resolve) => {
    if (!worker) worker = new Worker('js/asr-worker.js', { type: 'module' });
    const ov = $('model-overlay');
    ov.hidden = false;
    $('model-text').textContent = 'جارٍ التحميل…';
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress' && data.total) {
        const pct = Math.round((data.loaded / data.total) * 100);
        $('model-bar').style.width = pct + '%';
        $('model-text').textContent = `${ar(pct)}٪ — ${ar(Math.round(data.loaded / 1e6))} من ${ar(Math.round(data.total / 1e6))} ميغابايت`;
      } else if (data.type === 'ready') {
        modelReady = true; ov.hidden = true; device = data.device;
        debug('المحرك جاهز (' + (device === 'webgpu' ? 'معالج الرسوميات' : 'المعالج') + ')');
        worker.onmessage = onWorkerMessage;
        resolve();
      } else if (data.type === 'error') {
        ov.hidden = true;
        status('تعذر تحميل محرك التعرف. تأكد من الاتصال بالإنترنت ثم حاول مرة أخرى.');
        debug('خطأ: ' + data.message);
        worker.terminate(); worker = null;
        resolve();
      }
    };
    worker.onerror = (e) => {
      ov.hidden = true;
      status('توقف محرك التعرف بشكل غير متوقع. حدّث الصفحة وحاول مرة أخرى.');
      debug('خطأ في المحرك: ' + (e.message || 'غير معروف'));
      worker = null; modelReady = false;
      resolve();
    };
    worker.postMessage({ type: 'load' });
  });
}

async function startListening() {
  listening = true; ringLen = 0; lostCount = 0;
  document.body.classList.add('listening'); fitWide();
  $('mic').classList.add('on');
  status(current < 0 ? 'ابدأ التلاوة من أي موضع… سيفتح المصحف على الصفحة تلقائياً' : 'نستمع…');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
  tickTimer = setInterval(tick, 900);
}

function stopListening() {
  listening = false;
  liveBeat(false);
  muaalem?.stop();
  clearInterval(wakeTimer); clearInterval(keepTimer); $('err-box').classList.remove('loading');
  clearInterval(evTimer);
  if (tMic) {
    const m = tMic, sess = tSession; tMic = null; tSession = null;
    m.stop().then(() => { if (devMode) exportDev(sess); }).catch(() => {});
  }
  document.body.classList.remove('listening'); fitWide();
  if (rec) { rec.onend = null; try { rec.abort(); } catch { /* */ } rec = null; }
  clearInterval(tickTimer);
  $('mic').classList.remove('on');
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  try { wakeLock?.release(); } catch { /* */ }
  wakeLock = null;
  status('توقف الاستماع. اضغط الميكروفون للمتابعة');
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && listening) {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
  }
});

function tick() {
  if (!listening || pending || !modelReady) return;
  const silentFor = performance.now() - lastVoice;
  if (silentFor > 4000) { ringLen = 0; debug('صمت… بانتظار التلاوة'); return; }   // صمت طويل: نبدأ مقطعاً جديداً
  if (ringLen < SR * 1.5) return;
  const secs = current < 0 ? MAX_SEC : 7;
  const len = Math.min(ringLen, SR * secs);
  const audio = ring.slice(ringLen - len, ringLen);
  pending = true;
  worker.postMessage({ type: 'transcribe', id: ++reqId, audio }, [audio.buffer]);
  setTimeout(() => { pending = false; }, 8000); // أمان إن لم يصل رد
}

function onWorkerMessage({ data }) {
  if (data.type !== 'text') return;
  pending = false;
  if (!listening) return;
  if (data.error) { debug('خطأ: ' + data.error); return; }
  handleHeard(data.text);
}

function handleHeard(text) {
  if (!listening) return;
  debug(text.trim() ? 'يسمع: ' + text.trim().split(/\s+/).slice(-10).join(' ') : '');
  // البسملة والاستعاذة لا نبحث عنهما، إلا إذا كانت البسملة آية يقرؤها القارئ الآن
  const ahead = current >= 0 ? quran.words.slice(current + 1, current + 3).map((w) => w.n) : [];
  const heard = stripOpenings(tokenize(text), ahead.includes('بسم'));
  if (heard.length < 2) return;

  if (current < 0) {
    const r = quran.locate(heard);
    if (r?.ambiguous) { status('هذه الآية تتكرر في أكثر من موضع… تابع القراءة'); return; }
    if (r) { lostCount = 0; checkedUpTo = r.end; moveTo(r.end); status('نتابع معكم…'); }
    else status('نستمع… تابع القراءة');
    return;
  }
  const r = quran.track(heard, current);
  if (r) {
    lostCount = 0;
    for (const i of r.matched) { confirmed.add(i); if (wrong.has(i)) setWrong(i, false); }
    if (r.end - current > 12 || r.end < checkedUpTo - 12) checkedUpTo = r.end; // قفزة كبيرة: لا نحاسب على ما بينهما
    else if (markErrors) checkSkipped(r.end - 3);
    else checkedUpTo = Math.max(checkedUpTo, r.end - 3);
    if (r.end !== current) moveTo(r.end);
    return;
  }
  // فقدنا الموضع: ربما انتقل القارئ إلى موضع آخر
  if (++lostCount >= 3) {
    const g = quran.locate(heard);
    if (g && !g.ambiguous) { lostCount = 0; checkedUpTo = g.end; moveTo(g.end); }
  }
}

/* ===================== تصدير تسجيل التطوير ===================== */
async function exportDev(sess) {
  try {
    const evidence = sess.evidence(), events = devEvents.splice(0);
    if (muaalem?.enabled && (muaalem.busy || muaalem.outbox.length)) {
      status('يُكمل فحص آخر آية قبل حفظ ملف التجربة…');
      await muaalem.settle();
    }
    const data = {
      v: 1, at: new Date().toISOString(), ua: navigator.userAgent,
      model: tilawa?.model, events, evidence,
      // الفحص الحرفي: ما أُرسل وما رجع (مع ما سمعه الخادم)، وصوت الجلسة لإعادة التجربة
      checker: muaalem?.enabled ? { url: muaalem.url, checks: muaalem.history.slice(), audio: muaalem.exportAudio() } : null,
    };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const name = 'iquraan-test-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json';
    const file = new File([blob], name, { type: 'application/json' });
    let shared = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'تسجيل تجربة آي قرآن' }); shared = true; } catch { /* نحمّله بدلاً من ذلك */ }
    }
    if (!shared) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    status('حُفظ ملف التجربة: أرسله في المحادثة');
  } catch (err) {
    status('تعذر حفظ ملف التجربة: ' + (err?.message || err));
  }
}

/* ===================== الأخطاء ===================== */
let markErrors = true;
try { markErrors = localStorage.getItem('iquraan.errors') !== 'off'; } catch { /* */ }

// تحويل ما سمعه المحرك (حروف ورموز حركات) إلى كتابة عربية مشكولة
function phonemesToArabic(p) {
  return p.replace(/aa/g, 'َا').replace(/uu/g, 'ُو').replace(/ii/g, 'ِي')
    .replace(/A/g, 'َا').replace(/I/g, 'ِي').replace(/U/g, 'ُو')
    .replace(/a/g, 'َ').replace(/i/g, 'ِ').replace(/u/g, 'ُ')
    .replace(/ں/g, 'ن').replace(/~/g, '');
}

function paintErrorCount() {
  const n = wrong.size;
  $('errors-btn').querySelector('span').textContent = n ? 'الأخطاء ' + ar(n) : 'الأخطاء';
  $('err-box').classList.toggle('off', !markErrors);
  $('errors-power').setAttribute('aria-pressed', String(markErrors));
}

// وصف الخطأ: نوعه، والصواب وما سُمع
function errorText(info) {
  return info.type + (info.say ? ' — ' + info.say : info.slip ? ` — الصواب ${phonemesToArabic(info.slip.exp)} وسُمعت ${phonemesToArabic(info.slip.got) + (/[aiuAIU]/.test(info.slip.got) ? '' : 'ْ')}` : (info.heard ? ' — سُمعت: ' + info.heard : ''));
}

// الضغط على كلمة خاطئة في المصحف: يظهر الخطأ وما هو
function showWordPop(i, el) {
  const info = errorInfo.get(i), pop = $('word-pop');
  if (!info) return;
  const w = quran.words[i];
  const pw = pop.querySelector('.pw');
  pw.textContent = w.text; pw.classList.remove('has-letter');
  if (info.li >= 0) paintLetter(pw, w.text, info.li);
  pop.querySelector('.pt').textContent = errorText(info);
  const note = noteFor(i);
  pop.querySelector('.pn').textContent = note; pop.querySelector('.pn').hidden = !note;
  pop.hidden = false;
  const r = el.getBoundingClientRect(), pr = pop.getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - pr.width - 8, r.left + r.width / 2 - pr.width / 2));
  const top = r.top - pr.height - 10 > 60 ? r.top - pr.height - 10 : r.bottom + 10;
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  popWord = i; popScroll = scrollY;
}
let popWord = -1, popScroll = 0;
function hideWordPop() { if (!$('word-pop').hidden) { $('word-pop').hidden = true; popWord = -1; return true; } return false; }
addEventListener('scroll', () => { if (Math.abs(scrollY - popScroll) > 60) hideWordPop(); }, { passive: true });

function renderErrorList() {
  const list = $('errors-list');
  list.innerHTML = '';
  const items = [...errorInfo.entries()].sort((x, y) => x[0] - y[0]);
  $('errors-empty').hidden = items.length > 0;
  for (const [i, info] of items) {
    const w = quran.words[i], v = quran.verses[w.v];
    const li = document.createElement('li');
    li.innerHTML = '<b class="err-word"></b><span class="err-type"></span><span class="err-note"></span><span class="err-where"></span>';
    li.querySelector('.err-word').textContent = w.text;
    li.querySelector('.err-type').textContent = errorText(info);
    if (info.li >= 0) paintLetter(li.querySelector('.err-word'), w.text, info.li);
    const note = noteFor(i);
    li.querySelector('.err-note').textContent = note;
    li.querySelector('.err-note').hidden = !note;
    li.querySelector('.err-where').textContent = 'سورة ' + quran.surahName(v.s) + ' · آية ' + ar(v.a);
    li.addEventListener('click', () => {
      $('errors-dialog').close();
      if (w.page !== shownPage) goPage(w.page);
      const el = document.querySelector(`.w[data-i="${i}"]`);
      if (el) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
    });
    list.appendChild(li);
  }
}

function setMarkErrors(on) {
  markErrors = on;
  try { localStorage.setItem('iquraan.errors', on ? 'on' : 'off'); } catch { /* */ }
  for (const i of wrong) { const el = document.querySelector(`#page .w[data-i="${i}"]`); if (el) paintWrong(el, i); }
  if (!on) hideWordPop();
  paintErrorCount();
  display(stateMsg());
}
// زر التشغيل في صندوق الأخطاء: إظهارها وإخفاؤها (يبهت الصندوق حين تكون مخفية)
$('errors-power').addEventListener('click', () => setMarkErrors(!markErrors));
// كلمة «الأخطاء»: جدول الأخطاء
$('errors-btn').addEventListener('click', () => {
  paintCheckLog();
  $('errors-color').checked = markErrors;
  renderErrorList();
  $('errors-dialog').showModal();
});
$('errors-color').addEventListener('change', () => setMarkErrors($('errors-color').checked));
$('errors-clear').addEventListener('click', () => {
  for (const i of [...wrong]) setWrong(i, false);
  renderErrorList();
});
paintErrorCount();

/* ===================== شاشة المجلس ===================== */
let tv = null, tvCode = '';
function paintTvBtn(state) {
  const b = $('tv-btn');
  b.classList.toggle('on', !!tv && state === 'open');
  b.querySelector('span').textContent = tv ? ar(tvCode) : 'الشاشة';
}
function stateMsg() {
  return { t: 'hello', majlis: getProfile()?.majlis || '', p: shownPage, i: current, w: markErrors ? [...wrong].map((i) => [i, errorInfo.get(i)?.li ?? -1]) : [],
    hz: hifz, rv: hifz ? [...revealed] : [] };
}
function sendState() { tv?.send(stateMsg()); }

// كل ما يُعرض على التلفاز: شاشة برمز، أو كروم كاست
function display(obj) {
  tv?.send(obj);
  castSend(obj);
}

/* ===================== الكروم كاست (أندرويد وكروم الكمبيوتر) ===================== */
let castSession = null;
function castSend(obj) {
  if (castSession) castSession.sendMessage(CAST_NS, obj).catch(() => {});
}
function initCast() {
  const ctx = cast.framework.CastContext.getInstance();
  ctx.setOptions({ receiverApplicationId: CAST_APP_ID, autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
  const S = cast.framework.SessionState;
  ctx.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e) => {
    if (e.sessionState === S.SESSION_STARTED || e.sessionState === S.SESSION_RESUMED) {
      castSession = ctx.getCurrentSession();
      castSend(stateMsg());
      status('يُعرض الآن على التلفاز');
    } else if (e.sessionState === S.SESSION_ENDED) {
      castSession = null;
      status('توقف العرض على التلفاز');
    }
  });
  const showBtn = (st) => { $('cast-wrap').hidden = st === cast.framework.CastState.NO_DEVICES_AVAILABLE; };
  ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, (e) => showBtn(e.castState));
  showBtn(ctx.getCastState());
}
(function loadCast() {
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!CAST_APP_ID || iOS || !/Chrome/.test(navigator.userAgent)) return;
  window.__onGCastApiAvailable = (ok) => { if (ok) initCast(); };
  const sc = document.createElement('script');
  sc.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  document.head.appendChild(sc);
})();
function connectTv(code) {
  tv?.close();
  tvCode = code;
  tv = connectRoom(code, 'reader', (m) => { if (m.t === 'sync') sendState(); }, (st) => {
    paintTvBtn(st);
    if (st === 'open') { sendState(); status('متصل بشاشة المجلس ' + ar(code)); }
  });
  paintTvBtn('connecting');
}
function disconnectTv() {
  tv?.close(); tv = null; tvCode = '';
  paintTvBtn();
  status('تم فصل شاشة المجلس');
}
/* وضع العرض: للتلفاز عبر انعكاس الشاشة */
function setPresent(on) {
  document.body.classList.toggle('present', on);
  document.body.classList.toggle('hide-errors', on && !$('present-errors').checked);
  fitWide();
  setTimeout(highlight, 50);
}
// الكلمات الحمراء تظهر على التلفاز افتراضياً، ويمكن للقارئ إزالة العلامة
try { $('present-errors').checked = localStorage.getItem('iquraan.tvErrors') !== '0'; } catch { /* */ }
$('present-errors').addEventListener('change', (e) => {
  try { localStorage.setItem('iquraan.tvErrors', e.target.checked ? '1' : '0'); } catch { /* */ }
  if (document.body.classList.contains('present')) setPresent(true);
});
$('present-on').addEventListener('click', () => {
  $('tv-dialog').close();
  setPresent(true);
  if (!listening) status('');
});
$('present-exit').addEventListener('click', () => setPresent(false));

$('tv-btn').addEventListener('click', () => {
  if (tv) { if (confirm('فصل شاشة المجلس؟')) disconnectTv(); return; }
  $('tv-code').value = '';
  $('tv-dialog').showModal();
});
$('tv-connect').addEventListener('click', (e) => {
  e.preventDefault();
  const code = ($('tv-code').value || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
  if (code.length !== 4) { $('tv-hint').textContent = 'الرمز ٤ أرقام كما يظهر على الشاشة'; return; }
  $('tv-dialog').close();
  connectTv(code);
});

/* ===================== البداية ===================== */
(async function init() {
  try {
    quran = await Quran.load();
    startMuaalem();
  } catch {
    document.querySelector('#screen-loading p').textContent = 'تعذر تحميل المصحف. حدّث الصفحة.';
    return;
  }
  // مجلس سبق له استعمال الموقع: يفتح مباشرة على آخر صفحة توقف عندها
  const p = getProfile();
  if (p?.majlis) openRead(p); else openSetup(null);
})();
