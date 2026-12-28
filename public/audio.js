// Zero-asset procedural WebAudio synthesizer with mute toggle.

let ctx = null;
let muted = false;

function ensureContext() {
  if (muted) return null;
  if (!ctx && typeof AudioContext !== 'undefined') {
    ctx = new AudioContext();
  }
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function tone(freq, duration = 0.12, type = 'sine', gainPeak = 0.08, endFreq = null) {
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function isMuted() {
  return muted;
}

export function toggleMute() {
  muted = !muted;
  return muted;
}

export const sfx = {
  click() { tone(520, 0.05, 'triangle', 0.05, 380); },
  step() { tone(110, 0.04, 'triangle', 0.025, 65); },
  clue() {
    tone(587, 0.11, 'sine', 0.07);
    setTimeout(() => tone(880, 0.18, 'sine', 0.07), 90);
  },
  error() {
    tone(190, 0.16, 'sawtooth', 0.06, 130);
  },
  unlock() {
    tone(440, 0.1, 'triangle', 0.08);
    setTimeout(() => tone(660, 0.14, 'triangle', 0.08), 80);
    setTimeout(() => tone(880, 0.22, 'sine', 0.09), 170);
  },
  door() {
    tone(95, 0.45, 'sawtooth', 0.05, 58);
  },
  ping() {
    tone(1040, 0.09, 'sine', 0.06, 1320);
  },
  lever() {
    tone(260, 0.1, 'square', 0.06, 520);
  },
  escape() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      setTimeout(() => tone(f, 0.55, 'sine', 0.07), i * 110);
    });
  }
};
