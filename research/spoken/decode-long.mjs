// usage: node declong.mjs input.mp3 out.json  — one long recitation: phonemes + tracker positions
import { createTilawa } from '@tilawa/core/node';
import fs from 'fs'; import { spawn } from 'child_process';
const [inp, out] = process.argv.slice(2);
const tilawa = await createTilawa({ modelDir: '/tmp/tm/lite', recordEvidence: true });
const session = tilawa.startFreeRecitation();
const pos = [];
session.subscribe((e) => { if (e.type === 'position' && e.observed?.[0]) pos.push([e.timeMs, e.state, e.observed.slice(0, 3).map((c) => [c.word.surah, c.word.ayah, c.word.word])]); });
const ff = spawn('ffmpeg', ['-v', 'quiet', '-i', inp, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-']);
let rest = Buffer.alloc(0), secs = 0; const t0 = Date.now();
for await (const chunk of ff.stdout) {
  const buf = Buffer.concat([rest, chunk]);
  const n = Math.floor(buf.length / 4) * 4;
  const copy = new Float32Array(buf.subarray(0, n).buffer.slice(buf.byteOffset, buf.byteOffset + n));
  rest = buf.subarray(n);
  for (let i = 0; i < copy.length; i += 4800) session.pushAudio(copy.subarray(i, i + 4800), 16000);
  const s2 = secs + copy.length / 16000;
  if (Math.floor(s2 / 300) > Math.floor(secs / 300)) console.log('audio', Math.round(s2), 's wall', Math.round((Date.now() - t0) / 1000), 's');
  secs = s2;
}
session.pushAudio(new Float32Array(16000), 16000);
await session.end();
const ph = new Map();
for (const e of session.evidence()) for (const p of e.phonemes) ph.set(p.start + p.p, p);
fs.writeFileSync(out, JSON.stringify({ phonemes: [...ph.values()].sort((a, b) => a.start - b.start).map((p) => [p.p, p.start, +(p.conf ?? 1).toFixed(2)]), positions: pos }));
console.log('done audio', Math.round(secs), 'wall', Math.round((Date.now() - t0) / 1000), 'positions', pos.length);
await tilawa.dispose();
