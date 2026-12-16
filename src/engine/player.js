// Plays a song on the Web Audio clock.
//
//   track: instrument notes → gain (volume, mute/solo) → panner → meter ─┬─────────────────→ master
//                                                                         ├→ delay send ─→ delay bus ─┤
//                                                                         └→ reverb send → reverb bus ┘
//   master: → compressor → volume → meter → speakers
//
// A look-ahead scheduler (setInterval, 25 ms) puts notes on the audio clock a little ahead of time, so timing
// stays exact however busy the page is. The same mixer is built in an OfflineAudioContext to render WAV.
import { playNote } from './synth.js';
import { SB, stepDur } from './song.js';

// the delay and reverb buses
function makeFx(ac, out, song) {
  const M = song.master;
  const delayIn = ac.createGain();
  const delay = ac.createDelay(4);
  const dark = ac.createBiquadFilter();
  dark.type = 'lowpass';
  dark.Q.value = 0.5;
  const fb = ac.createGain();
  delayIn.connect(delay);
  delay.connect(dark);
  dark.connect(fb);
  fb.connect(delay);
  dark.connect(out);

  const reverbIn = ac.createGain();
  const verb = ac.createConvolver();
  const wet = ac.createGain();
  wet.gain.value = 0.9;
  reverbIn.connect(verb);
  verb.connect(wet);
  wet.connect(out);
  let irKey = '';
  const fx = {
    delayIn,
    reverbIn,
    update(song) {
      const M = song.master;
      delay.delayTime.setTargetAtTime(Math.min(4, M.delay.time * stepDur(song)), ac.currentTime, 0.02);
      fb.gain.setTargetAtTime(M.delay.fb, ac.currentTime, 0.02);
      dark.frequency.setTargetAtTime(M.delay.tone, ac.currentTime, 0.02);
      const k = M.reverb.size.toFixed(2) + '/' + M.reverb.tone.toFixed(2);
      if (k !== irKey) {
        irKey = k;
        verb.buffer = impulse(ac, M.reverb.size, M.reverb.tone);
      }
    },
  };
  fx.update(song);
  void M;
  return fx;
}
// reverb: a few seconds of fading noise, different in each ear; tone smooths it (low = darker)
function impulse(ac, size, tone) {
  const n = Math.max(1, Math.floor(ac.sampleRate * size));
  const ir = ac.createBuffer(2, n, ac.sampleRate);
  // the same "random" tail every time for the same settings, so a render matches what you heard
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1;
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += tone * (rnd() - lp);
      d[i] = lp * Math.exp((-5 * i) / n) * Math.min(1, i / (ac.sampleRate * 0.02)) * (1.2 / Math.sqrt(tone));
    }
  }
  return ir;
}

// The whole mixer for a song, in any audio context (live or offline)
export function buildMixer(ac, song, dest = ac.destination) {
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 12;
  comp.ratio.value = 3;
  comp.attack.value = 0.005;
  comp.release.value = 0.2;
  const masterVol = ac.createGain();
  const meter = ac.createAnalyser();
  meter.fftSize = 512;
  const masterIn = ac.createGain();
  masterIn.connect(comp);
  comp.connect(masterVol);
  masterVol.connect(meter);
  meter.connect(dest);
  const fx = makeFx(ac, masterIn, song);
  const mx = { ac, masterIn, masterVol, meter, fx, strips: [] };
  mx.strip = (i) => {
    while (mx.strips.length <= i) {
      const input = ac.createGain();
      const vol = ac.createGain();
      const pan = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
      const m = ac.createAnalyser();
      m.fftSize = 256;
      const sd = ac.createGain(),
        sr = ac.createGain();
      input.connect(vol);
      vol.connect(pan);
      pan.connect(m);
      m.connect(masterIn);
      m.connect(sd);
      m.connect(sr);
      sd.connect(fx.delayIn);
      sr.connect(fx.reverbIn);
      mx.strips.push({ input, vol, pan, meter: m, sd, sr });
    }
    return mx.strips[i];
  };
  mx.update = (song, ramp = 0.02) => {
    const now = ac.currentTime;
    const solo = song.tracks.some((t) => t.solo);
    song.tracks.forEach((t, i) => {
      const s = mx.strip(i);
      const on = solo ? t.solo : !t.mute;
      s.vol.gain.setTargetAtTime(on ? t.vol : 0, now, ramp);
      if (s.pan.pan) s.pan.pan.setTargetAtTime(t.pan, now, ramp);
      s.sd.gain.setTargetAtTime(t.send.delay, now, ramp);
      s.sr.gain.setTargetAtTime(t.send.reverb, now, ramp);
    });
    // strips beyond the song's tracks (a track was deleted): silent
    for (let i = song.tracks.length; i < mx.strips.length; i++) mx.strips[i].vol.gain.setTargetAtTime(0, now, ramp);
    masterVol.gain.setTargetAtTime(song.master.vol, now, ramp);
    fx.update(song);
  };
  mx.update(song, 0.001);
  return mx;
}

// note events by step: ev[step] = [[track, midi, len, vel], ...]
export function compile(song) {
  const total = song.bars * SB;
  const ev = Array.from({ length: total }, () => []);
  song.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      const p = song.pats[c.p];
      if (!p) continue;
      for (let o = 0; o < c.len; o += p.len)
        for (const [st, midi, len, vel] of p.notes) {
          const rel = o + st;
          if (rel >= c.len) continue;
          const at = c.at + rel;
          // a note never runs past the end of its clip
          if (at < total) ev[at].push([ti, midi, Math.min(len, c.len - rel), vel]);
        }
    }
  });
  return ev;
}
// when step `s` sounds, relative to the song's start (swing pushes every second sixteenth late)
export const stepTime = (song, s) => (s + (s % 2 ? song.swing : 0)) * stepDur(song);
const audible = (song, ti) => {
  const t = song.tracks[ti],
    solo = song.tracks.some((x) => x.solo);
  return (solo ? t.solo : !t.mute) && t.vol > 0.001;
};

// Render a song (or a range of bars) to an AudioBuffer
export async function renderSong(song, { sr = 44100, from = 0, to = song.bars, tail = 2 } = {}) {
  const sd = stepDur(song);
  const len = Math.ceil(sr * ((to - from) * SB * sd + tail));
  const ac = new OfflineAudioContext(2, len, sr);
  const mx = buildMixer(ac, song);
  const ev = compile(song);
  for (let s = from * SB; s < to * SB; s++)
    for (const [ti, midi, l, vel] of ev[s]) {
      if (!audible(song, ti)) continue;
      const t = 0.02 + stepTime(song, s) - from * SB * sd;
      playNote(ac, mx.strip(ti).input, song.tracks[ti].inst, midi, t, l * sd * 0.92, vel);
    }
  return ac.startRendering();
}

export class Player {
  constructor(ac) {
    this.ac = ac;
    this.song = null;
    this.mx = null;
    this.playing = false;
    this.metronome = false;
    this.onStep = null; // (step, when) for each step scheduled: recording and the UI use it
    this.timer = null;
  }
  get total() {
    return this.song.bars * SB;
  }
  get sd() {
    return stepDur(this.song);
  }
  load(song) {
    this.song = song;
    if (!this.mx) this.mx = buildMixer(this.ac, song);
    this.mx.update(song);
    this.ev = compile(song);
  }
  // the song changed (notes, clips, mixer): keep playing from the same place
  refresh(song = this.song) {
    const pos = this.playing ? this.position() : 0;
    const bpm = this.song && this.song.bpm;
    this.song = song;
    this.ev = compile(song);
    this.mx.update(song);
    if (this.playing && bpm !== song.bpm) this.seek(pos);
  }
  mixOnly(song = this.song) {
    this.song = song;
    this.mx.update(song);
  }
  // where playback wraps: the loop region when it's on, otherwise the whole song
  range() {
    const L = this.song.loop;
    return L.on ? [L.start * SB, L.end * SB] : [0, this.total];
  }
  start(step = 0) {
    this.stop();
    if (this.ac.state === 'suspended') this.ac.resume();
    const [a, b] = this.range();
    if (step < a || step >= b) step = a;
    this.playing = true;
    this.t0 = this.ac.currentTime + 0.06 - step * this.sd; // audio time of step 0 (unwrapped)
    this.next = step;
    this.tick();
    this.timer = setInterval(() => this.tick(), 25);
  }
  seek(step) {
    if (!this.playing) return;
    this.t0 = this.ac.currentTime + 0.03 - step * this.sd;
    this.next = Math.ceil(step);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.playing = false;
  }
  // the step being heard now (fractional, inside the song)
  position() {
    if (!this.playing) return 0;
    return (this.ac.currentTime - this.t0) / this.sd;
  }
  tick() {
    const ac = this.ac,
      sd = this.sd,
      ahead = ac.currentTime + 0.12;
    // a hidden tab runs timers late: skip what we missed rather than play it all at once
    if (this.t0 + this.next * sd < ac.currentTime - 0.1) this.next = Math.ceil((ac.currentTime - this.t0) / sd);
    for (;;) {
      const [a, b] = this.range();
      // wrap: the scheduler's step counter jumps back to the start of the range, and the clock keeps going
      if (this.next >= b || this.next < a) {
        const at = this.t0 + this.next * sd;
        this.next = a;
        this.t0 = at - a * sd;
      }
      const t = this.t0 + this.next * sd;
      if (t >= ahead) break;
      const s = this.next;
      const when = t + (s % 2 ? this.song.swing * sd : 0);
      for (const [ti, midi, len, vel] of this.ev[s] || []) {
        if (!audible(this.song, ti)) continue;
        playNote(ac, this.mx.strip(ti).input, this.song.tracks[ti].inst, midi, when, len * sd * 0.92, vel);
      }
      if (this.metronome && s % 4 === 0) this.click(when, s % SB === 0);
      this.onStep && this.onStep(s, when);
      this.next++;
    }
  }
  click(t, accent) {
    const o = this.ac.createOscillator(),
      g = this.ac.createGain();
    o.frequency.value = accent ? 1760 : 1100;
    g.gain.setValueAtTime(accent ? 0.25 : 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g);
    g.connect(this.ac.destination);
    o.start(t);
    o.stop(t + 0.06);
  }
  // a live note on a track (the keyboard, the piano roll's keys): goes through the track's mixer strip
  live(ti, midi, vel = 0.85, dur = null) {
    const t = this.song.tracks[ti];
    if (!t) return { release() {} };
    if (this.ac.state === 'suspended') this.ac.resume();
    return playNote(this.ac, this.mx.strip(ti).input, t.inst, midi, this.ac.currentTime + 0.005, dur, vel);
  }
  // loudness 0..1 of an analyser now
  static level(an) {
    const d = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(d);
    let pk = 0;
    for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
    return pk;
  }
}
