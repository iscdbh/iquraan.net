"""Letter-level recitation check with the Muaalem model (obadx/muaalem-model-v3_2).

check(wave, s, a, w0, w1) takes 16 kHz mono float32 audio of the words w0..w1
(0-based, as the site splits the ayah) and returns the mistakes to mark red,
each as the site word index inside the ayah and the letter index inside the word.

Rules (from the site owner):
- At a stop (waqf) the final letter may be read with sukun or with its haraka:
  neither is a mistake. In connected reading (wasl) the final haraka must be right.
- Skipped whole words are reported by the site's own tracker, not here.
"""
import collections
import os
import threading
import unicodedata
from functools import lru_cache

import Levenshtein
import numpy as np
import torch
from quran_muaalem import Muaalem
from quran_transcript import Aya, default_moshaf, explain_error, quran_phonetizer

FRAME = 0.04          # seconds per model output frame
PAUSE = 0.25          # silence (s) between two words that counts as a stop
MAX_SECONDS = 60
DOUBT = 0.15          # the expected sound is still this likely → do not mark
HEARD = 0.6           # the wrong sound must be at least this clear

# Three ayahs where the site shows one word that the library splits in two:
# library word m is joined to word m-1 on the site.
MERGE = {(15, 7): 1, (27, 20): 4, (36, 22): 1}
# Letters that end a word without a sound of their own (madd / silent).
SILENT_END = set('اىوۥۦ')
SHORT = set('\u064e\u064f\u0650')   # fatha, damma, kasra
# Consonant swaps people really make; any other swap is the model mishearing.
CONFUSABLE = {frozenset(p) for p in (
    'ضظ', 'ضد', 'ظذ', 'ظز', 'ذز', 'ذد', 'ثس', 'ثت', 'صس', 'طت', 'حه', 'عء', 'قك', 'قء', 'قغ', 'غخ', 'سز', 'صز',
    'تد', 'كء')}

_model = None
_lock = threading.Lock()
_load_lock = threading.Lock()


def load(path=None):
    global _model
    with _load_lock:
        if _model is None:
            # containers may report the host's cores: TORCH_THREADS says how many we really have
            torch.set_num_threads(max(1, int(os.environ.get('TORCH_THREADS') or os.cpu_count() or 1)))
            _model = Muaalem(path or os.environ.get('MUAALEM_MODEL', 'obadx/muaalem-model-v3_2'), device='cpu')
            if os.environ.get('MUAALEM_INT8') == '1':
                # 8-bit weights for the linear layers: ~1.5x faster on CPU, same hearing in our tests
                _model.model = torch.ao.quantization.quantize_dynamic(_model.model, {torch.nn.Linear}, dtype=torch.qint8)
    return _model


@lru_cache(maxsize=4096)
def lib_words(s, a):
    return tuple(Aya(s, a).get().uthmani.split(' '))


def site_count(s, a):
    return len(lib_words(s, a)) - (1 if (s, a) in MERGE else 0)


def site_to_lib(s, a, i):
    """Library word indices that make up site word i."""
    m = MERGE.get((s, a))
    if m is None or i < m - 1:
        return [i]
    if i == m - 1:
        return [m - 1, m]
    return [i + 1]


def lib_to_site(s, a, k, letter):
    """(site word, letter offset) for library word k and a letter inside it."""
    m = MERGE.get((s, a))
    if m is None or k < m:
        return k, letter
    if k == m:
        return k - 1, letter + n_letters(lib_words(s, a)[m - 1])
    return k - 1, letter


def is_letter(c):
    return unicodedata.category(c) == 'Lo'


def n_letters(word):
    return sum(1 for c in word if is_letter(c))


def infer(wave):
    """Greedy CTC decode of the phoneme head, keeping each token's frames."""
    m = load()
    feats = m.processor([wave], sampling_rate=16000, return_tensors='pt')
    with _lock, torch.no_grad():
        out = m.model(**feats, return_dict=False)[0]
    probs = torch.softmax(out['phonemes'][0].float(), dim=-1)
    pmax, ids = probs.max(-1)
    vocab = m.multi_level_tokenizer.id_to_vocab['phonemes']
    toks, prev = [], 0
    infer.probs = probs.numpy()
    infer.ids = {v: k for k, v in vocab.items()}
    for f, (t, p) in enumerate(zip(ids.tolist(), pmax.tolist())):
        if t != 0:
            if t == prev:
                toks[-1][2] = f
                toks[-1][3] = min(toks[-1][3], p)
            else:
                toks.append([vocab[t], f, f, p])
        prev = t
    return toks


def word_spans(text):
    """Character [start, end) of each space-separated word."""
    spans, pos = [], 0
    for w in text.split(' '):
        spans.append((pos, pos + len(w)))
        pos += len(w) + 1
    return spans


def letter_starts(text, span):
    return [i for i in range(*span) if is_letter(text[i])]


def check(wave, s, a, w0=0, w1=None, debug=False, stops=()):
    wave = np.asarray(wave, dtype=np.float32)
    if len(wave) < 1600:
        return {'errors': []}
    wave = wave[: MAX_SECONDS * 16000]
    n = site_count(s, a)
    w1 = n - 1 if w1 is None else min(w1, n - 1)
    if not 0 <= w0 <= w1:
        raise ValueError('bad word range')
    libs = [k for i in range(w0, w1 + 1) for k in site_to_lib(s, a, i)]
    words = lib_words(s, a)
    text = ' '.join(words[k] for k in libs)
    ref = quran_phonetizer(text, default_moshaf, remove_spaces=True)
    toks = infer(wave)
    pred = ''.join(t[0] for t in toks)
    errs = explain_error(text, ref.phonemes, pred, ref.mappings)

    spans = word_spans(text)
    u2p = ref.mappings.uth_to_ph
    # reference phoneme range of each word
    ph = []
    for st, en in spans:
        ms = [u2p[i].pos for i in range(st, en) if u2p[i].pos[1] > u2p[i].pos[0]]
        ph.append((min(x[0] for x in ms), max(x[1] for x in ms)) if ms else None)
    # reference phoneme -> predicted token
    r2p = [None] * len(ref.phonemes)
    for tag, i1, i2, j1, j2 in Levenshtein.opcodes(ref.phonemes, pred):
        if tag in ('equal', 'replace'):
            for k in range(i2 - i1):
                r2p[i1 + k] = j1 + min(k, j2 - j1 - 1)

    def near(i, step):
        while 0 <= i < len(r2p):
            if r2p[i] is not None:
                return r2p[i]
            i += step
        return None

    # loudness of each model frame (40 ms), to tell a real silence from a held madd
    hop = int(FRAME * 16000)
    nf = len(wave) // hop
    db = 10 * np.log10((wave[: nf * hop].reshape(nf, hop) ** 2).mean(1) + 1e-10) if nf else np.zeros(1)
    speech = np.percentile(db, 75) if nf else 0

    def silent(f0, f1):
        seg = db[max(0, f0): min(nf, f1)]
        return len(seg) > 0 and np.median(seg) <= speech - 10

    # a stop after word i = a long quiet gap around the boundary with the next word
    pause_after = []
    for i in range(len(spans)):
        if i == len(spans) - 1:
            pause_after.append(True)
            continue
        if ph[i] is None or ph[i + 1] is None:
            pause_after.append(False)
            continue
        p = near(ph[i][1] - 1, -1)
        q = near(ph[i + 1][0], 1)
        stop = False
        if p is not None and q is not None:
            for j in range(max(0, p - 1), min(len(toks) - 1, q + 2)):
                f0, f1 = toks[j][2] + 1, toks[j + 1][1]
                if (f1 - f0) * FRAME >= PAUSE and silent(f0, f1):
                    stop = True
                    break
        pause_after.append(stop)
    # a waqf sign after the word (sent by the site): a stop there is expected
    for i, k in enumerate(libs):
        sw = lib_to_site(s, a, k, 0)[0]
        if sw in stops and site_to_lib(s, a, sw)[-1] == k:
            pause_after[i] = True

    probs, cid = infer.probs, infer.ids

    def window(e):
        a, b = e.ph_pos
        pl, pr = near(a - 1, -1), near(b, 1)
        f0 = toks[pl][2] + 1 if pl is not None else 0
        f1 = toks[pr][1] if pr is not None else len(probs)
        return f0, f1

    def diff(e):
        """Sounds expected but not heard, and heard but not expected."""
        exp, got = list(e.expected_ph), list(e.preditected_ph)
        miss = []
        for c in exp:
            if c in got:
                got.remove(c)
            else:
                miss.append(c)
        return miss, got

    def chance(c, f0, f1):
        if c not in cid or f1 <= f0:
            return None
        return float(probs[f0:f1, cid[c]].max())

    def vowel_change(e):
        """A short vowel added, dropped or changed (the library may file this under a tajweed rule,
        e.g. a voweled mim where it must be sakin: كنتمُو)."""
        miss, extra = diff(e)
        return any(c in SHORT for c in miss + extra)

    def wrong_vowel(e):
        """A short vowel read as another short vowel (ـُ as ـَ): wrong even at a stop."""
        miss, extra = diff(e)
        return (e.error_type == 'tashkeel' and e.speech_error_type == 'replace'
                and any(c in SHORT for c in miss) and any(c in SHORT for c in extra)
                and 'ه' not in e.preditected_ph and 'ا' not in ''.join(extra))

    # where each error falls: (word, letter)
    placed = []
    for e in errs:
        st, en = e.uthmani_pos
        wi = next((i for i, (a0, a1) in enumerate(spans)
                   if a0 <= st < a1 or (st == a1 and e.speech_error_type == 'insert')), None)
        if wi is None:
            continue
        letters = letter_starts(text, spans[wi])
        if not letters:
            continue
        li = max(0, sum(1 for x in letters if x <= st) - 1) if st < spans[wi][1] else len(letters) - 1
        placed.append((e, wi, li, letters))

    # stops that leave no silence (echo, quick breath) still show in the sound:
    # tanween fatha read as a long alif, or ta marbuta read as ha
    for e, wi, li, letters in placed:
        if wi > 0 and li == 0 and e.speech_error_type == 'insert' and set(e.preditected_ph) <= {'ا'}:
            prev = words[libs[wi - 1]]
            if 'ً' in prev and prev.rstrip('ۭۢ').endswith('ا'):
                pause_after[wi - 1] = True
        if e.speech_error_type == 'replace' and text[letters[-1]] == 'ة' and li == len(letters) - 1 \
                and 'ه' in e.preditected_ph:
            pause_after[wi] = True

    # words the model barely heard: skipped (the tracker reports those) or cut audio
    gone = collections.Counter()
    for e, wi, li, letters in placed:
        if e.speech_error_type == 'delete':
            gone[wi] += max(1, n_letters(text[e.uthmani_pos[0]:e.uthmani_pos[1]]))
    lost = {wi for wi, k in gone.items() if k >= max(2, 0.6 * n_letters(words[libs[wi]]))}

    out, skipped = [], []
    seen, cut = set(), set()
    for e, wi, li, letters in placed:
        st, en = e.uthmani_pos
        last = len(letters) - 1
        if last > 0 and text[letters[last]] in SILENT_END:
            last -= 1
        stop_before = wi == 0 or pause_after[wi - 1]
        op = e.speech_error_type
        why = None
        if e.error_type == 'tajweed' and not vowel_change(e):
            why = 'tajweed'                   # madd length, ghunna, idgham: not marked yet
        elif wi in lost:
            why = 'lost-word'
        elif pause_after[wi] and li >= last and not wrong_vowel(e):
            why = 'waqf'                      # sukun or the right haraka at a stop: both fine
        elif stop_before and li == 0 and op in ('insert', 'delete'):
            why = 'ibtida'                    # hamzat al-wasl when starting after a stop
        elif wi == 0 and li == 0 or wi == len(spans) - 1 and li >= last:
            why = 'edge'                      # audio cut at the segment edge
        elif wi == 0 and op == 'delete' and all((0, x) in cut for x in range(li)):
            why = 'edge'                      # start of the first word cut off
        elif op == 'delete' and e.error_type != 'normal' and li == 0 and len(letters) > 1:
            why = 'reduced'                   # a word cannot start with a sakin letter: the vowel was only said quickly
        elif op == 'insert' and e.error_type == 'normal':
            why = 'extra-sound'               # breath, echo, a restart or the model's own noise
        elif op == 'insert' and e.expected_ph in ('ء', 'و', 'ي'):
            why = 'release'                   # sakin hamza (nabr) or leen sounds like a short vowel
        elif e.error_type == 'normal' and op == 'replace' and not any(
                frozenset((x, y)) in CONFUSABLE for x in e.expected_ph for y in e.preditected_ph if x != y):
            why = 'unlikely-swap'
        elif e.error_type == 'normal' and op == 'delete' and e.expected_ph[:1] == 'ه':
            why = 'soft-ha'                   # a light ha is often swallowed in fast reading
        if why in ('ibtida', 'edge') and wi == 0:
            cut.update((0, x) for x in range(li, li + max(1, n_letters(text[st:en]))))
        doubt = heard = None
        if not why:
            miss, extra = diff(e)
            f0, f1 = window(e)
            if miss:
                doubt = chance(miss[0], f0, f1)
            if extra:
                heard = chance(extra[0], f0, f1)
            strict = e.error_type == 'normal'
            # a short vowel swallowed inside a phrase (لِيَبْلُوَكُمْ said fast) is rarely a real mistake;
            # a dropped final vowel in connected reading (ٱلْمُلْكْ وَهُوَ) is, so only the first needs more proof
            if op == 'delete' and e.error_type != 'normal' and li < last:
                strict = True
            if not miss and extra and all(c in e.expected_ph for c in extra):
                why = 'longer'                  # the same sound held longer: a madd length, not a letter
            elif doubt is not None and doubt >= (0.02 if strict else DOUBT):
                why = f'doubt {doubt:.2f}'      # the right sound is still likely
            elif heard is not None and heard < (0.95 if strict else HEARD):
                why = f'weak {heard:.2f}'       # the wrong sound is not clear
        if why:
            skipped.append((why, e))
            continue
        k_lib = libs[wi]
        site_w, site_l = lib_to_site(s, a, k_lib, li)
        if (site_w, site_l) in seen:
            continue
        seen.add((site_w, site_l))
        out.append({
            'w': site_w, 'l': site_l,
            'type': 'tashkeel' if e.error_type == 'tajweed' else e.error_type, 'op': op,
            'exp': e.expected_ph, 'got': e.preditected_ph,
            'et': e.expected_tashkeel, 'pt': e.predicted_tashkeel,
            'word': words[k_lib],
            'p': [None if doubt is None else round(doubt, 2), None if heard is None else round(heard, 2)],
        })
    res = {'errors': out}
    if debug:
        res['ref'] = ref.phonemes
        res['pred'] = pred
        res['pauses'] = [i for i, p in enumerate(pause_after) if p]
        res['skipped'] = [(why, text[e.uthmani_pos[0]:e.uthmani_pos[1]], e.error_type, e.speech_error_type,
                           e.expected_ph, e.preditected_ph) for why, e in skipped]
    return res
