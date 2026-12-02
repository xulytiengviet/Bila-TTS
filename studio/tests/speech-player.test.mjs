import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createSpeechPlayer } from '../web/speech-player.js';

const voice = { name: 'Giọng Việt', lang: 'vi-VN' };

test('published playback loads the matching entry module, interface styles and speech controller', async () => {
  const dist = new URL('../dist/', import.meta.url);
  const html = await readFile(new URL('index.html', dist), 'utf8');
  const app = await readFile(new URL('app.js', dist), 'utf8');
  for (const [file, parent] of [
    ['app.js', html],
    ['studio.css', html],
    ['speech-player.js', app],
    ['voice-list.js', app],
    ['reader.html', app],
  ]) {
    const bytes = await readFile(new URL(file, dist));
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    assert.ok(parent.includes('./' + file + '?v=' + hash), file + ' has a stale cache key');
  }
});

function device() {
  let current;
  const states = [];
  const synth = {
    paused: false,
    speak(utterance) {
      current = utterance;
    },
    cancel() {
      current?.onerror({ error: 'canceled' });
      current = null;
    },
    pause() {
      this.paused = true;
      current.onpause();
    },
    resume() {
      this.paused = false;
      current?.onresume();
    },
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const player = createSpeechPlayer(synth, Utterance, (state) => states.push(state));
  return { player, synth, current: () => current, last: () => states.at(-1) };
}

test('native output follows speech events and replays the same text and voice', () => {
  const { player, current, last } = device();
  const text = 'Xin chào Việt Nam.';
  player.read(text, voice);
  const first = current();
  assert.equal(last().phase, 'loading');
  first.onstart();
  assert.equal(last().phase, 'playing');
  assert.equal(last().position, null);
  first.onboundary({ charIndex: 4 });
  assert.equal(last().position, 4);
  player.togglePause();
  assert.equal(last().phase, 'paused');
  player.togglePause();
  assert.equal(last().phase, 'playing');
  first.onend();
  assert.equal(last().phase, 'ended');
  assert.equal(last().position, text.length);
  player.replay();
  assert.notEqual(current(), first);
  assert.equal(current().text, text);
  assert.equal(current().voice, voice);
  assert.equal(current().lang, voice.lang);
  assert.equal(last().position, null);
});

test('stopping a paused voice permits replay and ignores late callbacks from the old utterance', () => {
  const { player, current, last, synth } = device();
  player.read('Một.', voice);
  const first = current();
  first.onstart();
  player.togglePause();
  player.stop();
  first.onend();
  assert.equal(last().phase, 'stopped');
  player.replay();
  assert.equal(synth.paused, false);
  const second = current();
  player.read('Hai.', { name: 'Giọng khác', lang: 'vi' });
  second.onerror({ error: 'interrupted' });
  first.onboundary({ charIndex: 1 });
  assert.equal(last().phase, 'loading');
  assert.equal(last().position, null);
  assert.equal(current().text, 'Hai.');
});

test('handles missing boundary events, out-of-order positions and native errors', () => {
  const { player, current, last } = device();
  player.read('Chào.', voice);
  const u = current();
  u.onstart();
  u.onboundary({ charIndex: NaN });
  assert.equal(last().position, null);
  u.onboundary({ charIndex: 100 });
  u.onboundary({ charIndex: 2 });
  assert.equal(last().position, u.text.length);
  u.onerror({ error: 'audio-busy' });
  u.onend();
  assert.equal(last().phase, 'error');
  assert.equal(last().error, 'audio-busy');
  player.replay();
  current().onstart();
  current().onend();
  assert.equal(last().phase, 'ended');
});

test('pause and resume also reflect devices that update the queue without utterance events', () => {
  const { player, current, last, synth } = device();
  synth.pause = () => {
    synth.paused = true;
  };
  synth.resume = () => {
    synth.paused = false;
  };
  player.read('Xin chào.', voice);
  current().onstart();
  player.togglePause();
  assert.equal(last().phase, 'paused');
  player.togglePause();
  assert.equal(last().phase, 'playing');
});
