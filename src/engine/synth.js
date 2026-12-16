// The synth: chip voices in the spirit of old console sound chips, plus softer filtered ones.
//
//   waves: pulse at 12.5 %, 25 % and 50 % duty, a stepped 4-bit triangle, a stepped saw, plain sine, three
//   smooth harmonic waves (keys, organ, boom), and noise. A drum kit is built from the same parts.
//
// An instrument is plain data (so a song carries its own sounds and every one can be edited):
//
//   { name, wave, vol,
//     a, d, s, r,                 envelope: attack, decay (s), sustain level (0..1), release (s)
//     oct, detune,                octaves up/down, fine tune in cents
//     uni, spread,                unison voices (1..3), their detune spread in cents
//     drop,                       pitch falls this many semitones over the note (plucks, zaps, toms)
//     vibD, vibR, vibT,           vibrato depth (cents), rate (Hz), delay before it fades in (s)
//     fType, fFrom, fTo, fTime, fQ   filter: off | lowpass | highpass | bandpass, sweeping from one frequency
//                                    to another over fTime seconds, with resonance fQ
//     kit, tone }                 kit: a drum kit (tone 'chip' or '808'); notes pick the drum
//
// playNote() schedules one note on the Web Audio clock, so the sequencer can line notes up exactly in time.

// ---- waveforms ----
const waves = new Map();
// a PeriodicWave from one cycle of samples (a few dozen harmonics: bright and buzzy, like the real thing)
function waveFrom(ac, key, samples, harmonics = 48) {
  const k = key + ac.sampleRate;
  if (waves.has(k)) return waves.get(k);
  const N = samples.length;
  const re = new Float32Array(harmonics + 1),
    im = new Float32Array(harmonics + 1);
  for (let h = 1; h <= harmonics; h++) {
    let a = 0,
      b = 0;
    for (let n = 0; n < N; n++) {
      const ph = (2 * Math.PI * h * n) / N;
      a += samples[n] * Math.cos(ph);
      b += samples[n] * Math.sin(ph);
    }
    re[h] = (2 * a) / N;
    im[h] = (2 * b) / N;
  }
  const w = ac.createPeriodicWave(re, im);
  waves.set(k, w);
  return w;
}
const pulse = (duty) => Array.from({ length: 256 }, (_, i) => (i / 256 < duty ? 1 : -1));
// the 4-bit triangle: 32 steps up and down, which gives it its grainy sound
const TRI = Array.from({ length: 32 }, (_, i) => {
  const v = i < 16 ? i : 31 - i;
  return (v / 7.5 - 1) * 0.9;
});
const SAW = Array.from({ length: 64 }, (_, i) => (Math.floor(i / 4) / 7.5 - 1) * 0.8);
// smooth waves by the strength of each harmonic
const HARMONICS = {
  boom: [1, 0.3, 0.12],
  keys: [1, 0.32, 0.1, 0.07, 0.02],
  organ: [1, 0.7, 0.4, 0.25, 0, 0.12],
  bell: [1, 0, 0.45, 0, 0.3, 0, 0, 0.2, 0, 0.1],
};
export const WAVES = [
  { k: 'p12', name: 'Pulse 12.5%' },
  { k: 'p25', name: 'Pulse 25%' },
  { k: 'p50', name: 'Square' },
  { k: 'tri', name: 'Chip triangle' },
  { k: 'saw', name: 'Chip saw' },
  { k: 'sine', name: 'Sine' },
  { k: 'keys', name: 'Keys' },
  { k: 'organ', name: 'Organ' },
  { k: 'bell', name: 'Bell' },
  { k: 'boom', name: 'Boom' },
  { k: 'noise', name: 'Noise' },
];
export const WAVE_KEYS = WAVES.map((w) => w.k);
function oscWave(ac, w) {
  if (HARMONICS[w]) {
    const k = w + ac.sampleRate;
    if (!waves.has(k)) {
      const im = new Float32Array([0, ...HARMONICS[w]]);
      waves.set(k, ac.createPeriodicWave(new Float32Array(im.length), im));
    }
    return waves.get(k);
  }
  if (w === 'p12') return waveFrom(ac, w, pulse(0.125));
  if (w === 'p25') return waveFrom(ac, w, pulse(0.25));
  if (w === 'p50' || w === 'square') return waveFrom(ac, 'p50', pulse(0.5), 32);
  if (w === 'tri') return waveFrom(ac, w, TRI, 32);
  if (w === 'saw') return waveFrom(ac, w, SAW, 40);
  return null; // sine
}

// ---- noise ----
const noiseBufs = new Map();
function noise(ac, kind) {
  const k = kind + ac.sampleRate;
  if (noiseBufs.has(k)) return noiseBufs.get(k);
  const n = ac.sampleRate; // one second
  const b = ac.createBuffer(1, n, ac.sampleRate);
  const d = b.getChannelData(0);
  if (kind === 'white') {
    // a 15-bit shift register, held for a few samples: crunchier than Math.random noise
    let r = 1,
      v = 0;
    for (let i = 0; i < n; i++) {
      if (i % 3 === 0) {
        const bit = (r ^ (r >> 1)) & 1;
        r = (r >> 1) | (bit << 14);
        v = r & 1 ? 0.7 : -0.7;
      }
      d[i] = v;
    }
  } else {
    // hiss: plain random noise, with no pitch of its own
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.8;
  }
  noiseBufs.set(k, b);
  return b;
}

export const freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// One note at time t (AudioContext seconds) for dur seconds into node `out`, loudness vel (0..1).
// dur null holds the note until the returned release() is called (live playing).
export function playNote(ac, out, I, midi, t, dur, vel = 0.8) {
  if (!I) return { release() {} };
  if (I.kit) {
    drum(ac, out, midi, t, vel * (I.vol ?? 0.7), I.tone);
    return { release() {} };
  }
  const hold = dur == null;
  if (hold) dur = 3600;
  const a = Math.max(0.001, I.a ?? 0.005),
    d = Math.max(0.001, I.d ?? 0.1),
    s = Math.min(1, Math.max(0, I.s ?? 0.7)),
    r = Math.max(0.005, I.r ?? 0.08);
  const end = t + Math.max(dur, a + 0.01);
  const stopAt = end + r * 2 + 0.05;
  const g = ac.createGain();
  const v = (I.vol ?? 0.3) * vel;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v, t + a);
  g.gain.setTargetAtTime(v * s, t + a, d / 3 + 0.001);
  if (!hold) g.gain.setTargetAtTime(0, end, r / 3 + 0.001);

  // filter: a sweep from fFrom to fTo (a ramp, not setTargetAtTime: that never finishes, and a filter that keeps
  // moving costs far more to run)
  let into = g;
  if (I.fType && I.fType !== 'off') {
    const fl = ac.createBiquadFilter();
    fl.type = I.fType;
    fl.Q.value = I.fQ ?? 0.5;
    const f0 = Math.min(18000, Math.max(30, I.fFrom ?? 2000)),
      f1 = Math.min(18000, Math.max(30, I.fTo ?? f0));
    fl.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) fl.frequency.linearRampToValueAtTime(f1, t + Math.max(0.005, (I.fTime ?? 0.2) * 2));
    fl.connect(g);
    into = fl;
  }
  g.connect(out);

  const base = midi + 12 * (I.oct || 0);
  const f = freq(base);
  const srcs = [];
  if (I.wave === 'noise') {
    // pitched noise: the playback rate follows the note, so higher notes hiss brighter
    const n = ac.createBufferSource();
    n.buffer = noise(ac, 'white');
    n.loop = true;
    n.playbackRate.setValueAtTime(Math.min(8, Math.max(0.05, f / 440)), t);
    n.connect(into);
    srcs.push(n);
  } else {
    const uni = Math.min(3, Math.max(1, Math.round(I.uni || 1)));
    const spread = I.spread ?? 12;
    const w = oscWave(ac, I.wave);
    const vg = uni > 1 ? ac.createGain() : null;
    if (vg) {
      vg.gain.value = 1 / Math.sqrt(uni);
      vg.connect(into);
    }
    for (let i = 0; i < uni; i++) {
      const o = ac.createOscillator();
      if (w) o.setPeriodicWave(w);
      else o.type = 'sine';
      o.frequency.setValueAtTime(f, t);
      const det = (I.detune || 0) + (uni > 1 ? (i - (uni - 1) / 2) * spread : 0);
      if (det) o.detune.setValueAtTime(det, t);
      if (I.drop) o.frequency.exponentialRampToValueAtTime(f / Math.pow(2, I.drop / 12), t + Math.max(0.05, dur));
      o.connect(vg || into);
      srcs.push(o);
    }
  }
  let lfo = null;
  if (I.vibD > 0 && I.wave !== 'noise' && dur > (I.vibT || 0)) {
    // vibrato that fades in after a moment, as on a held lead note
    lfo = ac.createOscillator();
    lfo.frequency.value = I.vibR || 5;
    const lg = ac.createGain();
    const vt = I.vibT || 0;
    lg.gain.setValueAtTime(0, t);
    lg.gain.setValueAtTime(0, t + vt);
    lg.gain.linearRampToValueAtTime(I.vibD, t + vt + 0.15);
    lfo.connect(lg);
    for (const o of srcs) lg.connect(o.detune);
    lfo.start(t);
    if (!hold) lfo.stop(stopAt);
  }
  for (const o of srcs) {
    o.start(t);
    if (!hold) o.stop(stopAt);
  }
  srcs[0].onended = () => {
    g.disconnect();
    if (lfo) lfo.disconnect();
  };
  let done = !hold;
  return {
    release() {
      if (done) return;
      done = true;
      const now = Math.max(ac.currentTime, t + a);
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.setTargetAtTime(0, now, r / 3 + 0.001);
      for (const o of srcs) o.stop(now + r * 2 + 0.08);
      if (lfo) lfo.stop(now + r * 2 + 0.08);
    },
  };
}

// ---- drums ----
// which note plays which drum (General MIDI numbers, so a drum track reads like any other and exports to MIDI)
export const DRUMS = [
  { n: 36, name: 'Kick' },
  { n: 37, name: 'Rim' },
  { n: 38, name: 'Snare' },
  { n: 39, name: 'Clap' },
  { n: 42, name: 'Hat' },
  { n: 46, name: 'Open hat' },
  { n: 45, name: 'Tom low' },
  { n: 48, name: 'Tom high' },
  { n: 49, name: 'Crash' },
  { n: 51, name: 'Ride' },
  { n: 56, name: 'Cowbell' },
  { n: 70, name: 'Shaker' },
];
export const DRUM_NAME = Object.fromEntries(DRUMS.map((d) => [d.n, d.name]));
const DRUM_NOTES = new Set(DRUMS.map((d) => d.n));

function env(ac, out, t, v, decay) {
  const g = ac.createGain();
  g.gain.setValueAtTime(v, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + decay);
  g.connect(out);
  return g;
}
function noiseHit(ac, out, kind, t, v, decay, ftype, f, q = 1) {
  const s = ac.createBufferSource();
  s.buffer = noise(ac, kind);
  s.loop = true;
  const fl = ac.createBiquadFilter();
  fl.type = ftype;
  fl.frequency.value = f;
  fl.Q.value = q;
  const g = env(ac, out, t, v, decay);
  s.connect(fl);
  fl.connect(g);
  s.start(t, Math.random() * 0.5);
  s.stop(t + decay + 0.02);
  s.onended = () => g.disconnect();
}
function tone(ac, out, wave, t, f0, f1, v, decay) {
  const o = ac.createOscillator();
  const w = oscWave(ac, wave);
  if (w) o.setPeriodicWave(w);
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + decay);
  const g = env(ac, out, t, v, decay);
  o.connect(g);
  o.start(t);
  o.stop(t + decay + 0.02);
  o.onended = () => g.disconnect();
}
function drum(ac, out, n, t, v, kit = 'chip') {
  if (!DRUM_NOTES.has(n)) n = 36 + (((n % 12) + 12) % 12 > 6 ? 6 : 0); // any other note: kick or hat
  const deep = kit === '808';
  const body = deep ? 'sine' : 'tri';
  switch (n) {
    case 36: // kick: a tone dropping fast, with a click on top (the 808's is longer and rounder)
      if (deep) tone(ac, out, 'sine', t, 120, 38, v * 1.3, 0.6);
      else tone(ac, out, 'tri', t, 160, 42, v * 1.1, 0.22);
      noiseHit(ac, out, 'white', t, v * 0.25, 0.02, 'lowpass', 3000);
      break;
    case 37: // rim: a short knock
      tone(ac, out, body, t, 900, 700, v * 0.5, 0.03);
      noiseHit(ac, out, 'white', t, v * 0.3, 0.02, 'highpass', 2500);
      break;
    case 38: // snare: noise and a short tone
      noiseHit(ac, out, deep ? 'hiss' : 'white', t, v * 0.55, deep ? 0.22 : 0.16, 'bandpass', 2400);
      tone(ac, out, body, t, 240, 150, v * 0.5, 0.08);
      break;
    case 39: // clap: three quick bursts
      for (let i = 0; i < 3; i++) noiseHit(ac, out, 'white', t + i * 0.012, v * 0.4, 0.09, 'bandpass', 1600);
      break;
    case 42:
      noiseHit(ac, out, 'hiss', t, v * 0.3, 0.04, 'bandpass', 5000);
      break;
    case 46:
      noiseHit(ac, out, 'hiss', t, v * 0.26, 0.18, 'bandpass', 4500);
      break;
    case 45:
      tone(ac, out, body, t, 180, 70, v * 0.8, deep ? 0.35 : 0.2);
      break;
    case 48:
      tone(ac, out, body, t, 280, 120, v * 0.7, deep ? 0.28 : 0.16);
      break;
    case 49:
      noiseHit(ac, out, 'hiss', t, v * 0.4, 0.9, 'bandpass', 3800);
      break;
    case 51: // ride: a ping and a long shimmer
      tone(ac, out, 'bell', t, 1180, 1150, v * 0.12, 0.5);
      noiseHit(ac, out, 'hiss', t, v * 0.16, 0.6, 'highpass', 6000);
      break;
    case 56: // cowbell: two square tones a fifth-ish apart
      tone(ac, out, 'p50', t, 560, 555, v * 0.18, 0.18);
      tone(ac, out, 'p50', t, 845, 840, v * 0.14, 0.18);
      break;
    case 70: // shaker
      noiseHit(ac, out, 'hiss', t, v * 0.22, 0.06, 'highpass', 7000);
      break;
  }
}
