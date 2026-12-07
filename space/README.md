---
title: iquraan muaalem
emoji: 📖
colorFrom: green
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
short_description: Letter-level recitation check for iquraan.net
---

# iquraan.net — letter-level recitation check

The recitation site [iquraan.net](https://iquraan.net) sends each ayah the reader finishes here.
The [Muaalem model](https://huggingface.co/obadx/muaalem-model-v3_2) (المعلم القرآني, by obadx) hears the
harakat and letters, and this service returns the exact letters to mark red.

- `GET /` — health and counters
- `POST /check?s=<surah>&a=<ayah>&w0=<first word>&w1=<last word>&fmt=mulaw` — body: 16 kHz mono audio (8-bit mu-law,
  or `fmt=pcm16`). Words are counted from 0 as iquraan.net splits the ayah.

Rules: at a stop (waqf) the last letter may be read with sukun or with its haraka — neither is marked. In connected
reading (wasl) the last haraka must be right. Skipped words are reported by the site's own tracker, not here.
Tajweed (madd lengths, ghunna) is not marked yet.

Set the Space variable `CHECK_LOG=1` to log what was heard and why each difference was or wasn't marked.

Deployed automatically from `space/` in the iquraan.net repository by GitHub Actions.
