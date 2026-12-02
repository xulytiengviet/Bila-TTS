import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listVoices } from '../web/voice-list.js';

const presets = [{ name: 'Minh Quân', file: '9.bin', default: true }];
const native = (name, lang = 'vi-VN', extra = {}) => ({
  name,
  lang,
  voiceURI: name,
  localService: true,
  default: false,
  ...extra,
});

test('lists all five documented voices without enabling any missing voice', () => {
  const list = listVoices([], presets);
  const google = list.groups[0].options;
  assert.equal(list.googleCount, 0);
  assert.equal(google.length, 5);
  assert.deepEqual(
    google.map((row) => row.label.split(' · ')[1]),
    ['Nữ 1', 'Nữ 2', 'Nam 1', 'Nữ 3', 'Nam 2'],
  );
  assert.ok(google.every((row) => row.disabled && !list.available.has(row.value)));
  assert.equal(list.selected, 'nano:9.bin');
  assert.equal(listVoices([], []).selected, '');
});

test('maps numbered Google, ChromeOS and Android voices to their exact native objects', () => {
  const voices = [
    native('Google Tiếng Việt 1 (Natural)'.normalize('NFD')),
    native('Chrome OS Tiếng Việt 2', 'vi'),
    native('Android Speech Recognition and Synthesis from Google vi-vn-x-vie-network', 'VI_vn', {
      localService: false,
    }),
    native('Tiếng Việt', 'vi-VN', { voiceURI: 'vi-vn-x-vif-local' }),
    native('Google tiếng Việt 5 (Tự nhiên)'),
  ];
  const list = listVoices(voices, presets);
  assert.equal(list.googleCount, 5);
  for (const [i, row] of list.groups[0].options.entries()) {
    assert.equal(list.available.get(row.value).voice, voices[i]);
    assert.equal(!!row.disabled, false);
    assert.match(row.label, new RegExp('Google Tiếng Việt ' + (i + 1)));
  }
});

test('keeps Vietnamese system voices and additional Google voices discoverable', () => {
  const google = native('Google Tiếng Việt');
  const an = native('Microsoft An');
  const english = native('Google US English', 'en-US', { default: true });
  const invalid = native('Google Tiếng Việt 2 (Natural)', 'vii');
  const list = listVoices([english, invalid, an, google], presets);
  assert.equal(list.viCount, 2);
  assert.equal(list.googleCount, 1);
  assert.equal(list.available.get(list.selected).voice, google);
  assert.equal(list.groups[1].options[0].voice, an);
  assert.equal(list.groups[3].options.length, 2);
  const systemOnly = listVoices([an, english], presets);
  assert.equal(systemOnly.available.get(systemOnly.selected).voice, an);
  assert.equal(listVoices([english], presets).selected, 'nano:9.bin');
});

test('late voices take automatic priority while explicit selections survive refresh and reordered objects', () => {
  const voice = native('Google Tiếng Việt 3 (Natural)');
  assert.equal(listVoices([], presets).selected, 'nano:9.bin');
  assert.notEqual(listVoices([voice], presets).selected, 'nano:9.bin');
  assert.equal(listVoices([voice], presets, 'nano:9.bin').selected, 'nano:9.bin');
  const an = native('Microsoft An', 'vi-VN', { voiceURI: '' });
  const other = native('Giọng khác', 'vi-VN', { voiceURI: '' });
  const before = listVoices([an, other], presets);
  const key = before.groups[1].options.find((row) => row.voice === other).value;
  const refreshed = { ...other };
  const after = listVoices([refreshed, an, voice], presets, key);
  assert.equal(after.available.get(after.selected).voice, refreshed);
  assert.equal(listVoices([], presets, key).selected, 'nano:9.bin');
});

test('keeps local and network services selectable and drops exact duplicate records', () => {
  const local = native('Google Tiếng Việt 2 (Natural)');
  const remote = { ...local, localService: false };
  const list = listVoices([remote, local, { ...local }], presets);
  const enabled = list.groups[0].options.filter((row) => row.voice);
  assert.equal(enabled.length, 2);
  assert.match(enabled[0].label, /trên thiết bị/);
  assert.match(enabled[1].label, /trực tuyến/);
  assert.notEqual(enabled[0].value, enabled[1].value);
});
