import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run('cargo', [
  'build',
  '--locked',
  '--release',
  '--manifest-path',
  'rust/Cargo.toml',
  '--target',
  'wasm32-unknown-unknown',
]);
run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json']);
await mkdir('dist/runtime', { recursive: true });
await mkdir('dist/data', { recursive: true });
await cp('web', 'dist', { recursive: true });
// Pages can cache the HTML, stylesheet and entry module for different lengths
// of time. Link each playback asset to the exact bytes used in this build.
function assetURL(name, content) {
  const version = createHash('sha256').update(content).digest('hex').slice(0, 16);
  return './' + name + '?v=' + version;
}
const [html, css, app] = await Promise.all(
  ['index.html', 'studio.css', 'app.js'].map((file) => readFile('web/' + file, 'utf8')),
);
let entry = app;
for (const file of ['speech-player.js', 'voice-list.js', 'reader.html']) {
  const content = await readFile('web/' + file, 'utf8');
  entry = entry.replace("'./" + file + "'", "'" + assetURL(file, content) + "'");
}
await writeFile('dist/app.js', entry);
await writeFile(
  'dist/index.html',
  html
    .replace('src="./app.js"', 'src="' + assetURL('app.js', entry) + '"')
    .replace('href="./studio.css"', 'href="' + assetURL('studio.css', css) + '"'),
);
await cp('rust/target/wasm32-unknown-unknown/release/bila_dsp.wasm', 'dist/runtime/bila_dsp.wasm');
for (const name of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
  await cp('node_modules/onnxruntime-web/dist/' + name, 'dist/runtime/' + name);
for (const name of ['model.json', 'config.json', 'cvss.tsv'])
  await cp('data/' + name, 'dist/data/' + name);
const archive = await readFile('data/constants.npz');
if (
  createHash('sha256').update(archive).digest('hex') !==
  '7c011938effe41687a9af85107a31a040dfcf0fb3d0f048ec10f4fb65c1a8829'
)
  throw Error('Invalid upstream constants');
const arrays = unzipSync(archive);
function payload(name, count) {
  const buffer = Buffer.from(arrays[name + '.npy']);
  const headerSize = buffer.readUInt16LE(8);
  if (buffer[6] !== 1 || !buffer.toString('ascii', 10, 10 + headerSize).includes("'<f4'"))
    throw Error('Expected NPY v1 f32le');
  const data = buffer.subarray(10 + headerSize);
  if (data.length !== count * 4) throw Error(name + ' shape mismatch');
  return data;
}
await writeFile(
  'dist/data/null.bin',
  Buffer.concat([payload('null_spk', 192), payload('null_style', 50 * 256)]),
);
await cp('../LICENSE', 'dist/LICENSE.txt');
await cp('NOTICE.md', 'dist/NOTICE.txt');
await cp('node_modules/onnxruntime-web/README.md', 'dist/runtime/onnxruntime-readme.txt');
await cp('licenses/ONNX-Runtime.txt', 'dist/runtime/LICENSE.txt');
await cp('licenses/B27-MIT.txt', 'dist/data/B27-MIT.txt');
await cp('licenses/Readium-BSD.txt', 'dist/data/Readium-BSD.txt');
// Reuse a short, source-controlled public test clip for the live enrollment button.
await cp('../examples/audio_ref/example_4.wav', 'dist/data/reference.wav');
await writeFile('dist/.nojekyll', '');
// Envelope of the actual public audio example, displayed before a user selects a recording.
const wav = await readFile('dist/data/reference.wav');
let offset = 12;
while (offset + 8 < wav.length && wav.toString('ascii', offset, offset + 4) !== 'data') {
  const length = wav.readUInt32LE(offset + 4);
  offset += 8 + length + (length % 2);
}
if (offset + 8 >= wav.length) throw Error('Invalid WAV example');
const pcm = wav.subarray(offset + 8, offset + 8 + wav.readUInt32LE(offset + 4));
const stride = Math.ceil(pcm.length / 2 / 180);
const envelope = Array.from({ length: 180 }, (_, i) => {
  let max = 0;
  for (let j = i * stride; j < Math.min(pcm.length / 2, (i + 1) * stride); j++)
    max = Math.max(max, Math.abs(pcm.readInt16LE(j * 2)));
  return max;
});
await writeFile('dist/data/waveform.json', JSON.stringify(envelope));
await cp('data/example-output.wav', 'dist/data/example-output.wav');
const presets = JSON.parse(await readFile('../src/vieneu/assets/voices_v3_nano.json', 'utf8'));
const roster = [];
await mkdir('dist/data/voices', { recursive: true });
for (const [name, v] of Object.entries(presets.presets)) {
  const floats = [...v.speaker_emb, ...v.style.flat()];
  if (floats.length !== 192 + 50 * 256 || !floats.every(Number.isFinite))
    throw Error('Invalid Nano preset ' + name);
  const out = Buffer.alloc(floats.length * 4);
  floats.forEach((x, i) => out.writeFloatLE(x, i * 4));
  const file = String(roster.length) + '.bin';
  await writeFile('dist/data/voices/' + file, out);
  roster.push({ name, file, default: name === presets.default_voice });
}
await writeFile('dist/data/voices.json', JSON.stringify(roster));
const revision =
  process.env.GITHUB_SHA || spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim();
if (/^[0-9a-f]{40}$/.test(revision || '')) {
  const model = JSON.parse(await readFile('data/model.json', 'utf8'));
  await writeFile(
    'dist/build.json',
    JSON.stringify({ source: revision, model: model.revision, converter: '5.0.0-audit-safe' }, null, 2) +
      '\n',
  );
}
