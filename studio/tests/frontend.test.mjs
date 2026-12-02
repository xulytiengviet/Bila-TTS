import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lexicon, encodeText, inspectText, ringEncode, ringDecode, trits } from '../web/language.js';
import { groupLatents, extractFbank } from '../dist/lib/nano.js';
import { wavBlob, prepareReference } from '../web/audio.js';
const lex = lexicon(fs.readFileSync(new URL('../data/cvss.tsv', import.meta.url), 'utf8'));
test('Vietnamese entry, direct CVSS and upstream SEA phones', () => {
  const src = 'Xin chào. Tiếng Việt.';
  const coded = encodeText(src.normalize('NFD'), lex);
  assert.equal(coded.cvss, 'Xin chaol. Tizb Vidf.');
  assert.deepEqual(coded.unknown, []);
  const result = inspectText(coded.cvss, lex, coded.variants);
  assert.equal(result.decoded, src);
  assert.deepEqual(result.phrases, ['sˈin tʃˈaː2w.', 't̪ˈiɛɜŋ vˈiɛ6t̪.']);
  assert.equal(inspectText('Tizb Vidf', lex).phrases[0], 't̪ˈiɛɜŋ vˈiɛ6t̪.');
});
test('ambiguous variants preserve source and missing pronunciations', () => {
  const a = encodeText('oet ề', lex);
  assert.equal(a.cvss, 'ed ed');
  const tagged = inspectText(a.cvss, lex, a.variants);
  assert.equal(tagged.decoded, 'oet ề');
  assert.deepEqual(tagged.missing, ['ed']);
  assert.equal(inspectText('ed', lex).decoded, 'ề');
  assert.deepEqual(inspectText('qzz', lex).missing, ['qzz']);
  assert.deepEqual(encodeText('OpenAIXYZ', lex).unknown, ['OpenAIXYZ']);
});
test('numeric text retains spelling and emits digit names as SEA phones', () => {
  assert.deepEqual(inspectText('20', lex).phrases, inspectText('hai kogy', lex).phrases);
  assert.equal(encodeText('20', lex).cvss, '20');
  assert.deepEqual(inspectText('+', lex).unhandled, ['+']);
});
test('UTF-8 bridge and all 108 CRT states', () => {
  const t = 'Homy nay 🙂!\nĐộ ẩm 71%';
  const states = ringEncode(t);
  assert.equal(ringDecode(states), t);
  for (let n = 0; n < 108; n++) {
    const d = trits(n);
    assert.equal(d[0] + 1 + 3 * (d[1] + 1) + 9 * (d[2] + 1), n % 27);
  }
  assert.throws(() => ringDecode(new Uint8Array([0, 0])));
  assert.throws(() => ringDecode(new Uint8Array([0])));
  assert.throws(() => ringDecode(new Uint8Array([80, 81])));
});
test('reference latent grouping pads after normalization, preserving axes', () => {
  const config = {
    latent_dim: 2,
    group: 2,
    latent_mean: [1, 0],
    latent_std: [2, 1],
    latent_scale: 1,
    flow_fps: 15.625,
    ref_max_frames: 140,
  };
  const z = groupLatents(new Float32Array([3, 5, 7, 11, 12, 13]), 3, config);
  assert.deepEqual([...z.data], [1, 3, 2, 0, 11, 13, 12, 0]);
});
test('WASM allocation, feature extraction and release work repeatedly', async () => {
  const { instance } = await WebAssembly.instantiate(
    fs.readFileSync(new URL('../dist/runtime/bila_dsp.wasm', import.meta.url)),
  );
  for (const size of [48000, 128000, 480000, 48000]) {
    const f = extractFbank(instance.exports, new Float32Array(size));
    assert.equal(f.length, (1 + Math.floor((size - 400) / 160)) * 80);
    assert.ok(f.every((x) => Math.abs(x) < 1e-5));
  }
});
test('reject short or silent reference and keep a valid PCM WAV header', async () => {
  await assert.rejects(prepareReference({ rate: 16000, pcm: new Float32Array(15000) }, 30), /3 giây/);
  await assert.rejects(prepareReference({ rate: 16000, pcm: new Float32Array(48000) }, 3), /yên lặng/);
  const wav = new DataView(await wavBlob(new Float32Array([-1, 0, 1]), 24000).arrayBuffer());
  assert.equal(wav.getUint32(24, true), 24000);
  assert.equal(wav.getInt16(44, true), -32768);
  assert.equal(wav.getInt16(48, true), 32767);
});
test('microphone worklet stops on an exact sample boundary and supports manual stop', async () => {
  const { runInNewContext } = await import('node:vm');
  let Capture;
  class Processor {
    constructor() {
      this.sent = [];
      this.port = { postMessage: (m) => this.sent.push(m) };
    }
  }
  const source = fs.readFileSync(new URL('../web/capture.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    AudioWorkletProcessor: Processor,
    sampleRate: 44100,
    registerProcessor: (_, c) => {
      Capture = c;
    },
  });
  for (const seconds of [3, 30]) {
    const node = new Capture({ processorOptions: { seconds } });
    const input = new Float32Array(128).fill(0.125);
    while (node.process([[input]])) {}
    assert.equal(node.sent.at(-1).pcm.length, seconds * 44100);
    assert.equal(node.sent.at(-1).pcm.at(-1), 0.125);
    node.port.onmessage();
    assert.equal(node.sent.filter((x) => x.pcm).length, 1);
  }
  const manual = new Capture({ processorOptions: { seconds: 30 } });
  manual.process([[new Float32Array(128)]]);
  manual.port.onmessage();
  assert.equal(manual.sent.at(-1).pcm.length, 128);
});
