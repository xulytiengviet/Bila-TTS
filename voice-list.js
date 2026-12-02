// Google voice numbers, labels and Android identifiers are documented by Readium.
// Native playback always uses the object returned by this device's getVoices().
const googleVietnamese = [
  { number: 1, label: 'Nữ 1', android: 'vic' },
  { number: 2, label: 'Nữ 2', android: 'vid' },
  { number: 3, label: 'Nam 1', android: 'vie' },
  { number: 4, label: 'Nữ 3', android: 'vif' },
  { number: 5, label: 'Nam 2', android: 'gft' },
];
const fold = (value) => (value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const locale = (voice) => (voice.lang || '').trim().replaceAll('_', '-').toLowerCase();
const isVietnamese = (voice) => /^vi(?:-|$)/.test(locale(voice));
const googleName = (entry) => 'Google Tiếng Việt ' + entry.number + ' (Natural)';
const nativeKey = (v) => 'os:' + JSON.stringify([v.voiceURI || '', v.name, locale(v), v.localService]);

function googleEntry(voice) {
  const name = fold(voice.name);
  const uri = fold(voice.voiceURI);
  const numbered =
    /^(?:google|chrome\s?os) (?:tieng viet|vietnamese) (\d+)(?: \((?:natural|tu nhien)\))?$/;
  const number = (name.match(numbered) || uri.match(numbered))?.[1];
  const android = /(?:^|[\s:/])vi-vn-x-([a-z]+)-(?:local|network)$/;
  const id = (uri.match(android) || name.match(android))?.[1];
  return googleVietnamese.find((entry) => String(entry.number) === number || entry.android === id);
}

function preferredOrder(a, b) {
  return (
    Number(!!b.voice.default) - Number(!!a.voice.default) ||
    Number(!!b.voice.localService) - Number(!!a.voice.localService) ||
    a.label.localeCompare(b.label, 'vi', { numeric: true }) ||
    a.value.localeCompare(b.value)
  );
}

export function listVoices(nativeVoices, presets, preferred = '') {
  const unique = new Map();
  for (const voice of nativeVoices) {
    const key = nativeKey(voice);
    if (!unique.has(key) || voice.default) unique.set(key, voice);
  }
  const google = [],
    vietnamese = [],
    other = [];
  for (const [value, voice] of unique) {
    const vi = isVietnamese(voice);
    const entry = vi && googleEntry(voice);
    const label = entry ? googleName(entry) + ' · ' + entry.label : voice.name + ' · ' + voice.lang;
    const row = { value, label, voice, entry };
    if (entry || (vi && /\bgoogle\b/.test(fold(voice.name)))) google.push(row);
    else (vi ? vietnamese : other).push(row);
  }
  google.sort(preferredOrder);
  vietnamese.sort(preferredOrder);
  other.sort(preferredOrder);

  const googleOptions = [];
  for (const entry of googleVietnamese) {
    const matches = google.filter((row) => row.entry === entry);
    if (!matches.length) {
      googleOptions.push({
        value: 'catalog:' + entry.number,
        disabled: true,
        label: googleName(entry) + ' · ' + entry.label + ' · chưa có trên trang',
      });
      continue;
    }
    for (const row of matches) {
      if (matches.length > 1) row.label += row.voice.localService ? ' · trên thiết bị' : ' · trực tuyến';
      googleOptions.push(row);
    }
  }
  googleOptions.push(...google.filter((row) => !row.entry));
  const nano = presets.map((preset) => ({
    value: 'nano:' + preset.file,
    label: preset.name + ' · VieNeu',
    preset,
  }));
  const groups = [
    { title: 'Google · Tiếng Việt', options: googleOptions },
    { title: 'Tiếng Việt · giọng khác của trình duyệt', options: vietnamese },
    { title: 'VieNeu Nano · giọng có sẵn', options: nano },
    { title: 'Ngôn ngữ khác · trình duyệt', options: other },
  ];
  const available = new Map(
    groups.flatMap((group) =>
      group.options.filter((row) => !row.disabled).map((row) => [row.value, row]),
    ),
  );
  const first =
    google[0] || vietnamese[0] || nano.find((row) => row.preset.default) || nano[0] || other[0];
  return {
    groups,
    available,
    selected: available.has(preferred) ? preferred : first?.value || '',
    googleCount: google.length,
    viCount: google.length + vietnamese.length,
  };
}
