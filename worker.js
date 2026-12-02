import * as ort from './runtime/ort.wasm.min.mjs';
import { Nano } from './lib/nano.js';
import { here, readJson, readBytes, response, modelBytes } from './assets.js';
import { lexicon, ringDecode, inspectText } from './language.js';

ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
ort.env.wasm.wasmPaths = here('runtime/').href;
const sessions = new Map();
const progress = (message) => self.postMessage({ kind: 'progress', message });
let engine,
  voice,
  dsp,
  dictionary,
  local = false,
  busy = false;
async function init() {
  if (engine) return;
  const [model, cfg, buf, wasm] = await Promise.all([
    readJson('data/model.json'),
    readJson('data/config.json'),
    readBytes('data/null.bin'),
    readBytes('runtime/bila_dsp.wasm'),
  ]);
  const values = new Float32Array(buf);
  dsp = (await WebAssembly.instantiate(wasm)).instance.exports;
  const load = async (name) => {
    if (sessions.has(name)) return sessions.get(name);
    const bytes = await modelBytes(name, model, local, progress);
    progress('Khởi tạo ' + name);
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    sessions.set(name, session);
    return session;
  };
  engine = new Nano(ort, cfg, { speaker: values.slice(0, 192), style: values.slice(192) }, load);
}
self.onmessage = async ({ data }) => {
  if (busy) return;
  busy = true;
  try {
    local = !!data.local;
    await init();
    if (data.kind === 'enroll') {
      try {
        const profile = await engine.enroll(data.pcm16, data.pcm24, dsp, progress);
        voice = profile;
      } finally {
        for (const name of ['speaker_encoder', 'codec_encoder', 'reference_encoder']) {
          if (sessions.has(name)) {
            await sessions.get(name).release();
            sessions.delete(name);
          }
        }
      }
      self.postMessage({ kind: 'enrolled' });
    } else if (data.kind === 'speak') {
      let activeVoice = voice;
      if (data.preset) {
        const roster = await readJson('data/voices.json');
        if (!roster.some((v) => v.file === data.preset))
          throw Error('Giọng VieNeu không có trong danh sách.');
        const values = new Float32Array(await readBytes('data/voices/' + data.preset));
        activeVoice = { speaker: values.slice(0, 192), style: values.slice(192) };
      }
      if (!activeVoice) throw Error('Tạo giọng mẫu trước.');
      dictionary ??= lexicon(await (await response('data/cvss.tsv')).text());
      const plan = inspectText(ringDecode(data.states), dictionary, data.variants);
      if (plan.missing.length || plan.unhandled.length || !plan.phrases.length)
        throw Error('Văn bản còn mã thiếu âm vị.');
      const chunks = [];
      for (const [i, phrase] of plan.phrases.entries()) {
        chunks.push(
          await engine.speak(phrase, activeVoice, (m) =>
            progress('Câu ' + (i + 1) + '/' + plan.phrases.length + ' · ' + m),
          ),
        );
      }
      const gap = 3600,
        size = chunks.reduce((sum, c) => sum + c.length, 0) + gap * (chunks.length - 1);
      const pcm = new Float32Array(size);
      let at = 0;
      for (const c of chunks) {
        pcm.set(c, at);
        at += c.length + gap;
      }
      self.postMessage({ kind: 'audio', pcm }, [pcm.buffer]);
    }
  } catch (e) {
    self.postMessage({ kind: 'error', message: e.message || String(e) });
  } finally {
    busy = false;
  }
};
