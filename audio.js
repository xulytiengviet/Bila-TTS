export async function decodeFile(blob) {
  if (blob.size > 64 * 1024 * 1024) throw Error('Hãy cắt tệp mẫu xuống 30 giây hoặc dưới 64 MB.');
  const ctx = new AudioContext();
  try {
    const b = await ctx.decodeAudioData(await blob.arrayBuffer());
    const n = Math.min(b.length, Math.round(30 * b.sampleRate));
    const pcm = new Float32Array(n);
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const data = b.getChannelData(ch);
      for (let i = 0; i < n; i++) pcm[i] += data[i] / b.numberOfChannels;
    }
    return { pcm, rate: b.sampleRate, originalSeconds: b.duration };
  } finally {
    await ctx.close();
  }
}
async function resample(wave, rate, to) {
  if (rate === to) return wave.slice();
  const offline = new OfflineAudioContext(1, Math.round((wave.length * to) / rate), to);
  const buf = offline.createBuffer(1, wave.length, rate);
  buf.copyToChannel(wave, 0);
  const source = offline.createBufferSource();
  source.buffer = buf;
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0).slice();
}
export async function prepareReference({ pcm, rate }, seconds) {
  const wave = pcm.subarray(0, Math.min(pcm.length, Math.round(seconds * rate), 30 * rate));
  if (wave.length < 3 * rate) throw Error('Mẫu cần ít nhất 3 giây.');
  const style = wave.subarray(0, 5 * rate);
  for (const segment of [wave, style]) {
    let power = 0;
    for (const x of segment) power += x * x;
    if (!Number.isFinite(power) || power / segment.length < 1e-8)
      throw Error('Đoạn đầu quá yên lặng. Hãy bắt đầu nói ngay khi ghi.');
  }
  const [pcm16, pcm24] = await Promise.all([resample(wave, rate, 16000), resample(style, rate, 24000)]);
  return { pcm16, pcm24, seconds: wave.length / rate };
}
export function wavBlob(pcm, rate) {
  const out = new ArrayBuffer(44 + pcm.length * 2),
    view = new DataView(out);
  const tag = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(44 + i * 2, Math.round(x * (x < 0 ? 32768 : 32767)), true);
  }
  return new Blob([out], { type: 'audio/wav' });
}
export async function startCapture(seconds, onTick, onDone, onFailure) {
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioWorkletNode)
    throw Error('Trình duyệt cần hỗ trợ micro trên HTTPS hoặc localhost.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let ctx,
    node,
    closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    stream.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    if (ctx && ctx.state !== 'closed') await ctx.close();
  };
  try {
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule(new URL('./capture.js', import.meta.url));
    node = new AudioWorkletNode(ctx, 'bila-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { seconds },
    });
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination);
    node.port.onmessage = async ({ data }) => {
      if (closed) return;
      if (data.pcm) {
        const rate = ctx.sampleRate;
        await cleanup();
        onDone({ pcm: data.pcm, rate, originalSeconds: data.pcm.length / rate });
      } else onTick(data.seconds);
    };
    node.onprocessorerror = async () => {
      await cleanup();
      onFailure('Bộ ghi âm bị gián đoạn.');
    };
    stream.getAudioTracks()[0].addEventListener(
      'ended',
      () => {
        if (!closed) node.port.postMessage('stop');
      },
      { once: true },
    );
    await ctx.resume();
    return { stop: () => node.port.postMessage('stop'), close: cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}
