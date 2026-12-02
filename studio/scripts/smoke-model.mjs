// Exercise ONNX Runtime's WebAssembly provider with the same compiled Rust and TS as the site.
// Usage: node scripts/smoke-model.mjs path/to/verified/onnx [output-directory]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import * as ort from 'onnxruntime-web/wasm';
import { Nano, extractFbank } from '../dist/lib/nano.js';
import { lexicon, encodeText, inspectText, ringEncode, ringDecode } from '../web/language.js';
import { wavBlob } from '../web/audio.js';
const [models, output] = process.argv.slice(2);
if (!models) throw Error('Expected local model directory. FFmpeg is used only to read test fixtures.');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = (p) => path.join(root, p);
const cfg = JSON.parse(await readFile(dir('data/config.json')));
const manifest = JSON.parse(await readFile(dir('data/model.json')));
const bytes = await readFile(dir('dist/data/null.bin'));
const nulls = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
const dsp = (await WebAssembly.instantiate(await readFile(dir('dist/runtime/bila_dsp.wasm')))).instance
  .exports;
ort.env.wasm.numThreads = 1;
const timings = {},
  sessions = new Map();
const engine = new Nano(
  ort,
  cfg,
  { speaker: nulls.slice(0, 192), style: nulls.slice(192) },
  async (name) => {
    if (!sessions.has(name)) {
      const bytes = await readFile(path.join(models, name + '.onnx'));
      assert.equal(
        createHash('sha256').update(bytes).digest('hex'),
        manifest.files[name + '.onnx'].sha256,
      );
      sessions.set(name, await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }));
    }
    return sessions.get(name);
  },
);
function fixture(file, rate, seconds) {
  // Repeat the same clip only to exercise the 30-second input boundary.
  const proc = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-stream_loop',
      '-1',
      '-i',
      dir('../examples/audio_ref/' + file),
      '-t',
      String(seconds),
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-f',
      'f32le',
      'pipe:1',
    ],
    { maxBuffer: 4 * 1024 * 1024 },
  );
  if (proc.error || proc.status !== 0) throw Error(proc.stderr?.toString() || String(proc.error));
  return new Float32Array(
    proc.stdout.buffer.slice(proc.stdout.byteOffset, proc.stdout.byteOffset + proc.stdout.length),
  );
}
async function measure(key, f) {
  const t = performance.now();
  const v = await f();
  timings[key] = +(performance.now() - t).toFixed(1);
  return v;
}
const note = () => {};
const records = {};
for (const [tag, file, secs] of [
  ['a', 'example_4.wav', 3],
  ['b', 'example_2.wav', 3],
  ['long', 'example_4.wav', 30],
]) {
  records[tag] = await measure('enroll_' + tag + '_ms', () =>
    engine.enroll(fixture(file, 16000, secs), fixture(file, 24000, Math.min(5, secs)), dsp, note),
  );
}
const cosine = (a, b) =>
  a.reduce((s, x, i) => s + x * b[i], 0) /
  Math.sqrt(a.reduce((s, x) => s + x * x, 0) * b.reduce((s, x) => s + x * x, 0));
const otherCos = cosine(records.a.speaker, records.b.speaker);
assert.ok(Number.isFinite(otherCos) && otherCos < 0.999);
const lex = lexicon(await readFile(dir('data/cvss.tsv'), 'utf8'));
const source = 'Hôm nay trời đẹp.';
const { cvss, variants } = encodeText(source, lex);
const plan = inspectText(ringDecode(ringEncode(cvss)), lex, variants);
assert.deepEqual(plan.missing, []);
assert.equal(plan.phrases.length, 1);
function seeded() {
  let state = 86211;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const generated = [];
for (const key of ['a', 'b']) {
  const pcm = await measure('synthesize_' + key + '_ms', () =>
    engine.speak(plan.phrases[0], records[key], note, 8, seeded()),
  );
  assert.ok(pcm.length > 2400 && pcm.every(Number.isFinite));
  const rms = Math.sqrt(pcm.reduce((s, x) => s + x * x, 0) / pcm.length);
  assert.ok(rms > 0.0002);
  const wave = Buffer.from(await wavBlob(pcm, 24000).arrayBuffer());
  const sha256 = createHash('sha256').update(wave).digest('hex');
  const resampled = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', 'pipe:0', '-ar', '16000', '-ac', '1', '-f', 'f32le', 'pipe:1'],
    { input: wave },
  );
  if (resampled.status !== 0) throw Error(String(resampled.stderr));
  const raw = resampled.stdout;
  const input = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const features = extractFbank(dsp, input);
  const speaker = sessions.get('speaker_encoder');
  const outputs = await speaker.run({
    [speaker.inputNames[0]]: new ort.Tensor('float32', features, [1, features.length / 80, 80]),
  });
  const embedding = outputs[speaker.outputNames[0]].data;
  const referenceCosine = Object.fromEntries(
    ['a', 'b'].map((id) => [id, +cosine(embedding, records[id].speaker).toFixed(4)]),
  );
  assert.ok(
    referenceCosine[key] > referenceCosine[key === 'a' ? 'b' : 'a'],
    'conditioned voice should be closer to its own reference on this fixture',
  );
  generated.push({ profile: key, samples: pcm.length, rms: +rms.toFixed(5), sha256, referenceCosine });
  if (output) {
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, 'clone-' + key + '.wav'), wave);
  }
}
assert.notEqual(generated[0].sha256, generated[1].sha256);
console.log(
  JSON.stringify(
    {
      backend: 'onnxruntime-web/wasm',
      threads: 1,
      model: manifest.revision,
      source,
      cvss,
      phones: plan.phrases[0],
      referenceSeconds: [3, 3, 30],
      speakerVector: records.a.speaker.length,
      styleValues: records.a.style.length,
      betweenReferenceCosine: +otherCos.toFixed(5),
      generated,
      timings,
    },
    null,
    2,
  ),
);
for (const s of sessions.values()) await s.release();
