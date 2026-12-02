// Adapted from VieNeu-TTS src/vieneu/v3nano.py (Apache-2.0). See NOTICE.md.
import type { InferenceSession, Tensor } from 'onnxruntime-web';
type Runtime = typeof import('onnxruntime-web');
type Progress = (message: string) => void;
type SessionLoader = (name: string) => Promise<InferenceSession>;
export type Voice = { speaker: Float32Array; style: Float32Array };
export interface Config {
  vocab: Record<string, number>;
  pad_id: number;
  bos_id: number;
  eos_id: number;
  flow_fps: number;
  group: number;
  latent_dim: number;
  latent_scale: number;
  latent_mean: number[];
  latent_std: number[];
  ref_max_frames: number;
  style_dim: number;
  n_style: number;
}
export interface Dsp {
  memory: WebAssembly.Memory;
  frame_count(n: number): number;
  new_buffer(n: number): number;
  free_buffer(addr: number, n: number): void;
  speaker_fbank(addr: number, n: number, out: number, len: number): number;
}
export function extractFbank(dsp: Dsp, wave: Float32Array): Float32Array {
  const size = dsp.frame_count(wave.length) * 80;
  if (!size) throw Error('Đoạn ghi quá ngắn.');
  const input = dsp.new_buffer(wave.length),
    out = dsp.new_buffer(size);
  try {
    new Float32Array(dsp.memory.buffer, input, wave.length).set(wave);
    if (!dsp.speaker_fbank(input, wave.length, out, size)) throw Error('Lỗi tính đặc trưng giọng.');
    return new Float32Array(dsp.memory.buffer, out, size).slice();
  } finally {
    dsp.free_buffer(out, size);
    dsp.free_buffer(input, wave.length);
  }
}

export function groupLatents(mu: Float32Array, frames: number, cfg: Config) {
  const stride = cfg.group,
    channels = cfg.latent_dim;
  if (mu.length !== channels * frames) throw Error('Sai kích thước latent.');
  const groupedFrames = Math.min(
    Math.ceil(frames / stride),
    Math.floor(5 * cfg.flow_fps),
    cfg.ref_max_frames,
  );
  const data = new Float32Array(channels * stride * groupedFrames);
  for (let c = 0; c < channels; c++)
    for (let frame = 0; frame < groupedFrames; frame++) {
      for (let slot = 0; slot < stride; slot++) {
        const src = frame * stride + slot;
        if (src < frames)
          data[(c * stride + slot) * groupedFrames + frame] =
            ((mu[c * frames + src] - cfg.latent_mean[c]) / cfg.latent_std[c]) * cfg.latent_scale;
      }
    }
  return { data, frames: groupedFrames };
}
function normalNoise(size: number, random: () => number) {
  const values = new Float32Array(size);
  for (let i = 0; i < size; i += 2) {
    const radius = Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, random())));
    const theta = 2 * Math.PI * random();
    values[i] = radius * Math.cos(theta);
    if (i + 1 < size) values[i + 1] = radius * Math.sin(theta);
  }
  return values;
}
function data32(t: Tensor) {
  if (!(t.data instanceof Float32Array)) throw Error('Đồ thị trả kiểu dữ liệu ngoài cấu hình.');
  return t.data;
}
async function first(session: InferenceSession, feeds: InferenceSession.FeedsType) {
  const name = session.outputNames[0];
  return (await session.run(feeds, [name]))[name];
}
function finishAudio(input: Float32Array) {
  const window = 240,
    threshold = 10 ** (-45 / 20),
    keep = 960;
  let first = -1,
    last = -1;
  for (let start = 0; start < input.length; start += window) {
    const end = Math.min(input.length, start + window);
    let sum = 0;
    for (let i = start; i < end; i++) {
      if (!Number.isFinite(input[i])) throw Error('Mẫu âm thanh không hữu hạn.');
      sum += Math.abs(input[i]);
    }
    if (sum / (end - start) > threshold) {
      if (first < 0) first = start;
      last = end;
    }
  }
  if (first < 0) throw Error('Mô hình trả đoạn im lặng.');
  const out = input.slice(Math.max(0, first - keep), Math.min(input.length, last + keep));
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, Math.max(-1, out[i]));
  const fade = Math.min(360, Math.floor(out.length / 2));
  for (let i = 0; i < fade; i++) {
    const gain = 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fade - 1));
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
  }
  return out;
}

export class Nano {
  private nullContext?: Tensor;
  constructor(
    private ort: Runtime,
    private cfg: Config,
    private uncond: Voice,
    private load: SessionLoader,
  ) {}
  private f32(data: Float32Array, dims: number[]) {
    return new this.ort.Tensor('float32', data, dims);
  }
  private mask(n: number) {
    return new this.ort.Tensor('bool', new Uint8Array(n).fill(1), [1, n]);
  }
  private ids(ids: number[]) {
    return new this.ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]);
  }
  private style(v: Voice) {
    return this.f32(v.style, [1, this.cfg.n_style, this.cfg.style_dim]);
  }
  private speaker(v: Voice) {
    return this.f32(v.speaker, [1, 192]);
  }

  async enroll(pcm16: Float32Array, pcm24: Float32Array, dsp: Dsp, progress: Progress): Promise<Voice> {
    if (pcm16.length < 48000 || pcm16.length > 480000 || pcm24.length < 72000 || pcm24.length > 120000)
      throw Error('Cần 3–30 giây âm thanh, lấy tối đa 5 giây đầu để mã hóa phong cách.');
    const fbank = extractFbank(dsp, pcm16);
    progress('Trích đặc trưng người nói');
    const speakerEncoder = await this.load('speaker_encoder');
    const speaker = data32(
      await first(speakerEncoder, {
        [speakerEncoder.inputNames[0]]: this.f32(fbank, [1, fbank.length / 80, 80]),
      }),
    );
    progress('Mã hóa phong cách của đoạn đầu');
    const codec = await this.load('codec_encoder');
    const mu = await first(codec, { [codec.inputNames[0]]: this.f32(pcm24, [1, 1, pcm24.length]) });
    const z = groupLatents(data32(mu), mu.dims[2], this.cfg);
    const ref = await this.load('reference_encoder');
    const style = data32(
      await first(ref, {
        ref: this.f32(z.data, [1, this.cfg.latent_dim * this.cfg.group, z.frames]),
        ref_mask: this.mask(z.frames),
      }),
    );
    if (
      speaker.length !== 192 ||
      style.length !== this.cfg.n_style * this.cfg.style_dim ||
      !speaker.every(Number.isFinite) ||
      !style.every(Number.isFinite)
    )
      throw Error('Hồ sơ giọng không hợp lệ.');
    return { speaker, style };
  }

  async speak(phones: string, voice: Voice, progress: Progress, steps = 8, random = Math.random) {
    const { cfg } = this;
    const ids = [cfg.bos_id];
    for (const ch of phones) {
      if (!Object.hasOwn(cfg.vocab, ch)) throw Error('Âm vị ngoài từ vựng Nano: ' + ch);
      ids.push(cfg.vocab[ch]);
    }
    ids.push(cfg.eos_id);
    const enc = await this.load('text_encoder');
    const style = this.style(voice),
      spk = this.speaker(voice),
      mask = this.mask(ids.length);
    const ctx = await first(enc, { ids: this.ids(ids), style });
    const nullStyle = this.style(this.uncond),
      nullSpk = this.speaker(this.uncond),
      nullMask = this.mask(2);
    this.nullContext ??= await first(enc, { ids: this.ids([cfg.bos_id, cfg.eos_id]), style: nullStyle });
    const duration = await first(await this.load('duration_predictor'), { ctx, ctx_mask: mask, spk });
    const seconds = Math.min(15, Math.exp(data32(duration)[0]));
    if (!Number.isFinite(seconds)) throw Error('Ước lượng thời lượng không hợp lệ.');
    const frames = Math.max(2, Math.round(seconds * cfg.flow_fps));
    const dims = [1, cfg.latent_dim * cfg.group, frames];
    const latent = normalNoise(dims[1] * frames, random);
    const flow = await this.load('vector_estimator');
    // Upstream fast mode: 8 Euler steps, sway=-1, classifier-free guidance=3.
    const time = (i: number) => 1 - Math.cos((Math.PI * 0.5 * i) / steps);
    for (let i = 0; i < steps; i++) {
      progress('Sinh âm thanh · bước ' + (i + 1) + '/' + steps);
      const x = this.f32(latent, dims),
        t = this.f32(Float32Array.of(time(i)), [1]);
      const v = data32(await first(flow, { x, t, ctx, ctx_mask: mask, spk, style }));
      const vu = data32(
        await first(flow, {
          x,
          t,
          ctx: this.nullContext,
          ctx_mask: nullMask,
          spk: nullSpk,
          style: nullStyle,
        }),
      );
      const dt = time(i + 1) - time(i);
      for (let j = 0; j < latent.length; j++) latent[j] += dt * (vu[j] + 3 * (v[j] - vu[j]));
    }
    progress('Giải mã sóng âm 24 kHz');
    const decoder = await this.load('codec_decoder');
    return finishAudio(data32(await first(decoder, { x: this.f32(latent, dims) })));
  }
}
