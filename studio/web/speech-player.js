// Web Speech plays directly on the device. Keep the utterance alive until its
// final event, and keep the original text and voice for the replay button.
export function createSpeechPlayer(synth, Utterance, onChange) {
  let clip, active, phase, position;
  function publish(next, error = '') {
    phase = next;
    onChange({ phase, position, length: clip.text.length, error });
  }
  function cancelActive() {
    if (!active) return;
    active = null;
    synth.cancel();
  }
  function replay() {
    if (!clip) return;
    cancelActive();
    position = null;
    const utterance = new Utterance(clip.text);
    utterance.voice = clip.voice;
    utterance.lang = clip.voice.lang.replaceAll('_', '-');
    active = utterance;
    const current = (callback) => (event) => {
      if (active === utterance) callback(event);
    };
    utterance.onstart = current(() => publish('playing'));
    utterance.onboundary = current(({ charIndex }) => {
      if (!Number.isInteger(charIndex) || charIndex < 0) return;
      position = Math.min(clip.text.length, Math.max(position ?? 0, charIndex));
      publish(phase);
    });
    utterance.onpause = current(() => publish('paused'));
    utterance.onresume = current(() => publish('playing'));
    utterance.onend = current(() => {
      active = null;
      position = clip.text.length;
      publish('ended');
    });
    const fail = current(({ error }) => {
      active = null;
      publish('error', error);
    });
    utterance.onerror = fail;
    publish('loading');
    try {
      // Some devices keep the queue paused after cancelling a paused utterance.
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    } catch (error) {
      fail({ error: error.message });
    }
  }
  return {
    read(text, voice) {
      if (!synth || !Utterance || !voice || !text.trim()) return;
      clip = { text, voice };
      replay();
    },
    replay,
    togglePause() {
      if (!active) return;
      const utterance = active;
      if (phase === 'playing') {
        synth.pause();
        if (active === utterance && phase === 'playing' && synth.paused) publish('paused');
      } else if (phase === 'paused') {
        synth.resume();
        if (active === utterance && phase === 'paused' && !synth.paused) publish('playing');
      }
    },
    stop() {
      if (!active) return;
      cancelActive();
      publish('stopped');
    },
  };
}
