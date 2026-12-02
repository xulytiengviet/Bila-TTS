import { encodeText, inspectText, lexicon, ringEncode, trits } from './language.js';
import { decodeFile, prepareReference, startCapture, wavBlob } from './audio.js';
import { response } from './assets.js';
import { createSpeechPlayer } from './speech-player.js?v=bb6236081aca6c91';
import { listVoices } from './voice-list.js?v=743b11be2a1c7f30';
const $ = (id) => document.getElementById(id);
const set = (id, text) => {
  $(id).textContent = text;
};
let lex,
  mode = 'vi',
  modelText = '',
  variants = [],
  plan,
  encodedUnknown = [],
  voiceList,
  preferredVoice = '',
  presets = [];
let worker,
  recording,
  recognizer,
  choosing = false,
  busy = false,
  profile = false,
  reference,
  previewURL,
  outputURL;
let inputRevision = 0,
  jobStart = 0,
  usedSeconds = 0;
let outputKind = 'idle',
  speechJob = null;
let peakList = [],
  oracle,
  oraclePending = false,
  oracleFailed = false;
const format = (s) => s.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' s';
const presetSelected = () => $('voices').value.startsWith('nano:');
const selectedVoice = () => voiceList?.available.get($('voices').value);
const status = (text) => set('work-status', text);
const outputPlayer = $('out-player');
function playbackStatus(message) {
  if ($('playback-status').textContent !== message) set('playback-status', message);
}
function showOutput(kind, name, text) {
  outputKind = kind;
  set('playback-voice', name);
  set('playback-text', text);
  $('playback-voice').hidden = !name;
  $('playback-text').hidden = !text;
  $('system-controls').hidden = kind !== 'system';
}
const speech = createSpeechPlayer(window.speechSynthesis, window.SpeechSynthesisUtterance, (state) => {
  if (outputKind !== 'system') return;
  const { phase, position, length, error } = state;
  const messages = {
    loading: 'Đang mở giọng đọc…',
    playing: 'Đang phát qua loa.',
    paused: 'Đã tạm dừng.',
    stopped: 'Đã dừng.',
    ended: 'Đã đọc xong.',
    error:
      'Thiết bị chưa phát được giọng này' +
      (error ? ' (' + error + ')' : '') +
      '. Có thể chọn một giọng VieNeu để nghe.',
  };
  playbackStatus(messages[phase]);
  const progress = $('speech-progress');
  progress.hidden = position === null;
  progress.max = length;
  progress.value = position ?? 0;
  set('speech-pause', phase === 'paused' ? 'Tiếp tục' : 'Tạm dừng');
  $('speech-pause').disabled = phase !== 'playing' && phase !== 'paused';
  $('speech-stop').disabled = !['loading', 'playing', 'paused'].includes(phase);
});
function pauseMedia(except) {
  for (const audio of document.querySelectorAll('audio')) {
    if (audio !== except && !audio.paused) audio.pause();
  }
}
function stopPlayback() {
  speech.stop();
  pauseMedia();
}
document.addEventListener(
  'play',
  ({ target }) => {
    if (!(target instanceof HTMLAudioElement) || target.paused) return;
    speech.stop();
    pauseMedia(target);
    if (speechJob && target !== outputPlayer) speechJob.autoplay = false;
  },
  true,
);
$('speech-pause').onclick = () => speech.togglePause();
$('speech-stop').onclick = () => speech.stop();
$('speech-replay').onclick = () => {
  pauseMedia();
  speech.replay();
};
function controls() {
  const hasInput = !!modelText.trim(),
    capturing = !!recording || choosing;
  const neuralOK =
    hasInput &&
    plan?.phrases.length &&
    !plan.missing.length &&
    !plan.unhandled.length &&
    !encodedUnknown.length;
  $('neural-play').disabled = !neuralOK || !profile || busy || capturing || !!recognizer;
  $('enroll').disabled = !reference || busy || capturing || !!recognizer;
  $('record').disabled = busy || choosing || !!recognizer;
  $('seconds').disabled = busy || capturing;
  $('file-button').disabled = $('demo-ref').disabled = busy || capturing;
  $('copy').disabled = !hasInput;
  $('system-play').disabled =
    !hasInput ||
    busy ||
    !!recognizer ||
    capturing ||
    (presetSelected() ? !neuralOK : !selectedVoice()?.voice);
  $('preview-voice').hidden = !selectedVoice()?.voice;
  $('preview-voice').disabled = busy || !!recognizer || capturing;
  $('open-reader').disabled = !hasInput || capturing || !!recognizer || busy;
  $('dictate').disabled =
    !lex || !(window.SpeechRecognition || window.webkitSpeechRecognition) || busy || capturing;
  $('forget').hidden = !reference || busy || capturing;
  $('speech-replay').disabled = busy || capturing || !!recognizer;
  $('cancel').hidden = !busy || !!speechJob;
  $('cancel-output').hidden = !speechJob;
}
function draw() {
  const canvas = $('wave'),
    bounds = canvas.getBoundingClientRect(),
    scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(bounds.width * scale);
  canvas.height = Math.round(bounds.height * scale);
  const g = canvas.getContext('2d'),
    w = bounds.width,
    h = bounds.height;
  g.scale(scale, scale);
  g.strokeStyle = '#486963';
  g.beginPath();
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();
  if (!peakList.length) return;
  const n = Math.min(peakList.length, Math.floor(w / 4)),
    max = Math.max(0.02, ...peakList);
  g.strokeStyle = '#99e6c1';
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) * w) / n,
      len = Math.max(1, (h * 0.44 * peakList[Math.floor((i * peakList.length) / n)]) / max);
    g.moveTo(x, h / 2 - len);
    g.lineTo(x, h / 2 + len);
  }
  g.stroke();
}
function peaks(pcm) {
  const n = 180,
    bin = Math.max(1, Math.ceil(pcm.length / n));
  return Array.from({ length: n }, (_, i) => {
    let peak = 0;
    for (let j = i * bin; j < Math.min(pcm.length, (i + 1) * bin); j++)
      peak = Math.max(peak, Math.abs(pcm[j]));
    return peak;
  });
}
const exampleURL = new URL('data/reference.wav', import.meta.url).href;
$('ref-player').src = exampleURL;
let examplePeaks = [];
fetch(new URL('data/waveform.json', import.meta.url))
  .then((r) => r.json())
  .then((p) => {
    examplePeaks = p;
    if (!reference) {
      peakList = p;
      draw();
    }
  })
  .catch(() => {});
new ResizeObserver(draw).observe($('wave'));
$('listen-ref').onclick = async () => {
  try {
    const a = $('ref-player');
    if (a.paused) await a.play();
    else a.pause();
  } catch (e) {
    set('ref-note', 'Không phát được mẫu · ' + e.message);
  }
};
$('ref-player').onplay = () => set('listen-ref', 'Ⅱ   Tạm dừng');
$('ref-player').onpause = () => set('listen-ref', '▷   Nghe mẫu');

function refresh(reset = true) {
  if (!lex) return;
  const raw = $('source').value.normalize('NFC');
  if (mode === 'vi') {
    const encoded = encodeText(raw, lex, oracle);
    modelText = encoded.cvss;
    encodedUnknown = encoded.unknown;
    if (reset) variants = encoded.variants;
    if (encodedUnknown.length && !oracle && !oraclePending && !oracleFailed) loadOracle();
  } else {
    modelText = raw;
    encodedUnknown = [];
    if (reset) variants = [];
  }
  plan = inspectText(modelText, lex, variants);
  set('cvss', modelText);
  set('phonemes', plan.phrases.join('  ') || '—');
  const wire = ringEncode(modelText),
    sample = Array.from(wire.subarray(0, 10));
  set(
    'ring',
    wire.length
      ? sample.join(' · ') + (wire.length > 10 ? ' …' : '') + '  (' + wire.length + ' trạng thái)'
      : '—',
  );
  set('trits', sample.map((s) => '[' + trits(s).join(' ') + ']').join(' ') || '—');
  const issues = [];
  if (encodedUnknown.length)
    issues.push(
      (oracle ? 'Ngoài từ điển SEA' : 'Ngoài bảng chuyển đổi') +
        ' · ' +
        [...new Set(encodedUnknown)].join(', '),
    );
  if (plan.missing.length) issues.push('Thiếu âm vị · ' + plan.missing.join(', '));
  if (plan.unhandled.length) issues.push('Ký hiệu cần viết thành lời · ' + plan.unhandled.join(' '));
  set(
    'conversion-note',
    issues.length
      ? issues.join(' / ')
      : modelText.trim()
        ? plan.rows.length +
          ' âm tiết · ' +
          (mode === 'vi'
            ? 'Giữ cách đọc của bản Quốc ngữ.'
            : 'Dùng cách đọc chính tắc hoặc chọn bên dưới.')
        : '',
  );
  const box = $('ambiguities');
  box.replaceChildren();
  for (const row of plan.rows.filter((r) => r.choices.length > 1)) {
    const label = document.createElement('label');
    label.className = 'ambiguity';
    label.textContent = 'Cách đọc “' + row.code + '”';
    const select = document.createElement('select');
    select.setAttribute('aria-label', label.textContent);
    for (const [i, v] of row.choices.entries())
      select.add(
        new Option(v.word + (v.phone ? '' : ' · thiếu âm vị'), String(i), false, i === row.selected),
      );
    select.onchange = () => {
      variants[row.index] = Number(select.value);
      refresh(false);
    };
    label.append(select);
    box.append(label);
  }
  controls();
}
// The public, author-hosted copy is byte-identical to the supplied converter.
// Use it for arbitrary out-of-inventory spellings without redistributing its JS.
function loadOracle() {
  oraclePending = true;
  const s = document.createElement('script');
  s.crossOrigin = 'anonymous';
  s.integrity = 'sha256-gTfN8JSURPXnzsIVvvyTkddocBydr8X5Otzz0OWLpwg=';
  s.src =
    'https://cdn.jsdelivr.net/gh/xulytiengviet/kientrucvong@7ddaa72696f0a032593f3d796bfac44f85a53c4e/vendor/cvnss4_0_converter.v5.js';
  s.onload = () => {
    oracle = globalThis.CVNSSConverter;
    oraclePending = false;
    oracleFailed = !oracle;
    refresh(false);
  };
  s.onerror = () => {
    oracleFailed = true;
    oraclePending = false;
    refresh(false);
  };
  document.head.append(s);
}
function interruptDictation() {
  if (!recognizer) return;
  const old = recognizer;
  recognizer = null;
  old.abort();
  set('dictate', 'Ghi lời nói');
  set('asr-note', 'Đã dừng đọc chính tả.');
}
function switchMode(next) {
  if (mode === next || !lex) return;
  interruptDictation();
  const value = next === 'code' ? modelText : plan.decoded;
  mode = next;
  $('source').value = value;
  set('source-label', next === 'vi' ? 'Nội dung tiếng Việt' : 'Mã CVNSS4.0');
  $('mode-vi').setAttribute('aria-pressed', String(next === 'vi'));
  $('mode-code').setAttribute('aria-pressed', String(next === 'code'));
  // Preserve tagged readings when switching the unchanged buffer into CVNSS mode.
  refresh(next === 'vi');
}
$('mode-vi').onclick = () => switchMode('vi');
$('mode-code').onclick = () => switchMode('code');
$('source').oninput = () => {
  interruptDictation();
  refresh();
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(modelText);
    set('copy', 'Đã sao chép');
    setTimeout(() => set('copy', 'Sao chép'), 1400);
  } catch {
    set('conversion-note', 'Hãy chọn và sao chép nội dung trong ô CVNSS4.0.');
  }
};

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition)
  set(
    'asr-note',
    'Nhận dạng vi-VN dùng dịch vụ của trình duyệt. Một số thiết bị gửi âm thanh tới nhà cung cấp.',
  );
else
  set(
    'asr-note',
    'Trình duyệt này chưa hỗ trợ đọc chính tả. Có thể nhập văn bản hoặc dùng tính năng nhập giọng nói của bàn phím.',
  );
$('dictate').onclick = () => {
  if (recognizer) {
    recognizer.stop();
    return;
  }
  switchMode('vi');
  stopPlayback();
  const rec = new Recognition();
  rec.lang = 'vi-VN';
  rec.continuous = true;
  rec.interimResults = true;
  const baseline = $('source').value === $('source').defaultValue ? '' : $('source').value.trimEnd();
  recognizer = rec;
  let error = false;
  const final = new Map();
  rec.onresult = (e) => {
    if (recognizer !== rec) return;
    const interim = [];
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) final.set(i, e.results[i][0].transcript.trim());
      else interim.push(e.results[i][0].transcript);
    }
    $('source').value = [baseline, ...final.values()].filter(Boolean).join(' ').slice(0, 1500);
    refresh();
    set('asr-note', interim.length ? 'Đang nghe · ' + interim.join(' ') : 'Đã ghi nhận lời nói.');
  };
  rec.onerror = (e) => {
    if (recognizer !== rec) return;
    error = true;
    set('asr-note', 'Nhận dạng giọng nói · ' + e.error + '. Có thể nhập văn bản.');
  };
  rec.onend = () => {
    if (recognizer !== rec) return;
    recognizer = null;
    set('dictate', 'Ghi lời nói');
    if (!error) set('asr-note', 'Đã dừng đọc chính tả.');
    controls();
  };
  try {
    rec.start();
    set('dictate', 'Dừng nghe');
    set('asr-note', 'Đang nghe tiếng Việt…');
  } catch (e) {
    recognizer = null;
    set('asr-note', e.message);
  }
  controls();
};
function updateVoices(manual = false) {
  const select = $('voices');
  voiceList = listVoices(window.speechSynthesis?.getVoices() || [], presets, preferredVoice);
  select.replaceChildren();
  for (const { title, options } of voiceList.groups) {
    if (!options.length) continue;
    const g = document.createElement('optgroup');
    g.label = title;
    for (const row of options) {
      const option = new Option(row.label, row.value);
      option.disabled = !!row.disabled;
      if (row.voice) option.title = row.voice.name;
      g.append(option);
    }
    select.append(g);
  }
  if (!voiceList.available.size) select.add(new Option('Chưa có giọng dùng được trên trang', ''));
  select.value = voiceList.selected;
  const count = voiceList.viCount
    ? 'Trình duyệt cung cấp ' +
      voiceList.viCount +
      ' giọng tiếng Việt cho trang này, trong đó có ' +
      voiceList.googleCount +
      ' giọng Google.'
    : 'Trình duyệt chưa cung cấp giọng tiếng Việt cho trang này.';
  set('voice-count', (manual ? 'Đã cập nhật. ' : '') + count);
  explainVoice();
  controls();
}
function explainVoice() {
  set('system-play', presetSelected() ? 'Đọc bằng giọng VieNeu' : 'Đọc bằng giọng trình duyệt');
  set(
    'os-note',
    presetSelected()
      ? 'Giọng VieNeu dùng trọng số tải lần đầu và xuất được WAV.'
      : selectedVoice()?.voice
        ? 'Dùng bộ đọc của trình duyệt. Chọn Nghe thử để so sánh giọng.'
        : '',
  );
}
$('voices').onchange = () => {
  preferredVoice = $('voices').value;
  speech.stop();
  explainVoice();
  controls();
};
window.speechSynthesis?.addEventListener('voiceschanged', () => updateVoices());
window.addEventListener('focus', () => updateVoices());
$('refresh-voices').onclick = () => updateVoices(true);
updateVoices();
function browserText() {
  return mode === 'vi' && encodedUnknown.length ? $('source').value : plan?.decoded || '';
}
function speakSelected(text) {
  const row = selectedVoice();
  if (!row?.voice || !text.trim()) return;
  preferredVoice = row.value;
  stopPlayback();
  clearWav();
  showOutput('system', row.label, text);
  speech.read(text, row.voice);
}
$('preview-voice').onclick = () =>
  speakSelected('Xin chào. Bạn đang nghe thử giọng đọc của trình duyệt.');
$('system-play').onclick = () => {
  preferredVoice = $('voices').value;
  if (presetSelected()) {
    runSynthesis($('voices').value.slice(5));
    return;
  }
  refresh(false);
  speakSelected(browserText());
};
$('open-reader').onclick = () => {
  refresh(false);
  const text = browserText().trim();
  if (!text) return;
  const page = window.open('', '_blank');
  if (!page) {
    set('reader-status', 'Cho phép mở thẻ mới để xem bản đọc.');
    return;
  }
  try {
    // Set the new tab's own session data before navigating to the same-origin article.
    page.sessionStorage.setItem('bila.reader.vi', text);
    page.opener = null;
    page.location.replace(new URL('./reader.html?v=f1df4397b63925c8', import.meta.url).href);
    stopPlayback();
    set('reader-status', 'Đã mở văn bản tiếng Việt trong thẻ mới.');
  } catch {
    page.close();
    set('reader-status', 'Chưa mở được bản đọc. Hãy cho phép trang dùng bộ nhớ phiên.');
  }
};
function dropWorker() {
  worker?.terminate();
  worker = null;
  profile = false;
  busy = false;
  speechJob = null;
}
function clearWav() {
  if (!outputURL) return;
  outputPlayer.pause();
  outputPlayer.removeAttribute('src');
  outputPlayer.load();
  URL.revokeObjectURL(outputURL);
  outputURL = null;
  $('download').removeAttribute('href');
  $('result').hidden = true;
}
function clearReferenceOutput() {
  if (outputKind !== 'clone') return;
  clearWav();
  showOutput('idle', '', '');
  playbackStatus('Chọn giọng rồi nhấn Đọc để nghe.');
}
outputPlayer.onplaying = () => {
  if (outputURL && !outputPlayer.paused) playbackStatus('Đang phát qua loa.');
};
outputPlayer.onpause = () => {
  if (outputURL && outputPlayer.paused && !outputPlayer.ended) playbackStatus('Đã tạm dừng.');
};
outputPlayer.onended = () => {
  if (outputURL && outputPlayer.ended) playbackStatus('Đã phát xong. Nhấn Phát để nghe lại.');
};
outputPlayer.onerror = () => {
  if (outputURL && outputPlayer.error)
    playbackStatus('Trình duyệt gặp lỗi phát âm thanh. Bạn có thể tải WAV để nghe.');
};
function playWav(pcm, job) {
  outputURL = URL.createObjectURL(wavBlob(pcm, 24000));
  const url = outputURL;
  outputPlayer.src = url;
  outputPlayer.setAttribute('aria-label', 'Âm thanh của ' + job.voice);
  $('download').href = url;
  set('result-caption', 'WAV · 24 kHz · ' + format(pcm.length / 24000));
  $('result').hidden = false;
  playbackStatus('Âm thanh đã sẵn sàng. Nhấn Phát để nghe.');
  if (job.autoplay) {
    outputPlayer.play().catch((e) => {
      if (outputURL !== url || e.name === 'AbortError') return;
      playbackStatus(
        e.name === 'NotAllowedError'
          ? 'Trình duyệt yêu cầu nhấn Phát trên thanh âm thanh để nghe.'
          : 'Trình duyệt gặp lỗi phát âm thanh. Bạn có thể tải WAV để nghe.',
      );
    });
  }
}
function selectRef(obj, name) {
  if (obj.pcm.length < 3 * obj.rate)
    throw Error('Tệp chỉ dài ' + format(obj.pcm.length / obj.rate) + '. Cần ít nhất 3 giây.');
  dropWorker();
  clearReferenceOutput();
  reference = obj;
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = URL.createObjectURL(wavBlob(obj.pcm, obj.rate));
  $('ref-player').src = previewURL;
  peakList = peaks(obj.pcm);
  draw();
  set('wave-name', name);
  set('wave-time', format(obj.pcm.length / obj.rate));
  set('ref-title', name);
  set(
    'ref-note',
    (obj.originalSeconds > 30 ? 'Đã lấy 30 giây đầu. ' : '') +
      'Sẽ dùng ' +
      format(Math.min(obj.pcm.length / obj.rate, Number($('seconds').value))) +
      ' để tạo giọng.',
  );
  $('ref-dot').classList.add('ready');
  status('Mẫu sẵn sàng. Nhấn “Tạo giọng từ mẫu”.');
  controls();
}
async function chooseFile(getFile, name) {
  const revision = ++inputRevision;
  choosing = true;
  controls();
  try {
    const source = await decodeFile(await getFile());
    if (revision === inputRevision) selectRef(source, name);
  } catch (e) {
    set('ref-note', e.message || 'Định dạng âm thanh chưa được hỗ trợ.');
  } finally {
    if (revision === inputRevision) {
      choosing = false;
      controls();
    }
  }
}
$('file-button').onclick = () => $('file').click();
$('file').onchange = () => {
  const f = $('file').files[0];
  if (f) chooseFile(() => f, f.name);
  $('file').value = '';
};
$('demo-ref').onclick = () =>
  chooseFile(async () => (await response('data/reference.wav')).blob(), 'Mẫu gốc VieNeu');
$('seconds').onchange = () => {
  if (!reference) return;
  dropWorker();
  clearReferenceOutput();
  set(
    'ref-note',
    'Sẽ dùng ' +
      format(Math.min(reference.pcm.length / reference.rate, Number($('seconds').value))) +
      ' đầu.',
  );
  status('Thời lượng đã đổi. Tạo lại giọng mẫu.');
  controls();
};
$('record').onclick = async () => {
  if (recording) {
    recording.stop();
    return;
  }
  choosing = true;
  controls();
  stopPlayback();
  try {
    set('ref-note', 'Đang mở micro…');
    recording = await startCapture(
      Number($('seconds').value),
      (t) => set('ref-note', 'Đang ghi · ' + format(t)),
      (obj) => {
        recording = null;
        set('record', 'Ghi âm mẫu');
        try {
          selectRef(obj, 'Bản ghi micro');
        } catch (e) {
          set('ref-note', e.message);
        }
        controls();
      },
      (msg) => {
        recording = null;
        set('record', 'Ghi âm mẫu');
        set('ref-note', msg);
        controls();
      },
    );
    set('record', 'Dừng ghi');
    set('ref-note', 'Đang ghi · hãy nói ngay.');
  } catch (e) {
    set('ref-note', 'Không mở được micro · ' + e.message);
  } finally {
    choosing = false;
    controls();
  }
};
function getWorker() {
  if (worker) return worker;
  const current = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker = current;
  current.onmessage = ({ data }) => {
    if (current !== worker) return;
    if (data.kind === 'progress') {
      (speechJob ? playbackStatus : status)(data.message);
      return;
    }
    busy = false;
    if (data.kind === 'enrolled') {
      profile = true;
      set('ref-note', 'Đã tạo hồ sơ từ ' + format(usedSeconds) + ' đầu của mẫu.');
      status(
        'Đã tạo giọng trong ' +
          format((performance.now() - jobStart) / 1000) +
          '. Có thể tổng hợp câu mới.',
      );
    } else if (data.kind === 'audio' && speechJob) {
      playWav(data.pcm, speechJob);
      speechJob = null;
    } else if (data.kind === 'error') {
      (speechJob ? playbackStatus : status)(data.message);
      speechJob = null;
    }
    controls();
  };
  current.onerror = (e) => {
    if (current !== worker) return;
    (speechJob ? playbackStatus : status)(
      'Không khởi động được bộ tổng hợp · ' + (e.message || 'hãy tải lại trang.'),
    );
    dropWorker();
    controls();
  };
  return worker;
}
const local = new URLSearchParams(location.search).get('models') === 'local';
$('enroll').onclick = async () => {
  busy = true;
  controls();
  jobStart = performance.now();
  const task = ++inputRevision;
  try {
    const { pcm16, pcm24, seconds } = await prepareReference(reference, Number($('seconds').value));
    if (task !== inputRevision) return;
    usedSeconds = seconds;
    status('Đang khởi tạo bộ trích giọng…');
    getWorker().postMessage({ kind: 'enroll', local, pcm16, pcm24 }, [pcm16.buffer, pcm24.buffer]);
  } catch (e) {
    if (task === inputRevision) {
      busy = false;
      status(e.message);
      controls();
    }
  }
};
function runSynthesis(preset) {
  refresh(false);
  if ((preset ? $('system-play') : $('neural-play')).disabled) return;
  stopPlayback();
  clearWav();
  const voice = preset
    ? presets.find((v) => v.file === preset).name + ' · VieNeu'
    : 'Giọng mẫu · ' + $('ref-title').textContent;
  speechJob = { voice, autoplay: true };
  showOutput(preset ? 'preset' : 'clone', voice, modelText);
  const states = ringEncode(modelText);
  busy = true;
  playbackStatus('Đang chuẩn bị âm vị…');
  controls();
  try {
    getWorker().postMessage({ kind: 'speak', local, states, variants, preset }, [states.buffer]);
  } catch (e) {
    dropWorker();
    playbackStatus(e.message);
    controls();
  }
}
$('neural-play').onclick = () => runSynthesis(null);
$('cancel').onclick = $('cancel-output').onclick = () => {
  inputRevision++;
  if (speechJob) playbackStatus('Đã hủy tổng hợp.');
  dropWorker();
  status(
    reference ? 'Có thể tạo lại giọng từ bản ghi.' : 'Tạo giọng mẫu để nghe câu mới bằng giọng đó.',
  );
  controls();
};
$('forget').onclick = () => {
  inputRevision++;
  dropWorker();
  reference = null;
  clearReferenceOutput();
  $('ref-player').src = exampleURL;
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = null;
  set('wave-name', 'Mẫu gốc VieNeu');
  set('wave-time', '4,01 s');
  peakList = examplePeaks;
  draw();
  set('ref-title', 'Chưa chọn giọng mẫu');
  set('ref-note', 'Đã xóa mẫu khỏi phiên này.');
  $('ref-dot').classList.remove('ready');
  status('Tạo giọng mẫu để nghe câu mới bằng giọng đó.');
  controls();
};
window.addEventListener('pagehide', () => {
  recognizer?.abort();
  recording?.close();
  worker?.terminate();
  stopPlayback();
});
try {
  const [table, roster] = await Promise.all([
    response('data/cvss.tsv').then((r) => r.text()),
    response('data/voices.json').then((r) => r.json()),
  ]);
  lex = lexicon(table);
  presets = roster;
  updateVoices();
  refresh();
} catch (e) {
  status(e.message);
  set('conversion-note', 'Không tải được bảng CVNSS4.0. Hãy tải lại trang.');
}
