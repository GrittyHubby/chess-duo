// Synthesized sound effects (no audio files) + haptics.
let ctx: AudioContext | null = null;
let enabled = true;
let hapticsOn = true;

export function setSound(on: boolean) {
  enabled = on;
}
export function setHaptics(on: boolean) {
  hapticsOn = on;
}

/** iOS only allows audio after a user gesture: call from the first pointerdown. */
export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    // A silent tick fully unlocks older iOS versions.
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(ctx.destination);
    s.start(0);
  } catch {
    /* no audio */
  }
}

function out(): AudioContext | null {
  if (!enabled || !ctx) return null;
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function noiseBuffer(c: AudioContext, dur: number) {
  const len = Math.floor(c.sampleRate * dur);
  const b = c.createBuffer(1, len, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  return b;
}

/** A short woody knock: filtered noise + a low sine body. */
function knock(c: AudioContext, t: number, pitch = 1, gain = 0.6) {
  const n = c.createBufferSource();
  n.buffer = noiseBuffer(c, 0.07);
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800 * pitch;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
  n.connect(bp).connect(g).connect(c.destination);
  n.start(t);
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(220 * pitch, t);
  o.frequency.exponentialRampToValueAtTime(90 * pitch, t + 0.09);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.9, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  o.connect(og).connect(c.destination);
  o.start(t);
  o.stop(t + 0.13);
}

function tone(c: AudioContext, t: number, freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.18) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export type Sfx = 'move' | 'capture' | 'check' | 'castle' | 'promote' | 'win' | 'lose' | 'draw' | 'notify' | 'illegal' | 'start' | 'emote';

export function play(s: Sfx) {
  const c = out();
  if (!c) return;
  const t = c.currentTime + 0.005;
  switch (s) {
    case 'move':
      knock(c, t, 1);
      break;
    case 'capture':
      knock(c, t, 1.25, 0.75);
      knock(c, t + 0.045, 0.8, 0.5);
      break;
    case 'castle':
      knock(c, t, 1);
      knock(c, t + 0.09, 1.1, 0.5);
      break;
    case 'check':
      knock(c, t, 1.1);
      tone(c, t + 0.03, 880, 0.18, 'triangle', 0.14);
      tone(c, t + 0.1, 1175, 0.22, 'triangle', 0.12);
      break;
    case 'promote':
      knock(c, t, 1);
      [784, 988, 1319].forEach((f, i) => tone(c, t + 0.05 + i * 0.06, f, 0.2, 'triangle', 0.1));
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(c, t + i * 0.11, f, 0.35, 'triangle', 0.16));
      break;
    case 'lose':
      [392, 330, 262].forEach((f, i) => tone(c, t + i * 0.16, f, 0.4, 'sine', 0.16));
      break;
    case 'draw':
      [523, 523, 659].forEach((f, i) => tone(c, t + i * 0.12, f, 0.25, 'sine', 0.13));
      break;
    case 'notify':
      tone(c, t, 1047, 0.15, 'sine', 0.12);
      tone(c, t + 0.09, 1568, 0.22, 'sine', 0.1);
      break;
    case 'emote':
      tone(c, t, 1319, 0.12, 'sine', 0.09);
      break;
    case 'illegal':
      tone(c, t, 140, 0.12, 'square', 0.05);
      break;
    case 'start':
      [392, 523, 659].forEach((f, i) => tone(c, t + i * 0.07, f, 0.22, 'triangle', 0.12));
      break;
  }
}

const PATTERNS: Record<string, number | number[]> = {
  tap: 8,
  move: 14,
  capture: [10, 30, 22],
  check: [25, 40, 25],
  end: [40, 60, 90],
  notify: [20, 50, 20],
  illegal: 30,
};

/** Android vibrates; iOS Safari has no Vibration API, so this quietly does nothing there. */
export function buzz(kind: keyof typeof PATTERNS) {
  if (!hapticsOn) return;
  try {
    navigator.vibrate?.(PATTERNS[kind]);
  } catch {
    /* unsupported */
  }
}
