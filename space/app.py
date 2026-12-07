"""iquraan.net recitation checker (Hugging Face Space, free CPU).

POST /check?s=67&a=1&w0=0&w1=8&fmt=mulaw   body: 16 kHz mono audio of those words
  fmt=mulaw (8-bit G.711 mu-law, default) or fmt=pcm16 (little-endian int16)
→ {"errors": [{"w": word index in the ayah, "l": letter index in the word, ...}]}
"""
import os
import threading
import time

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

import core

app = FastAPI(title='iquraan.net recitation checker', docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o for o in os.environ.get('ALLOW_ORIGINS', 'https://iquraan.net,https://www.iquraan.net').split(',') if o],
    allow_origin_regex=r'https?://(localhost|127\.0\.0\.1)(:\d+)?',
    allow_methods=['GET', 'POST'],
    allow_headers=['*'],
    max_age=86400,
)

MAX_WAITING = int(os.environ.get('MAX_WAITING', '8'))
LOG = os.environ.get('CHECK_LOG') == '1'   # print what was heard and why each difference was (not) marked
waiting = 0
waiting_lock = threading.Lock()
stats = {'checks': 0, 'seconds': 0.0, 'marked': 0, 'busy': 0}


def _load():
    core.load()


threading.Thread(target=_load, daemon=True).start()


def mulaw_decode(b):
    u = ~np.frombuffer(b, dtype=np.uint8)
    sign = (u & 0x80) != 0
    exp = (u >> 4) & 0x07
    man = u & 0x0F
    mag = (((man.astype(np.int32) << 3) + 0x84) << exp) - 0x84
    x = np.where(sign, -mag, mag).astype(np.float32) / 32768.0
    return x


@app.get('/')
def health():
    return {'ok': True, 'ready': core._model is not None, 'waiting': waiting, **stats}


@app.post('/check')
async def check(request: Request,
                s: int = Query(..., ge=1, le=114), a: int = Query(..., ge=1, le=286),
                w0: int = Query(0, ge=0), w1: int | None = Query(None, ge=0),
                fmt: str = Query('mulaw'), stops: str = Query(''), debug: int = Query(0)):
    global waiting
    body = await request.body()
    if len(body) > core.MAX_SECONDS * 16000 * 2 + 64:
        raise HTTPException(413, 'audio too long')
    if fmt == 'mulaw':
        wave = mulaw_decode(body)
    elif fmt == 'pcm16':
        wave = np.frombuffer(body[: len(body) // 2 * 2], dtype='<i2').astype(np.float32) / 32768.0
    else:
        raise HTTPException(400, 'fmt must be mulaw or pcm16')
    try:
        core.lib_words(s, a)
    except Exception:
        raise HTTPException(400, 'no such ayah')
    with waiting_lock:
        if waiting >= MAX_WAITING:
            stats['busy'] += 1
            raise HTTPException(503, 'busy')
        waiting += 1
    t0 = time.time()
    try:
        stop_set = {int(x) for x in stops.split(',') if x.strip().isdigit()}
        res = await run_in_threadpool(core.check, wave, s, a, w0, w1, LOG or bool(debug), stop_set)
        if LOG:
            print(f"{s}:{a} [{w0}-{w1}] {len(wave) / 16000:.1f}s pauses={res['pauses']} stops={sorted(stop_set)}\n"
                  f"  ref  {res['ref']}\n  pred {res['pred']}\n  marked {[(e['word'], e['l'], e['exp'], e['got']) for e in res['errors']]}\n"
                  f"  skipped {res['skipped']}", flush=True)
        if not debug:  # what was heard and why each difference was (not) marked: only for ?debug=1 on the site
            for k in ('ref', 'pred', 'pauses', 'skipped'):
                res.pop(k, None)
    except ValueError as e:
        raise HTTPException(400, str(e))
    finally:
        with waiting_lock:
            waiting -= 1
    stats['checks'] += 1
    stats['seconds'] = round(stats['seconds'] + time.time() - t0, 1)
    stats['marked'] += len(res['errors'])
    return res
